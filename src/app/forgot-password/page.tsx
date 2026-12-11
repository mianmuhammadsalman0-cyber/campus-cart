import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { PasswordRecoveryForm } from "@/components/password-recovery-form";

export default function ForgotPasswordPage() {
  return <><SiteHeader /><main className="auth-shell"><section className="auth-art"><Link className="brand" href="/"><span className="brand-mark">c</span> campus<span>cart</span></Link><div><span className="eyebrow">A FRESH START</span><h1>We’ll get you <em>back.</em></h1><p>Reset your password and get back to your campus community.</p></div><span className="muted">We’ll send a secure link to your university inbox.</span></section><section className="auth-form-wrap"><PasswordRecoveryForm mode="request" /></section></main></>;
}
