import { redirect } from "next/navigation";
import { ListingForm } from "@/components/listing-form";
import { SiteHeader } from "@/components/site-header";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function NewProductPage() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <><SiteHeader /><main className="content-page"><h1 className="page-title">Connect your campus first.</h1><p className="muted">Set up Supabase in <code>.env.local</code> to post a real listing.</p></main></>;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email_confirmed_at) redirect("/login?next=/products/new");
  return <><SiteHeader /><main className="content-page"><span className="eyebrow">GIVE IT A GOOD NEXT HOME</span><h1 className="page-title">List a campus find.</h1><p className="muted">Add the details students need to know. Plan meetups in public campus spaces.</p><ListingForm /></main></>;
}
