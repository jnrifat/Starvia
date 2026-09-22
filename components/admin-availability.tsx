"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock3, LoaderCircle, Radio, UserRoundCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type Availability = {
  is_available: boolean;
  active_admin_count: number;
  next_shift_starts_at: string | null;
  ready_order_count: number;
  estimated_delivery_min_minutes: number | null;
  estimated_delivery_max_minutes: number | null;
  recent_completed_sample_size: number;
};

function nextShiftLabel(value: string | null) {
  if (!value) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dhaka",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

export function AdminAvailability({ compact = false }: { compact?: boolean }) {
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data, error } = await supabase.rpc("get_admin_availability");
    if (error || !data?.[0]) {
      setFailed(true);
      return;
    }
    setAvailability(data[0] as Availability);
    setFailed(false);
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const interval = window.setInterval(() => void load(), 45_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [load]);

  if (!availability && !failed) {
    return (
      <div className={`flex items-center gap-2 rounded-xl border bg-muted/35 text-muted-foreground ${compact ? "px-3 py-2 text-xs" : "p-4 text-sm"}`}>
        <LoaderCircle className="size-4 animate-spin" /> Checking delivery-team availability…
      </div>
    );
  }

  if (failed || !availability) {
    return (
      <div className={`flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/8 text-amber-800 dark:text-amber-200 ${compact ? "px-3 py-2 text-xs" : "p-4 text-sm"}`}>
        <Clock3 className="size-4" /> Availability is updating. Orders remain tracked in your dashboard.
      </div>
    );
  }

  const nextShift = nextShiftLabel(availability.next_shift_starts_at);
  const estimate = availability.estimated_delivery_min_minutes && availability.estimated_delivery_max_minutes
    ? `${availability.estimated_delivery_min_minutes}–${availability.estimated_delivery_max_minutes} min`
    : null;
  const queueLabel = `${availability.ready_order_count} verified order${availability.ready_order_count === 1 ? "" : "s"} in the delivery queue`;
  if (availability.is_available) {
    return (
      <div className={`flex items-start gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/8 text-emerald-900 dark:text-emerald-100 ${compact ? "px-3 py-2 text-xs" : "p-4 text-sm"}`}>
        <span className="relative mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-emerald-500/15">
          <Radio className="size-3.5" />
          <span className="absolute right-0 top-0 size-2 rounded-full bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,.8)]" />
        </span>
        <div>
          <p className="font-black">Delivery team online</p>
          {compact ? <p className="mt-0.5 opacity-75">{estimate ? `Estimated delivery ${estimate}` : queueLabel}</p> : <p className="mt-1 leading-5 opacity-75">{availability.active_admin_count} administrator{availability.active_admin_count === 1 ? " is" : "s are"} on duty · {queueLabel}{estimate ? ` · estimated delivery ${estimate}` : ""}. The estimate updates with the live queue and recent delivery times.</p>}
        </div>
      </div>
    );
  }

  return (
    <div className={`flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/8 text-amber-900 dark:text-amber-100 ${compact ? "px-3 py-2 text-xs" : "p-4 text-sm"}`}>
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-amber-500/15"><UserRoundCheck className="size-3.5" /></span>
      <div>
        <p className="font-black">No administrator is currently on duty</p>
        {compact ? <p className="mt-0.5 opacity-75">{nextShift ? `Next rostered shift: ${nextShift}` : "Delivery resumes when an administrator checks in."}</p> : <p className="mt-1 leading-5 opacity-75">You can still create and pay for an order. {queueLabel}. Manual Stars delivery begins when the next administrator checks in{nextShift ? `; the next rostered shift starts ${nextShift} (Dhaka time)` : ""}.</p>}
      </div>
    </div>
  );
}
