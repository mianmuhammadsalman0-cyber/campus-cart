import Link from "next/link";
import { SiteHeader } from "@/components/site-header";

export const metadata = {
  title: "Access restricted — CampusCart",
};

export default function ForbiddenPage() {
  return (
    <>
      <SiteHeader />
      <main className="content-page state-page">
        <span className="eyebrow">403 · RESTRICTED</span>
        <h1 className="page-title">That area is for campus admins.</h1>
        <p className="muted">
          Your account does not have administrator access. If you believe this is a mistake, contact the
          CampusCart team that manages your university.
        </p>
        <Link className="button button-dark" href="/dashboard">Back to my activity</Link>
      </main>
    </>
  );
}
