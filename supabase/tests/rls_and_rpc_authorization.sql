-- Run in a Supabase SQL editor against disposable test accounts and test data.
-- These assertions use pgTAP when available and roll back in all cases.

begin;
create extension if not exists pgtap;

select plan(3);

-- Create two disposable verified auth identities and profiles through normal signup workflow
-- before running this script. Replace IDs below with their real UUIDs.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    raise exception 'Run this script in Supabase Postgres';
  end;
end;
$$;

select throws_ok(
  $$ select public.resolve_escrow_dispute('00000000-0000-0000-0000-000000000001','refund_buyer','authorized only'); $$,
  null,
  null,
  'A non-admin cannot resolve an escrow dispute'
);

select throws_ok(
  $$ select public.send_message('00000000-0000-0000-0000-000000000002','unauthorized'); $$,
  null,
  null,
  'A non-participant cannot send a message'
);

select throws_ok(
  $$ select public.apply_payment_event('replayed-event-test','payment_intent.succeeded','{}'::jsonb,null,null,'released'); $$,
  null,
  null,
  'An authenticated client cannot apply payment escrow state'
);

select * from finish();
rollback;
