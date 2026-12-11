import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function SiteHeader() {
  const supabase = await createSupabaseServerClient();
  const { data } = supabase
    ? await supabase.auth.getUser()
    : { data: { user: null } };

  return (
    <header className="site-header">
      <Link href="/" className="brand" aria-label="CampusCart home">
        <span className="brand-mark">c</span>
        campus<span>cart</span>
      </Link>
      <nav className="header-nav" aria-label="Main navigation">
        <Link href="/onboarding">How it works</Link>
        <Link href="/#browse">Browse</Link>
        <Link href="/dashboard">My activity</Link>
        <Link href="/labs">Labs</Link>
      </nav>
      <div className="header-actions">
        {data.user ? (
          <>
            <Link className="button button-light button-small" href="/products/new">
              + Sell an item
            </Link>
            <form action="/auth/signout" method="post">
              <button className="header-signin" type="submit">Sign out</button>
            </form>
          </>
        ) : (
          <>
            <Link className="header-signin" href="/login">Log in</Link>
            <Link className="button button-dark button-small" href="/signup">Join campus</Link>
          </>
        )}
      </div>
    </header>
  );
}
