import Link from "next/link";
import { SiteHeader } from "@/components/site-header";

export const metadata = {
  title: "Labs — CampusCart",
  description: "Every Week 1–12 lab feature implemented in CampusCart, with links to try each one.",
};

type Lab = {
  week: string;
  title: string;
  summary: string;
  details: string[];
  links: { label: string; href: string }[];
};

const labs: Lab[] = [
  {
    week: "Weeks 1–2",
    title: "Foundation & forked workflow",
    summary:
      "Repository hygiene, environment validation, and a repeatable local setup. The doctor script checks every required environment variable before you run the app.",
    details: [
      "Node/Next.js project scaffold with TypeScript strict mode.",
      "scripts/doctor.mjs validates Supabase + Stripe configuration.",
      "Environment template documented in README and TESTING.md.",
    ],
    links: [{ label: "Read setup docs", href: "/onboarding" }],
  },
  {
    week: "Week 3",
    title: "Secure authentication",
    summary:
      "University-email signup, email verification, password reset, and a role-aware session. Auth lives in server actions with rate limiting on the sensitive paths.",
    details: [
      "Domain allowlist enforced at signup and profile edit.",
      "Password recovery flow with expiring links.",
      "Login, signup, and password reset are rate limited.",
    ],
    links: [
      { label: "Sign up", href: "/signup" },
      { label: "Log in", href: "/login" },
      { label: "Forgot password", href: "/forgot-password" },
    ],
  },
  {
    week: "Week 4",
    title: "CRUD listings",
    summary:
      "Verified students create, edit, and delete their own listings through security-definer RPCs. Photos upload to a locked-down Supabase Storage bucket.",
    details: [
      "Create and edit listings with up to four photos.",
      "Owner-only edits enforced by RPC + RLS.",
      "Search and category filters on the home page.",
    ],
    links: [
      { label: "Browse listings", href: "/#browse" },
      { label: "Post an item", href: "/products/new" },
    ],
  },
  {
    week: "Week 5",
    title: "Search, filters & realtime",
    summary:
      "Full-text search across title, description, and campus, plus realtime updates so new listings and messages appear without a refresh.",
    details: [
      "Postgres tsvector search index.",
      "Realtime subscriptions on the dashboard.",
      "Category and price filters.",
    ],
    links: [{ label: "Search the market", href: "/#browse" }],
  },
  {
    week: "Week 6",
    title: "Messaging & offers",
    summary:
      "Threaded conversations between buyer and seller with counter-offers, offer history, and expiry. Stale offers are cleaned up by a cron job.",
    details: [
      "Conversation threads with realtime replies.",
      "Counter-offer negotiation with an immutable history.",
      "Hourly cron expires offers older than seven days.",
    ],
    links: [{ label: "My messages", href: "/dashboard#messages" }],
  },
  {
    week: "Week 7",
    title: "Safe meetups",
    summary:
      "Official campus meetup slots, proximity sorting, and a schematic campus map help students pick the safest nearby handover point.",
    details: [
      "Schematic campus map with numbered meetup pins.",
      "Proximity sort by campus and building.",
      "Both parties confirm before handover.",
    ],
    links: [{ label: "Plan a meetup", href: "/dashboard" }],
  },
  {
    week: "Week 8",
    title: "Escrow & Stripe payments",
    summary:
      "Manual-capture Stripe payments hold funds in escrow until handover is confirmed, then capture or refund automatically with idempotent recovery.",
    details: [
      "Stripe Checkout with manual capture.",
      "Webhook reconciliation with timeouts and retries.",
      "Sandbox wallet fallback for demos.",
    ],
    links: [{ label: "My wallet & orders", href: "/dashboard" }],
  },
  {
    week: "Week 9",
    title: "Trust, safety & moderation",
    summary:
      "Listing reports, user blocking, suspensions, and an admin dispute console. Every admin route is guarded by a single layout-level role check.",
    details: [
      "Report listings and block sellers.",
      "Admin dispute resolution console.",
      "Central /admin layout guard with a 403 page.",
    ],
    links: [
      { label: "Dispute console (admin)", href: "/admin/disputes" },
      { label: "Access check", href: "/forbidden" },
    ],
  },
  {
    week: "Week 10",
    title: "AI listing assistant",
    summary:
      "A deterministic, offline-friendly assistant drafts titles, descriptions, and prices from comparable campus listings — no external AI key required.",
    details: [
      "Price suggestion from live comparable listings and a median.",
      "Condition-aware price bands.",
      "Auto-generated title, description, and tags.",
    ],
    links: [{ label: "Try the assistant", href: "/products/new" }],
  },
  {
    week: "Week 11",
    title: "Admin analytics console",
    summary:
      "A dependency-free analytics dashboard with hand-built SVG charts for orders, listings, students, category mix, and offer pipeline.",
    details: [
      "Line, bar, donut, and breakdown SVG charts.",
      "Week-over-week deltas and escrow/KPI cards.",
      "Falls back to the request-scoped client when no service role is set.",
    ],
    links: [{ label: "Open analytics (admin)", href: "/admin/analytics" }],
  },
  {
    week: "Week 12",
    title: "Bulk operations, health & cron",
    summary:
      "Batch archive/delete, a health endpoint, security headers, and scheduled reconciliation jobs round out the production-readiness work.",
    details: [
      "Bulk archive/delete with ownership-safe DB functions.",
      "GET /api/health readiness probe.",
      "Vercel cron jobs for offers and overdue escrows.",
      "Security headers on every response.",
    ],
    links: [
      { label: "Batch manage (dashboard)", href: "/dashboard#my-listings" },
      { label: "Health endpoint", href: "/api/health" },
    ],
  },
];

export default function LabsPage() {
  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <span className="eyebrow">CAMPUSCART · LABS</span>
        <h1 className="page-title">Every lab, wired into the app.</h1>
        <p className="muted">
          This page maps each Week 1–12 lab to a feature you can actually open in CampusCart. Sign in with a
          verified university email to unlock student features; admin features require an admin role.
        </p>

        <div className="labs-grid">
          {labs.map((lab) => (
            <article className="lab-card" key={lab.week}>
              <span className="lab-tag">{lab.week}</span>
              <h2>{lab.title}</h2>
              <p>{lab.summary}</p>
              <ul>
                {lab.details.map((detail) => (
                  <li key={detail}>{detail}</li>
                ))}
              </ul>
              <div className="lab-links">
                {lab.links.map((link) => (
                  <Link key={link.href + link.label} href={link.href}>{link.label} →</Link>
                ))}
              </div>
            </article>
          ))}
        </div>
      </main>
    </>
  );
}
