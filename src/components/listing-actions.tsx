"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { blockUser, makeOffer, reportListing, startConversation } from "@/app/actions";
import { useToast } from "@/components/toast";

export function ListingActions({ listingId, sellerId, isOwner, price }: { listingId: string; sellerId: string; isOwner: boolean; price: number }) {
  const router = useRouter();
  const toast = useToast();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function startChat() {
    setBusy(true);
    setMessage("");
    try {
      const result = await startConversation(listingId);
      if (result.error) throw new Error(result.error);
      router.push(`/messages/${result.data}`);
    } catch (error) {
      const text = error instanceof Error ? error.message : "Could not start the conversation.";
      setMessage(text);
      toast.push(text, "error");
      setBusy(false);
    }
  }

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
    try {
      const result = await reportListing(listingId, reason);
      if (result.error) throw new Error(result.error);
      setMessage("Listing report submitted for review.");
      toast.push("Listing report submitted for review.", "success");
      event.currentTarget.reset();
    } catch (error) {
      const text = error instanceof Error ? error.message : "Could not report listing.";
      setMessage(text);
      toast.push(text, "error");
    } finally {
      setBusy(false);
    }
  }

  async function submitBlock() {
    setBusy(true);
    setMessage("");
    try {
      const result = await blockUser(sellerId);
      if (result.error) throw new Error(result.error);
      setMessage("Seller blocked.");
      toast.push("Seller blocked.", "success");
    } catch (error) {
      const text = error instanceof Error ? error.message : "Could not block seller.";
      setMessage(text);
      toast.push(text, "error");
    } finally {
      setBusy(false);
    }
  }

  async function submitOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const amount = Number(new FormData(event.currentTarget).get("amount"));
    const form = event.currentTarget;
    try {
      const result = await makeOffer(listingId, amount);
      if (result.error) throw new Error(result.error);
      setMessage("Offer sent. Track the response in your dashboard.");
      toast.push("Offer sent. Track the response in your dashboard.", "success");
      form.reset();
    } catch (error) {
      const text = error instanceof Error ? error.message : "Could not send offer.";
      setMessage(text);
      toast.push(text, "error");
    } finally {
      setBusy(false);
    }
  }

  return <div className="listing-actions">
    {!isOwner && <button className="button button-dark" type="button" disabled={busy} onClick={startChat}>Message seller →</button>}
    {!isOwner && <form onSubmit={submitOffer} className="field">
      <label htmlFor="amount">Make an offer (up to {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(price)})</label>
      <div className="chat-form"><input id="amount" name="amount" type="number" min="0.01" max={price} step="0.01" required /><button className="button button-light" disabled={busy} type="submit">Send offer</button></div>
    </form>}
    {!isOwner && <details><summary>Report or block</summary><form onSubmit={submitReport} className="field"><label htmlFor="report-reason">Report reason</label><textarea id="report-reason" name="reason" minLength={3} maxLength={1000} required /><button className="button button-small" type="submit">Report listing</button></form><button className="button button-small" type="button" disabled={busy} onClick={submitBlock}>Block seller</button></details>}
    {message && <p className="form-message" role="status">{message}</p>}
    <p className="muted">Accepted offers require a Stripe escrow deposit. Always meet at the listed campus spot.</p>
  </div>;
}
