import Link from "next/link";

export default function OfflinePage() {
  return <main className="content-page offline-page">
    <span className="eyebrow">CAMPUSCART · OFFLINE</span>
    <h1 className="page-title">You’re offline right now.</h1>
    <p className="muted">Reconnect to browse current listings, send messages, or check escrow status. CampusCart never stores marketplace data for offline use.</p>
    <Link className="button button-dark" href="/">Try again</Link>
  </main>;
}
