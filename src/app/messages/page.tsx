import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { firstRelation } from "@/lib/marketplace";

export default async function MessagesPage() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <><SiteHeader /><main className="content-page"><h1 className="page-title">Messages</h1><p className="muted">Connect Supabase to use campus chat.</p></main></>;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email_confirmed_at) redirect("/login");
  const { data, error } = await supabase.from("conversations").select("id,listing_id,updated_at,listings(title),messages(body,created_at,sender_id)").order("updated_at", { ascending: false });
  return <><SiteHeader /><main className="content-page"><span className="eyebrow">YOUR CAMPUS CONVERSATIONS</span><h1 className="page-title">Messages.</h1>
    {error ? <p className="inline-error">Could not load your conversations. Check that the Supabase migration has been applied.</p> : !data?.length ? <div className="empty-state"><h3>No conversations yet</h3><p>Open a listing and message its seller to get started.</p><Link className="button button-dark" href="/">Browse finds →</Link></div> :
      <div className="conversation-list">{data.map((conversation) => {
        const messages = conversation.messages ?? [];
        const latest = messages.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
        const listing = firstRelation(conversation.listings as { title: string } | { title: string }[] | null);
        return <Link className="conversation-link" href={`/messages/${conversation.id}`} key={conversation.id}><strong>{listing?.title ?? "CampusCart listing"}</strong><p className="muted">{latest?.body ?? "Conversation started"}</p></Link>;
      })}</div>}
  </main></>;
}
