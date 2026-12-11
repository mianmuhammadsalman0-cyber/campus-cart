"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function DashboardRealtime({ userId, offerIds }: { userId: string; offerIds: string[] }) {
  const router = useRouter();
  const offerFilter = offerIds.length ? `in.(${offerIds.join(",")})` : "";

  useEffect(() => {
    if (!offerFilter) return;
    const supabase = createSupabaseBrowserClient();
    const ids = new Set(offerFilter.slice(4, -1).split(","));
    const channel = supabase.channel(`user-offers-${userId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "offers", filter: offerFilter }, (payload) => {
        const offer = payload.new as { id: string; buyer_id: string; seller_id: string };
        if (ids.has(offer.id) && (offer.buyer_id === userId || offer.seller_id === userId)) {
          router.refresh();
        }
      })
      .subscribe();

    return () => { void supabase.removeChannel(channel); };
  }, [offerFilter, router, userId]);

  return null;
}
