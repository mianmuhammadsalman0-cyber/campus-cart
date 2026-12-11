import type { SupabaseClient } from "@supabase/supabase-js";

export type Listing = {
  id: string;
  title: string;
  description: string;
  price: number;
  category: string;
  condition: string;
  campus_location: string;
  image_url: string | null;
  image_urls?: string[];
  image_paths?: string[];
  created_at: string;
  seller_id: string;
  profiles?: { full_name: string | null; campus: string | null } | null;
};

export function withPublicImages(client: SupabaseClient, listing: Listing): Listing {
  const uploadedUrls = (listing.image_paths ?? []).map(
    (path) => client.storage.from("listing-images").getPublicUrl(path).data.publicUrl,
  );
  const imageUrls = uploadedUrls.length ? uploadedUrls : listing.image_url ? [listing.image_url] : [];
  return { ...listing, image_url: imageUrls[0] ?? null, image_urls: imageUrls };
}

export const categories = [
  "Books",
  "Electronics",
  "Furniture",
  "Kitchen",
  "Clothing",
  "Other",
] as const;

export const conditions = ["New", "Like new", "Good", "Fair"] as const;

export function formatPrice(price: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(price);
}

export function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}
