"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, Copy, ExternalLink, Gift, RefreshCw, RotateCcw, ShieldCheck, X } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { formatDhakaDate, money } from "@/lib/admin-profit-sharing";

type Redemption = {
  id: string;
  redemption_number: string;
  user_id: string;
  recipient_username: string;
  recipient_telegram_user_id: string | number;
  recipient_display_name: string;
  points_redeemed: string | number;
  stars_quantity: number;
  estimated_cost_usd: string | number;
  status: "READY_FOR_DELIVERY" | "COMPLETED" | "CANCELLED";
  claimed_by: string | null;
  claimed_at: string | null;
  claim_expires_at: string | null;
  completed_by: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  created_at: string;
};

async function invoke(body: Record<string, unknown>) {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke<{ message?: string; error?: string }>(
    "manage-loyalty-redemption",
    { body },
  );
  if (error || data?.error) {
    const context = (error as { context?: Response } | null)?.context;
    const payload = context ? await context.clone().json().catch(() => null) as { error?: string } | null : null;
    throw new Error(payload?.error ?? data?.error ?? "The loyalty action could not be completed.");
  }
  return data;
}

export function AdminLoyaltyActions({ redemptions, currentAdminId, isMasterAdmin, onDuty, currentTime, staffNames }: {
  redemptions: Redemption[];
  currentAdminId: string;
  isMasterAdmin: boolean;
  onDuty: boolean;
  currentTime: string;
  staffNames: Record<string, string>;
}) {
  const router = useRouter();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const ready = redemptions.filter((redemption) => redemption.status === "READY_FOR_DELIVERY");
  const history = redemptions.filter((redemption) => redemption.status !== "READY_FOR_DELIVERY").slice(0, 30);

  async function action(redemptionId: string, nextAction: "CLAIM" | "RELEASE" | "COMPLETE" | "CANCEL") {
    setPending(`${nextAction}-${redemptionId}`);
    setError("");
    setSuccess("");
    try {
      const data = await invoke({
        action: nextAction,
        redemptionId,
        cancellationReason: "Cancelled by Master Admin; loyalty points returned",
      });
      setPending("");
      setSuccess(data?.message ?? "Loyalty reward updated.");
      router.refresh();
    } catch (cause) {
      setPending("");
      setError(cause instanceof Error ? cause.message : "The loyalty action could not be completed.");
    }
  }

  async function copy(value: string, label: string) {
    await navigator.clipboard.writeText(value);
    setError("");
    setSuccess(`${label} copied.`);
  }

  return (
    <section id="loyalty-rewards" className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"><Gift className="size-5" /></span><div><p className="text-xl font-black tracking-tight">Loyalty reward queue</p><p className="mt-1 text-sm text-muted-foreground">Claim, buy through Fragment, and confirm delivery. Completion charges 40% to the Master Admin and shares 60% equally across active regular admins.</p></div></div></div><Badge variant="outline" className="w-fit rounded-full">{ready.length} awaiting delivery</Badge></div>
      {(error || success) && <Alert className={`mt-5 ${error ? "border-rose-500/30 bg-rose-500/8" : "border-emerald-500/30 bg-emerald-500/8"}`}>{success ? <BadgeCheck className="text-emerald-600" /> : <X className="text-rose-600" />}<AlertTitle>{success ? "Saved" : "Action not completed"}</AlertTitle><AlertDescription>{success || error}</AlertDescription></Alert>}

      <div className="mt-6 grid gap-3">
        {ready.map((redemption) => {
          const claimActive = Boolean(redemption.claimed_by && redemption.claim_expires_at && new Date(redemption.claim_expires_at).getTime() > new Date(currentTime).getTime());
          const owned = claimActive && redemption.claimed_by === currentAdminId;
          const assignedName = redemption.claimed_by ? staffNames[redemption.claimed_by] ?? "another administrator" : null;
          return <article key={redemption.id} className="rounded-2xl border bg-card p-4"><div className="grid gap-4 lg:grid-cols-[1.15fr_1fr_auto] lg:items-center"><div><p className="font-black">{redemption.stars_quantity.toLocaleString()} reward Stars → @{redemption.recipient_username}</p><p className="mt-1 text-xs text-muted-foreground">{redemption.recipient_display_name} · Telegram ID {redemption.recipient_telegram_user_id}</p><p className="mt-2 font-mono text-xs text-muted-foreground">{redemption.redemption_number} · {formatDhakaDate(redemption.created_at)}</p></div><div><p className="text-sm font-black">{Number(redemption.points_redeemed).toLocaleString()} points redeemed</p><p className="mt-1 text-xs text-muted-foreground">Estimated company expense {money(redemption.estimated_cost_usd)}</p><p className="mt-1 text-xs text-muted-foreground">Completing delivery freezes the funding roster and account charges.</p>{claimActive && <p className="mt-1 text-xs font-bold text-cyan-700 dark:text-cyan-300">Claimed by {owned ? "you" : assignedName}</p>}</div><div className="flex flex-wrap gap-2 lg:justify-end">
            {!owned && !claimActive && <Button size="sm" disabled={pending !== "" || !onDuty} onClick={() => void action(redemption.id, "CLAIM")} className="rounded-full"><ShieldCheck />{pending === `CLAIM-${redemption.id}` ? "Claiming…" : "Claim reward"}</Button>}
            {owned && <><Button asChild size="sm" variant="outline" className="rounded-full"><a href="https://fragment.com/stars" target="_blank" rel="noreferrer">Fragment <ExternalLink /></a></Button><Button size="sm" variant="outline" onClick={() => void copy(redemption.recipient_username, "Username")} className="rounded-full"><Copy />Username</Button><Button size="sm" variant="outline" onClick={() => void copy(String(redemption.stars_quantity), "Stars amount")} className="rounded-full"><Copy />Stars</Button><Button size="sm" disabled={pending !== ""} onClick={() => void action(redemption.id, "COMPLETE")} className="rounded-full"><BadgeCheck />{pending === `COMPLETE-${redemption.id}` ? "Saving…" : "Confirm delivered"}</Button><Button size="sm" variant="ghost" disabled={pending !== ""} onClick={() => void action(redemption.id, "RELEASE")} className="rounded-full"><RotateCcw />Release</Button><Button size="sm" variant="ghost" disabled={pending !== ""} onClick={() => void action(redemption.id, "CLAIM")} className="rounded-full"><RefreshCw />Renew</Button></>}
            {claimActive && !owned && isMasterAdmin && <Button size="sm" variant="outline" disabled={pending !== ""} onClick={() => void action(redemption.id, "RELEASE")} className="rounded-full">Release claim</Button>}
            {isMasterAdmin && <AlertDialog><AlertDialogTrigger asChild><Button size="sm" variant="ghost" disabled={pending !== ""} className="rounded-full text-rose-600">Cancel</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Cancel this loyalty reward?</AlertDialogTitle><AlertDialogDescription>The reward will leave the delivery queue and all redeemed points will be returned to the customer.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep reward</AlertDialogCancel><AlertDialogAction onClick={() => void action(redemption.id, "CANCEL")} className="bg-rose-600 text-white hover:bg-rose-700">Cancel and return points</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>}
          </div></div></article>;
        })}
        {ready.length === 0 && <div className="rounded-2xl border border-dashed px-5 py-12 text-center"><BadgeCheck className="mx-auto size-7 text-emerald-600" /><p className="mt-3 font-black">No loyalty rewards waiting</p><p className="mt-1 text-sm text-muted-foreground">New customer redemptions will appear here automatically.</p></div>}
      </div>

      {history.length > 0 && <div className="mt-7 border-t pt-6"><div className="flex items-center justify-between gap-4"><p className="font-black">Recent reward history</p><Badge variant="outline" className="rounded-full">{history.length} records</Badge></div><div className="mt-4 grid gap-2">{history.map((redemption) => <article key={redemption.id} className="flex flex-col justify-between gap-3 rounded-xl bg-muted/35 px-4 py-3 sm:flex-row sm:items-center"><div><p className="text-sm font-black">{redemption.redemption_number} · {redemption.stars_quantity.toLocaleString()} Stars → @{redemption.recipient_username}</p><p className="mt-1 text-xs text-muted-foreground">{redemption.status === "COMPLETED" ? `Delivered by ${redemption.completed_by ? staffNames[redemption.completed_by] ?? "former administrator" : "administrator"} · ${formatDhakaDate(redemption.completed_at ?? redemption.created_at)}` : `${redemption.cancellation_reason ?? "Cancelled"} · ${formatDhakaDate(redemption.cancelled_at ?? redemption.created_at)}`}</p></div><Badge variant={redemption.status === "COMPLETED" ? "default" : "outline"} className={`w-fit rounded-full ${redemption.status === "COMPLETED" ? "bg-emerald-600 text-white" : "border-rose-500/30 text-rose-700 dark:text-rose-300"}`}>{redemption.status === "COMPLETED" ? "Delivered" : "Points returned"}</Badge></article>)}</div></div>}
    </section>
  );
}
