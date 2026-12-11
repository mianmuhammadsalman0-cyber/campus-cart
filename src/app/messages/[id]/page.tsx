import { notFound, redirect } from "next/navigation";
import { ChatThread } from "@/components/chat-thread";
import { SiteHeader } from "@/components/site-header";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { firstRelation } from "@/lib/marketplace";

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <><SiteHeader /><main className="content-page"><p className="muted">Connect Supabase to use campus chat.</p></main></>;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email_confirmed_at) redirect("/login");
  const { data: conversation } = await supabase.from("conversations").select("id,listing_id,listings(title)").eq("id", id).maybeSingle();
  if (!conversation) notFound();
  const { data, error } = await supabase.from("messages").select("id,sender_id,body,created_at").eq("conversation_id", id).order("created_at");
  const listing = firstRelation(conversation.listings as { title: string } | { title: string }[] | null);
  return <><SiteHeader /><main className="content-page"><span className="eyebrow">CAMPUS CHAT</span><h1 className="page-title">{listing?.title ?? "Conversation"}</h1><p className="muted">Keep it kind. Meet in public campus spaces.</p>{error ? <p className="inline-error">Messages could not be loaded.</p> : <ChatThread conversationId={id} currentUserId={user.id} initialMessages={data ?? []} />}</main></>;
}
