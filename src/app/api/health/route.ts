import { NextResponse } from "next/server";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Lightweight liveness/readiness probe for hosting and uptime checks. It never
 * exposes secrets, only whether each dependency is configured and reachable.
 */
export async function GET() {
  const started = Date.now();
  const checks: Record<string, string | boolean> = {
    app: "ok",
    supabaseUrl: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
    supabaseAnonKey: Boolean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    serviceRole: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    stripe: Boolean(process.env.STRIPE_SECRET_KEY),
  };

  const supabase = createSupabaseServiceRoleClient();
  if (supabase) {
    const { error } = await supabase.from("profiles").select("id").limit(1);
    checks.database = error ? `error: ${error.message}` : "ok";
  } else {
    checks.database = "not_configured";
  }

  const healthy = Boolean(checks.supabaseUrl)
    && Boolean(checks.supabaseAnonKey)
    && (checks.database === "ok" || checks.database === "not_configured");

  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      checks,
      latencyMs: Date.now() - started,
      timestamp: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
