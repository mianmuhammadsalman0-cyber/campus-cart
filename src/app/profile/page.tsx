import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { ProfileForm } from "@/components/profile-form";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function ProfilePage() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <><SiteHeader /><main className="content-page"><p className="muted">Configure Supabase to edit your profile.</p></main></>;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email_confirmed_at) redirect("/login");
  const { data: profile, error } = await supabase.from("profiles").select("full_name,campus").eq("id", user.id).maybeSingle();
  return <><SiteHeader /><main className="content-page"><span className="eyebrow">YOUR CAMPUS PROFILE</span><h1 className="page-title">A little about you.</h1>{error ? <p className="inline-error">Could not load your profile.</p> : <ProfileForm name={profile?.full_name ?? ""} campus={profile?.campus ?? ""} email={user.email ?? ""} />}</main></>;
}
