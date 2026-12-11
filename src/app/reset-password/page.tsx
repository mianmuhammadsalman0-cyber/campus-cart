import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { PasswordRecoveryForm } from "@/components/password-recovery-form";

export default function ResetPasswordPage() {
  return <><SiteHeader /><main className="auth-shell"><section className="auth-art"><Link className="brand" href="/"><span className="brand-mark">c</span> campus<span>cart</span></Link><div><span className="eyebrow">ACCOUNT RECOVERY</span><h1>A password that’s <em>yours.</em></h1><p>Choose a new password to securely return to CampusCart.</p></div><span className="muted">Your reset link can only be used once.</span></section><section className="auth-form-wrap"><PasswordRecoveryForm mode="update" /></section></main></>;
}
