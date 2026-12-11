create extension if not exists pgcrypto;

create table public.university_email_domains (
  domain text primary key check (domain = lower(domain) and position('@' in domain) = 0)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  campus text not null default '',
  role text not null default 'student' check (role in ('student', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.enforce_university_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  email_domain text;
begin
  email_domain := lower(split_part(coalesce(new.email, ''), '@', 2));
  if email_domain = '' or not exists (
    select 1 from public.university_email_domains where domain = email_domain
  ) then
    raise exception 'Use an email address from a university domain configured for CampusCart';
  end if;
  return new;
end;
$$;

create trigger enforce_university_email_before_signup
before insert on auth.users
for each row execute function public.enforce_university_email();

create or replace function public.is_verified_student()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1 from auth.users
    where id = auth.uid() and email_confirmed_at is not null
  );
$$;

revoke all on function public.is_verified_student() from public, anon;
grant execute on function public.is_verified_student() to authenticated;

create or replace function public.create_profile_for_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, campus)
  values (
    new.id,
    lower(new.email),
    left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 80),
    left(coalesce(new.raw_user_meta_data ->> 'campus', ''), 120)
  );
  return new;
end;
$$;

create trigger create_profile_after_signup
after insert on auth.users
for each row execute function public.create_profile_for_user();

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create table public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 120),
  description text not null check (char_length(description) between 1 and 2000),
  price numeric(10,2) not null check (price > 0 and price <= 100000),
  category text not null check (category in ('Books','Electronics','Furniture','Kitchen','Clothing','Other')),
  condition text not null check (condition in ('New','Like new','Good','Fair')),
  campus_location text not null check (char_length(campus_location) between 2 and 120),
  search_text tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, '') || ' ' || coalesce(campus_location, ''))
  ) stored,
  image_url text,
  status text not null default 'available' check (status in ('available','reserved','sold','removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index listings_available_created_idx on public.listings(status, created_at desc);
create index listings_category_price_idx on public.listings(category, price) where status = 'available';
create index listings_seller_idx on public.listings(seller_id, created_at desc);
create index listings_search_idx on public.listings using gin(search_text);
create trigger listings_updated_at before update on public.listings for each row execute function public.set_updated_at();

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (listing_id, buyer_id),
  check (buyer_id <> seller_id)
);
create index conversations_participants_idx on public.conversations(buyer_id, seller_id, updated_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index messages_conversation_created_idx on public.messages(conversation_id, created_at);

create or replace function public.touch_conversation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.conversations set updated_at = now() where id = new.conversation_id;
  return new;
end;
$$;
create trigger messages_touch_conversation after insert on public.messages for each row execute function public.touch_conversation();

create table public.offers (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  parent_offer_id uuid references public.offers(id) on delete set null,
  amount numeric(10,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','countered','accepted','rejected','expired')),
  created_at timestamptz not null default now(),
  check (buyer_id <> seller_id)
);
create index offers_participants_idx on public.offers(buyer_id, seller_id, created_at desc);
create index offers_listing_idx on public.offers(listing_id, status);

create or replace function public.prepare_buyer_offer()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  listing_row public.listings%rowtype;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  select * into listing_row from public.listings where id = new.listing_id for update;
  if not found or listing_row.status <> 'available' then
    raise exception 'This listing is no longer available';
  end if;
  if new.amount > listing_row.price then
    raise exception 'An offer or counter-offer cannot exceed the listing price';
  end if;
  new.seller_id := listing_row.seller_id;
  if new.parent_offer_id is null then
    if new.created_by <> auth.uid() or new.buyer_id <> auth.uid() or listing_row.seller_id = auth.uid() then
      raise exception 'Only a buyer can submit an offer on another student''s available listing';
    end if;
  else
    if new.created_by <> auth.uid()
      or new.created_by not in (new.buyer_id, new.seller_id)
      or not exists (
        select 1 from public.offers parent
        where parent.id = new.parent_offer_id
          and parent.listing_id = new.listing_id
          and parent.buyer_id = new.buyer_id
          and parent.seller_id = new.seller_id
          and parent.status = 'countered'
          and parent.created_by <> auth.uid()
      ) then
      raise exception 'Invalid counter-offer';
    end if;
  end if;
  return new;
end;
$$;
create trigger offers_validate_buyer_insert before insert on public.offers for each row execute function public.prepare_buyer_offer();

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  offer_id uuid references public.offers(id) on delete set null,
  price numeric(10,2) not null check (price > 0),
  status text not null default 'pending' check (status in ('pending','confirmed','cancelled','completed')),
  payment_status text not null default 'pending_manual' check (payment_status in ('pending_manual','paid_in_person')),
  meetup_location text not null check (char_length(meetup_location) between 2 and 160),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (buyer_id <> seller_id)
);
create unique index one_active_order_per_listing on public.orders(listing_id) where status in ('pending','confirmed');
create index orders_participants_idx on public.orders(buyer_id, seller_id, created_at desc);
create trigger orders_updated_at before update on public.orders for each row execute function public.set_updated_at();

create or replace function public.create_order(p_listing_id uuid, p_meetup_location text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  listing_row public.listings%rowtype;
  current_user_id uuid := auth.uid();
  new_order_id uuid;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  if current_user_id is null then raise exception 'Sign in to request an item'; end if;
  if char_length(trim(p_meetup_location)) not between 2 and 160 then raise exception 'Provide a campus meetup location'; end if;
  select * into listing_row from public.listings where id = p_listing_id for update;
  if not found or listing_row.status <> 'available' then raise exception 'This listing is no longer available'; end if;
  if listing_row.seller_id = current_user_id then raise exception 'You cannot order your own listing'; end if;
  insert into public.orders (listing_id, buyer_id, seller_id, price, meetup_location)
  values (listing_row.id, current_user_id, listing_row.seller_id, listing_row.price, trim(p_meetup_location))
  returning id into new_order_id;
  update public.listings set status = 'reserved' where id = listing_row.id;
  update public.offers set status = 'expired'
  where listing_id = listing_row.id and status = 'pending';
  return new_order_id;
end;
$$;

create or replace function public.update_order_status(p_order_id uuid, p_action text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  order_row public.orders%rowtype;
  current_user_id uuid := auth.uid();
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  if current_user_id is null then raise exception 'Sign in to update this order'; end if;
  select * into order_row from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if p_action = 'confirm' and current_user_id = order_row.seller_id and order_row.status = 'pending' then
    update public.orders set status = 'confirmed' where id = p_order_id;
  elsif p_action = 'cancel' and current_user_id = order_row.buyer_id and order_row.status = 'pending' then
    update public.orders set status = 'cancelled' where id = p_order_id;
    update public.listings set status = 'available' where id = order_row.listing_id and status = 'reserved';
  elsif p_action = 'mark_paid' and current_user_id = order_row.buyer_id and order_row.status = 'confirmed' and order_row.payment_status = 'pending_manual' then
    update public.orders set payment_status = 'paid_in_person' where id = p_order_id;
  elsif p_action = 'complete' and current_user_id = order_row.seller_id and order_row.status = 'confirmed' and order_row.payment_status = 'paid_in_person' then
    update public.orders set status = 'completed' where id = p_order_id;
    update public.listings set status = 'sold' where id = order_row.listing_id and status = 'reserved';
  else
    raise exception 'You are not allowed to perform that order transition';
  end if;
end;
$$;

create or replace function public.respond_to_offer(
  p_offer_id uuid,
  p_action text,
  p_counter_amount numeric default null,
  p_meetup_location text default null
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  offer_row public.offers%rowtype;
  listing_row public.listings%rowtype;
  new_offer_id uuid;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  select * into offer_row from public.offers where id = p_offer_id for update;
  if not found or auth.uid() not in (offer_row.buyer_id, offer_row.seller_id)
    or offer_row.created_by = auth.uid() or offer_row.status <> 'pending' then
    raise exception 'Offer not found or no longer available to respond to';
  end if;
  select * into listing_row from public.listings where id = offer_row.listing_id for update;
  if not found or listing_row.status <> 'available' then raise exception 'This listing is no longer available'; end if;
  if p_action = 'reject' then
    update public.offers set status = 'rejected' where id = p_offer_id;
    return null;
  elsif p_action = 'accept' then
    if char_length(trim(coalesce(p_meetup_location, ''))) not between 2 and 160 then
      raise exception 'Provide a public campus meetup location';
    end if;
    update public.offers set status = 'accepted' where id = p_offer_id;
    insert into public.orders (listing_id, buyer_id, seller_id, offer_id, price, meetup_location)
    values (listing_row.id, offer_row.buyer_id, offer_row.seller_id, offer_row.id, offer_row.amount, trim(p_meetup_location))
    returning id into new_offer_id;
    update public.listings set status = 'reserved' where id = listing_row.id;
    update public.offers set status = 'expired'
    where listing_id = listing_row.id and id <> offer_row.id and status = 'pending';
    return new_offer_id;
  elsif p_action = 'counter' then
    if p_counter_amount is null or p_counter_amount <= 0 or p_counter_amount > listing_row.price then
      raise exception 'Counter-offer must be positive and no more than the asking price';
    end if;
    update public.offers set status = 'countered' where id = p_offer_id;
    insert into public.offers (listing_id, buyer_id, seller_id, created_by, parent_offer_id, amount)
    values (offer_row.listing_id, offer_row.buyer_id, offer_row.seller_id, auth.uid(), offer_row.id, p_counter_amount)
    returning id into new_offer_id;
    return new_offer_id;
  else
    raise exception 'Unsupported offer action';
  end if;
end;
$$;

create or replace function public.create_or_get_conversation(p_listing_id uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  listing_row public.listings%rowtype;
  conversation_id uuid;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  if auth.uid() is null then raise exception 'Sign in to contact the seller'; end if;
  select * into listing_row from public.listings where id = p_listing_id;
  if not found then raise exception 'Listing not found'; end if;
  if listing_row.seller_id = auth.uid() then raise exception 'You cannot start a conversation with yourself'; end if;
  insert into public.conversations (listing_id, buyer_id, seller_id)
  values (listing_row.id, auth.uid(), listing_row.seller_id)
  on conflict (listing_id, buyer_id) do update set updated_at = now()
  returning id into conversation_id;
  return conversation_id;
end;
$$;

alter table public.university_email_domains enable row level security;
alter table public.profiles enable row level security;
alter table public.listings enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.offers enable row level security;
alter table public.orders enable row level security;

create policy "University profiles are viewable by signed-in students" on public.profiles for select to authenticated using (true);
create policy "Students update their own basic profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
revoke update on public.profiles from authenticated;
grant update (full_name, campus) on public.profiles to authenticated;

create policy "Available listings and participant order listings are visible" on public.listings for select to anon, authenticated using (
  status = 'available'
  or seller_id = auth.uid()
  or exists (
    select 1 from public.orders o
    where o.listing_id = id and (o.buyer_id = auth.uid() or o.seller_id = auth.uid())
  )
);
create policy "Verified students create their own listings" on public.listings for insert to authenticated with check (seller_id = auth.uid() and status = 'available' and public.is_verified_student());
create policy "Owners edit available listings" on public.listings for update to authenticated using (seller_id = auth.uid() and status = 'available' and public.is_verified_student()) with check (seller_id = auth.uid() and status in ('available','removed') and public.is_verified_student());
create policy "Owners remove available listings" on public.listings for delete to authenticated using (seller_id = auth.uid() and status = 'available' and public.is_verified_student());

create policy "Conversation participants can read" on public.conversations for select to authenticated using (buyer_id = auth.uid() or seller_id = auth.uid());
create policy "Conversation participants can read messages" on public.messages for select to authenticated using (exists (select 1 from public.conversations c where c.id = conversation_id and (c.buyer_id = auth.uid() or c.seller_id = auth.uid())));
create policy "Participants send messages as themselves" on public.messages for insert to authenticated with check (
  sender_id = auth.uid() and char_length(body) between 1 and 2000 and public.is_verified_student()
  and exists (select 1 from public.conversations c where c.id = conversation_id and (c.buyer_id = auth.uid() or c.seller_id = auth.uid()))
);

create policy "Offer participants can read offers" on public.offers for select to authenticated using (buyer_id = auth.uid() or seller_id = auth.uid());
create policy "Offer participants can submit validated offers" on public.offers for insert to authenticated with check (buyer_id = auth.uid() or seller_id = auth.uid());

create policy "Order participants can read orders" on public.orders for select to authenticated using (buyer_id = auth.uid() or seller_id = auth.uid());

revoke all on public.university_email_domains from anon, authenticated;
revoke insert, update, delete on public.conversations from anon, authenticated;
revoke update, delete on public.messages from anon, authenticated;
revoke update, delete on public.offers from anon, authenticated;
revoke insert, update, delete on public.orders from anon, authenticated;
revoke select on public.profiles from anon, authenticated;
grant select (id, full_name, campus, role, created_at, updated_at) on public.profiles to authenticated;
grant select on public.listings, public.conversations, public.messages, public.offers, public.orders to authenticated;
grant select on public.listings to anon;
grant insert, update, delete on public.listings to authenticated;
grant insert on public.messages, public.offers to authenticated;
grant execute on function public.create_order(uuid, text) to authenticated;
grant execute on function public.update_order_status(uuid, text) to authenticated;
grant execute on function public.respond_to_offer(uuid, text, numeric, text) to authenticated;
grant execute on function public.create_or_get_conversation(uuid) to authenticated;

revoke all on function public.create_order(uuid, text) from public, anon;
revoke all on function public.update_order_status(uuid, text) from public, anon;
revoke all on function public.respond_to_offer(uuid, text, numeric, text) from public, anon;
revoke all on function public.create_or_get_conversation(uuid) from public, anon;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('listing-images', 'listing-images', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
create policy "Anyone can view listing images" on storage.objects for select to anon, authenticated using (bucket_id = 'listing-images');
create policy "Students upload their own listing images" on storage.objects for insert to authenticated with check (bucket_id = 'listing-images' and (storage.foldername(name))[1] = auth.uid()::text and public.is_verified_student());
create policy "Students update their own listing images" on storage.objects for update to authenticated using (bucket_id = 'listing-images' and (storage.foldername(name))[1] = auth.uid()::text and public.is_verified_student()) with check (bucket_id = 'listing-images' and (storage.foldername(name))[1] = auth.uid()::text and public.is_verified_student());
create policy "Students delete their own listing images" on storage.objects for delete to authenticated using (bucket_id = 'listing-images' and (storage.foldername(name))[1] = auth.uid()::text and public.is_verified_student());

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
    ) then
    execute 'alter publication supabase_realtime add table public.messages';
  end if;
end;
$$;
