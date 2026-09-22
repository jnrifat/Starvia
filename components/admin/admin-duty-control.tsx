"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Clock3, Coffee, LoaderCircle, Power, Radio } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

type DutyStatus = "ON_DUTY" | "AWAY" | "OFFLINE";

const labels: Record<DutyStatus, string> = {
  ON_DUTY: "On duty",
  AWAY: "Away",
  OFFLINE: "Off duty",
};

export function AdminDutyControl({
  initialStatus,
  nextShift,
}: {
  initialStatus: DutyStatus;
  nextShift: string | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<DutyStatus>(initialStatus);
  const [pending, setPending] = useState<DutyStatus | null>(null);
  const [error, setError] = useState("");

  async function update(nextStatus: DutyStatus) {
    setPending(nextStatus);
    setError("");
    const supabase = createClient();
    const { error: rpcError } = await supabase.rpc("set_admin_presence", { p_status: nextStatus });
    setPending(null);
    if (rpcError) {
      setError("Your duty status could not be updated. Refresh and try again.");
      return;
    }
    setStatus(nextStatus);
    router.refresh();
  }

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[.055] p-4 text-white">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <span className={`relative grid size-10 place-items-center rounded-xl ${status === "ON_DUTY" ? "bg-emerald-400/15 text-emerald-300" : status === "AWAY" ? "bg-amber-400/15 text-amber-300" : "bg-white/8 text-slate-400"}`}>
            <Radio className="size-4" />
            {status === "ON_DUTY" && <span className="absolute right-1 top-1 size-2 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,.9)]" />}
          </span>
          <div>
            <p className="text-sm font-black">{labels[status]}</p>
            <p className="mt-0.5 text-xs text-slate-400">{status === "ON_DUTY" ? "Customers can see that delivery staff are available." : nextShift ? `Next shift: ${nextShift}` : "No upcoming shift is scheduled."}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => void update("ON_DUTY")} disabled={pending !== null || status === "ON_DUTY"} className="rounded-full bg-emerald-500 text-white hover:bg-emerald-600"><Power />{pending === "ON_DUTY" ? <LoaderCircle className="animate-spin" /> : "Go on duty"}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => void update("AWAY")} disabled={pending !== null || status === "AWAY"} className="rounded-full text-slate-300 hover:bg-white/10 hover:text-white"><Coffee /> Away</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => void update("OFFLINE")} disabled={pending !== null || status === "OFFLINE"} className="rounded-full text-slate-300 hover:bg-white/10 hover:text-white"><Clock3 /> End shift</Button>
        </div>
      </div>
      {error && <p className="mt-3 text-xs font-semibold text-rose-300">{error}</p>}
    </div>
  );
}
