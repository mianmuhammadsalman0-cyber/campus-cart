# CampusCart

CampusCart is a verified university-student marketplace built with Next.js App Router, TypeScript, Tailwind CSS, and Supabase. It uses real Supabase accounts and data; migrations do not seed demo listings or fake users.

## Features

- Exact university-domain allowlist checked in the signup UI/server action and by a database trigger. New accounts must verify their email.
- Create, edit, and delete owned listings with up to four JPG, PNG, or WebP photos. Uploads are authenticated server actions and are stored in the `listing-images` bucket.
- Full-text search, campus-building and category filters, condition and price filters, and price/newest sorting.
- One conversation per buyer and listing, participant-only message reads under RLS, and Supabase Realtime message delivery.
- Offers, counters, accept/reject, and append-only offer status history.
- Admin-configured, safe campus meetup time slots. The accepting student proposes a slot and the other student confirms it.
- Stripe Checkout authorizes real card payments without capturing them; signed webhooks update held, released, expired, and refunded escrow status. The optional legacy test wallet is sandbox-only and disabled by default.
- Both students confirm handover before capture. Mutual cancellation releases the uncaptured authorization; either student can report an elapsed no-show for admin review.
- Basic admin dispute review and a PWA manifest/service worker with an offline status page. Marketplace and account data are never cached for offline use.
- A deterministic, offline-friendly listing assistant that drafts a title, description, and condition-aware price from comparable live listings — no external AI key required.
- An admin analytics console with dependency-free SVG charts for orders, listings, sign-ups, category mix, and the offer pipeline, plus week-over-week deltas.
- Batch archive/delete for a seller's own listings, backed by ownership-safe database functions (no direct table writes from the client).
- Resilience and operations: in-memory rate limiting on signup/login/reset/chat/offer/assistant, Stripe call timeouts, signed-webhook apply retries, `GET /api/health`, security headers, toast notifications, and Vercel cron jobs for offer expiry and overdue escrows.
- A `/labs` page that maps every Week 1–12 lab to a feature you can open and try.

> **Payment limitation:** Stripe Checkout runs in test mode for the local demo. The app authorizes/captures or refunds payments on the configured Stripe account; it does not implement Stripe Connect onboarding or automatic payouts to student bank accounts. Do not enable live payments without reviewing marketplace payment, tax, consumer-protection, and payout obligations.

## Requirements

- Node.js 20.9 or newer.
- A Supabase project with Auth, Postgres, Storage, and Realtime.
- A real campus-owned university email domain and safe meetup locations. The app intentionally does not invent either.

## Exact setup

### 1. Create the Supabase project

Create a project in the Supabase dashboard. From **Project Settings → API**, copy the Project URL and public anon/publishable key. Do not use a service-role key in the app.

### 2. Configure this app

From the project directory:

```powershell
npm install
if (-not (Test-Path .env.local)) {
  Copy-Item .env.example .env.local
} else {
  Write-Host ".env.local already exists; keep it and update the required keys manually."
}
```

Set these values in `.env.local`:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_OR_PUBLISHABLE_KEY
ALLOWED_EMAIL_DOMAINS=students.your-university.edu
NEXT_PUBLIC_SITE_URL=http://localhost:3000
NEXT_PUBLIC_APP_URL=http://localhost:3000
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVER_ONLY_SERVICE_ROLE_KEY
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
ALLOW_TEST_TOPUP=false
```

`ALLOWED_EMAIL_DOMAINS` is a comma-separated list of exact domains, without `@`. There is no implicit `.edu` wildcard: include every approved domain explicitly. Keep `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_SECRET_KEY`, and `STRIPE_WEBHOOK_SECRET` server-only; never prefix them with `NEXT_PUBLIC_`.

### 3. Apply the database migrations

Apply every file in `supabase/migrations` once, in filename order. With the Supabase CLI:

```powershell
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

Alternatively, run each migration once in the Supabase SQL Editor, in order. Do not use both methods without reconciling migration history, and do not rerun the initial migration against an already-migrated database.

The database trigger cannot read a Next.js process environment variable. Therefore, mirror the exact `ALLOWED_EMAIL_DOMAINS` values into the database allowlist after applying migrations:

```sql
insert into public.university_email_domains (domain)
values
  ('students.your-university.edu')
on conflict (domain) do nothing;
```

For multiple domains, add one value per row in both locations. Signup is rejected unless the domain is in the app environment **and** the database allowlist. Keep the database list restricted to domains you control.

### 4. Configure Supabase Auth and email verification

In **Authentication → URL Configuration**:

- Set the local Site URL to `http://localhost:3000`.
- Add `http://localhost:3000/auth/callback` to the redirect URL allowlist.
- After deployment, set the production Site URL and add `https://YOUR_APP_HOST/auth/callback`.
- The same callback handles email verification and password recovery; password reset links return to `/reset-password` after the callback verifies the link.

In **Authentication → Providers → Email**, enable email confirmations. Configure a production SMTP provider under **Project Settings → Auth → SMTP Settings** and verify delivery before inviting students. Use `NEXT_PUBLIC_SITE_URL` for the app's public origin in production.

### 5. Verify Storage and Realtime

Migration `202610240001_initial_schema.sql` creates the public `listing-images` bucket with image MIME restrictions. Migration `202610240003_escrow_meetups_and_server_writes.sql` enforces owner-scoped upload, replacement, and removal policies. The app validates a maximum of four images, 1 MB each and 4 MB total, before uploading.

The migrations add `public.messages` and `public.offers` to the `supabase_realtime` publication when that publication exists. In the Supabase dashboard, verify both are enabled. Message subscriptions filter by conversation; offer subscriptions filter to the current user's offer IDs and check participant identity. Realtime delivery still applies each table's RLS policies.

### 6. Add real safe campus meetup slots

No example locations or times are seeded. An authorized project owner should insert only currently approved, public campus locations and actual bookable time slots. Each row represents a single-use slot:

```sql
insert into public.campus_meetup_slots
  (campus, building, location_name, starts_at, ends_at)
values
  ('YOUR CAMPUS', 'YOUR APPROVED BUILDING', 'STAFFED PUBLIC MEETUP AREA',
   '2026-11-02 12:00:00-04', '2026-11-02 12:30:00-04');
```

Use the campus's real timezone/offset and enter new slots as needed. A slot is removed from student choices once booked. The app does not verify that a location is physically safe; campus operators must maintain this list.

### 7. Grant admin access

After the real student has verified their account, promote the intended moderator in the Supabase SQL Editor (replace the value with their university email):

```sql
update public.profiles p
set role = 'admin'
from auth.users u
where p.id = u.id
  and lower(u.email) = lower('moderator@your-university.edu')
  and u.email_confirmed_at is not null;
```

The app does not provide a self-service role change. Admin role is read-only to students and the dispute-resolution RPC checks it again in the database.

### 8. Start the app

```powershell
npm run dev
```

Open `http://localhost:3000`. Signup requires a real email on the configured domain and email confirmation. Do not create fake accounts to test; use real consenting student accounts.

## Stripe test payments

CampusCart can create Stripe manual-capture Checkout deposits. Configure a Stripe test account, then start the webhook forwarder:

```powershell
stripe listen --forward-to localhost:3000/api/webhooks/stripe
```

Copy the webhook signing secret printed by the Stripe CLI into `STRIPE_WEBHOOK_SECRET` and restart the Next.js dev server. When configuring a deployed Stripe endpoint, subscribe it to `checkout.session.completed`, `checkout.session.expired`, `payment_intent.amount_capturable_updated`, `payment_intent.payment_failed`, `payment_intent.canceled`, `payment_intent.succeeded`, `charge.captured`, and `charge.refunded`.

Use Stripe test card `4242 4242 4242 4242`, an arbitrary future expiry/CVC, and any billing postal code. `STRIPE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_APP_URL`, and the public Supabase variables must be configured. Never expose a service-role key to browser code.

Checkout authorizes the deposit without capturing it. Offer acceptance redirects directly to Checkout, and a pending order retains a secure link so a buyer can resume after returning to the dashboard. Both students confirm handover before capture. Mutual cancellation releases the uncaptured authorization (or refunds a captured payment). Admin dispute resolution follows the same Stripe-backed settlement path. Signed Stripe webhook events are replay-protected in `payment_events`; only the webhook updates final order, meetup, listing, and escrow settlement state. Checkout expires after one hour, after which the webhook releases the reservation.

The legacy sandbox wallet is disabled unless the server explicitly sets `ALLOW_TEST_TOPUP=true`. It is never used by the Stripe escrow flow.

## Operations: health, cron jobs, and the feature tour

- `GET /api/health` returns JSON readiness info (`status`, per-dependency `checks`, `latencyMs`). It never exposes secret values, only whether each dependency is configured and reachable.
- `GET /api/cron/expire-offers` expires offers left pending or countered for seven days. Schedule it hourly via `vercel.json`.
- `GET /api/cron/flag-overdue-transactions` cancels abandoned Checkout sessions and flags escrows held longer than seven days without handover, opening a dispute for admin review. Schedule it daily via `vercel.json`.
- Both cron endpoints require `Authorization: Bearer <CRON_SECRET>` (or `x-cron-secret`) when `CRON_SECRET` is set. In development without `CRON_SECRET` they are open.
- Open `/labs` for a guided tour that links every Week 1–12 lab to the feature that implements it.

Apply migration `202612110001_bulk_listing_management.sql` to enable seller batch archive/delete. Without it those buttons return a "function does not exist" error.

## Validation and manual acceptance checklist

Run:

```powershell
npm run lint
npm run typecheck
npm run test
npm run test:coverage
npm run build
```

Then, with the configured Supabase project and real email delivery:

1. Sign up with an allowlisted university address; verify it from the delivered email. Confirm the submitted name and campus are present in `public.profiles`. Confirm a non-allowlisted address is rejected in the UI and by the database trigger.
2. From the login page, request a password reset, follow the delivered link, set a new password, and confirm the new password works. An expired reset link should return a clear error.
3. Create a listing with a title, price, category, building, condition, description, and four valid photos. Confirm five photos and invalid/oversized files are rejected.
4. Edit the listing and replace the photos; delete it and confirm its listing data and images are removed.
5. From a second verified student account, search/filter by text, building, category, and price. Open the listing, start the conversation, and verify messages arrive live in both sessions.
6. Make an offer; counter it from the seller; accept the counter with a configured safe time slot. Confirm the accepting student is redirected to Stripe Checkout and can resume the saved link after returning.
7. Pay using a Stripe test card. Confirm the offer history, reserved listing, escrow `held` state, and proposed meetup are visible only to participants.
8. Have both students confirm the meetup and handover. Verify Stripe captures once and signed webhooks mark escrow `released`, order completed, and listing sold.
9. Repeat with mutual cancellation and confirm the uncaptured Stripe authorization is released and the listing becomes available. For the no-show path, create an elapsed slot, report a no-show, promote a moderator, and resolve separate test disputes as refund and release.
10. Install the PWA and test that offline navigation shows the offline page; confirm no private marketplace/account content is available offline.

Build checks do not apply migrations, send email, configure third-party SMTP, process Stripe events, or prove live Realtime behavior. Complete the manual checklist against your own Supabase project before rollout.

### Environment variables

```dotenv
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
ALLOWED_EMAIL_DOMAINS=
NEXT_PUBLIC_SITE_URL=http://localhost:3000
NEXT_PUBLIC_APP_URL=http://localhost:3000
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
ALLOW_TEST_TOPUP=false
STRIPE_TIMEOUT_MS=15000
CRON_SECRET=
```

### Realtime setup

Apply all migrations before enabling Realtime in the Supabase Dashboard. Confirm the `messages` and `offers` tables are added to the `supabase_realtime` publication and that each table's RLS policies permit participant reads. The migrations perform this publication setup when the publication exists.

### Required migration order

For the simplest setup, paste the complete contents of `supabase/all-migrations.sql` once in the Supabase SQL Editor. Its header lists the migrations in filename order.

For CLI or incremental deployment, apply these files in filename order with `supabase db push` or individually:

```text
202610240001_initial_schema.sql
202610240002_enforce_university_email_changes.sql
202610240003_escrow_meetups_and_server_writes.sql
202610240010_listing_views_realtime.sql
202610240011_stripe_payments.sql
202610240012_moderation.sql
202610240013_lock_provider_escrow_settlement.sql
202610240014_migration_hardening.sql
202610240015_exact_university_email_allowlist.sql
202610270001_real_payment_settlement.sql
202612110001_bulk_listing_management.sql
```

After applying migrations, replace the placeholders in `supabase/post-setup.sql` and run it. Then copy `.env.example` to `.env.local`, fill every required value, and run:

```powershell
npm run doctor
```

See `TESTING.md` for the full two-account demo and expected results.
