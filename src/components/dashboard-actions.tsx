"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  addTestWalletCredits,
  bulkArchiveListings,
  bulkDeleteListings,
  confirmHandover,
  confirmMeetup,
  deleteListing,
  reportNoShow,
  resumeStripeCheckout,
  requestMeetupCancellation,
  resolveDispute,
  respondToOffer,
  adminRemoveListing,
  adminSetUserSuspended,
} from "@/app/actions";
import { useToast } from "@/components/toast";

export type MeetupSlotOption = {
  id: string;
  campus: string;
  building: string;
  location_name: string;
  starts_at: string;
  ends_at: string;
};

export type WalletLedgerEntry = {
  id: number;
  amount_cents: number;
  entry_type: string;
  created_at: string;
};

export function ResumeCheckoutButton({ orderId }: { orderId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();

  async function resume() {
    setBusy(true);
    setError("");
    try {
      const result = await resumeStripeCheckout(orderId);
      if (result.error) throw new Error(result.error);
      if (!result.data) throw new Error("Stripe Checkout did not return a payment link.");
      globalThis.location.assign(result.data);
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "Could not reopen secure checkout.";
      setError(text);
      toast.push(text, "error");
      setBusy(false);
    }
  }

  return <div><button className="button button-light button-small" disabled={busy} onClick={resume}>{busy ? "Opening secure checkout…" : "Continue to payment"}</button>{error && <p className="inline-error" role="alert">{error}</p>}</div>;
}

export function OfferActions({
  offerId,
  askingPrice,
  slots,
}: {
  offerId: string;
  askingPrice: number;
  slots: MeetupSlotOption[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [slotId, setSlotId] = useState(slots[0]?.id ?? "");
  const toast = useToast();

  async function respond(action: "accept" | "reject" | "counter") {
    setBusy(true);
    setError("");
    try {
      let counterAmount: number | undefined;
      if (action === "counter") {
        const value = window.prompt(`Enter a counter-offer (up to ${askingPrice}).`);
        if (value === null) return;
        counterAmount = Number(value);
        if (!Number.isFinite(counterAmount) || counterAmount <= 0 || counterAmount > askingPrice) {
          throw new Error("Enter a valid counter-offer not above the asking price.");
        }
      }
      const result = await respondToOffer({
        offerId,
        action,
        counterAmount,
        meetupSlotId: action === "accept" ? slotId : undefined,
      });
      if (result.error) throw new Error(result.error);
      if (action === "accept") {
        if (typeof result.data !== "string") throw new Error("Stripe Checkout could not be opened.");
        globalThis.location.assign(result.data);
        return;
      }
      toast.push(action === "counter" ? "Counter-offer sent." : "Offer declined.", "success");
      router.refresh();
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "Could not respond to the offer.";
      setError(text);
      toast.push(text, "error");
    } finally {
      setBusy(false);
    }
  }

  return <div className="dashboard-action-group">
    {slots.length > 0 ? <label className="field">Propose a safe meetup time
      <select value={slotId} onChange={(event) => setSlotId(event.target.value)}>
        {slots.map((slot) => <option key={slot.id} value={slot.id}>
          {slot.campus} · {slot.building} · {slot.location_name} · {new Date(slot.starts_at).toLocaleString()}
        </option>)}
      </select>
    </label> : <p className="muted">No campus meetup slots are configured yet.</p>}
    <div className="dashboard-links">
      <button className="button button-light button-small" disabled={busy || !slotId} onClick={() => respond("accept")}>{busy ? "Accepting offer…" : "Accept & hold in escrow"}</button>
      <button className="button button-small" disabled={busy} onClick={() => respond("counter")}>Counter</button>
      <button className="button button-small" disabled={busy} onClick={() => respond("reject")}>Decline</button>
    </div>
    {error && <p role="alert" className="inline-error">{error}</p>}
  </div>;
}

export function WalletPanel({
  balanceCents,
  entries,
}: {
  balanceCents: number;
  entries: WalletLedgerEntry[];
}) {
  const router = useRouter();
  const [amount, setAmount] = useState("25");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function topUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const result = await addTestWalletCredits(Number(amount));
      if (result.error) throw new Error(result.error);
      setMessage("Sandbox credits added. These are not real money.");
      toast.push("Sandbox credits added. These are not real money.", "success");
      router.refresh();
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "Could not add test credits.";
      setMessage(text);
      toast.push(text, "error");
    } finally {
      setBusy(false);
    }
  }

  return <section className="wallet-panel">
    <div><span className="eyebrow">INTERNAL TEST WALLET · NO CASH VALUE</span><h2>${(balanceCents / 100).toFixed(2)} available</h2></div>
    <form className="chat-form" onSubmit={topUp}>
      <label htmlFor="wallet-top-up">Add test credits ($1–$500)</label>
      <input id="wallet-top-up" type="number" min="1" max="500" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} />
      <button className="button button-light" disabled={busy}>Add credits</button>
    </form>
    <p className="muted">The internal test provider does not charge a payment method and cannot move or redeem real funds.</p>
    {entries.length > 0 && <div className="history-lines wallet-history">{entries.map((entry) => <small key={entry.id}>{entry.entry_type.replaceAll("_", " ")} · {entry.amount_cents < 0 ? "−" : "+"}${(Math.abs(entry.amount_cents) / 100).toFixed(2)} · {new Date(entry.created_at).toLocaleString()}</small>)}</div>}
    {message && <p className="form-message" role="status">{message}</p>}
  </section>;
}

export function OrderEscrowActions({
  orderId,
  isBuyer,
  meetupStatus,
  escrowStatus,
  buyerConfirmed,
  sellerConfirmed,
  buyerHandoverConfirmed,
  sellerHandoverConfirmed,
  cancelRequestedByBuyer,
  cancelRequestedBySeller,
  slotEndsAt,
}: {
  orderId: string;
  isBuyer: boolean;
  meetupStatus: string;
  escrowStatus: string;
  buyerConfirmed: boolean;
  sellerConfirmed: boolean;
  buyerHandoverConfirmed: boolean;
  sellerHandoverConfirmed: boolean;
  cancelRequestedByBuyer: boolean;
  cancelRequestedBySeller: boolean;
  slotEndsAt: string;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const ownMeetupConfirmed = isBuyer ? buyerConfirmed : sellerConfirmed;
  const ownHandoverConfirmed = isBuyer ? buyerHandoverConfirmed : sellerHandoverConfirmed;
  const ownCancelRequested = isBuyer ? cancelRequestedByBuyer : cancelRequestedBySeller;
  const otherCancelRequested = isBuyer ? cancelRequestedBySeller : cancelRequestedByBuyer;

  async function run(action: "meetup" | "handover" | "cancel") {
    setBusy(true);
    setError("");
    try {
      const result = action === "meetup"
        ? await confirmMeetup(orderId)
        : action === "handover"
          ? await confirmHandover(orderId)
          : await requestMeetupCancellation(orderId);
      if (result.error) throw new Error(result.error);
      toast.push(
        action === "meetup" ? "Meetup confirmed." : action === "handover" ? "Handover confirmed." : "Cancellation requested.",
        "success",
      );
      router.refresh();
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "Could not update the meetup.";
      setError(text);
      toast.push(text, "error");
    } finally {
      setBusy(false);
    }
  }

  async function noShow() {
    const reason = window.prompt("Describe the no-show. The escrow will be frozen for admin review.");
    if (reason === null) return;
    setBusy(true);
    setError("");
    try {
      const result = await reportNoShow(orderId, reason);
      if (result.error) throw new Error(result.error);
      toast.push("No-show reported. The escrow is frozen for admin review.", "success");
      router.refresh();
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "Could not report the no-show.";
      setError(text);
      toast.push(text, "error");
    } finally {
      setBusy(false);
    }
  }

  return <div className="dashboard-action-group">
    {meetupStatus === "proposed" && !ownMeetupConfirmed && <button className="button button-light button-small" disabled={busy} onClick={() => run("meetup")}>Confirm proposed meetup</button>}
    {meetupStatus === "confirmed" && escrowStatus === "held" && (!ownHandoverConfirmed || (buyerHandoverConfirmed && sellerHandoverConfirmed)) && <button className="button button-light button-small" disabled={busy} onClick={() => run("handover")}>{busy ? "Updating…" : buyerHandoverConfirmed && sellerHandoverConfirmed ? "Retry secure payment capture" : "Confirm handover"}</button>}
    {["proposed", "confirmed"].includes(meetupStatus) && escrowStatus === "held" && <>
      {(!ownCancelRequested || (cancelRequestedByBuyer && cancelRequestedBySeller)) && <button className="button button-small" disabled={busy} onClick={() => run("cancel")}>{busy ? "Processing…" : cancelRequestedByBuyer && cancelRequestedBySeller ? "Retry cancellation refund" : "Request cancellation"}</button>}
      <p className="muted">{ownCancelRequested ? "You requested cancellation." : "A cancellation refunds the buyer after both students agree."}</p>
      {meetupStatus === "confirmed" && <><p className="muted">A no-show can be reported after {new Date(slotEndsAt).toLocaleString()}.</p><button className="button button-small" disabled={busy} onClick={noShow}>Report no-show</button></>}
      {otherCancelRequested && <p className="muted">The other student requested cancellation; confirm to refund the buyer.</p>}
    </>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </div>;
}

export function DisputeResolutionActions({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function resolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const form = new FormData(event.currentTarget);
      const result = await resolveDispute({
        orderId,
        resolution: form.get("resolution") === "release_to_seller" ? "release_to_seller" : "refund_buyer",
        note: String(form.get("note") ?? ""),
      });
      if (result.error) throw new Error(result.error);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resolve the dispute.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="dashboard-action-group" onSubmit={resolve}>
    <label className="field">Decision
      <select name="resolution"><option value="refund_buyer">Refund buyer</option><option value="release_to_seller">Release to seller</option></select>
    </label>
    <label className="field">Resolution note<textarea name="note" minLength={3} maxLength={1000} required /></label>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <button className="button button-dark button-small" disabled={busy}>{busy ? "Saving…" : "Resolve dispute"}</button>
  </form>;
}

export function AdminListingActions({ listingId }: { listingId: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  async function remove() {
    const result = await adminRemoveListing(listingId);
    if (result.error) setError(result.error); else router.refresh();
  }
  return <div><button className="button button-small" onClick={remove}>Remove listing</button>{error && <p className="inline-error">{error}</p>}</div>;
}

export function AdminUserActions({ userId, suspended }: { userId: string; suspended: boolean }) {
  const router = useRouter();
  const [error, setError] = useState("");
  async function updateSuspension() {
    const result = await adminSetUserSuspended(userId, !suspended);
    if (result.error) setError(result.error); else router.refresh();
  }
  return <div><button className="button button-small" onClick={updateSuspension}>{suspended ? "Unsuspend" : "Suspend"}</button>{error && <p className="inline-error">{error}</p>}</div>;
}

export function ListingDeleteButton({ listingId }: { listingId: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function remove() {
    if (!window.confirm("Delete this listing? This cannot be undone.")) return;
    setBusy(true);
    setError("");
    try {
      const result = await deleteListing(listingId);
      if (result.error) throw new Error(result.error);
      toast.push("Listing deleted.", "success");
      router.refresh();
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "Could not delete listing.";
      setError(text);
      toast.push(text, "error");
    } finally {
      setBusy(false);
    }
  }

  return <div><button className="button button-small" disabled={busy} onClick={remove}>{busy ? "Deleting…" : "Delete listing"}</button>{error && <p role="alert" className="inline-error">{error}</p>}</div>;
}

export function BulkListingManager({
  listings,
}: {
  listings: Array<{ id: string; title: string; status: string }>;
}) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<"archive" | "delete" | null>(null);
  const selectable = listings.filter((listing) => listing.status === "available");
  const allSelected = selectable.length > 0 && selected.length === selectable.length;

  function toggle(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function toggleAll() {
    setSelected(allSelected ? [] : selectable.map((listing) => listing.id));
  }

  async function run(action: "archive" | "delete") {
    if (!selected.length) {
      toast.push("Select at least one available listing first.", "info");
      return;
    }
    if (action === "delete" && !window.confirm(`Delete ${selected.length} listing${selected.length === 1 ? "" : "s"}? This cannot be undone.`)) {
      return;
    }
    setBusy(action);
    try {
      const result = action === "archive"
        ? await bulkArchiveListings(selected)
        : await bulkDeleteListings(selected);
      if (result.error) throw new Error(result.error);
      const count = result.data ?? selected.length;
      toast.push(
        `${action === "archive" ? "Archived" : "Deleted"} ${count} listing${count === 1 ? "" : "s"}.`,
        "success",
      );
      setSelected([]);
      router.refresh();
    } catch (cause) {
      toast.push(cause instanceof Error ? cause.message : "Bulk action failed.", "error");
    } finally {
      setBusy(null);
    }
  }

  if (!listings.length) return <p className="muted">No listings to manage yet.</p>;

  return (
    <div>
      <div className="bulk-bar">
        <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12 }}>
          <input
            type="checkbox"
            className="table-select"
            checked={allSelected}
            onChange={toggleAll}
            disabled={!selectable.length}
            aria-label="Select all available listings"
          />
          Select all available
        </label>
        <span className="muted">{selected.length} selected</span>
        <button className="button button-light button-small" type="button" disabled={busy !== null || !selected.length} onClick={() => run("archive")}>
          {busy === "archive" ? "Archiving…" : "Archive selected"}
        </button>
        <button className="button button-small" type="button" disabled={busy !== null || !selected.length} onClick={() => run("delete")}>
          {busy === "delete" ? "Deleting…" : "Delete selected"}
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th className="checkbox-cell">Select</th><th>Item</th><th>Status</th></tr></thead>
          <tbody>
            {listings.map((listing) => {
              const isSelectable = listing.status === "available";
              return (
                <tr key={listing.id}>
                  <td className="checkbox-cell">
                    {isSelectable ? (
                      <input
                        type="checkbox"
                        className="table-select"
                        checked={selected.includes(listing.id)}
                        onChange={() => toggle(listing.id)}
                        aria-label={`Select ${listing.title}`}
                      />
                    ) : null}
                  </td>
                  <td>{listing.title}</td>
                  <td><span className="status-pill">{listing.status}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted">Bulk archive hides listings from the market. Deleting also removes uploaded photos when allowed.</p>
    </div>
  );
}
