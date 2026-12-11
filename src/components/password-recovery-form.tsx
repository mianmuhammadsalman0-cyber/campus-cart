"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { requestStudentPasswordReset, updateStudentPassword } from "@/app/actions";

export function PasswordRecoveryForm({ mode }: { mode: "request" | "update" }) {
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setBusy(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const result = mode === "request"
        ? await requestStudentPasswordReset(String(form.get("email") ?? ""))
        : await updateStudentPassword(String(form.get("password") ?? ""));
      if (result.error) throw new Error(result.error);
      setIsError(false);
      setMessage(mode === "request"
        ? "If an account exists for that address, a password reset link is on its way."
        : "Your password has been updated. You can now log in.");
      if (mode === "update") formElement.reset();
    } catch (error) {
      setIsError(true);
      setMessage(error instanceof Error ? error.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const requesting = mode === "request";
  return (
    <form className="auth-form" onSubmit={handleSubmit}>
      <span className="eyebrow">CAMPUSCART / ACCOUNT RECOVERY</span>
      <h2>{requesting ? "Forgot your password?" : "Choose a new password."}</h2>
      <p>{requesting
        ? "Enter your university email and we’ll send you a secure reset link."
        : "Use at least 8 characters. Your new password will be saved to your account."}</p>
      {requesting ? (
        <div className="field"><label htmlFor="recovery-email">University email</label><input id="recovery-email" name="email" type="email" autoComplete="email" required maxLength={254} /></div>
      ) : (
        <div className="field"><label htmlFor="new-password">New password</label><input id="new-password" name="password" type="password" autoComplete="new-password" minLength={8} required /></div>
      )}
      {message && <div className={`form-message ${isError ? "error" : "success"}`} role={isError ? "alert" : "status"}>{message}</div>}
      <button className="button button-dark" disabled={busy} type="submit">{busy ? "One moment…" : requesting ? "Send reset link →" : "Update password →"}</button>
      <div className="auth-switch"><Link href="/login">Back to log in</Link></div>
    </form>
  );
}
