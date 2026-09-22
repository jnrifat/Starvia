"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeCheck, Clock3, Radar, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  orderId: string;
  orderStatus: string;
  quoteExpiresAt: string;
  scanStatus: string;
  lastScannedAt: string | null;
};

const monitoredStatuses = new Set([
  "AWAITING_PAYMENT",
  "PAYMENT_HASH_SUBMITTED",
  "PAYMENT_REVIEW_REQUIRED",
]);

export function AutomaticPaymentStatus({
  orderId,
  orderStatus,
  quoteExpiresAt,
  scanStatus,
  lastScannedAt,
}: Props) {
  const router = useRouter();
  const monitoring = monitoredStatuses.has(orderStatus);
  const [quoteEnded, setQuoteEnded] = useState(false);

  useEffect(() => {
    function updateQuoteState() {
      setQuoteEnded(new Date(quoteExpiresAt).getTime() <= Date.now());
    }
    updateQuoteState();
    const interval = window.setInterval(updateQuoteState, 1_000);
    return () => window.clearInterval(interval);
  }, [quoteExpiresAt]);

  useEffect(() => {
    if (!monitoring) return;
    const interval = window.setInterval(() => router.refresh(), 10_000);
    return () => window.clearInterval(interval);
  }, [monitoring, router]);

  return (
    <section className="premium-card p-5 sm:p-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="micro-label">Automatic verification</p>
          <h2 className="mt-2 text-2xl font-black tracking-[-.035em]">
            {quoteEnded ? "Final confirmation check" : "We are watching for your payment"}
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
            There is no transaction hash to paste. Starvia checks the merchant wallet in the background and updates this order after an exact match.
          </p>
        </div>
        <span className="inline-flex w-fit items-center gap-2 rounded-full border border-violet-500/20 bg-violet-500/8 px-3 py-1.5 text-xs font-black text-violet-700 dark:text-violet-300">
          <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-violet-400 opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-violet-500" /></span>
          {scanStatus === "ERROR" ? "Retrying automatically" : "Monitoring active"}
        </span>
      </div>

      <div className="mt-7 grid gap-3 sm:grid-cols-3">
        {[
          [ShieldCheck, "Exact payment", "Send the amount shown above once."],
          [Radar, "Wallet scan", "The testnet wallet is checked every 30 seconds."],
          [BadgeCheck, "Instant handoff", "A match moves straight to Stars delivery."],
        ].map(([Icon, title, copy]) => {
          const StageIcon = Icon as typeof ShieldCheck;
          return <div key={String(title)} className="rounded-2xl border bg-background/70 p-4"><StageIcon className="size-5 text-violet-500" /><p className="mt-5 text-sm font-black">{String(title)}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{String(copy)}</p></div>;
        })}
      </div>

      {quoteEnded && (
        <div className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-500/20 bg-amber-500/8 p-4 text-sm leading-6 text-muted-foreground">
          <Clock3 className="mt-0.5 size-5 shrink-0 text-amber-600" />
          <p>The sending window has ended. Starvia keeps checking for three more minutes so a payment confirmed near the deadline is not cancelled by mistake.</p>
        </div>
      )}

      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="button" variant="outline" onClick={() => router.refresh()} className="rounded-full"><RefreshCw />Refresh status</Button>
        <Button asChild variant="ghost" className="rounded-full"><Link href={`/support?order=${encodeURIComponent(orderId)}`}>Payment help</Link></Button>
        {lastScannedAt && <p className="text-xs text-muted-foreground sm:ml-auto">Last checked {new Date(lastScannedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}</p>}
      </div>
    </section>
  );
}
