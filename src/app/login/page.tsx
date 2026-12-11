import { AuthForm } from "@/components/auth-form";
import { SiteHeader } from "@/components/site-header";
import Link from "next/link";

const loginErrors: Record<string, string> = {
  verification: "That email verification link is missing or expired. Request a new link by signing up again.",
  configuration: "Supabase is not configured. Set the project URL and public key in .env.local.",
  signout: "We couldn’t complete sign-out. Please try again.",
  recovery: "That password reset link is missing or expired. Request a new one.",
  access: "This account is suspended or no longer approved to use CampusCart.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const initialError = error ? loginErrors[error] : undefined;
  return <><SiteHeader /><main className="auth-shell"><section className="auth-art"><Link className="brand" href="/"><span className="brand-mark">c</span> campus<span>cart</span></Link><div><span className="eyebrow">GOOD FINDS LIVE HERE</span><h1>Everything you need is <em>closer.</em></h1><p>Find the little things that make campus life a little better.</p></div><span className="muted">A marketplace for your campus community.</span></section><section className="auth-form-wrap"><AuthForm mode="login" initialError={initialError} /></section></main></>;
}
