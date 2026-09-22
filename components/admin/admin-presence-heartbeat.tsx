"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

export function AdminPresenceHeartbeat() {
  useEffect(() => {
    const heartbeat = async () => {
      if (document.visibilityState !== "visible") return;
      const supabase = createClient();
      await supabase.rpc("admin_presence_heartbeat");
    };
    void heartbeat();
    const interval = window.setInterval(() => void heartbeat(), 45_000);
    document.addEventListener("visibilitychange", heartbeat);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", heartbeat);
    };
  }, []);

  return null;
}
