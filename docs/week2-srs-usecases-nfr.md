# Week 2 - SRS, Use Cases, and Non-Functional Requirements

## Software Requirements Specification

### Functional Requirements

1. Authenticate only confirmed accounts whose domains are approved in both server configuration and the Supabase allowlist.
2. Persist verified student name and campus profile fields.
3. Create/update/delete listings owned by the verified seller, including Storage images and campus building metadata.
4. Search listings by text, category, condition, building, and price.
5. Open participant-only conversations, send messages, and receive Supabase Realtime updates.
6. Submit, counter, accept, or reject offers. Accepting creates an order, Stripe Checkout session, and meetup.
7. Hold Stripe payment authorization until both participants confirm handover; capture or refund according to outcome.
8. Process Stripe webhooks by verified signature with replay protection.
9. Allow buyer and seller cancellation requests to refund only after both agree.
10. Allow authenticated participants to report elapsed no-shows for admin resolution.
11. Provide report, block, listing removal, and account suspension moderation.
12. Provide installable PWA behavior and offline fallback without caching private marketplace data.

### Data Requirements

Profile, listing, offer, conversation, message, order, escrow, payment event, meetup, dispute, report, block, and wallet data are stored in Supabase Postgres. Storage holds listing images. RLS protects participant and admin data; sensitive operations execute in verified security-definer RPCs.

## Primary Use Cases

### UC-01 Signup and Verification
Student enters university details and email. The server and database enforce a configured `.edu`/approved domain. Supabase sends confirmation email; callback activates the account.

### UC-02 List and Discover
Seller publishes validated listing data/photos. Buyers filter the live listing set by building and category and open a detail page.

### UC-03 Negotiate and Pay
Buyer starts chat, submits an offer, and seller counters/rejects/accepts. Acceptance reserves the listing, creates escrow, schedules a meetup, and redirects to Stripe Checkout.

### UC-04 Meet and Settle
Both participants confirm the meetup. Both confirm physical handover. Stripe captures the held authorization and the seller is credited by the marketplace settlement record.

### UC-05 Moderate
Student reports a listing or blocks another user. Admin reviews reports/disputes, removes listings, suspends users, refunds buyers, or releases funds to sellers.

## Non-Functional Requirements

- **Security:** email verification, RLS, RPC authorization, Stripe signature verification, replay protection, and server-only secrets.
- **Integrity:** atomic PostgreSQL updates and Stripe webhook idempotency.
- **Availability:** offline fallback and cached static PWA resources.
- **Privacy:** private data is not placed in the service worker cache.
- **Performance:** indexed filters, view counters, paged-size bounded queries, and realtime publication for relevant tables.
- **Usability:** responsive Next.js UI, clear payment/meetup states, validation errors, and accessible controls.
- **Portability:** environment-based Supabase, Stripe, app URL, and approved-domain configuration.
- **Auditability:** wallet/escrow ledgers, payment events, dispute histories, and moderation records.
