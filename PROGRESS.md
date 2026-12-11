# CampusCart Completion Progress

- [x] 1. Create missing migration `0010`: listing view count, increment RPC, indexes, and grants.
- [x] 2. Increment and display listing view count on the detail page.
- [x] 3. Add offer and message Realtime subscriptions and publication migration.
- [x] 4. Guard sandbox wallet top-ups with `ALLOW_TEST_TOPUP=true`.
- [x] 5. Verify `.edu` signup persistence and domain verification.
- [x] 6. Install Stripe and add environment configuration.
- [x] 7. Replace the internal test provider with Stripe Checkout escrow deposit and refund flows.
- [x] 8. Create the Stripe webhook route, event replay protection, and service-role-only state RPC.
- [x] 9. Add payment event and escrow provider migrations.
- [x] 10. Lock down payment RPC authorization against direct client escrow state changes.
- [x] 11. Fix meetup RLS and profile role escalation protections.
- [x] 12. Build the role-protected admin dashboard and moderation controls.
- [x] 13. Add listing reports and user blocking tables, policies, and UI.
- [x] 14. Fix listing image replacement and deletion Storage cleanup.
- [x] 15. Generate PWA PNG icons and improve app-shell service-worker caching.
- [x] 16. Add RLS and RPC authorization tests or SQL scripts.
- [x] 17. Create all required weekly-lab documentation.
- [x] 18. Update README setup and operations documentation.
- [x] 19. Run final lint/build and re-audit the completed project.
- [x] 20. Operational readiness: combined migrations, post-setup SQL, complete environment template, doctor, PWA/security checks, and testing guide.

## Week 1–12 lab features

- [x] 21. Added a dependency-free test suite (Vitest + v8 coverage) for async resilience, rate limiting, listing assistant, meetup proximity, and analytics helpers, with `test`, `test:watch`, and `test:coverage` scripts.
- [x] 22. Added a client toast notification system (`ToastProvider`) and wired it into listing, offer, wallet, escrow, delete, and bulk actions.
- [x] 23. Added the deterministic AI-style listing assistant (title/description/condition-aware price) to the create-listing form.
- [x] 24. Added in-memory rate limiting to signup, login, password reset, chat, offers, and the listing assistant.
- [x] 25. Added seller batch archive/delete with the `bulk_archive_listings` / `bulk_delete_listings` migration and `BulkListingManager` UI.
- [x] 26. Added the admin analytics console with hand-built line/bar/donut/breakdown SVG charts and KPI cards.
- [x] 27. Added a central `/admin` layout role guard plus a `/forbidden` page.
- [x] 28. Added the schematic meetup map with proximity sorting to the dashboard.
- [x] 29. Added Stripe API timeouts and webhook apply retries (idempotent on the event id).
- [x] 30. Added `GET /api/health`, cron routes for offer expiry and overdue-escrow flagging, `src/lib/cron.ts`, and `vercel.json` schedules.
- [x] 31. Added production security headers in `next.config.ts`.
- [x] 32. Added the `/labs` feature tour page and linked it in the header.
- [x] 33. Added `.github/workflows/ci.yml` (install, lint, typecheck, test coverage, build).
- [x] 34. Updated README, TESTING, `.env.example`, combined migrations, and this progress file for the new features.

