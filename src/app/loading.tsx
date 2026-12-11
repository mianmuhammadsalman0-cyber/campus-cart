export default function Loading() {
  return (
    <main className="content-page" aria-busy="true" aria-label="Loading CampusCart">
      <div className="loading-kicker" />
      <div className="loading-title" />
      <div className="loading-copy" />
      <div className="loading-grid">
        {[0, 1, 2, 3].map((item) => <div className="loading-card" key={item}><div /><span /><span /></div>)}
      </div>
    </main>
  );
}
