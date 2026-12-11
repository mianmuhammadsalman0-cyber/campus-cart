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
