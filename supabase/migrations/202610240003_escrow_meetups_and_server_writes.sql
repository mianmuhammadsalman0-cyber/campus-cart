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
      'confirmed', 'escrow_held', slot_row.building || ' · ' || slot_row.location_name)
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
