"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { updateProfile } from "@/app/actions";

export function ProfileForm({ name, campus, email }: { name: string; campus: string; email: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const result = await updateProfile(new FormData(event.currentTarget));
      if (result.error) throw new Error(result.error);
      setMessage("Profile saved.");
      router.refresh();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Profile could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return <form className="form-panel" onSubmit={save}><div className="field"><label htmlFor="profile-name">Name</label><input id="profile-name" name="full_name" defaultValue={name} maxLength={80} required /></div><div className="field"><label htmlFor="profile-campus">University / campus</label><input id="profile-campus" name="campus" defaultValue={campus} maxLength={120} required /></div><div className="field"><label htmlFor="profile-email">Verified email</label><input id="profile-email" value={email} disabled /></div>{message && <p className="form-message" role="status">{message}</p>}<button className="button button-dark" disabled={busy}>{busy ? "Saving…" : "Save profile →"}</button></form>;
}
