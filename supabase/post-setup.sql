-- Run this only after supabase/all-migrations.sql succeeds.

-- 1. Insert the exact university domain approved in ALLOWED_EMAIL_DOMAINS.
-- Replace students.example.edu with the domain controlled by your university (no @).
insert into public.university_email_domains (domain)
values ('students.ptut.edu')
ON CONFLICT (domain) DO NOTHING;

-- 2. Promote the verified account whose Auth email matches this address.
-- Replace admin@example.edu, then run only this statement once.
update public.profiles p
set role = 'admin'
from auth.users u
where p.id = u.id
  and lower(u.email) = lower('admin@example.edu')
  and u.email_confirmed_at is not null;

-- 3. Ensure messages and offers are in Supabase Realtime.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
    ) then
      alter publication supabase_realtime add table public.messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'offers'
    ) then
      alter publication supabase_realtime add table public.offers;
    end if;
  else
    raise notice 'Create the supabase_realtime publication in the Supabase dashboard before rerunning this block.';
  end if;
end;
$$;
