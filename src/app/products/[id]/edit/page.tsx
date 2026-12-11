import { notFound, redirect } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { ListingEditForm } from "@/components/listing-edit-form";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { type Listing, withPublicImages } from "@/lib/marketplace";

export default async function EditListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <><SiteHeader /><main className="content-page"><p className="muted">Configure Supabase to edit a listing.</p></main></>;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email_confirmed_at) redirect("/login");
  const { data, error } = await supabase.from("listings").select("id,title,description,price,category,condition,campus_location,image_url,image_paths,created_at,seller_id").eq("id", id).eq("seller_id", user.id).maybeSingle();
  if (error || !data) notFound();
  return <><SiteHeader /><main className="content-page"><span className="eyebrow">YOUR CAMPUS FIND</span><h1 className="page-title">Edit listing.</h1><ListingEditForm listing={withPublicImages(supabase, data as Listing)} /></main></>;
}
