import { NextResponse, type NextRequest } from "next/server";
import { isAuthorizedCron } from "@/lib/cron";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHECKOUT_TTL_MS = 2 * 60 * 60 * 1_000;
const HELD_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

type PendingEscrow = { id: string; order_id: string };
type HeldEscrow = { id: string; order_id: string; seller_id: string };

/**
 * Daily reconciliation job:
 *  1. Cancel abandoned Stripe Checkout sessions and mark the order expired.
 *  2. Flag escrows held for more than seven days without handover so an admin
 *     can review them (inserting a dispute and freezing the escrow).
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const supabase = createSupabaseServiceRoleClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase service role is not configured" }, { status: 500 });
  }

  const now = Date.now();
  const checkoutCutoff = new Date(now - CHECKOUT_TTL_MS).toISOString();
  const heldCutoff = new Date(now - HELD_TTL_MS).toISOString();

  // 1. Abandoned checkout sessions.
  const { data: pending, error: pendingError } = await supabase
    .from("escrows")
    .select("id,order_id")
    .eq("status", "pending")
    .not("checkout_session_id", "is", null)
    .lt("created_at", checkoutCutoff)
    .limit(200);
  if (pendingError) return NextResponse.json({ error: pendingError.message }, { status: 500 });

  const pendingRows = (pending ?? []) as PendingEscrow[];
  let expiredCheckouts = 0;
  if (pendingRows.length) {
    const escrowIds = pendingRows.map((row) => row.id);
    const orderIds = pendingRows.map((row) => row.order_id);
    const { error: expireError } = await supabase
      .from("escrows")
      .update({ status: "cancelled" })
      .in("id", escrowIds)
      .eq("status", "pending");
    if (expireError) return NextResponse.json({ error: expireError.message }, { status: 500 });
    const { error: orderError } = await supabase
      .from("orders")
      .update({ payment_status: "checkout_expired" })
      .in("id", orderIds)
      .eq("payment_status", "pending_manual");
    if (orderError) return NextResponse.json({ error: orderError.message }, { status: 500 });
    expiredCheckouts = pendingRows.length;
  }

  // 2. Long-held escrows without a handover.
  const { data: held, error: heldError } = await supabase
    .from("escrows")
    .select("id,order_id,seller_id")
    .eq("status", "held")
    .lt("created_at", heldCutoff)
    .limit(100);
  if (heldError) return NextResponse.json({ error: heldError.message }, { status: 500 });

  const heldRows = (held ?? []) as HeldEscrow[];
  let flagged = 0;
  if (heldRows.length) {
    const orderIds = heldRows.map((row) => row.order_id);
    const { data: existing, error: existingError } = await supabase
      .from("disputes")
      .select("order_id")
      .in("order_id", orderIds);
    if (existingError) return NextResponse.json({ error: existingError.message }, { status: 500 });
    const alreadyFlagged = new Set((existing ?? []).map((row) => row.order_id as string));
    const fresh = heldRows.filter((row) => !alreadyFlagged.has(row.order_id));

    if (fresh.length) {
      const { error: disputeError } = await supabase.from("disputes").insert(
        fresh.map((row) => ({
          order_id: row.order_id,
          reported_by: row.seller_id,
          reason: `Automatically flagged: escrow held for more than seven days without handover confirmation (order ${row.order_id}).`,
          status: "open",
        })),
      );
      if (disputeError) return NextResponse.json({ error: disputeError.message }, { status: 500 });

      const flaggedOrderIds = fresh.map((row) => row.order_id);
      const { error: freezeError } = await supabase
        .from("escrows")
        .update({ status: "disputed" })
        .in("id", fresh.map((row) => row.id))
        .eq("status", "held");
      if (freezeError) return NextResponse.json({ error: freezeError.message }, { status: 500 });

      const { error: orderStatusError } = await supabase
        .from("orders")
        .update({ payment_status: "disputed" })
        .in("id", flaggedOrderIds);
      if (orderStatusError) return NextResponse.json({ error: orderStatusError.message }, { status: 500 });

      flagged = fresh.length;
    }
  }

  return NextResponse.json({
    ok: true,
    expiredCheckouts,
    flaggedEscrows: flagged,
    checkoutsBefore: checkoutCutoff,
    heldBefore: heldCutoff,
  });
}
