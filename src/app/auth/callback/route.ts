import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const isRecovery = request.nextUrl.searchParams.get("type") === "recovery";
  const code = request.nextUrl.searchParams.get("code");
  if (!code) return NextResponse.redirect(new URL(isRecovery ? "/login?error=recovery" : "/login?error=verification", request.url));
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.redirect(new URL("/login?error=configuration", request.url));
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL(isRecovery ? "/login?error=recovery" : "/login?error=verification", request.url));
  if (isRecovery) {
    return NextResponse.redirect(new URL("/reset-password", request.url));
  }
  return NextResponse.redirect(new URL("/dashboard", request.url));
}
