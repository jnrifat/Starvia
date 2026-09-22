"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, CircleAlert, Copy, ExternalLink, LockKeyhole, LoaderCircle, PackageCheck, ShieldCheck, UserRoundCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

type Props = {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  recipientUsername: string;
  recipientDisplayName: string;
  starsQuantity: number;
  salePriceUsd: number;
  estimatedProfitUsd: number;
  currentAdminId: string;
  isMasterAdmin: boolean;
  initialClaim: {
    adminId: string;
    adminName: string;
    expiresAt: string;
  } | null;
};

type FunctionResponse = {
  fulfillment?: {
    status: string;
    realizedProfitUsd: string | number;
    actualCostUsd: string | number;
    networkFeeUsd: string | number;
  };
  error?: string;
};

const deliverableStatuses = new Set([
  "PAYMENT_MATCHED",
  "PAYMENT_APPROVED",
  "READY_FOR_FULFILLMENT",
  "RECIPIENT_REVIEW_REQUIRED",
  "PROCESSING",
  "PURCHASED",
  "DELIVERED",
]);

export function AdminFulfillmentActions({
  orderId,
  orderNumber,
  orderStatus,
  recipientUsername,
  recipientDisplayName,
  starsQuantity,
  salePriceUsd,
  estimatedProfitUsd,
  currentAdminId,
  isMasterAdmin,
  initialClaim,
}: Props) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState<"username" | "stars" | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [claim, setClaim] = useState(initialClaim);
  const [claimPending, setClaimPending] = useState(false);
  const [claimActive, setClaimActive] = useState(Boolean(initialClaim));

  const ownsClaim = claimActive && claim?.adminId === currentAdminId;

  useEffect(() => {
    if (!claim) return;
    const remaining = Math.max(0, new Date(claim.expiresAt).getTime() - Date.now());
    const timeout = window.setTimeout(() => setClaimActive(false), remaining);
    return () => window.clearTimeout(timeout);
  }, [claim]);

  useEffect(() => {
    if (!ownsClaim) return;
    const heartbeat = async () => {
      const supabase = createClient();
      const { data } = await supabase.rpc("admin_claim_heartbeat", { p_order_id: orderId });
      if (data) {
        setClaim((current) => current ? { ...current, expiresAt: String(data) } : current);
        setClaimActive(true);
      }
    };
    const interval = window.setInterval(() => void heartbeat(), 60_000);
    return () => window.clearInterval(interval);
  }, [orderId, ownsClaim]);

  async function claimOrder() {
    setClaimPending(true);
    setError("");
    const supabase = createClient();
    const { data, error: rpcError } = await supabase.rpc("admin_claim_order", { p_order_id: orderId });
    setClaimPending(false);
    if (rpcError || !data?.[0]) {
      if (rpcError?.message.includes("ADMIN_NOT_ON_DUTY")) setError("Go on duty from the operations page before claiming an order.");
      else if (rpcError?.message.includes("ORDER_ALREADY_CLAIMED")) setError("Another administrator has already claimed this order. Refresh to see the current owner.");
      else setError("This order could not be claimed. Refresh and try again.");
      return;
    }
    const next = data[0] as { admin_id: string; admin_name: string; expires_at: string };
    setClaim({ adminId: next.admin_id, adminName: next.admin_name, expiresAt: next.expires_at });
    setClaimActive(true);
    router.refresh();
  }

  async function releaseClaim() {
    setClaimPending(true);
    setError("");
    const supabase = createClient();
    const { data, error: rpcError } = await supabase.rpc("admin_release_order_claim", {
      p_order_id: orderId,
      p_reason: isMasterAdmin && claim?.adminId !== currentAdminId ? "MASTER_ADMIN_RELEASE" : "RELEASED_BY_ADMIN",
    });
    setClaimPending(false);
    if (rpcError || !data) {
      setError("The order claim could not be released.");
      return;
    }
    setClaim(null);
    setClaimActive(false);
    router.refresh();
  }

  async function copyValue(kind: "username" | "stars", value: string) {
    await navigator.clipboard.writeText(value);
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 1_500);
  }

  async function completeDelivery() {
    if (submitting) return;
    setError("");
    setSuccess("");

    setSubmitting(true);
    const supabase = createClient();
    const { data, error: functionError } = await supabase.functions.invoke<FunctionResponse>(
      "admin-manage-fulfillment",
      {
        body: {
          orderId,
          action: "COMPLETE_DELIVERY",
          starsPurchased: starsQuantity,
        },
      },
    );
    setSubmitting(false);

    if (functionError || !data?.fulfillment) {
      const context = (functionError as { context?: Response } | null)?.context;
      const payload = context
        ? await context.clone().json().catch(() => null) as { error?: string } | null
        : null;
      setError(payload?.error ?? data?.error ?? "The delivery could not be completed. Refresh and try again.");
      return;
    }

    setSuccess(isMasterAdmin ? `${orderNumber} is completed. Recorded profit: $${Number(data.fulfillment.realizedProfitUsd).toFixed(2)}.` : `${orderNumber} is completed and removed from the active delivery queue.`);
    router.refresh();
  }

  if (orderStatus === "COMPLETED") {
    return (
      <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/8 p-5 text-sm leading-6 text-emerald-950 dark:text-emerald-100">
        <div className="flex items-center gap-2 font-black"><PackageCheck className="size-5" /> Stars delivered and order completed</div>
        <p className="mt-2 opacity-75">The delivery is recorded using the order&apos;s estimated Fragment cost. Transaction fees are excluded during testnet testing.</p>
      </div>
    );
  }

  if (!deliverableStatuses.has(orderStatus)) {
    return <div className="rounded-2xl border bg-muted/45 p-4 text-sm text-muted-foreground">Delivery becomes available after the payment is verified automatically.</div>;
  }

  if (!ownsClaim) {
    const activeClaim = claimActive ? claim : null;
    const claimedBySomeoneElse = Boolean(activeClaim);
    return (
      <div className="space-y-4">
        {error && <Alert variant="destructive" className="border-destructive/30 bg-destructive/6"><CircleAlert /><AlertTitle>Order not claimed</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
        <div className={`rounded-2xl border p-5 ${claimedBySomeoneElse ? "border-amber-500/25 bg-amber-500/8" : "border-violet-500/25 bg-violet-500/8"}`}>
          <div className="flex items-start gap-3">
            <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${claimedBySomeoneElse ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-violet-500/15 text-violet-700 dark:text-violet-300"}`}>{claimedBySomeoneElse ? <LockKeyhole className="size-5" /> : <UserRoundCheck className="size-5" />}</span>
            <div><p className="font-black">{claimedBySomeoneElse ? `Claimed by ${activeClaim?.adminName}` : "Claim this order before purchasing"}</p><p className="mt-1 text-sm leading-6 text-muted-foreground">{claimedBySomeoneElse ? "The claim prevents two administrators from purchasing the same Stars order. It expires automatically if the administrator leaves it unattended." : "Claiming locks this order to you while you complete the manual Fragment purchase."}</p></div>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            {!claimedBySomeoneElse && <Button type="button" onClick={() => void claimOrder()} disabled={claimPending} className="rounded-full"><ShieldCheck />{claimPending ? "Claiming…" : "Claim order"}</Button>}
            {claimedBySomeoneElse && isMasterAdmin && <Button type="button" variant="outline" onClick={() => void releaseClaim()} disabled={claimPending} className="rounded-full">{claimPending ? "Releasing…" : "Release as master admin"}</Button>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && <Alert variant="destructive" className="border-destructive/30 bg-destructive/6"><CircleAlert /><AlertTitle>Delivery not completed</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {success && <Alert className="border-emerald-500/30 bg-emerald-500/8 text-emerald-950 dark:text-emerald-100"><BadgeCheck /><AlertTitle>Order completed</AlertTitle><AlertDescription>{success}</AlertDescription></Alert>}

      <div className="overflow-hidden rounded-2xl border border-violet-400/25 bg-gradient-to-br from-violet-500/10 via-background to-teal-500/8">
        <div className="grid gap-5 p-5 sm:grid-cols-[1fr_auto] sm:items-center">
          <div>
            <p className="text-xs font-black uppercase tracking-[.16em] text-violet-600 dark:text-violet-300">Fragment delivery</p>
            <p className="mt-2 text-xl font-black">{starsQuantity.toLocaleString()} Stars → @{recipientUsername}</p>
            <p className="mt-1 text-sm text-muted-foreground">Recipient locked when the order was created: {recipientDisplayName}</p>
          </div>
          <Button asChild className="h-11 rounded-full bg-[#0f172a] px-5 text-white hover:bg-[#1e293b]">
            <a href="https://fragment.com/stars" target="_blank" rel="noreferrer">Open Fragment <ExternalLink /></a>
          </Button>
        </div>
        <div className="flex flex-wrap gap-2 border-t bg-background/55 p-3">
          <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={() => void copyValue("username", recipientUsername)}><Copy />{copied === "username" ? "Username copied" : "Copy username"}</Button>
          <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={() => void copyValue("stars", String(starsQuantity))}><Copy />{copied === "stars" ? "Amount copied" : "Copy Stars amount"}</Button>
        </div>
      </div>

      <div>
        <div className="flex items-end justify-between gap-4">
          <div><p className="font-black">Confirm delivery</p><p className="mt-1 text-sm text-muted-foreground">For testnet testing, confirm after the Stars are marked as delivered. No purchase transaction or fee entry is required.</p></div>
        </div>
        {isMasterAdmin && <div className="mt-5 grid gap-3 rounded-2xl bg-muted/55 p-4 text-sm sm:grid-cols-2">
          <div><p className="text-muted-foreground">Revenue</p><p className="mt-1 font-black">${salePriceUsd.toFixed(2)}</p></div>
          <div><p className="text-muted-foreground">Estimated profit</p><p className="mt-1 font-black">${estimatedProfitUsd.toFixed(2)}</p></div>
        </div>}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button type="button" onClick={() => void completeDelivery()} disabled={submitting} className="h-11 rounded-full bg-emerald-600 px-6 text-white hover:bg-emerald-700">
            {submitting ? <><LoaderCircle className="animate-spin" /> Completing…</> : <><PackageCheck /> Confirm Stars delivered</>}
          </Button>
          <Button type="button" variant="ghost" onClick={() => void releaseClaim()} disabled={submitting || claimPending} className="h-11 rounded-full text-muted-foreground">Release order</Button>
        </div>
      </div>
    </div>
  );
}
