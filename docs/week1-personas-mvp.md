# Week 1 - Personas and MVP

## Personas

### Maya, student buyer
- Wants to buy affordable textbooks and electronics from nearby students.
- Needs university-only access, trustworthy listings, chat, offers, and safe campus meetups.

### Jordan, student seller
- Wants to sell unused campus items quickly without shipping.
- Needs photo listings, offer negotiation, escrow protection, meetup scheduling, and handover confirmation.

### Alex, campus moderator
- Needs verified-user reports, listing removal, account suspension, and dispute resolution tools.

## User Stories

- As a verified student, I can sign up with an approved university email and confirm my identity by email.
- As a student, I can create, edit, and remove listings with photos, campus building, category, and condition.
- As a buyer, I can search by text, building, category, condition, and price.
- As a buyer and seller, I can chat and negotiate offers in real time.
- As a buyer, I can pay a held Stripe escrow deposit and receive a refund when the transaction is cancelled or resolved accordingly.
- As buyer and seller, we can choose and confirm a public campus meetup slot.
- As an administrator, I can remove listings, suspend users, review reports, and resolve disputes.

## MVP Scope

### Included
Verified student accounts, listings and search, Storage images, realtime chat/offers, Stripe-held escrow, public campus meetups, reports/blocks, admin dispute tools, PWA shell, and Supabase RLS/RPC authorization.

### Deferred or excluded
Shipping, ratings/reviews, native push notifications, in-app recommendation personalization beyond category suggestions, delivery integration, and cross-campus discovery outside the verified campus context.

## MVP Success Criteria

A verified student can list an item, another verified student can find it by building/category, negotiate an offer, pay a Stripe test escrow deposit, arrange a campus meetup, confirm handover, and settle the transaction without leaving the app. Administrators can review reports and disputes.
