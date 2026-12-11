import Link from "next/link";
import type { Listing } from "@/lib/marketplace";
import { formatPrice } from "@/lib/marketplace";

const categoryEmoji: Record<string, string> = {
  Books: "📚",
  Electronics: "🎧",
  Furniture: "🪑",
  Kitchen: "🍳",
  Clothing: "👕",
  Other: "✨",
};

export function ProductCard({ listing }: { listing: Listing }) {
  return (
    <Link className="product-card" href={`/products/${listing.id}`}>
      <div
        className="product-image"
        style={
          listing.image_url
            ? { backgroundImage: `url("${listing.image_url}")` }
            : undefined
        }
      >
        {!listing.image_url && (
          <span aria-hidden="true">{categoryEmoji[listing.category] ?? "✨"}</span>
        )}
        <span className="condition-tag">{listing.condition}</span>
      </div>
      <div className="product-card-copy">
        <span className="eyebrow">{listing.category}</span>
        <h3>{listing.title}</h3>
        <p className="product-location">⌖ {listing.campus_location}</p>
        <div className="card-bottom">
          <strong>{formatPrice(listing.price)}</strong>
          <span className="seller-avatar" aria-hidden="true">
            {(listing.profiles?.full_name ?? "S").slice(0, 1).toUpperCase()}
          </span>
        </div>
      </div>
    </Link>
  );
}
