-- CampusCart combined migrations
-- Execution order:
-- 202610240001_initial_schema.sql
-- 202610240002_enforce_university_email_changes.sql
-- 202610240003_escrow_meetups_and_server_writes.sql
-- 202610240010_listing_views_realtime.sql
-- 202610240011_stripe_payments.sql
-- 202610240012_moderation.sql
-- 202610240013_lock_provider_escrow_settlement.sql
-- 202610240014_migration_hardening.sql
-- 202610240015_exact_university_email_allowlist.sql
-- 202610270001_real_payment_settlement.sql
-- 202612110001_bulk_listing_management.sql


-- ============================================================
-- 202610240001_initial_schema.sql
-- ============================================================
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
  email_domain := lower(split_part(new.email, '@', 2));
  if email_domain = '' or (
    email_domain not like '%.edu'
    and not exists (select 1 from public.university_email_domains where domain = email_domain)
  ) then
    raise exception 'Use a .edu address or an email domain configured for your university';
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


-- ============================================================
-- 202610240002_enforce_university_email_changes.sql
-- ============================================================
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
  if email_domain = '' or (
    email_domain not like '%.edu'
    and not exists (select 1 from public.university_email_domains where domain = email_domain)
  ) then
    raise exception 'Use a .edu address or an email domain configured for your university';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_university_email_before_email_change on auth.users;
create trigger enforce_university_email_before_email_change
before update of email on auth.users
for each row execute function public.enforce_university_email();

create or replace function public.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles
  set email = lower(new.email)
  where id = new.id and email is distinct from lower(new.email);
  return new;
end;
$$;

drop trigger if exists sync_profile_email_after_auth_email_change on auth.users;
create trigger sync_profile_email_after_auth_email_change
after update of email on auth.users
for each row
when (old.email is distinct from new.email)
execute function public.sync_profile_email();


-- ============================================================
-- 202610240003_escrow_meetups_and_server_writes.sql
-- ============================================================
create extension if not exists pgcrypto;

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
  if coalesce(new.email, '') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
    or not exists (
      select 1 from public.university_email_domains where domain = email_domain
    ) then
    raise exception 'Use an email address from a university domain configured by CampusCart';
  end if;
  return new;
end;
$$;

create or replace function public.is_verified_student()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from auth.users u
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
      and exists (
        select 1 from public.university_email_domains d
        where d.domain = lower(split_part(u.email, '@', 2))
      )
  );
$$;

create table public.campus_meetup_slots (
  id uuid primary key default gen_random_uuid(),
  campus text not null check (char_length(trim(campus)) between 2 and 120),
  building text not null check (char_length(trim(building)) between 2 and 120),
  location_name text not null check (char_length(trim(location_name)) between 2 and 160),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index campus_meetup_slots_active_time_idx
  on public.campus_meetup_slots(campus, starts_at)
  where active;

alter table public.listings
  add column image_paths text[] not null default '{}';
update public.listings
set image_paths = array[
  regexp_replace(image_url, '^https?://[^/]+/storage/v1/object/public/listing-images/', '')
]
where image_url ~ '^https?://[^/]+/storage/v1/object/public/listing-images/.+';
alter table public.listings
  add constraint listings_max_four_images check (cardinality(image_paths) <= 4);

alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders
  add constraint orders_status_check
  check (status in ('pending','confirmed','cancelled','completed','disputed'));
alter table public.orders drop constraint if exists orders_payment_status_check;
alter table public.orders
  add constraint orders_payment_status_check
  check (payment_status in ('pending_manual','paid_in_person','escrow_held','released','refunded','disputed'));

create table public.offer_history (
  id bigint generated always as identity primary key,
  offer_id uuid not null references public.offers(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  previous_status text,
  new_status text not null,
  amount numeric(10,2) not null,
  created_at timestamptz not null default now()
);

create or replace function public.record_offer_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.offer_history(offer_id, actor_id, previous_status, new_status, amount)
  values (
    new.id,
    auth.uid(),
    case when tg_op = 'INSERT' then null else old.status end,
    new.status,
    new.amount
  );
  return new;
end;
$$;
create trigger offers_record_history
after insert or update of status on public.offers
for each row execute function public.record_offer_history();

create table public.wallets (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  balance_cents bigint not null default 0 check (balance_cents >= 0),
  updated_at timestamptz not null default now()
);

create table public.wallet_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete restrict,
  order_id uuid references public.orders(id) on delete restrict,
  amount_cents bigint not null check (amount_cents <> 0),
  entry_type text not null check (entry_type in ('test_top_up','escrow_hold','escrow_refund','escrow_release')),
  provider text not null default 'internal-test' check (provider = 'internal-test'),
  created_at timestamptz not null default now()
);
create index wallet_ledger_user_created_idx on public.wallet_ledger(user_id, created_at desc);

create table public.escrows (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  amount_cents bigint not null check (amount_cents > 0),
  status text not null check (status in ('pending','held','released','refunded','disputed')),
  provider text not null default 'internal-test' check (provider = 'internal-test'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (buyer_id <> seller_id)
);

create table public.escrow_ledger (
  id bigint generated always as identity primary key,
  escrow_id uuid not null references public.escrows(id) on delete restrict,
  status text not null check (status in ('pending','held','released','refunded','disputed')),
  actor_id uuid references public.profiles(id) on delete set null,
  note text not null,
  created_at timestamptz not null default now()
);
create index escrow_ledger_escrow_created_idx on public.escrow_ledger(escrow_id, created_at);

create table public.meetups (
  order_id uuid primary key references public.orders(id) on delete restrict,
  slot_id uuid not null references public.campus_meetup_slots(id) on delete restrict,
  buyer_confirmed boolean not null default false,
  seller_confirmed boolean not null default false,
  buyer_handover_confirmed boolean not null default false,
  seller_handover_confirmed boolean not null default false,
  status text not null default 'proposed'
    check (status in ('proposed','confirmed','completed','cancelled','disputed')),
  cancel_requested_by_buyer boolean not null default false,
  cancel_requested_by_seller boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index active_meetup_slot_once
  on public.meetups(slot_id)
  where status in ('proposed','confirmed','disputed');

create table public.disputes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  reported_by uuid not null references public.profiles(id) on delete restrict,
  reason text not null check (char_length(trim(reason)) between 3 and 1000),
  status text not null default 'open' check (status in ('open','resolved')),
  resolution text check (resolution in ('refund_buyer','release_to_seller')),
  resolved_by uuid references public.profiles(id) on delete set null,
  resolution_note text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create or replace function public.is_campuscart_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.create_wallet_for_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.wallets(user_id) values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;
create trigger profiles_create_wallet
after insert on public.profiles
for each row execute function public.create_wallet_for_profile();

insert into public.wallets(user_id)
select id from public.profiles
on conflict (user_id) do nothing;

create or replace function public.update_student_profile(p_full_name text, p_campus text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  if char_length(trim(p_full_name)) not between 1 and 80
    or char_length(trim(p_campus)) not between 2 and 120 then
    raise exception 'Enter a valid name and campus';
  end if;
  update public.profiles
  set full_name = trim(p_full_name), campus = trim(p_campus), updated_at = now()
  where id = auth.uid();
end;
$$;

create or replace function public.create_listing(
  p_title text,
  p_description text,
  p_price numeric,
  p_category text,
  p_condition text,
  p_campus_location text,
  p_image_paths text[]
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  listing_id uuid;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  if coalesce(cardinality(p_image_paths), 0) > 4
    or exists (
      select 1 from unnest(coalesce(p_image_paths, '{}')) as image_path(path)
      where image_path.path !~ ('^' || auth.uid()::text || '/[A-Za-z0-9._-]+$')
    ) then
    raise exception 'Use up to four photos uploaded to your own listing folder';
  end if;
  insert into public.listings (
    seller_id, title, description, price, category, condition,
    campus_location, image_url, image_paths
  ) values (
    auth.uid(), trim(p_title), trim(p_description), p_price, p_category, p_condition,
    trim(p_campus_location), null, coalesce(p_image_paths, '{}')
  ) returning id into listing_id;
  return listing_id;
end;
$$;

create or replace function public.update_listing(
  p_listing_id uuid,
  p_title text,
  p_description text,
  p_price numeric,
  p_category text,
  p_condition text,
  p_campus_location text,
  p_image_paths text[] default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  if p_image_paths is not null and (
    cardinality(p_image_paths) > 4
    or exists (
      select 1 from unnest(p_image_paths) as image_path(path)
      where image_path.path !~ ('^' || auth.uid()::text || '/[A-Za-z0-9._-]+$')
    )
  ) then
    raise exception 'Use up to four photos uploaded to your own listing folder';
  end if;
  update public.listings
  set title = trim(p_title),
      description = trim(p_description),
      price = p_price,
      category = p_category,
      condition = p_condition,
      campus_location = trim(p_campus_location),
      image_paths = coalesce(p_image_paths, image_paths),
      image_url = case when p_image_paths is null then image_url else null end
  where id = p_listing_id and seller_id = auth.uid() and status = 'available';
  if not found then raise exception 'Listing not found or no longer editable'; end if;
end;
$$;

create or replace function public.delete_listing(p_listing_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  delete from public.listings
  where id = p_listing_id and seller_id = auth.uid() and status = 'available';
  if not found then raise exception 'Listing not found or no longer removable'; end if;
end;
$$;

create or replace function public.send_message(p_conversation_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  message_id uuid;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  if char_length(trim(p_body)) not between 1 and 2000 then raise exception 'Messages must be between 1 and 2,000 characters'; end if;
  if not exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id and auth.uid() in (c.buyer_id, c.seller_id)
  ) then raise exception 'Conversation not found'; end if;
  insert into public.messages(conversation_id, sender_id, body)
  values (p_conversation_id, auth.uid(), trim(p_body))
  returning id into message_id;
  return message_id;
end;
$$;

create or replace function public.create_offer(p_listing_id uuid, p_amount numeric)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  offer_id uuid;
  listing_row public.listings%rowtype;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  select * into listing_row from public.listings where id = p_listing_id for update;
  if not found or listing_row.status <> 'available' then raise exception 'This listing is no longer available'; end if;
  if listing_row.seller_id = auth.uid() then raise exception 'You cannot offer on your own listing'; end if;
  if p_amount <= 0 or p_amount > listing_row.price then raise exception 'Offer must be positive and no more than the listing price'; end if;
  insert into public.offers(listing_id, buyer_id, seller_id, created_by, amount)
  values (listing_row.id, auth.uid(), listing_row.seller_id, auth.uid(), p_amount)
  returning id into offer_id;
  return offer_id;
end;
$$;

create or replace function public.wallet_test_top_up(p_amount_cents bigint)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  new_balance bigint;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  if p_amount_cents < 100 or p_amount_cents > 50000 then
    raise exception 'Sandbox top-ups must be between $1 and $500';
  end if;
  update public.wallets
  set balance_cents = balance_cents + p_amount_cents, updated_at = now()
  where user_id = auth.uid()
  returning balance_cents into new_balance;
  if not found then raise exception 'Wallet is not available'; end if;
  insert into public.wallet_ledger(user_id, amount_cents, entry_type)
  values (auth.uid(), p_amount_cents, 'test_top_up');
  return new_balance;
end;
$$;

create or replace function public.list_available_meetup_slots()
returns table (
  id uuid,
  campus text,
  building text,
  location_name text,
  starts_at timestamptz,
  ends_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select s.id, s.campus, s.building, s.location_name, s.starts_at, s.ends_at
  from public.campus_meetup_slots s
  where s.active and s.starts_at > now()
    and not exists (
      select 1 from public.meetups m
      where m.slot_id = s.id and m.status in ('proposed','confirmed','disputed')
    )
  order by s.starts_at;
$$;

drop function if exists public.respond_to_offer(uuid, text, numeric, text);
create function public.respond_to_offer(
  p_offer_id uuid,
  p_action text,
  p_counter_amount numeric default null,
  p_meetup_slot_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  offer_row public.offers%rowtype;
  listing_row public.listings%rowtype;
  slot_row public.campus_meetup_slots%rowtype;
  new_id uuid;
  escrow_id uuid;
  amount_cents bigint;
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
  elsif p_action = 'counter' then
    if p_counter_amount is null or p_counter_amount <= 0 or p_counter_amount > listing_row.price then
      raise exception 'Counter-offer must be positive and no more than the asking price';
    end if;
    update public.offers set status = 'countered' where id = p_offer_id;
    insert into public.offers(listing_id, buyer_id, seller_id, created_by, parent_offer_id, amount)
    values (offer_row.listing_id, offer_row.buyer_id, offer_row.seller_id, auth.uid(), offer_row.id, p_counter_amount)
    returning id into new_id;
    return new_id;
  elsif p_action = 'accept' then
    select * into slot_row from public.campus_meetup_slots
    where id = p_meetup_slot_id and active and starts_at > now()
    for update;
    if not found then raise exception 'Choose an upcoming active campus meetup slot'; end if;
    if exists (
      select 1 from public.meetups
      where slot_id = slot_row.id and status in ('proposed','confirmed','disputed')
    ) then raise exception 'That meetup time was just booked; choose another slot'; end if;
    amount_cents := round(offer_row.amount * 100)::bigint;
    update public.wallets
    set balance_cents = balance_cents - amount_cents, updated_at = now()
    where user_id = offer_row.buyer_id and balance_cents >= amount_cents;
    if not found then raise exception 'Buyer needs enough internal test-wallet credits before the offer can be accepted'; end if;

    update public.offers set status = 'accepted' where id = p_offer_id;
    insert into public.orders(listing_id, buyer_id, seller_id, offer_id, price, status, payment_status, meetup_location)
    values (listing_row.id, offer_row.buyer_id, offer_row.seller_id, offer_row.id, offer_row.amount,
      'confirmed', 'escrow_held', slot_row.building || ' Â· ' || slot_row.location_name)
    returning id into new_id;
    update public.listings set status = 'reserved' where id = listing_row.id;
    update public.offers set status = 'expired'
    where listing_id = listing_row.id and id <> p_offer_id and status in ('pending','countered');

    insert into public.escrows(order_id, buyer_id, seller_id, amount_cents, status)
    values (new_id, offer_row.buyer_id, offer_row.seller_id, amount_cents, 'pending')
    returning id into escrow_id;
    insert into public.escrow_ledger(escrow_id, status, actor_id, note)
    values (escrow_id, 'pending', auth.uid(), 'Accepted offer; internal test-wallet escrow created');
    update public.escrows set status = 'held', updated_at = now() where id = escrow_id;
    insert into public.escrow_ledger(escrow_id, status, actor_id, note)
    values (escrow_id, 'held', auth.uid(), 'Buyer test credits held pending handover');
    insert into public.wallet_ledger(user_id, order_id, amount_cents, entry_type)
    values (offer_row.buyer_id, new_id, -amount_cents, 'escrow_hold');
    insert into public.meetups(order_id, slot_id, buyer_confirmed, seller_confirmed)
    values (new_id, slot_row.id, auth.uid() = offer_row.buyer_id, auth.uid() = offer_row.seller_id);
    return new_id;
  else
    raise exception 'Unsupported offer action';
  end if;
end;
$$;

create or replace function public.confirm_meetup(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  meetup_row public.meetups%rowtype;
  buyer uuid;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  select * into meetup_row from public.meetups where order_id = p_order_id for update;
  if not found or auth.uid() not in (
    (select buyer_id from public.orders where id = p_order_id),
    (select seller_id from public.orders where id = p_order_id)
  ) then raise exception 'Meetup not found'; end if;
  if meetup_row.status <> 'proposed' then raise exception 'Meetup is no longer awaiting confirmation'; end if;
  select buyer_id into buyer from public.orders where id = p_order_id;
  if auth.uid() = buyer then
    update public.meetups set buyer_confirmed = true, updated_at = now() where order_id = p_order_id;
  else
    update public.meetups set seller_confirmed = true, updated_at = now() where order_id = p_order_id;
  end if;
  update public.meetups set status = 'confirmed', updated_at = now()
  where order_id = p_order_id and buyer_confirmed and seller_confirmed;
end;
$$;

create or replace function public.confirm_handover(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  meetup_row public.meetups%rowtype;
  escrow_row public.escrows%rowtype;
  buyer uuid;
  seller uuid;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  select * into meetup_row from public.meetups where order_id = p_order_id for update;
  if not found then raise exception 'Meetup not found'; end if;
  select * into escrow_row from public.escrows where order_id = p_order_id for update;
  if not found then raise exception 'Escrow not found'; end if;
  select buyer_id, seller_id into buyer, seller from public.orders where id = p_order_id;
  if not found or auth.uid() not in (buyer, seller) then raise exception 'Order not found'; end if;
  if meetup_row.status <> 'confirmed' or escrow_row.status <> 'held' then
    raise exception 'Both students must confirm the meetup before handover';
  end if;
  if auth.uid() = buyer then
    update public.meetups set buyer_handover_confirmed = true, updated_at = now() where order_id = p_order_id;
  else
    update public.meetups set seller_handover_confirmed = true, updated_at = now() where order_id = p_order_id;
  end if;
  if exists (
    select 1 from public.meetups
    where order_id = p_order_id and buyer_handover_confirmed and seller_handover_confirmed
  ) then
    update public.escrows set status = 'released', updated_at = now() where order_id = p_order_id;
    update public.wallets set balance_cents = balance_cents + escrow_row.amount_cents, updated_at = now()
    where user_id = seller;
    insert into public.wallet_ledger(user_id, order_id, amount_cents, entry_type)
    values (seller, p_order_id, escrow_row.amount_cents, 'escrow_release');
    insert into public.escrow_ledger(escrow_id, status, actor_id, note)
    values (escrow_row.id, 'released', auth.uid(), 'Both students confirmed handover');
    update public.meetups set status = 'completed', updated_at = now() where order_id = p_order_id;
    update public.orders set status = 'completed', payment_status = 'released' where id = p_order_id;
    update public.listings set status = 'sold' where id = (select listing_id from public.orders where id = p_order_id);
  end if;
end;
$$;

create or replace function public.request_meetup_cancellation(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  meetup_row public.meetups%rowtype;
  escrow_row public.escrows%rowtype;
  buyer uuid;
  seller uuid;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  select * into meetup_row from public.meetups where order_id = p_order_id for update;
  if not found then raise exception 'Meetup not found'; end if;
  select * into escrow_row from public.escrows where order_id = p_order_id for update;
  if not found then raise exception 'Escrow not found'; end if;
  select buyer_id, seller_id into buyer, seller from public.orders where id = p_order_id;
  if not found or auth.uid() not in (buyer, seller) then raise exception 'Order not found'; end if;
  if escrow_row.status <> 'held' or meetup_row.status not in ('proposed','confirmed') then
    raise exception 'This meetup cannot be cancelled';
  end if;
  if auth.uid() = buyer then
    update public.meetups set cancel_requested_by_buyer = true, updated_at = now() where order_id = p_order_id;
  else
    update public.meetups set cancel_requested_by_seller = true, updated_at = now() where order_id = p_order_id;
  end if;
  if exists (
    select 1 from public.meetups
    where order_id = p_order_id and cancel_requested_by_buyer and cancel_requested_by_seller
  ) then
    update public.escrows set status = 'refunded', updated_at = now() where order_id = p_order_id;
    update public.wallets set balance_cents = balance_cents + escrow_row.amount_cents, updated_at = now()
    where user_id = buyer;
    insert into public.wallet_ledger(user_id, order_id, amount_cents, entry_type)
    values (buyer, p_order_id, escrow_row.amount_cents, 'escrow_refund');
    insert into public.escrow_ledger(escrow_id, status, actor_id, note)
    values (escrow_row.id, 'refunded', auth.uid(), 'Both students agreed to cancel the meetup');
    update public.meetups set status = 'cancelled', updated_at = now() where order_id = p_order_id;
    update public.orders set status = 'cancelled', payment_status = 'refunded' where id = p_order_id;
    update public.listings set status = 'available'
    where id = (select listing_id from public.orders where id = p_order_id) and status = 'reserved';
  end if;
end;
$$;

create or replace function public.report_meetup_no_show(p_order_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  meetup_row public.meetups%rowtype;
  buyer uuid;
  seller uuid;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  select m.* into meetup_row from public.meetups m
  join public.campus_meetup_slots s on s.id = m.slot_id
  where m.order_id = p_order_id and s.ends_at < now()
  for update of m;
  if not found then raise exception 'Only an elapsed meetup can be reported as a no-show'; end if;
  if meetup_row.status <> 'confirmed' then raise exception 'Only a confirmed meetup can be reported'; end if;
  select buyer_id, seller_id into buyer, seller from public.orders where id = p_order_id;
  if not found or auth.uid() not in (buyer, seller) then raise exception 'Order not found'; end if;
  if char_length(trim(p_reason)) not between 3 and 1000 then raise exception 'Explain what happened'; end if;
  update public.escrows set status = 'disputed', updated_at = now() where order_id = p_order_id and status = 'held';
  if not found then raise exception 'Escrow is not available for dispute'; end if;
  update public.meetups set status = 'disputed', updated_at = now() where order_id = p_order_id;
  update public.orders set status = 'disputed', payment_status = 'disputed' where id = p_order_id;
  insert into public.disputes(order_id, reported_by, reason) values (p_order_id, auth.uid(), trim(p_reason));
  insert into public.escrow_ledger(escrow_id, status, actor_id, note)
  select id, 'disputed', auth.uid(), 'No-show report: ' || trim(p_reason)
  from public.escrows where order_id = p_order_id;
end;
$$;

create or replace function public.resolve_escrow_dispute(
  p_order_id uuid,
  p_resolution text,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  escrow_row public.escrows%rowtype;
  dispute_row public.disputes%rowtype;
  listing_id uuid;
  beneficiary uuid;
  final_state text;
begin
  if not public.is_campuscart_admin() then raise exception 'Admin access required'; end if;
  if p_resolution not in ('refund_buyer','release_to_seller')
    or char_length(trim(p_note)) not between 3 and 1000 then
    raise exception 'Choose a valid resolution and provide a note';
  end if;
  select * into dispute_row from public.disputes where order_id = p_order_id and status = 'open' for update;
  if not found then raise exception 'Open escrow dispute not found'; end if;
  select * into escrow_row from public.escrows where order_id = p_order_id for update;
  if not found or escrow_row.status <> 'disputed' then raise exception 'Escrow is not in dispute'; end if;
  select o.listing_id into listing_id from public.orders o where o.id = p_order_id;
  if p_resolution = 'refund_buyer' then
    beneficiary := escrow_row.buyer_id;
    final_state := 'refunded';
  else
    beneficiary := escrow_row.seller_id;
    final_state := 'released';
  end if;
  update public.wallets set balance_cents = balance_cents + escrow_row.amount_cents, updated_at = now()
  where user_id = beneficiary;
  insert into public.wallet_ledger(user_id, order_id, amount_cents, entry_type)
  values (
    beneficiary, p_order_id, escrow_row.amount_cents,
    case when p_resolution = 'refund_buyer' then 'escrow_refund' else 'escrow_release' end
  );
  update public.escrows set status = final_state, updated_at = now() where order_id = p_order_id;
  insert into public.escrow_ledger(escrow_id, status, actor_id, note)
  values (escrow_row.id, final_state, auth.uid(), trim(p_note));
  update public.disputes
  set status = 'resolved', resolution = p_resolution, resolved_by = auth.uid(),
      resolution_note = trim(p_note), resolved_at = now()
  where id = dispute_row.id;
  update public.meetups set status = case when p_resolution = 'refund_buyer' then 'cancelled' else 'completed' end,
    updated_at = now() where order_id = p_order_id;
  update public.orders set status = case when p_resolution = 'refund_buyer' then 'cancelled' else 'completed' end,
    payment_status = final_state where id = p_order_id;
  update public.listings set status = case when p_resolution = 'refund_buyer' then 'available' else 'sold' end
  where id = listing_id and status = 'reserved';
end;
$$;

alter table public.campus_meetup_slots enable row level security;
alter table public.offer_history enable row level security;
alter table public.wallets enable row level security;
alter table public.wallet_ledger enable row level security;
alter table public.escrows enable row level security;
alter table public.escrow_ledger enable row level security;
alter table public.meetups enable row level security;
alter table public.disputes enable row level security;

create policy "Students can read active meetup slots"
on public.campus_meetup_slots for select to authenticated using (
  active
  or public.is_campuscart_admin()
  or exists (
    select 1 from public.meetups m
    join public.orders o on o.id = m.order_id
    where m.slot_id = campus_meetup_slots.id and auth.uid() in (o.buyer_id, o.seller_id)
  )
);
create policy "Admins manage meetup slots"
on public.campus_meetup_slots for all to authenticated
using (public.is_campuscart_admin()) with check (public.is_campuscart_admin());
create policy "Offer participants read offer history"
on public.offer_history for select to authenticated
using (exists (select 1 from public.offers o where o.id = offer_id and auth.uid() in (o.buyer_id, o.seller_id)));
create policy "Wallet owner reads wallet"
on public.wallets for select to authenticated using (user_id = auth.uid() or public.is_campuscart_admin());
create policy "Wallet owner reads wallet ledger"
on public.wallet_ledger for select to authenticated using (user_id = auth.uid() or public.is_campuscart_admin());
create policy "Escrow participants read escrow"
on public.escrows for select to authenticated using (auth.uid() in (buyer_id, seller_id) or public.is_campuscart_admin());
create policy "Escrow participants read escrow ledger"
on public.escrow_ledger for select to authenticated
using (exists (select 1 from public.escrows e where e.id = escrow_id and auth.uid() in (e.buyer_id, e.seller_id))
  or public.is_campuscart_admin());
create policy "Meetup participants read meetup"
on public.meetups for select to authenticated
using (exists (select 1 from public.orders o where o.id = order_id and auth.uid() in (o.buyer_id, o.seller_id))
  or public.is_campuscart_admin());
create policy "Admins can review listings"
on public.listings for select to authenticated using (public.is_campuscart_admin());
create policy "Admins can review orders"
on public.orders for select to authenticated using (public.is_campuscart_admin());
create policy "Dispute participants and admins read"
on public.disputes for select to authenticated
using (public.is_campuscart_admin() or reported_by = auth.uid()
  or exists (select 1 from public.orders o where o.id = order_id and auth.uid() in (o.buyer_id, o.seller_id)));

update storage.buckets set file_size_limit = 1048576 where id = 'listing-images';

revoke insert, update, delete on public.profiles, public.listings, public.conversations,
  public.messages, public.offers, public.orders, public.campus_meetup_slots,
  public.offer_history, public.wallets, public.wallet_ledger, public.escrows,
  public.escrow_ledger, public.meetups, public.disputes
from anon, authenticated;
revoke update (full_name, campus) on public.profiles from authenticated;
revoke all on public.wallet_ledger, public.escrows, public.escrow_ledger, public.meetups,
  public.disputes, public.offer_history from anon, authenticated;
grant select on public.campus_meetup_slots, public.offer_history, public.wallets,
  public.wallet_ledger, public.escrows, public.escrow_ledger, public.meetups, public.disputes
to authenticated;

revoke execute on function public.create_order(uuid, text) from public, anon, authenticated;
revoke execute on function public.update_order_status(uuid, text) from public, anon, authenticated;
revoke execute on function public.respond_to_offer(uuid, text, numeric, uuid) from public, anon, authenticated;
revoke execute on function public.update_student_profile(text, text) from public, anon, authenticated;
revoke execute on function public.create_listing(text, text, numeric, text, text, text, text[]) from public, anon, authenticated;
revoke execute on function public.update_listing(uuid, text, text, numeric, text, text, text, text[]) from public, anon, authenticated;
revoke execute on function public.delete_listing(uuid) from public, anon, authenticated;
revoke execute on function public.send_message(uuid, text) from public, anon, authenticated;
revoke execute on function public.create_offer(uuid, numeric) from public, anon, authenticated;
revoke execute on function public.wallet_test_top_up(bigint) from public, anon, authenticated;
revoke execute on function public.list_available_meetup_slots() from public, anon, authenticated;
revoke execute on function public.confirm_meetup(uuid) from public, anon, authenticated;
revoke execute on function public.confirm_handover(uuid) from public, anon, authenticated;
revoke execute on function public.request_meetup_cancellation(uuid) from public, anon, authenticated;
revoke execute on function public.report_meetup_no_show(uuid, text) from public, anon, authenticated;
revoke execute on function public.resolve_escrow_dispute(uuid, text, text) from public, anon, authenticated;
grant execute on function public.update_student_profile(text, text) to authenticated;
grant execute on function public.create_listing(text, text, numeric, text, text, text, text[]) to authenticated;
grant execute on function public.update_listing(uuid, text, text, numeric, text, text, text, text[]) to authenticated;
grant execute on function public.delete_listing(uuid) to authenticated;
grant execute on function public.create_or_get_conversation(uuid) to authenticated;
grant execute on function public.send_message(uuid, text) to authenticated;
grant execute on function public.create_offer(uuid, numeric) to authenticated;
grant execute on function public.respond_to_offer(uuid, text, numeric, uuid) to authenticated;
grant execute on function public.wallet_test_top_up(bigint) to authenticated;
grant execute on function public.list_available_meetup_slots() to authenticated;
grant execute on function public.confirm_meetup(uuid) to authenticated;
grant execute on function public.confirm_handover(uuid) to authenticated;
grant execute on function public.request_meetup_cancellation(uuid) to authenticated;
grant execute on function public.report_meetup_no_show(uuid, text) to authenticated;
grant execute on function public.resolve_escrow_dispute(uuid, text, text) to authenticated;

revoke all on function public.is_campuscart_admin() from public, anon;
grant execute on function public.is_campuscart_admin() to authenticated;

drop policy if exists "Students upload their own listing images" on storage.objects;
drop policy if exists "Students update their own listing images" on storage.objects;
drop policy if exists "Students delete their own listing images" on storage.objects;
create policy "Verified students upload their own listing images"
on storage.objects for insert to authenticated
with check (bucket_id = 'listing-images' and (storage.foldername(name))[1] = auth.uid()::text and public.is_verified_student());
create policy "Verified students replace their own listing images"
on storage.objects for update to authenticated
using (bucket_id = 'listing-images' and (storage.foldername(name))[1] = auth.uid()::text and public.is_verified_student())
with check (bucket_id = 'listing-images' and (storage.foldername(name))[1] = auth.uid()::text and public.is_verified_student());
create policy "Verified students remove their own listing images"
on storage.objects for delete to authenticated
using (bucket_id = 'listing-images' and (storage.foldername(name))[1] = auth.uid()::text and public.is_verified_student());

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


-- ============================================================
-- 202610240010_listing_views_realtime.sql
-- ============================================================
alter table public.listings add column if not exists view_count bigint not null default 0 check (view_count >= 0);

create index if not exists listings_view_count_idx on public.listings(view_count desc);
create index if not exists listings_category_status_created_idx
  on public.listings(category, status, created_at desc);

create or replace function public.increment_listing_view(p_listing_id uuid)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  new_count bigint;
begin
  update public.listings
  set view_count = view_count + 1
  where id = p_listing_id
  returning view_count into new_count;

  if not found then
    raise exception 'Listing not found';
  end if;
  return new_count;
end;
$$;

revoke all on function public.increment_listing_view(uuid) from public;
grant execute on function public.increment_listing_view(uuid) to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'offers') then
      execute 'alter publication supabase_realtime add table public.offers';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages') then
      execute 'alter publication supabase_realtime add table public.messages';
    end if;
  end if;
end;
$$;


-- ============================================================
-- 202610240011_stripe_payments.sql
-- ============================================================
alter table public.escrows
  add column if not exists provider_payment_id text,
  add column if not exists provider text;

update public.escrows set provider = coalesce(provider, 'internal-test') where provider is null;
alter table public.escrows alter column provider set default 'stripe';
alter table public.escrows drop constraint if exists escrows_provider_check;
alter table public.escrows add constraint escrows_provider_check check (provider in ('stripe','internal-test'));

create table if not exists public.payment_events (
  id bigint generated always as identity primary key,
  provider_event_id text not null unique,
  provider text not null default 'stripe',
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz not null default now()
);
alter table public.payment_events enable row level security;
revoke all on public.payment_events from anon, authenticated;

create or replace function public.apply_payment_event(
  p_event_id text,
  p_event_type text,
  p_payload jsonb,
  p_order_id uuid default null,
  p_payment_intent_id text default null,
  p_state text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if session_user <> 'service_role' and not current_setting('request.jwt.claim.role', true) = 'service_role' then
    raise exception 'Service role required';
  end if;

  insert into public.payment_events(provider_event_id, provider, event_type, payload)
  values (p_event_id, 'stripe', p_event_type, coalesce(p_payload, '{}'::jsonb))
  on conflict (provider_event_id) do nothing;
  if not found then return false; end if;

  if p_order_id is not null and p_payment_intent_id is not null then
    update public.escrows
    set provider_payment_id = p_payment_intent_id,
        provider = 'stripe',
        status = case when p_state in ('held','released','refunded','disputed') then p_state::text else status end,
        updated_at = now()
    where order_id = p_order_id;
  end if;

  if p_order_id is not null and p_state = 'held' then
    update public.orders set payment_status = 'escrow_held' where id = p_order_id;
  elsif p_order_id is not null and p_state = 'released' then
    update public.orders set payment_status = 'released' where id = p_order_id;
  elsif p_order_id is not null and p_state = 'refunded' then
    update public.orders set payment_status = 'refunded' where id = p_order_id;
  end if;
  return true;
end;
$$;

revoke all on function public.apply_payment_event(text,text,jsonb,uuid,text,text) from public, anon, authenticated;
grant execute on function public.apply_payment_event(text,text,jsonb,uuid,text,text) to service_role;

create or replace function public.respond_to_offer(
  p_offer_id uuid,
  p_action text,
  p_counter_amount numeric default null,
  p_meetup_slot_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  offer_row public.offers%rowtype;
  listing_row public.listings%rowtype;
  slot_row public.campus_meetup_slots%rowtype;
  new_id uuid;
  escrow_id uuid;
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
  elsif p_action = 'counter' then
    if p_counter_amount is null or p_counter_amount <= 0 or p_counter_amount > listing_row.price then
      raise exception 'Counter-offer must be positive and no more than the asking price';
    end if;
    update public.offers set status = 'countered' where id = p_offer_id;
    insert into public.offers(listing_id, buyer_id, seller_id, created_by, parent_offer_id, amount)
    values (offer_row.listing_id, offer_row.buyer_id, offer_row.seller_id, auth.uid(), offer_row.id, p_counter_amount)
    returning id into new_id;
    return new_id;
  elsif p_action = 'accept' then
    select * into slot_row from public.campus_meetup_slots
    where id = p_meetup_slot_id and active and starts_at > now()
    for update;
    if not found then raise exception 'Choose an upcoming active campus meetup slot'; end if;
    if exists (select 1 from public.meetups where slot_id = slot_row.id and status in ('proposed','confirmed','disputed')) then
      raise exception 'That meetup time was just booked; choose another slot';
    end if;

    update public.offers set status = 'accepted' where id = p_offer_id;
    insert into public.orders(listing_id,buyer_id,seller_id,offer_id,price,status,payment_status,meetup_location)
    values(listing_row.id,offer_row.buyer_id,offer_row.seller_id,p_offer_id,offer_row.amount,'confirmed','pending_manual',slot_row.building || ' Â· ' || slot_row.location_name)
    returning id into new_id;
    update public.listings set status='reserved' where id=listing_row.id;
    update public.offers set status='expired' where listing_id=listing_row.id and id<>p_offer_id and status in ('pending','countered');
    insert into public.escrows(order_id,buyer_id,seller_id,amount_cents,status,provider)
    values(new_id,offer_row.buyer_id,offer_row.seller_id,round(offer_row.amount*100)::bigint,'pending','stripe')
    returning id into escrow_id;
    insert into public.meetups(order_id,slot_id,buyer_confirmed,seller_confirmed)
    values(new_id,slot_row.id,auth.uid()=offer_row.buyer_id,auth.uid()=offer_row.seller_id);
    return new_id;
  else
    raise exception 'Unsupported offer action';
  end if;
end;
$$;

revoke execute on function public.respond_to_offer(uuid,text,numeric,uuid) from public, anon;
grant execute on function public.respond_to_offer(uuid,text,numeric,uuid) to authenticated;

revoke update (role) on public.profiles from authenticated;


-- ============================================================
-- 202610240012_moderation.sql
-- ============================================================
alter table public.profiles add column if not exists suspended_at timestamptz;

create table if not exists public.listing_reports (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(trim(reason)) between 3 and 1000),
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  resolved_by uuid references public.profiles(id) on delete set null,
  resolution_note text,
  created_at timestamptz not null default now(),
  unique (listing_id, reporter_id)
);

create table if not exists public.user_blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

alter table public.listing_reports enable row level security;
alter table public.user_blocks enable row level security;
create policy "Users create own listing reports" on public.listing_reports for insert to authenticated
  with check (reporter_id = auth.uid() and public.is_verified_student());
create policy "Reporter and admin read listing reports" on public.listing_reports for select to authenticated
  using (reporter_id = auth.uid() or public.is_campuscart_admin());
create policy "Block owner manages blocks" on public.user_blocks for all to authenticated
  using (blocker_id = auth.uid()) with check (blocker_id = auth.uid());

revoke all on public.listing_reports, public.user_blocks from anon, authenticated;
grant select, insert on public.listing_reports to authenticated;
grant select, insert, delete on public.user_blocks to authenticated;

create or replace function public.report_listing(p_listing_id uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  if char_length(trim(p_reason)) not between 3 and 1000 then raise exception 'Explain the report'; end if;
  insert into public.listing_reports(listing_id,reporter_id,reason)
  values(p_listing_id,auth.uid(),trim(p_reason)) returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.block_user(p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user_id = auth.uid() then raise exception 'You cannot block yourself'; end if;
  insert into public.user_blocks(blocker_id,blocked_id) values(auth.uid(),p_user_id)
  on conflict do nothing;
end;
$$;

create or replace function public.admin_set_listing_removed(p_listing_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_campuscart_admin() then raise exception 'Admin access required'; end if;
  update public.listings set status='removed' where id=p_listing_id;
  if not found then raise exception 'Listing not found'; end if;
end;
$$;

create or replace function public.admin_set_user_suspended(p_user_id uuid, p_suspended boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_campuscart_admin() then raise exception 'Admin access required'; end if;
  if p_user_id = auth.uid() then raise exception 'Admin cannot suspend itself'; end if;
  update public.profiles set suspended_at = case when p_suspended then now() else null end where id=p_user_id;
  if not found then raise exception 'User not found'; end if;
end;
$$;

revoke all on function public.report_listing(uuid,text), public.block_user(uuid), public.admin_set_listing_removed(uuid), public.admin_set_user_suspended(uuid,boolean) from public, anon;
grant execute on function public.report_listing(uuid,text), public.block_user(uuid) to authenticated;
grant execute on function public.admin_set_listing_removed(uuid), public.admin_set_user_suspended(uuid,boolean) to authenticated;


-- ============================================================
-- 202610240013_lock_provider_escrow_settlement.sql
-- ============================================================
-- Stripe settlement is executed by the server and recorded by the signed webhook.
-- Authenticated users may confirm facts, but may not change escrow ownership or money state.

create or replace function public.confirm_handover(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  order_row public.orders%rowtype;
  meetup_row public.meetups%rowtype;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  select * into order_row from public.orders where id = p_order_id;
  if not found or auth.uid() not in (order_row.buyer_id, order_row.seller_id) then raise exception 'Order not found'; end if;
  select * into meetup_row from public.meetups where order_id = p_order_id for update;
  if not found or meetup_row.status <> 'confirmed' then raise exception 'Meetup is not confirmed'; end if;
  if auth.uid() = order_row.buyer_id then
    update public.meetups set buyer_handover_confirmed=true, updated_at=now() where order_id=p_order_id;
  elsif auth.uid() = order_row.seller_id then
    update public.meetups set seller_handover_confirmed=true, updated_at=now() where order_id=p_order_id;
  end if;
end;
$$;

create or replace function public.request_meetup_cancellation(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  order_row public.orders%rowtype;
begin
  if not public.is_verified_student() then raise exception 'Verify your university email first'; end if;
  select * into order_row from public.orders where id=p_order_id;
  if not found or auth.uid() not in (order_row.buyer_id, order_row.seller_id) then raise exception 'Order not found'; end if;
  if auth.uid()=order_row.buyer_id then
    update public.meetups set cancel_requested_by_buyer=true, updated_at=now() where order_id=p_order_id;
  else
    update public.meetups set cancel_requested_by_seller=true, updated_at=now() where order_id=p_order_id;
  end if;
end;
$$;

-- The sandbox wallet RPC is not part of real Stripe payment flows.
revoke execute on function public.wallet_test_top_up(bigint) from public, anon, authenticated;

revoke execute on function public.confirm_handover(uuid) from public, anon;
grant execute on function public.confirm_handover(uuid) to authenticated;
revoke execute on function public.request_meetup_cancellation(uuid) from public, anon;
grant execute on function public.request_meetup_cancellation(uuid) to authenticated;


-- ============================================================
-- 202610240014_migration_hardening.sql
-- ============================================================
-- Corrective migration for clean-install grants and repeat-safe setup.

-- Policies added by 012 are made repeatable for database repair/replay workflows.
drop policy if exists "Users create own listing reports" on public.listing_reports;
create policy "Users create own listing reports" on public.listing_reports for insert to authenticated
  with check (reporter_id = auth.uid() and public.is_verified_student());

drop policy if exists "Reporter and admin read listing reports" on public.listing_reports;
create policy "Reporter and admin read listing reports" on public.listing_reports for select to authenticated
  using (reporter_id = auth.uid() or public.is_campuscart_admin());

drop policy if exists "Block owner manages blocks" on public.user_blocks;
create policy "Block owner manages blocks" on public.user_blocks for all to authenticated
  using (blocker_id = auth.uid()) with check (blocker_id = auth.uid());

-- Lock down profile role updates independently of policy state.
revoke all on public.profiles from authenticated;
grant select (id,email,full_name,campus,role,suspended_at,created_at,updated_at) on public.profiles to authenticated;
grant update (full_name,campus,suspended_at) on public.profiles to authenticated;
revoke update (role,suspended_at) on public.profiles from authenticated;

-- Payment state mutation is service-role-only. Participant actions remain authenticated.
revoke all on function public.apply_payment_event(text,text,jsonb,uuid,text,text) from public, anon, authenticated;
grant execute on function public.apply_payment_event(text,text,jsonb,uuid,text,text) to service_role;

revoke all on function public.wallet_test_top_up(bigint) from public, anon, authenticated;

revoke execute on function public.confirm_handover(uuid), public.request_meetup_cancellation(uuid) from public, anon;
grant execute on function public.confirm_handover(uuid), public.request_meetup_cancellation(uuid) to authenticated;

revoke all on function public.resolve_escrow_dispute(uuid,text,text) from public, anon;
grant execute on function public.resolve_escrow_dispute(uuid,text,text) to authenticated;

-- ============================================================
-- 202610240015_exact_university_email_allowlist.sql
-- ============================================================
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

-- Ensure realtime remains configured without duplicate publication entries.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages') then
      execute 'alter publication supabase_realtime add table public.messages';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'offers') then
      execute 'alter publication supabase_realtime add table public.offers';
    end if;
  end if;
end;
$$;

-- ============================================================
-- 202610270001_real_payment_settlement.sql
-- ============================================================
alter table public.escrows
  add column if not exists checkout_session_id text,
  add column if not exists checkout_url text;

alter table public.escrows drop constraint if exists escrows_status_check;
alter table public.escrows
  add constraint escrows_status_check
  check (status in ('pending','held','released','refunded','disputed','cancelled'));

alter table public.escrow_ledger drop constraint if exists escrow_ledger_status_check;
alter table public.escrow_ledger
  add constraint escrow_ledger_status_check
  check (status in ('pending','held','released','refunded','disputed','cancelled'));

alter table public.orders drop constraint if exists orders_payment_status_check;
alter table public.orders
  add constraint orders_payment_status_check
  check (payment_status in ('pending_manual','paid_in_person','escrow_held','released','refunded','disputed','checkout_expired'));

alter table public.disputes drop constraint if exists disputes_status_check;
alter table public.disputes
  add constraint disputes_status_check
  check (status in ('open','processing','resolved'));

create or replace function public.is_verified_student()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from auth.users u
    join public.profiles p on p.id = u.id
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
      and p.suspended_at is null
      and exists (
        select 1 from public.university_email_domains d
        where d.domain = lower(split_part(u.email, '@', 2))
      )
  );
$$;

create or replace function public.save_escrow_checkout(
  p_order_id uuid,
  p_session_id text,
  p_checkout_url text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_verified_student() then
    raise exception 'Verify your university email before paying';
  end if;
  if p_session_id is null or p_checkout_url is null
    or p_session_id !~ '^cs_[A-Za-z0-9_]+$'
    or p_checkout_url !~ '^https://checkout[.]stripe[.]com/' then
    raise exception 'Invalid Stripe Checkout session';
  end if;
  update public.escrows e
  set checkout_session_id = p_session_id,
      checkout_url = p_checkout_url,
      updated_at = now()
  from public.orders o
  where e.order_id = p_order_id
    and o.id = e.order_id
    and auth.uid() in (o.buyer_id, o.seller_id)
    and e.provider = 'stripe'
    and e.status = 'pending'
    and o.payment_status = 'pending_manual';
  if not found then
    raise exception 'Pending Stripe escrow not found';
  end if;
end;
$$;

revoke all on function public.save_escrow_checkout(uuid,text,text) from public, anon;
grant execute on function public.save_escrow_checkout(uuid,text,text) to authenticated;

create or replace function public.confirm_handover(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  order_row public.orders%rowtype;
  meetup_row public.meetups%rowtype;
  escrow_row public.escrows%rowtype;
begin
  if not public.is_verified_student() then
    raise exception 'Verify your university email first';
  end if;
  select * into order_row from public.orders where id = p_order_id;
  if not found or auth.uid() not in (order_row.buyer_id, order_row.seller_id) then
    raise exception 'Order not found';
  end if;
  select * into meetup_row from public.meetups where order_id = p_order_id for update;
  if not found then
    raise exception 'Meetup not found';
  end if;
  select * into escrow_row from public.escrows where order_id = p_order_id for update;
  if not found or meetup_row.status <> 'confirmed' or escrow_row.status <> 'held' then
    raise exception 'A confirmed meetup and held Stripe payment are required';
  end if;
  if auth.uid() = order_row.buyer_id then
    update public.meetups set buyer_handover_confirmed = true, updated_at = now()
    where order_id = p_order_id;
  else
    update public.meetups set seller_handover_confirmed = true, updated_at = now()
    where order_id = p_order_id;
  end if;
end;
$$;

create or replace function public.request_meetup_cancellation(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  order_row public.orders%rowtype;
  meetup_row public.meetups%rowtype;
  escrow_row public.escrows%rowtype;
begin
  if not public.is_verified_student() then
    raise exception 'Verify your university email first';
  end if;
  select * into order_row from public.orders where id = p_order_id;
  if not found or auth.uid() not in (order_row.buyer_id, order_row.seller_id) then
    raise exception 'Order not found';
  end if;
  select * into meetup_row from public.meetups where order_id = p_order_id for update;
  if not found then
    raise exception 'Meetup not found';
  end if;
  select * into escrow_row from public.escrows where order_id = p_order_id for update;
  if not found or escrow_row.status <> 'held' or meetup_row.status not in ('proposed','confirmed') then
    raise exception 'This meetup cannot be cancelled';
  end if;
  if auth.uid() = order_row.buyer_id then
    update public.meetups set cancel_requested_by_buyer = true, updated_at = now()
    where order_id = p_order_id;
  else
    update public.meetups set cancel_requested_by_seller = true, updated_at = now()
    where order_id = p_order_id;
  end if;
end;
$$;

create or replace function public.resolve_escrow_dispute(
  p_order_id uuid,
  p_resolution text,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  dispute_row public.disputes%rowtype;
  escrow_row public.escrows%rowtype;
begin
  if not public.is_campuscart_admin() then
    raise exception 'Admin access required';
  end if;
  if p_resolution is null or p_resolution not in ('refund_buyer','release_to_seller')
    or p_note is null
    or char_length(trim(p_note)) not between 3 and 1000 then
    raise exception 'Choose a valid resolution and provide a note';
  end if;
  select * into dispute_row
  from public.disputes
  where order_id = p_order_id and status in ('open','processing')
  for update;
  if not found then
    raise exception 'Open escrow dispute not found';
  end if;
  select * into escrow_row from public.escrows where order_id = p_order_id for update;
  if not found or escrow_row.status <> 'disputed' or escrow_row.provider <> 'stripe'
    or escrow_row.provider_payment_id is null then
    raise exception 'Disputed Stripe payment not found';
  end if;
  if dispute_row.status = 'processing' and dispute_row.resolution <> p_resolution then
    raise exception 'A different Stripe resolution is already processing';
  end if;
  update public.disputes
  set status = 'processing',
      resolution = p_resolution,
      resolved_by = auth.uid(),
      resolution_note = trim(p_note)
  where id = dispute_row.id;
end;
$$;

create or replace function public.apply_payment_event(
  p_event_id text,
  p_event_type text,
  p_payload jsonb,
  p_order_id uuid default null,
  p_payment_intent_id text default null,
  p_state text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  escrow_row public.escrows%rowtype;
  order_row public.orders%rowtype;
  meetup_row public.meetups%rowtype;
  dispute_row public.disputes%rowtype;
  target_status text;
begin
  if session_user <> 'service_role'
    and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_event_id is null or p_event_id = ''
    or p_event_type is null or p_event_type = ''
    or p_state not in ('held','released','refunded','checkout_expired')
       and p_state is not null then
    raise exception 'Invalid Stripe payment event';
  end if;

  insert into public.payment_events(provider_event_id, provider, event_type, payload)
  values (p_event_id, 'stripe', p_event_type, coalesce(p_payload, '{}'::jsonb))
  on conflict (provider_event_id) do nothing;
  if not found then
    return false;
  end if;

  if p_order_id is null then
    return true;
  end if;
  select * into order_row from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Stripe event references an unknown order';
  end if;
  select * into escrow_row from public.escrows where order_id = p_order_id for update;
  if not found then
    raise exception 'Stripe event references an unknown escrow';
  end if;
  if p_payment_intent_id is not null then
    update public.escrows set provider_payment_id = p_payment_intent_id, provider = 'stripe'
    where id = escrow_row.id;
    escrow_row.provider_payment_id := p_payment_intent_id;
  end if;

  if p_state = 'held' then
    if escrow_row.status = 'pending' then
      update public.escrows set status = 'held', checkout_url = null, updated_at = now()
      where id = escrow_row.id;
      update public.orders set payment_status = 'escrow_held' where id = p_order_id;
      insert into public.escrow_ledger(escrow_id, status, note)
      values (escrow_row.id, 'held', 'Stripe payment authorization confirmed');
    end if;
  elsif p_state = 'checkout_expired' then
    if escrow_row.status = 'pending' and order_row.payment_status = 'pending_manual' then
      update public.escrows set status = 'cancelled', checkout_url = null, updated_at = now()
      where id = escrow_row.id;
      update public.orders set status = 'cancelled', payment_status = 'checkout_expired'
      where id = p_order_id;
      update public.meetups set status = 'cancelled', updated_at = now()
      where order_id = p_order_id and status in ('proposed','confirmed');
      update public.listings set status = 'available'
      where id = order_row.listing_id and status = 'reserved';
      insert into public.escrow_ledger(escrow_id, status, note)
      values (escrow_row.id, 'cancelled', 'Stripe Checkout expired before authorization');
    end if;
  elsif p_state in ('released','refunded') then
    target_status := p_state;
    if escrow_row.status = target_status then
      return true;
    end if;
    if p_state = 'refunded' and escrow_row.status = 'cancelled'
      and order_row.payment_status = 'checkout_expired' then
      return true;
    end if;
    if p_state = 'refunded' and escrow_row.status = 'pending'
      and order_row.payment_status = 'pending_manual' then
      update public.escrows set status = 'cancelled', checkout_url = null, updated_at = now()
      where id = escrow_row.id;
      update public.orders set status = 'cancelled', payment_status = 'checkout_expired'
      where id = p_order_id;
      update public.meetups set status = 'cancelled', updated_at = now()
      where order_id = p_order_id and status in ('proposed','confirmed');
      update public.listings set status = 'available'
      where id = order_row.listing_id and status = 'reserved';
      insert into public.escrow_ledger(escrow_id, status, note)
      values (escrow_row.id, 'cancelled', 'Stripe authorization cancelled before payment capture');
      return true;
    end if;
    if escrow_row.status not in ('held','disputed') then
      raise exception 'Stripe event cannot settle escrow in state %', escrow_row.status;
    end if;
    if escrow_row.status = 'disputed' then
      select * into dispute_row from public.disputes
      where order_id = p_order_id and status = 'processing'
      for update;
      if not found or dispute_row.resolution is distinct from
        case when p_state = 'released' then 'release_to_seller' else 'refund_buyer' end then
        raise exception 'Stripe settlement does not match the pending dispute decision';
      end if;
    elsif p_state = 'refunded' then
      select * into meetup_row from public.meetups where order_id = p_order_id for update;
      if not found or not (meetup_row.cancel_requested_by_buyer and meetup_row.cancel_requested_by_seller) then
        raise exception 'Both participants must request cancellation before refund';
      end if;
    elsif p_state = 'released' then
      select * into meetup_row from public.meetups where order_id = p_order_id for update;
      if not found or not (meetup_row.buyer_handover_confirmed and meetup_row.seller_handover_confirmed) then
        raise exception 'Both participants must confirm handover before capture';
      end if;
    end if;

    update public.escrows set status = target_status, checkout_url = null, updated_at = now()
    where id = escrow_row.id;
    insert into public.escrow_ledger(escrow_id, status, note)
    values (
      escrow_row.id,
      target_status,
      case when target_status = 'released' then 'Stripe payment captured after settlement approval'
      else 'Stripe refund confirmed' end
    );
    if target_status = 'released' then
      update public.orders set status = 'completed', payment_status = 'released' where id = p_order_id;
      update public.meetups set status = 'completed', updated_at = now() where order_id = p_order_id;
      update public.listings set status = 'sold' where id = order_row.listing_id and status = 'reserved';
    else
      update public.orders set status = 'cancelled', payment_status = 'refunded' where id = p_order_id;
      update public.meetups set status = 'cancelled', updated_at = now() where order_id = p_order_id;
      update public.listings set status = 'available' where id = order_row.listing_id and status = 'reserved';
    end if;
    update public.disputes
    set status = 'resolved', resolved_at = now()
    where order_id = p_order_id and status = 'processing';
  end if;
  return true;
end;
$$;

revoke all on function public.apply_payment_event(text,text,jsonb,uuid,text,text) from public, anon, authenticated;
grant execute on function public.apply_payment_event(text,text,jsonb,uuid,text,text) to service_role;

revoke all on function public.confirm_handover(uuid), public.request_meetup_cancellation(uuid),
  public.resolve_escrow_dispute(uuid,text,text) from public, anon;
grant execute on function public.confirm_handover(uuid), public.request_meetup_cancellation(uuid),
  public.resolve_escrow_dispute(uuid,text,text) to authenticated;

-- ============================================================
-- 202612110001_bulk_listing_management.sql
-- ============================================================

-- Week 12 lab: seller bulk listing management.
--
-- Direct UPDATE/DELETE on public.listings is revoked from authenticated users,
-- so these security-definer helpers enforce ownership and repeatability.
-- Apply with: supabase db push (or paste into the Supabase SQL editor).

create or replace function public.bulk_archive_listings(p_listing_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  affected integer;
begin
  if not public.is_verified_student() then
    raise exception 'Verify your university email first';
  end if;
  if p_listing_ids is null or cardinality(p_listing_ids) = 0 then
    raise exception 'Select at least one listing';
  end if;
  if cardinality(p_listing_ids) > 100 then
    raise exception 'Select at most 100 listings at once';
  end if;

  update public.listings
     set status = 'removed'
   where id = any(p_listing_ids)
     and seller_id = auth.uid()
     and status = 'available';

  get diagnostics affected = row_count;
  return affected;
end;
$$;

create or replace function public.bulk_delete_listings(p_listing_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  affected integer;
begin
  if not public.is_verified_student() then
    raise exception 'Verify your university email first';
  end if;
  if p_listing_ids is null or cardinality(p_listing_ids) = 0 then
    raise exception 'Select at least one listing';
  end if;
  if cardinality(p_listing_ids) > 100 then
    raise exception 'Select at most 100 listings at once';
  end if;

  -- Orders reference listings with ON DELETE RESTRICT, so skip listings that
  -- already have an order instead of failing the whole batch.
  delete from public.listings l
   where l.id = any(p_listing_ids)
     and l.seller_id = auth.uid()
     and l.status = 'available'
     and not exists (select 1 from public.orders o where o.listing_id = l.id);

  get diagnostics affected = row_count;
  return affected;
end;
$$;

revoke all on function public.bulk_archive_listings(uuid[]) from public, anon, authenticated;
revoke all on function public.bulk_delete_listings(uuid[]) from public, anon, authenticated;
grant execute on function public.bulk_archive_listings(uuid[]) to authenticated;
grant execute on function public.bulk_delete_listings(uuid[]) to authenticated;
