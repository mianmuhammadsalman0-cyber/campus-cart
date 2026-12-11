import { redirect } from "next/navigation";
import Link from "next/link";
import { AdminListingActions, AdminUserActions, DisputeResolutionActions } from "@/components/dashboard-actions";
import { SiteHeader } from "@/components/site-header";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { firstRelation, formatPrice } from "@/lib/marketplace";

export default async function AdminDisputesPage() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <><SiteHeader /><main className="content-page"><p className="muted">Configure Supabase to use dispute resolution.</p></main></>;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email_confirmed_at) redirect("/login");
  const { data: profile, error: profileError } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profileError) return <><SiteHeader /><main className="content-page"><p className="inline-error" role="alert">{profileError.message}</p></main></>;
  if (profile?.role !== "admin") redirect("/dashboard");

  const [{ data: disputes, error }, { data: listings }, { data: users }, { data: reports }] = await Promise.all([
    supabase.from("disputes")
      .select("id,order_id,reported_by,reason,created_at,orders(price,listing_id,buyer_id,seller_id,listings(title))")
      .in("status", ["open", "processing"]).order("created_at"),
    supabase.from("listings").select("id,title,status,seller_id").neq("status", "removed").order("created_at", { ascending: false }).limit(100),
    supabase.from("profiles").select("id,email,full_name,suspended_at").order("created_at", { ascending: false }).limit(100),
    supabase.from("listing_reports").select("id,listing_id,reporter_id,reason,status,created_at,listings(title)").eq("status", "open").order("created_at"),
  ]);

  return <><SiteHeader /><main className="content-page">
    <span className="eyebrow">CAMPUSCART ADMIN</span><h1 className="page-title">Open disputes.</h1>
    <p className="muted">Resolve no-show reports. Refunds and captures are processed securely by Stripe. <Link href="/admin/analytics">Campus analytics →</Link></p>
    {error && <p className="inline-error" role="alert">{error.message}</p>}
    {!error && !disputes?.length && <div className="empty-state"><h3>No open disputes</h3><p>New no-show reports will appear here after the meetup slot has ended.</p></div>}
    {disputes?.map((dispute) => {
      const order = firstRelation(dispute.orders as {
        price: number; listing_id: string; buyer_id: string; seller_id: string;
        listings: { title: string } | { title: string }[] | null;
      } | {
        price: number; listing_id: string; buyer_id: string; seller_id: string;
        listings: { title: string } | { title: string }[] | null;
      }[] | null);
      const listing = firstRelation(order?.listings ?? null);
      return <article className="dispute-card" key={dispute.id}>
        <div><span className="eyebrow">ORDER {dispute.order_id}</span><h2>{listing?.title ?? "Listing"} · {order ? formatPrice(order.price) : ""}</h2>
          <p>{dispute.reason}</p><small>Reported by {dispute.reported_by} · {new Date(dispute.created_at).toLocaleString()}</small>
        </div>
        <DisputeResolutionActions orderId={dispute.order_id} />
      </article>;
    })}
    <h2 className="page-title" style={{ fontSize: 28 }}>Listing reports</h2>
    {reports?.map((report) => <article className="dispute-card" key={report.id}><div><h2>{firstRelation(report.listings as { title: string } | { title: string }[] | null)?.title ?? "Listing"}</h2><p>{report.reason}</p><small>{new Date(report.created_at).toLocaleString()}</small></div></article>)}
    {!reports?.length && <p className="muted">No open listing reports.</p>}
    <h2 className="page-title" style={{ fontSize: 28 }}>Listings</h2>
    <div className="table-wrap"><table><thead><tr><th>Listing</th><th>Status</th><th>Action</th></tr></thead><tbody>{listings?.map((listing) => <tr key={listing.id}><td>{listing.title}</td><td>{listing.status}</td><td><AdminListingActions listingId={listing.id} /></td></tr>)}</tbody></table></div>
    <h2 className="page-title" style={{ fontSize: 28 }}>Users</h2>
    <div className="table-wrap"><table><thead><tr><th>User</th><th>Email</th><th>Status</th><th>Action</th></tr></thead><tbody>{users?.map((person) => <tr key={person.id}><td>{person.full_name}</td><td>{person.email}</td><td>{person.suspended_at ? "Suspended" : "Active"}</td><td><AdminUserActions userId={person.id} suspended={Boolean(person.suspended_at)} /></td></tr>)}</tbody></table></div>
  </main></>;
}
