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
