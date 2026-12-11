import Link from "next/link";
import { ProductCard } from "@/components/product-card";
import { SiteHeader } from "@/components/site-header";
import { categories, withPublicImages, type Listing } from "@/lib/marketplace";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function Home({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const search = typeof params.q === "string" ? params.q.trim() : "";
  const category = typeof params.category === "string" ? params.category : "";
  const condition = typeof params.condition === "string" ? params.condition : "";
  const location = typeof params.location === "string" ? params.location.trim() : "";
  const minPrice = typeof params.min_price === "string" ? Number(params.min_price) : NaN;
  const maxPrice = typeof params.max_price === "string" ? Number(params.max_price) : NaN;
  const sortOption = typeof params.sort === "string" ? params.sort : "newest";
  const sort = sortOption === "price_asc" || sortOption === "price_desc" ? "price" : "created_at";
  const supabase = await createSupabaseServerClient();
  let listings: Listing[] = [];
  let listingError = "";

  if (supabase) {
    let query = supabase
      .from("listings")
      .select("id,title,description,price,category,condition,campus_location,image_url,image_paths,created_at,seller_id")
      .eq("status", "available")
      .order(sort, { ascending: sortOption !== "price_desc" })
      .limit(24);
    if (search) query = query.textSearch("search_text", search.replace(/[^\p{L}\p{N}\s'-]/gu, " "), { type: "websearch", config: "english" });
    if (categories.includes(category as (typeof categories)[number])) {
      query = query.eq("category", category);
    }
    if (["New", "Like new", "Good", "Fair"].includes(condition)) query = query.eq("condition", condition);
    if (location) query = query.ilike("campus_location", `%${location.replace(/[%_\\]/g, "\\$&")}%`);
    if (Number.isFinite(minPrice) && minPrice >= 0) query = query.gte("price", minPrice);
    if (Number.isFinite(maxPrice) && maxPrice > 0) query = query.lte("price", maxPrice);
    const { data, error } = await query;
    if (error) listingError = "Listings could not be loaded. Check your Supabase database setup.";
    else listings = (data ?? []).map((listing) => withPublicImages(supabase, listing as Listing));
  }

  return (
    <main>
      <SiteHeader />
      <section className="hero">
        <div className="hero-copy">
          <div className="hero-kicker"><span className="live-dot" /> THE MARKETPLACE, BY STUDENTS</div>
          <h1>Good finds.<br /><span>Good people.</span></h1>
          <p>Pass it on, campus to campus. Find what you need from students just around the corner.</p>
          <a className="button button-dark hero-cta" href="#browse">Explore the marketplace <span>↘</span></a>
          <Link className="hero-onboarding-link" href="/onboarding">New here? Take a quick look around →</Link>
          <div className="hero-proof"><span className="avatar-stack">● ● ●</span><span>Made for campus life</span><span className="proof-divider" /> <span>Buy local. Keep it moving.</span></div>
        </div>
        <div className="hero-art" aria-label="A curated collection of student essentials">
          <div className="art-sun" />
          <div className="art-note"><span>THE<br />NEXT<br />CHAPTER</span><b>↗</b></div>
          <div className="art-book"><i>DESIGN<br />YOUR<br />DAYS</i></div>
          <div className="art-lamp"><span /><i /></div>
          <div className="art-coffee"><i>☕</i></div>
          <div className="art-caption">YOUR NEXT<br />FIND IS CLOSE.</div>
          <span className="art-spark spark-one">✳</span><span className="art-spark spark-two">✦</span>
        </div>
        <div className="hero-sticker">GOOD<br />STUFF<br /><b>↙</b></div>
      </section>

      <section className="trust-strip" aria-label="Marketplace benefits">
        <div><span>✳</span><strong>Campus-close finds</strong><small>Meet up right where you are</small></div>
        <div><span>♡</span><strong>Student to student</strong><small>Keep good things in good hands</small></div>
        <div><span>↗</span><strong>Easy on your wallet</strong><small>Better finds, friendlier prices</small></div>
      </section>

      <section className="market-section" id="browse">
        <div className="section-heading">
          <div><span className="eyebrow">THE CAMPUS FINDS</span><h2>Good things, <em>going around.</em></h2></div>
          <p>Pre-loved, well-loved, ready for what’s next.</p>
        </div>
        <form className="search-bar" action="/" method="get">
          <label className="search-input"><span aria-hidden="true">⌕</span><input aria-label="Search listings" name="q" defaultValue={search} placeholder="What are you looking for?" /></label>
          <select aria-label="Category" name="category" defaultValue={category}><option value="">All categories</option>{categories.map((item) => <option key={item}>{item}</option>)}</select>
          <select aria-label="Condition" name="condition" defaultValue={condition}><option value="">Any condition</option><option>New</option><option>Like new</option><option>Good</option><option>Fair</option></select>
          <input className="filter-number" name="min_price" type="number" min="0" step="1" aria-label="Minimum price" placeholder="Min $" defaultValue={typeof params.min_price === "string" ? params.min_price : ""} />
          <input className="filter-number" name="max_price" type="number" min="0" step="1" aria-label="Maximum price" placeholder="Max $" defaultValue={typeof params.max_price === "string" ? params.max_price : ""} />
          <input className="filter-location" name="location" aria-label="Campus building" placeholder="Campus building" defaultValue={location} />
          <select aria-label="Sort listings" name="sort" defaultValue={sortOption}><option value="newest">Newest first</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></select>
          <button className="button button-dark" type="submit">Find a good thing <span>→</span></button>
        </form>
        {!supabase && <div className="setup-notice"><strong>Connect your campus to get started.</strong> Add your Supabase URL and anon key to <code>.env.local</code>, then apply the migration in <code>supabase/migrations</code>. <Link href="/signup">See signup</Link>.</div>}
        {listingError && <p className="inline-error" role="alert">{listingError}</p>}
        {supabase && !listingError && listings.length === 0 && (
          <div className="empty-state"><div>✳</div><h3>No finds just yet</h3><p>Try another search or be the first to list something on your campus.</p><Link className="button button-dark" href="/signup">Join and list an item →</Link></div>
        )}
        {listings.length > 0 && <div className="product-grid">{listings.map((listing) => <ProductCard key={listing.id} listing={listing} />)}</div>}
        <div className="market-bottom"><span>GOOD THINGS FIND NEW HOMES.</span><Link href="/products/new">Have something to pass on? <b>List it here ↗</b></Link></div>
      </section>
      <footer className="site-footer"><Link href="/" className="brand"><span className="brand-mark">c</span> campus<span>cart</span></Link><span>Made for the campus community.</span><span>© {new Date().getFullYear()} CampusCart</span></footer>
    </main>
  );
}
