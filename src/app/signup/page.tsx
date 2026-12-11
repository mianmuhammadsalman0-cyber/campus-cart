import { AuthForm } from "@/components/auth-form";
import { SiteHeader } from "@/components/site-header";
import Link from "next/link";

export default function SignupPage() {
  const allowedDomains = (process.env.ALLOWED_EMAIL_DOMAINS ?? "")
    .split(",").map((domain) => domain.trim().toLowerCase()).filter(Boolean);
  return <><SiteHeader /><main className="auth-shell"><section className="auth-art"><Link className="brand" href="/"><span className="brand-mark">c</span> campus<span>cart</span></Link><div><span className="eyebrow">PASS IT ON, CAMPUS TO CAMPUS</span><h1>Good finds.<br /><em>Good people.</em></h1><p>Student essentials deserve a second life, and a good new home.</p></div><span className="muted">University email verification keeps this community close.</span></section><section className="auth-form-wrap"><AuthForm mode="signup" allowedDomains={allowedDomains} /></section></main></>;
}
