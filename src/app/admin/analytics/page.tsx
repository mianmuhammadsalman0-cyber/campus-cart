import Link from "next/link";
import { redirect } from "next/navigation";
import { BarChart, BreakdownChart, DonutChart, LineChart } from "@/components/analytics-charts";
import { SiteHeader } from "@/components/site-header";
import { buildDailySeries, countBy, formatCurrencyFromCents, percentChange, toSeries } from "@/lib/analytics";
import { categories } from "@/lib/marketplace";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";

export const dynamic = "force-dynamic";

type ProfileRow = { id: string; role: string; suspended_at: string | null; created_at: string };
type ListingRow = { id: string; status: string; category: string; price: number; created_at: string };
type OrderRow = { id: string; status: string; payment_status: string; price: number; created_at: string };
type OfferRow = { id: string; status: string; amount: number; created_at: string };
type DisputeRow = { id: string; status: string; created_at: string };
type ReportRow = { id: string; status: string; created_at: string };
type EscrowRow = { id: string; status: string; amount_cents: number; created_at: string };

const DAY_MS = 24 * 60 * 60 * 1_000;
const WINDOW_DAYS = 14;

function StatCard({ label, value, delta, hint }: {
  label: string;
  value: string;
  delta?: number;
  hint?: string;
}) {
  const tone = delta === undefined || delta === 0 ? "flat" : delta > 0 ? "up" : "down";
  return (
    <div className="stat-card">
      <span className="eyebrow">{label}</span>
      <div className="stat-value">{value}</div>
      {delta !== undefined ? (
        <span className={`stat-delta ${tone}`}>
          {delta >= 0 ? "▲" : "▼"} {Math.abs(delta).toFixed(1)}% vs previous week
        </span>
      ) : hint ? (
        <span className="stat-delta flat">{hint}</span>
      ) : null}
    </div>
  );
}

function withinWindow(value: string, from: Date, to: Date) {
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date >= from && date < to;
}

export default async function AdminAnalyticsPage() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return <><SiteHeader /><main className="content-page"><p className="muted">Configure Supabase to view analytics.</p></main></>;
  }
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email_confirmed_at) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") redirect("/forbidden");

  // Admins cannot read every offer under RLS, so use the service role when it
  // is configured; otherwise fall back to the request-scoped client.
  const db = createSupabaseServiceRoleClient() ?? supabase;

  const [profilesResult, listingsResult, ordersResult, offersResult, disputesResult, reportsResult, escrowsResult] = await Promise.all([
    db.from("profiles").select("id,role,suspended_at,created_at").limit(2000),
    db.from("listings").select("id,status,category,price,created_at").limit(2000),
    db.from("orders").select("id,status,payment_status,price,created_at").limit(2000),
    db.from("offers").select("id,status,amount,created_at").limit(2000),
    db.from("disputes").select("id,status,created_at").limit(2000),
    db.from("listing_reports").select("id,status,created_at").limit(2000),
    db.from("escrows").select("id,status,amount_cents,created_at").limit(2000),
  ]);

  const queryError = [profilesResult, listingsResult, ordersResult, offersResult, disputesResult, reportsResult, escrowsResult]
    .find((result) => result.error)?.error;

  const profiles = (profilesResult.data ?? []) as ProfileRow[];
  const listings = (listingsResult.data ?? []) as ListingRow[];
  const orders = (ordersResult.data ?? []) as OrderRow[];
  const offers = (offersResult.data ?? []) as OfferRow[];
  const disputes = (disputesResult.data ?? []) as DisputeRow[];
  const reports = (reportsResult.data ?? []) as ReportRow[];
  const escrows = (escrowsResult.data ?? []) as EscrowRow[];

  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const twoWeeksAgo = new Date(now.getTime() - 14 * DAY_MS);

  const newOrders = orders.filter((order) => withinWindow(order.created_at, weekAgo, now)).length;
  const priorOrders = orders.filter((order) => withinWindow(order.created_at, twoWeeksAgo, weekAgo)).length;
  const newListings = listings.filter((listing) => withinWindow(listing.created_at, weekAgo, now)).length;
  const priorListings = listings.filter((listing) => withinWindow(listing.created_at, twoWeeksAgo, weekAgo)).length;
  const newStudents = profiles.filter((person) => withinWindow(person.created_at, weekAgo, now)).length;
  const priorStudents = profiles.filter((person) => withinWindow(person.created_at, twoWeeksAgo, weekAgo)).length;

  const activeListings = listings.filter((listing) => listing.status === "available").length;
  const completedOrders = orders.filter((order) => order.status === "completed" || order.payment_status === "released");
  const completedRevenueCents = completedOrders.reduce((sum, order) => sum + Math.round(Number(order.price) * 100), 0);
  const heldCents = escrows.filter((escrow) => escrow.status === "held").reduce((sum, escrow) => sum + escrow.amount_cents, 0);
  const openDisputes = disputes.filter((dispute) => dispute.status === "open").length;
  const openReports = reports.filter((report) => report.status === "open").length;
  const suspended = profiles.filter((person) => person.suspended_at).length;
  const acceptedOffers = offers.filter((offer) => offer.status === "accepted").length;
  const offerAcceptance = offers.length ? (acceptedOffers / offers.length) * 100 : 0;

  const orderSeries = buildDailySeries(orders.map((order) => order.created_at), WINDOW_DAYS, now);
  const listingSeries = buildDailySeries(listings.map((listing) => listing.created_at), WINDOW_DAYS, now);
  const studentSeries = buildDailySeries(profiles.map((person) => person.created_at), WINDOW_DAYS, now);

  const orderStatusSeries = toSeries(countBy(orders, (order) => order.status), ["pending", "confirmed", "completed", "cancelled"]);
  const categorySeries = toSeries(countBy(listings, (listing) => listing.category), [...categories]);
  const offerStatusSeries = toSeries(countBy(offers, (offer) => offer.status), ["pending", "countered", "accepted", "rejected", "expired"]);

  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <span className="eyebrow">CAMPUSCART ADMIN</span>
        <h1 className="page-title">Campus analytics.</h1>
        <p className="muted">
          Live counts from Supabase. <Link href="/admin/disputes">Open the dispute console →</Link>
        </p>
        {queryError && <p className="inline-error" role="alert">Some analytics could not load: {queryError.message}</p>}

        <div className="analytics-grid">
          <StatCard label="Students" value={String(profiles.length)} delta={percentChange(newStudents, priorStudents)} />
          <StatCard label="Active listings" value={String(activeListings)} hint={`${newListings} new this week`} />
          <StatCard label="Orders (7 days)" value={String(newOrders)} delta={percentChange(newOrders, priorOrders)} />
          <StatCard label="Escrow held" value={formatCurrencyFromCents(heldCents)} hint={`${escrows.filter((escrow) => escrow.status === "held").length} active escrows`} />
          <StatCard label="Completed value" value={formatCurrencyFromCents(completedRevenueCents)} hint={`${completedOrders.length} completed orders`} />
          <StatCard label="Open disputes" value={String(openDisputes)} hint="Needs admin review" />
          <StatCard label="Open reports" value={String(openReports)} hint="Listing moderation queue" />
          <StatCard label="Offer acceptance" value={`${offerAcceptance.toFixed(0)}%`} hint={`${acceptedOffers} of ${offers.length} offers`} />
        </div>

        <div className="chart-grid">
          <section className="chart-card">
            <h2>Orders created</h2>
            <p className="muted">Last {WINDOW_DAYS} days</p>
            <LineChart data={orderSeries.map((point) => ({ label: point.label, value: point.value }))} ariaLabel="Orders created per day for the last 14 days" />
          </section>
          <section className="chart-card">
            <h2>Order states</h2>
            <p className="muted">All orders on record</p>
            <DonutChart data={orderStatusSeries} ariaLabel="Order status breakdown" />
          </section>
        </div>

        <div className="chart-grid">
          <section className="chart-card">
            <h2>New listings</h2>
            <p className="muted">Created per day · {priorListings} the previous week</p>
            <BarChart data={listingSeries.map((point) => ({ label: point.label, value: point.value }))} ariaLabel="Listings created per day" color="#8b9bb0" />
          </section>
          <section className="chart-card">
            <h2>Category mix</h2>
            <p className="muted">All listings by category</p>
            <BreakdownChart data={categorySeries} ariaLabel="Listings by category" />
          </section>
        </div>

        <div className="chart-grid">
          <section className="chart-card">
            <h2>New students</h2>
            <p className="muted">Sign-ups per day · {suspended} suspended account{suspended === 1 ? "" : "s"}</p>
            <BarChart data={studentSeries.map((point) => ({ label: point.label, value: point.value }))} ariaLabel="Students created per day" color="#c8a26a" />
          </section>
          <section className="chart-card">
            <h2>Offer pipeline</h2>
            <p className="muted">Every offer state</p>
            <DonutChart data={offerStatusSeries} ariaLabel="Offer status breakdown" />
          </section>
        </div>
      </main>
    </>
  );
}
