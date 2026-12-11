import { NextResponse, type NextRequest } from "next/server";
import { isAuthorizedCron } from "@/lib/cron";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OFFER_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

/**
 * Expire stale offers that have sat pending or countered for seven days. A
 * trigger records each status change in offer_history, so the dashboard keeps
 * a truthful audit trail.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const supabase = createSupabaseServiceRoleClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase service role is not configured" }, { status: 500 });
  }

  const cutoff = new Date(Date.now() - OFFER_TTL_MS).toISOString();
  const { data, error } = await supabase
    .from("offers")
    .update({ status: "expired" })
    .in("status", ["pending", "countered"])
    .lt("created_at", cutoff)
    .select("id");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, expired: data?.length ?? 0, cutoff });
}
