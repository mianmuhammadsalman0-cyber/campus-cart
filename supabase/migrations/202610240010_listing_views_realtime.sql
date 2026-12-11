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
