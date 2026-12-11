# CampusCart End-to-End Testing Guide

Use two real, consented university accounts and Stripe test mode. Do not use production payment credentials.

## 1. Supabase and Stripe setup

1. Apply `supabase/all-migrations.sql` in the Supabase SQL Editor.
2. Replace the placeholders in `supabase/post-setup.sql` and run it.
3. Copy values from Supabase and Stripe into `.env.local`, then run `npm run doctor`.
4. Start Stripe forwarding:

   ```powershell
   stripe listen --forward-to localhost:3000/api/webhooks/stripe
   ```

5. Start CampusCart:

   ```powershell
   npm run dev
   ```

## 2. Create buyer and seller accounts

Create Account A as the seller and Account B as the buyer. Both must use an address in `ALLOWED_EMAIL_DOMAINS` and confirm their email links.

**Expected result:** Neither account can sign in before confirmation. Both profiles receive full name and campus values.

## 3. Create listing images

As the seller, open `Products -> Sell an item`. Add title, description, category, condition, building, price, and one to four valid JPG, PNG, or WebP images.

**Expected result:** The listing appears on the marketplace and its images load from Supabase Storage.

## 4. Search and view count

As buyer, search by title text, category, campus building, and price.

**Expected result:** The matching listing appears. Opening its detail page increments the displayed view count once for that page load.

## 5. Chat

Open the listing as buyer and choose `Message seller`.

**Expected result:** Buyer and seller can exchange messages. Supabase Realtime updates the open thread without reload. A third student cannot read the conversation.

## 6. Offer and acceptance

As buyer, submit a valid offer below or equal to the asking price. As seller, counter or accept it. On acceptance, choose a configured safe meetup slot.

**Expected result:** Offer status/history updates live. The listing is reserved, an order and pending escrow are created, and Stripe Checkout opens. The dashboard shows a payment-required state.

## 7. Stripe deposit

Complete Checkout using:

```text
Card: 4242 4242 4242 4242
Expiry: any future date
CVC: any three digits
Postal code: any valid code
```

**Expected result:** Stripe redirects to the dashboard. The webhook records the event once, attaches the PaymentIntent to escrow, and changes escrow to held.

## 8. Meet and release

Both students confirm the proposed meetup. They meet, and both select `Confirm handover`.

**Expected result:** One handover confirmation does not settle funds. When both confirm, CampusCart captures the Stripe PaymentIntent and marks meetup completed, escrow released, and listing sold.

## 9. Mutual cancellation refund

Start another accepted offer and checkout. Buyer requests cancellation, then seller requests cancellation as the other participant.

**Expected result:** The Stripe-held authorization is refunded only after both requests exist. Escrow is refunded, the order is cancelled, and listing becomes available again.

## 10. No-show dispute and admin resolution

After an elapsed confirmed meetup slot, either participant reports the no-show with a reason. Promote one account using `supabase/post-setup.sql`. Open `/admin/disputes` as that admin.

Test refund resolution first on one dispute, and release resolution on another dispute.

**Expected result:** Non-admins cannot resolve disputes. Refund resolution refunds the buyer; release resolution captures payment to the seller path through the provider. The order, escrow, meetup, and listing states match the decision.

## 11. Report and block

As buyer, open another user's listing, report it with a reason, and block the seller.

**Expected result:** The report appears in the admin listing reports section. The block is stored under the blocking user's identity and does not expose report/block records to other users.

## 12. Authorization SQL tests

These scripts require disposable Supabase identities/data with known UUIDs. Review and replace placeholders before running:

1. Open `supabase/tests/rls_and_rpc_authorization.sql` in the Supabase SQL Editor.
2. Run it in an isolated test project or disposable transaction.
3. Confirm pgTAP reports `3 tests planned`, `3 tests passed`, and no unexpected exception text outside the expected throws.

Tests cover:

- Non-admin cannot resolve an escrow dispute.
- Non-participant cannot send a message.
- Regular authenticated users cannot apply service-role payment state.

## 13. Unit tests and coverage

Run the deterministic library tests before pushing:

```powershell
npm run test
npm run test:coverage
```

The Vitest suite covers the resilience helpers (`async.ts`), rate limiter, listing assistant, meetup proximity sort, and analytics helpers. Coverage thresholds are enforced in `vitest.config.mts`; a drop below them fails the command. `npm run lint`, `npm run typecheck`, and `npm run build` should also pass. CI runs all of these in `.github/workflows/ci.yml`.

## 14. Listing assistant

As a verified seller, open `Products -> Sell an item`. Add a few keywords (for example `TI-84 calculator, charger included`), leave the title and price blank, and choose `Suggest details`.

**Expected result:** The form fills in a title, description, and a condition-aware price band based on comparable live listings (or a category baseline when none exist). Suggested tags appear below the button. This is heuristic and makes no external AI calls, so it works offline.

## 15. Admin analytics

Promote a check account to admin, then open `/admin/analytics` (also linked from the dashboard and `/admin/disputes`).

**Expected result:** KPI cards show student count, active listings, weekly orders, escrow held, completed value, open disputes/reports, and offer acceptance. Line, bar, donut, and breakdown charts render with live data. A non-admin is redirected to `/forbidden` by the `/admin` layout.

## 16. Batch listing management

As a seller with several `available` listings, open the dashboard section `Batch manage listings`, tick some rows, then use `Archive selected` and `Delete selected`.

**Expected result:** Archive hides the selected listings from the market; delete removes them (and their uploaded photos when possible) and skips any listing that already has an order. Both actions require migration `202612110001_bulk_listing_management.sql`. Counts are reported in a toast.

## 17. Health and cron endpoints

```powershell
curl http://localhost:3000/api/health
curl -H "Authorization: Bearer YOUR_CRON_SECRET" http://localhost:3000/api/cron/expire-offers
curl -H "Authorization: Bearer YOUR_CRON_SECRET" http://localhost:3000/api/cron/flag-overdue-transactions
```

**Expected result:** Health returns `200` with `status: "ok"` when Supabase is configured (or `503`/`degraded` with details otherwise) and never leaks secrets. Cron endpoints return `401` without the secret when `CRON_SECRET` is set, and a JSON summary of expired offers or flagged escrows when authorized.

## 18. Labs feature tour

Open `/labs` (also in the header navigation).

**Expected result:** Every Week 1–12 lab is listed with a short description and links to the live feature that implements it.
