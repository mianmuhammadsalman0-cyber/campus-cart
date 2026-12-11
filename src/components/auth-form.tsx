"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { signInStudent, signUpStudent } from "@/app/actions";

export function AuthForm({
  mode,
  initialError,
  allowedDomains = [],
}: {
  mode: "login" | "signup";
  initialError?: string;
  allowedDomains?: string[];
}) {
  const [message, setMessage] = useState(initialError ?? "");
  const [isError, setIsError] = useState(Boolean(initialError));
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    const password = String(form.get("password") ?? "");
    try {
      if (mode === "signup") {
        const domain = (email.split("@")[1] ?? "").trim().toLowerCase();
        const normalizedAllowedDomains = allowedDomains.map((item) => item.trim().toLowerCase());
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !normalizedAllowedDomains.includes(domain)) {
          throw new Error("Use an email from one of the configured university domains.");
        }
        const result = await signUpStudent({
          email,
          password,
          fullName: String(form.get("full_name") ?? ""),
          campus: String(form.get("campus") ?? ""),
        });
        if (result.error) throw new Error(result.error);
        setIsError(false);
        setMessage("Check your university inbox for the verification link. Your account becomes active after you verify your email.");
      } else {
        const result = await signInStudent(email, password);
        if (result.error) throw new Error(result.error);
        // Full navigation is intentional: the server-action cookie update must be present before dashboard SSR.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        globalThis.location.href = "/dashboard";
      }
    } catch (error) {
      setIsError(true);
      setMessage(error instanceof Error ? error.message : "Authentication failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const signup = mode === "signup";
  return (
    <form className="auth-form" onSubmit={handleSubmit}>
      <span className="eyebrow">CAMPUSCART / {signup ? "JOIN THE COMMUNITY" : "WELCOME BACK"}</span>
      <h2>{signup ? "Your campus, in good hands." : "Good to see you."}</h2>
      <p>{signup ? "Create your student account with a verified university email." : "Log in with the university email you signed up with."}</p>
      {signup && <p className="muted">Allowed email domains: {allowedDomains.length ? allowedDomains.join(", ") : "not configured yet"}</p>}
      {signup && <>
        <div className="field"><label htmlFor="full_name">Your name</label><input id="full_name" name="full_name" autoComplete="name" required maxLength={80} /></div>
        <div className="field"><label htmlFor="campus">University or campus</label><input id="campus" name="campus" required maxLength={120} /></div>
      </>}
      <div className="field"><label htmlFor="email">University email</label><input id="email" name="email" type="email" autoComplete="email" required maxLength={254} /></div>
      <div className="field"><label htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} minLength={8} required /></div>
      {message && <div className={`form-message ${isError ? "error" : "success"}`} role="status">{message}</div>}
      <button className="button button-dark" disabled={busy} type="submit">{busy ? "One moment…" : signup ? "Create my account →" : "Log in →"}</button>
      <div className="auth-switch">{signup ? "Already part of the campus?" : "New around here?"}{" "}<Link href={signup ? "/login" : "/signup"}>{signup ? "Log in" : "Create an account"}</Link></div>
      {!signup && <div className="auth-switch"><Link href="/forgot-password">Forgot your password?</Link></div>}
    </form>
  );
}
