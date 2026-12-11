import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (supabase) {
    const { error } = await supabase.auth.signOut();
    if (error) return NextResponse.redirect(new URL("/login?error=signout", request.url), 303);
  }
  return NextResponse.redirect(new URL("/", request.url), 303);
}
