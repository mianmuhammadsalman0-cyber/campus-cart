begin;
create extension if not exists pgtap;

select plan(4);

select ok(
  (select count(*) = 18 and bool_and(relrowsecurity)
   from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind = 'r'
     and c.relname = any(array[
       'university_email_domains','profiles','listings','conversations','messages',
       'offers','orders','campus_meetup_slots','offer_history','wallets',
       'wallet_ledger','escrows','escrow_ledger','meetups','disputes',
       'payment_events','listing_reports','user_blocks'
     ])),
  'RLS is enabled on all application tables, including meetups'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.apply_payment_event(text,text,jsonb,uuid,text,text)',
    'EXECUTE'
  ),
  'Anonymous clients cannot apply Stripe payment events'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.apply_payment_event(text,text,jsonb,uuid,text,text)',
    'EXECUTE'
  ),
  'Authenticated clients cannot apply Stripe payment events'
);

select ok(
  has_function_privilege(
    'service_role',
    'public.apply_payment_event(text,text,jsonb,uuid,text,text)',
    'EXECUTE'
  ),
  'The Stripe webhook service role can apply verified payment events'
);

select * from finish();
rollback;
