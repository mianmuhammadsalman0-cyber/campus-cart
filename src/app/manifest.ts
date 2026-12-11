import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CampusCart",
    short_name: "CampusCart",
    description: "A verified student-to-student campus marketplace.",
    start_url: "/",
    display: "standalone",
    background_color: "#faf9f5",
    theme_color: "#d8ef9e",
    icons: [
      { src: "/campus-cart-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/campus-cart-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/campus-cart-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
