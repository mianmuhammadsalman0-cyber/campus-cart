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
