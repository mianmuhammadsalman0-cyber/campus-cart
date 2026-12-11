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
    values(listing_row.id,offer_row.buyer_id,offer_row.seller_id,p_offer_id,offer_row.amount,'confirmed','pending_manual',slot_row.building || ' · ' || slot_row.location_name)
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
