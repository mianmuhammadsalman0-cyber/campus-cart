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
