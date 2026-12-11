# CampusCart Architecture

## System Context

CampusCart is a Next.js App Router PWA backed by Supabase for identity, PostgreSQL, Storage, and Realtime. Stripe authorizes and settles escrow deposits. Server actions and RPCs execute business rules; PostgreSQL RLS protects direct reads and writes.

```mermaid
flowchart LR
  Student[Verified student] --> Web[Next.js PWA]
  Moderator[Admin] --> Web
  Web --> Auth[Supabase Auth]
  Web --> RPC[Supabase RPC and RLS]
  Web --> Storage[Supabase Storage]
  Web --> Realtime[Supabase Realtime]
  Web --> Stripe[Stripe Checkout and API]
  Stripe --> Webhook[/api/webhooks/stripe]
  Webhook --> Service[Service-role payment RPC]
  Service --> Postgres[(Supabase PostgreSQL)]
  RPC --> Postgres
```

## Level 0 Data Flow Diagram

```mermaid
flowchart LR
  Student -->|Signup, listing, offer, meetup, payment intent| CampusCart[CampusCart System]
  Admin -->|Moderation and dispute decision| CampusCart
  Stripe -->|Signed webhook events| CampusCart
  CampusCart -->|Account, listings, messages, orders, escrow| Supabase[(Supabase)]
  CampusCart -->|Images| Storage[(Listing Storage)]
  CampusCart -->|Checkout and refund/capture commands| Stripe
  CampusCart -->|Realtime updates| Student
```

## Level 1 Data Flow Diagram

```mermaid
flowchart TD
  Student --> AuthP[Authentication and profile process]
  AuthP --> Profiles[(profiles and university domains)]
  Student --> ListingP[Listing and search process]
  ListingP --> Listings[(listings)]
  ListingP --> Images[(Storage objects)]
  Student --> ChatP[Chat and offer process]
  ChatP --> Conversations[(conversations/messages)]
  ChatP --> Offers[(offers/history)]
  Student --> PaymentP[Stripe escrow process]
  PaymentP --> Checkout[Stripe Checkout]
  Checkout --> Webhook[/api/webhooks/stripe]
  Webhook --> PaymentEvent[(payment_events)]
  PaymentEvent --> EscrowRPC[Service-role payment state RPC]
  EscrowRPC --> Orders[(orders/escrows)]
  Student --> MeetupP[Meetup and handover process]
  MeetupP --> Meetups[(meetups/campus slots)]
  Admin --> ModerationP[Moderation process]
  ModerationP --> Reports[(reports/blocks/disputes)]
```

## Server Actions and API Routes

`src/app/actions.ts` contains authenticated App Router server actions for signup, login, listings, profile updates, chat, offers, meetup confirmations, cancellations, Stripe acceptance, reports, blocks, and administration. Mutations call Supabase RPCs so ownership and role checks are enforced in PostgreSQL.

`src/app/api/webhooks/stripe/route.ts` is the only external webhook endpoint in the MVP. It verifies Stripe signatures, records provider event IDs, ignores replayed events, and invokes `public.apply_payment_event` through the service role only. Browser clients never receive or use the service-role key.

## Trust Boundaries

- Public web code and browser Supabase calls are not trusted for money movement.
- Signed-out users may read public listings but not private participant data.
- Authenticated RPCs verify email confirmation, participation, ownership, and admin role.
- Stripe API credentials and the Supabase service-role key exist only in server environment variables.
