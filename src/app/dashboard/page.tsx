import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import {
  BulkListingManager,
  ListingDeleteButton,
  OfferActions,
  OrderEscrowActions,
  ResumeCheckoutButton,
  WalletPanel,
  type MeetupSlotOption,
  type WalletLedgerEntry,
} from "@/components/dashboard-actions";
import { MeetupMap } from "@/components/meetup-map";
import { sortSlotsByProximity } from "@/lib/meetups";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { firstRelation, formatPrice, type Listing, withPublicImages } from "@/lib/marketplace";
import { ProductCard } from "@/components/product-card";
import { DashboardRealtime } from "@/components/dashboard-realtime";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ payment?: string }> }) {
  const { payment } = await searchParams;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <><SiteHeader /><main className="content-page"><h1 className="page-title">Your campus dashboard</h1><p className="muted">Add Supabase settings to access your account activity.</p></main></>;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email_confirmed_at) redirect("/login?next=/dashboard");
  const { data: isVerifiedStudent, error: verificationError } = await supabase.rpc("is_verified_student");
  if (verificationError) return <><SiteHeader /><main className="content-page"><p className="inline-error" role="alert">{verificationError.message}</p></main></>;
  if (!isVerifiedStudent) redirect("/login?error=access");

  const [profileResult, listingResult, offerResult, orderResult, walletResult, walletLedgerResult, slotResult, recentResult] = await Promise.all([
    supabase.from("profiles").select("full_name,campus,role").eq("id", user.id).maybeSingle(),
    supabase.from("listings").select("id,title,price,status,created_at,category").eq("seller_id", user.id).order("created_at", { ascending: false }),
    supabase.from("offers").select("id,listing_id,buyer_id,seller_id,created_by,amount,status,created_at,listings(title,price)").or(`buyer_id.eq.${user.id},seller_id.eq.${user.id}`).order("created_at", { ascending: false }).limit(100),
    supabase.from("orders").select("id,listing_id,buyer_id,seller_id,price,status,payment_status,meetup_location,created_at,listings(title),meetups(order_id,slot_id,buyer_confirmed,seller_confirmed,buyer_handover_confirmed,seller_handover_confirmed,cancel_requested_by_buyer,cancel_requested_by_seller,status,campus_meetup_slots(campus,building,location_name,starts_at,ends_at)),escrows(id,status,amount_cents,checkout_session_id,escrow_ledger(id,status,note,created_at))").or(`buyer_id.eq.${user.id},seller_id.eq.${user.id}`).order("created_at", { ascending: false }),
    supabase.from("wallets").select("balance_cents").eq("user_id", user.id).maybeSingle(),
    supabase.from("wallet_ledger").select("id,amount_cents,entry_type,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(15),
    supabase.rpc("list_available_meetup_slots"),
    supabase.from("listings").select("id,title,description,price,category,condition,campus_location,image_url,image_paths,created_at,seller_id").eq("status", "available").neq("seller_id", user.id).order("created_at", { ascending: false }).limit(4),
  ]);
  const queryError = [profileResult, listingResult, offerResult, orderResult, walletResult, walletLedgerResult, slotResult, recentResult].find((result) => result.error)?.error;
  const profile = profileResult.data;
  const listings = listingResult.data ?? [];
  const offers = offerResult.data ?? [];
  const orders = orderResult.data ?? [];
  const wallet = walletResult.data;
  const walletEntries = (walletLedgerResult.data ?? []) as WalletLedgerEntry[];
  const slots = (slotResult.data ?? []) as MeetupSlotOption[];
  const recentListings = (recentResult.data ?? []).map((listing) => withPublicImages(supabase, listing as Listing));
  const sortedSlots = sortSlotsByProximity(slots, { campus: profile?.campus ?? "" });

  const historyResult = offers.length
    ? await supabase.from("offer_history").select("id,offer_id,previous_status,new_status,amount,created_at")
      .in("offer_id", offers.map((offer) => offer.id)).order("created_at")
    : { data: [], error: null };
  const historyByOffer = new Map<string, typeof historyResult.data>();
  for (const item of historyResult.data ?? []) {
    const events = historyByOffer.get(item.offer_id) ?? [];
    events.push(item);
    historyByOffer.set(item.offer_id, events);
  }

  const categoryCounts = new Map<string, number>();
  listings.forEach((listing) => categoryCounts.set(listing.category, (categoryCounts.get(listing.category) ?? 0) + 1));
  const preferredCategory = [...categoryCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const recommendationResult = preferredCategory
    ? await supabase.from("listings").select("id,title,description,price,category,condition,campus_location,image_url,image_paths,created_at,seller_id")
      .eq("status", "available").neq("seller_id", user.id).eq("category", preferredCategory).order("created_at", { ascending: false }).limit(4)
    : null;
  const recommendedListings = (recommendationResult?.data ?? []).map((listing) => withPublicImages(supabase, listing as Listing));

  return <><SiteHeader /><main className="content-page">
    <DashboardRealtime userId={user.id} offerIds={offers.map((offer) => offer.id)} />
    <span className="eyebrow">YOUR CAMPUS, YOUR CORNER</span>
    <h1 className="page-title">Hey, {profile?.full_name?.split(" ")[0] || "there"}.</h1>
    <p className="muted">{profile?.campus || user.email} · <Link href="/profile">Edit profile</Link> · <Link href="/messages">Messages</Link></p>
    {payment === "cancelled" && <p className="form-message" role="status">Checkout was cancelled. Your offer is still reserved; you can reopen the secure payment link from your orders.</p>}
    {payment === "success" && <p className="form-message" role="status">Payment submitted. We’ll update your escrow as soon as Stripe confirms it.</p>}
    {queryError && <p className="inline-error" role="alert">Some account data could not load: {queryError.message}</p>}
    {historyResult.error && <p className="inline-error" role="alert">Offer history could not load: {historyResult.error.message}</p>}
    <div className="dashboard-links"><Link href="/products/new">＋ Sell an item</Link><Link href="/messages">✉ Messages</Link><Link href="#my-listings">▤ My listings</Link><Link href="#my-orders">▣ Escrow orders</Link><Link href="/profile">◎ Profile settings</Link>{profile?.role === "admin" && <Link href="/admin/disputes">⚑ Resolve disputes</Link>}{profile?.role === "admin" && <Link href="/admin/analytics">▧ Analytics</Link>}</div>

    <WalletPanel balanceCents={wallet?.balance_cents ?? 0} entries={walletEntries} />

    <MeetupMap slots={sortedSlots} defaultCampus={profile?.campus ?? ""} />

    <section className="dashboard-recent">
      <div className="section-heading"><div><span className="eyebrow">BASED ON YOUR LISTINGS</span><h2>Recommended for you.</h2></div>{preferredCategory && <span className="muted">{preferredCategory}</span>}</div>
      {preferredCategory ? recommendedListings.length ? <div className="product-grid">{recommendedListings.map((listing) => <ProductCard key={listing.id} listing={listing} />)}</div> : <p className="muted">No available {preferredCategory.toLowerCase()} finds yet.</p> : <p className="muted">List an item to get recommendations from similar categories.</p>}
    </section>
    <section className="dashboard-recent">
      <div className="section-heading"><div><span className="eyebrow">FRESH FROM YOUR COMMUNITY</span><h2>Recent campus finds.</h2></div><Link className="muted" href="/#browse">Browse all →</Link></div>
      {recentListings.length ? <div className="product-grid">{recentListings.map((listing) => <ProductCard key={listing.id} listing={listing} />)}</div> : <p className="muted">No recent listings yet. Be the first to <Link href="/products/new">pass something on</Link>.</p>}
    </section>

    <h2 className="page-title" id="my-listings" style={{ fontSize: "28px" }}>Your listings</h2>
    {listings.length === 0 ? <p className="muted">Nothing listed yet. <Link href="/products/new">Pass something on →</Link></p> : <div className="table-wrap"><table><thead><tr><th>Item</th><th>Price</th><th>Status</th><th>Manage</th></tr></thead><tbody>{listings.map((listing) => <tr key={listing.id}><td><Link href={`/products/${listing.id}`}>{listing.title}</Link></td><td>{formatPrice(listing.price)}</td><td><span className="status-pill">{listing.status}</span></td><td><div className="dashboard-links"><Link href={`/products/${listing.id}/edit`}>Edit</Link><ListingDeleteButton listingId={listing.id} /></div></td></tr>)}</tbody></table></div>}

    {listings.length > 0 && <>
      <h2 className="page-title" style={{ fontSize: "24px", marginTop: 30 }}>Batch manage listings</h2>
      <BulkListingManager listings={listings.map((listing) => ({ id: listing.id, title: listing.title, status: listing.status }))} />
    </>}

    <h2 className="page-title" style={{ fontSize: "28px", marginTop: 38 }}>Offers and status history</h2>
    {offers.length === 0 ? <p className="muted">No offers yet.</p> : <div className="table-wrap"><table><thead><tr><th>Listing</th><th>Amount</th><th>Direction</th><th>Status / history</th><th>Action</th></tr></thead><tbody>{offers.map((offer) => {
      const listing = firstRelation(offer.listings as { title: string; price: number } | { title: string; price: number }[] | null);
      const incoming = offer.created_by !== user.id;
      const history = historyByOffer.get(offer.id) ?? [];
      return <tr key={offer.id}><td>{listing?.title ?? "Listing"}</td><td>{formatPrice(offer.amount)}</td><td>{incoming ? "Response needed" : "Waiting on response"}</td><td><span className="status-pill">{offer.status}</span><div className="history-lines">{history.map((event) => <small key={event.id}>{event.previous_status ? `${event.previous_status} → ` : ""}{event.new_status} · {formatPrice(event.amount)} · {new Date(event.created_at).toLocaleString()}</small>)}</div></td><td>{incoming && offer.status === "pending" ? <OfferActions offerId={offer.id} askingPrice={listing?.price ?? offer.amount} slots={sortedSlots} /> : "—"}</td></tr>;
    })}</tbody></table></div>}

    <h2 className="page-title" id="my-orders" style={{ fontSize: "28px", marginTop: 38 }}>Escrow orders · Stripe secure payment</h2>
    {orders.length === 0 ? <p className="muted">No accepted offers yet.</p> : <div className="table-wrap"><table><thead><tr><th>Listing</th><th>Amount</th><th>Safe campus meetup</th><th>Escrow / state</th><th>Actions</th></tr></thead><tbody>{orders.map((order) => {
      const meetup = firstRelation(order.meetups as Array<{
        order_id: string; slot_id: string; buyer_confirmed: boolean; seller_confirmed: boolean;
        buyer_handover_confirmed: boolean; seller_handover_confirmed: boolean;
        cancel_requested_by_buyer: boolean; cancel_requested_by_seller: boolean; status: string;
        campus_meetup_slots: MeetupSlotOption | MeetupSlotOption[] | null;
      }> | null);
      const slot = firstRelation(meetup?.campus_meetup_slots ?? null);
      const escrow = firstRelation(order.escrows as {
        id: string; status: string; amount_cents: number; checkout_session_id: string | null;
        escrow_ledger: { id: number; status: string; note: string; created_at: string }[];
      } | {
        id: string; status: string; amount_cents: number; checkout_session_id: string | null;
        escrow_ledger: { id: number; status: string; note: string; created_at: string }[];
      }[] | null);
      return <tr key={order.id}>
        <td><Link href={`/products/${order.listing_id}`}>{firstRelation(order.listings as { title: string } | { title: string }[] | null)?.title ?? "Listing"}</Link></td>
        <td>{formatPrice(order.price)}</td>
        <td>{slot ? <>{slot.campus} · {slot.building} · {slot.location_name}<br />{new Date(slot.starts_at).toLocaleString()}–{new Date(slot.ends_at).toLocaleTimeString()}</> : order.meetup_location}</td>
        <td><span className="status-pill">{escrow?.status ?? order.payment_status}</span><div>{meetup?.status ?? order.status}</div><div className="history-lines">{escrow?.escrow_ledger?.map((entry) => <small key={entry.id}>{entry.status} · {entry.note}</small>)}</div></td>
        <td>{escrow?.status === "pending" && escrow.checkout_session_id ? <ResumeCheckoutButton orderId={order.id} /> : null}{meetup && escrow ? <OrderEscrowActions
          orderId={order.id}
          isBuyer={order.buyer_id === user.id}
          meetupStatus={meetup.status}
          escrowStatus={escrow.status}
          buyerConfirmed={meetup.buyer_confirmed}
          sellerConfirmed={meetup.seller_confirmed}
          buyerHandoverConfirmed={meetup.buyer_handover_confirmed}
          sellerHandoverConfirmed={meetup.seller_handover_confirmed}
          cancelRequestedByBuyer={meetup.cancel_requested_by_buyer}
          cancelRequestedBySeller={meetup.cancel_requested_by_seller}
          slotEndsAt={slot?.ends_at ?? ""}
        /> : "Legacy order"}</td>
      </tr>;
    })}</tbody></table></div>}
  </main></>;
}
