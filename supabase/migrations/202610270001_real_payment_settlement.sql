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
        (case when p_state = 'released' then 'release_to_seller' else 'refund_buyer' end) then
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

revoke all on function public.confirm_handover(uuid) from public, anon;
revoke all on function public.request_meetup_cancellation(uuid) from public, anon;
revoke all on function public.resolve_escrow_dispute(uuid,text,text) from public, anon;
grant execute on function public.confirm_handover(uuid) to authenticated;
grant execute on function public.request_meetup_cancellation(uuid) to authenticated;
grant execute on function public.resolve_escrow_dispute(uuid,text,text) to authenticated;
