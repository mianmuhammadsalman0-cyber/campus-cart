"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { categories, conditions, type Listing } from "@/lib/marketplace";
import { updateListing } from "@/app/actions";

export function ListingEditForm({ listing }: { listing: Listing }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const result = await updateListing(listing.id, new FormData(event.currentTarget));
      if (result.error) throw new Error(result.error);
      router.push(`/products/${listing.id}`);
      router.refresh();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not update this listing.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="form-panel" onSubmit={submit}><div className="form-grid">
    <div className="field span-two"><label htmlFor="title">Title</label><input id="title" name="title" defaultValue={listing.title} required maxLength={120} /></div>
    <div className="field"><label htmlFor="price">Price (USD)</label><input id="price" name="price" type="number" min="0.01" max="100000" step="0.01" defaultValue={listing.price} required /></div>
    <div className="field"><label htmlFor="category">Category</label><select id="category" name="category" defaultValue={listing.category}>{categories.map((item) => <option key={item}>{item}</option>)}</select></div>
    <div className="field"><label htmlFor="condition">Condition</label><select id="condition" name="condition" defaultValue={listing.condition}>{conditions.map((item) => <option key={item}>{item}</option>)}</select></div>
    <div className="field"><label htmlFor="campus_location">Campus building</label><input id="campus_location" name="campus_location" defaultValue={listing.campus_location} required maxLength={120} /></div>
    <div className="field span-two"><label htmlFor="description">Description</label><textarea id="description" name="description" defaultValue={listing.description} required maxLength={2000} /></div>
    <div className="field span-two"><label htmlFor="images">Replace all photos (optional; up to 4, 1 MB each, 4 MB total)</label><input id="images" name="images" type="file" accept="image/jpeg,image/png,image/webp" multiple />{(listing.image_urls ?? (listing.image_url ? [listing.image_url] : [])).length > 0 && <span className="muted">Existing photos stay unless you choose replacement photos.</span>}</div>
  </div>{message && <p className="form-message error" role="alert">{message}</p>}<button className="button button-dark" disabled={busy}>{busy ? "Saving…" : "Save changes →"}</button></form>;
}
