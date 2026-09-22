"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export function OrderRealtimeRefresh({ orderId, includeLoyalty = false }: { orderId?: string; includeLoyalty?: boolean }) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let refreshTimer: number | undefined;
    const changeFilter = orderId
      ? { event: "UPDATE" as const, schema: "public", table: "orders", filter: `id=eq.${orderId}` }
      : { event: "*" as const, schema: "public", table: "orders" };

    let channel = supabase
      .channel(`starvia-orders-${orderId ?? "dashboard"}`)
      .on("postgres_changes", changeFilter, () => {
        window.clearTimeout(refreshTimer);
        refreshTimer = window.setTimeout(() => router.refresh(), 350);
      });
    if (includeLoyalty) {
      channel = channel
        .on("postgres_changes", { event: "*", schema: "public", table: "loyalty_accounts" }, () => {
          window.clearTimeout(refreshTimer);
          refreshTimer = window.setTimeout(() => router.refresh(), 350);
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "loyalty_redemptions" }, () => {
          window.clearTimeout(refreshTimer);
          refreshTimer = window.setTimeout(() => router.refresh(), 350);
        });
    }
    channel.subscribe();

    return () => {
      window.clearTimeout(refreshTimer);
      void supabase.removeChannel(channel);
    };
  }, [includeLoyalty, orderId, router]);

  return null;
}
