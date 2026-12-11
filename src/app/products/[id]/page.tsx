import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { ListingActions } from "@/components/listing-actions";
import { formatPrice, type Listing, withPublicImages } from "@/lib/marketplace";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <><SiteHeader /><main className="content-page"><h1 className="page-title">Connect your campus</h1><p className="muted">Configure Supabase to browse live listings.</p></main></>;
  const { data, error } = await supabase.from("listings").select("id,title,description,price,category,condition,campus_location,image_url,image_paths,created_at,seller_id,status,view_count").eq("id", id).maybeSingle();
  if (error) return <><SiteHeader /><main className="content-page"><p className="inline-error">We couldn’t load this listing. Please try again.</p></main></>;
  if (!data) notFound();
  await supabase.rpc("increment_listing_view", { p_listing_id: id });
  const { data: countedListing } = await supabase.from("listings").select("view_count").eq("id", id).maybeSingle();
  const listing = { ...withPublicImages(supabase, data as Listing), status: data.status, view_count: countedListing?.view_count ?? data.view_count }; 
  const { data: { user } } = await supabase.auth.getUser();
  let seller: { full_name: string | null; campus: string | null } | null = null;
  if (user) {
    const { data: profile } = await supabase.from("profiles").select("full_name,campus").eq("id", listing.seller_id).maybeSingle();
    seller = profile;
  }
  return <><SiteHeader /><main className="content-page">
    <Link className="muted" href="/">← Back to finds</Link>
    <div className="product-detail">
      <div className="detail-image-grid">{(listing.image_urls?.length ? listing.image_urls : listing.image_url ? [listing.image_url] : []).map((url, index) => <div key={url} className="detail-image" role="img" aria-label={`${listing.title}, photo ${index + 1}`} style={{ backgroundImage: `url("${url}")` }} />)}{!listing.image_url && <div className="detail-image">✳</div>}</div>
      <section className="detail-panel">
        <span className="eyebrow">{listing.category} · {listing.condition}</span>
        <h1>{listing.title}</h1>
        <p className="muted">At {listing.campus_location} · Listed {new Date(listing.created_at).toLocaleDateString()} · {listing.view_count ?? 0} views</p>
        <div className="detail-price">{formatPrice(listing.price)}</div>
        <p className="muted">{listing.description}</p>
        <div className="field"><label>Listed by</label><span>{seller?.full_name || "Campus student"} · {seller?.campus || "Campus community"}</span></div>
        {listing.status === "available" ? <ListingActions listingId={listing.id} sellerId={listing.seller_id} isOwner={user?.id === listing.seller_id} price={listing.price} /> : <p className="form-message">This item is no longer available.</p>}
      </section>
    </div>
  </main></>;
}
