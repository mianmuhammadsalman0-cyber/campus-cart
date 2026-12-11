"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { sendChatMessage } from "@/app/actions";

type ChatMessage = { id: string; sender_id: string; body: string; created_at: string };

export function ChatThread({ conversationId, currentUserId, initialMessages }: {
  conversationId: string;
  currentUserId: string;
  initialMessages: ChatMessage[];
}) {
  const [messages, setMessages] = useState(initialMessages);
  const [error, setError] = useState("");
  const [realtimeStatus, setRealtimeStatus] = useState("CONNECTING");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    const channel = supabase.channel(`conversation-${conversationId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` }, (payload) => {
        const message = payload.new as ChatMessage;
        setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message]);
      }).subscribe(async (status, cause) => {
        setRealtimeStatus(status);
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setError(cause instanceof Error ? cause.message : "Live updates are unavailable. Reload the conversation to check for new messages.");
        } else if (status === "SUBSCRIBED") {
          const { data, error: fetchError } = await supabase
            .from("messages")
            .select("id,sender_id,body,created_at")
            .eq("conversation_id", conversationId)
            .order("created_at");
          if (fetchError) {
            setError(fetchError.message);
          } else if (data) {
            setMessages((current) => {
              const existing = new Map(current.map((message) => [message.id, message]));
              data.forEach((message) => existing.set(message.id, message));
              return [...existing.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
            });
          }
        }
      });
    return () => { void supabase.removeChannel(channel); };
  }, [conversationId]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = event.currentTarget;
    const input = new FormData(form).get("body");
    const body = String(input ?? "").trim();
    if (!body || body.length > 2000) { setError("Messages must be between 1 and 2,000 characters."); setBusy(false); return; }
    try {
      const result = await sendChatMessage(conversationId, body);
      if (result.error) throw new Error(result.error);
      form.reset();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Message could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="chat-box" aria-live="polite">
      {messages.length === 0 && <p className="muted">Start the conversation. Keep personal details private and meet in a public campus space.</p>}
      {messages.map((message) => <div className={`chat-bubble ${message.sender_id === currentUserId ? "mine" : ""}`} key={message.id}>{message.body}<div className="chat-meta">{new Date(message.created_at).toLocaleString()}</div></div>)}
      <div ref={endRef} />
    </div>
    <p className="chat-connection" role="status">{realtimeStatus === "SUBSCRIBED" ? "Live chat connected" : realtimeStatus === "CONNECTING" ? "Connecting to live chat…" : "Live updates disconnected; messages may need a refresh."}</p>
    <form className="chat-form" onSubmit={send}><input name="body" aria-label="Your message" maxLength={2000} placeholder="Write a message…" required /><button className="button button-dark" disabled={busy}>Send</button></form>
    {error && <p className="inline-error" role="alert">{error}</p>}
  </>;
}
