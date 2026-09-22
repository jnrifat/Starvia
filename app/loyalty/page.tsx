import { RecordPagination } from "@/components/record-pagination";
import { recordPage } from "@/lib/record-page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, CircleCheck, Gift, History, Sparkles, Star, WalletCards } from "lucide-react";
import { CustomerShell } from "@/components/customer-shell";
import { LoyaltyEarningNotice } from "@/components/loyalty-earning-notice";
import { loyaltyEarningRate } from "@/lib/loyalty-earning";
import { LoyaltyRedemptionForm } from "@/components/loyalty-redemption-form";
import { OrderRealtimeRefresh } from "@/components/order-realtime-refresh";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { customerAccountIsSuspended, loadCustomerAccess } from "@/lib/customer-access";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDhakaDate } from "@/lib/admin-profit-sharing";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const statusLabel: Record<string, string> = {
  READY_FOR_DELIVERY: "Awaiting delivery",
  COMPLETED: "Delivered",
  CANCELLED: "Cancelled · points returned",
};

const entryLabel: Record<string, string> = {
  PURCHASE_EARN: "Completed purchase",
  REDEMPTION_DEBIT: "Stars reward redeemed",
  REDEMPTION_REFUND: "Cancelled reward returned",
  ADMIN_ADJUSTMENT: "Master Admin correction",
};

export default async function LoyaltyPage({searchParams}:{searchParams:Promise<{page?:string}>}) {
  const page=recordPage((await searchParams).page);
  const offset=(page-1)*25;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/loyalty");
  if (user.app_metadata?.role === "admin") redirect("/admin");
  const access = await loadCustomerAccess(supabase);
  if (customerAccountIsSuspended(access) || access.rewardsBlocked) {
    redirect("/account-restricted?area=rewards");
  }

  const results = await Promise.all([
    supabase.from("loyalty_accounts")
      .select("points_balance,lifetime_points_earned,lifetime_points_redeemed")
      .eq("user_id", user.id).maybeSingle(),
    supabase.from("loyalty_redemptions")
      .select("id,redemption_number,recipient_username,recipient_display_name,recipient_telegram_user_id,points_redeemed,stars_quantity,status,created_at,completed_at,cancelled_at,cancellation_reason")
      .order("created_at", { ascending: false }).order("id",{ascending:false}).range(offset,offset+24),
    supabase.from("loyalty_point_entries")
      .select("id,entry_type,source_order_id,redemption_id,adjustment_id,points_delta,resulting_balance,created_at")
      .order("created_at", { ascending: false }).order("id",{ascending:false}).range(offset,offset+24),
    supabase.rpc("customer_activity_totals",{p_customer_id:user.id}),
  ]);
  const { data: earningSettings } = await supabase.from("loyalty_earning_settings").select("points_per_star").eq("id", true).single();
  if(results.some(result=>result.error)) throw new Error("Loyalty records could not load.");
  const [{data:account},{data:redemptions},{data:entries},{data:totalsData}] = results;
  const totals=totalsData as Record<string,number>;
  const pointsBalance = Number(account?.points_balance ?? 0);
  const lifetimeEarned = Number(account?.lifetime_points_earned ?? 0);
  const lifetimeRedeemed = Number(account?.lifetime_points_redeemed ?? 0);
  const rewardRows = redemptions ?? [];
  const ledgerRows = entries ?? [];
  const deliveredStars = totals.redeemedStars;

  return (
    <CustomerShell>
      <OrderRealtimeRefresh includeLoyalty />
      <div className="mx-auto max-w-7xl px-5 py-9 sm:px-8 sm:py-14">
        <section className="relative overflow-hidden rounded-[2rem] bg-ink p-7 text-white sm:p-10">
          <div className="brand-orbit absolute -right-20 -top-24 size-72 opacity-70" />
          <div className="relative flex flex-col justify-between gap-7 lg:flex-row lg:items-end">
            <div><p className="text-xs font-black uppercase tracking-[.2em] text-violet-300">Starvia loyalty</p><h1 className="mt-4 text-4xl font-black tracking-[-.055em] sm:text-5xl">Stars earn more Stars.</h1><div className="mt-4 max-w-2xl text-sm leading-6 text-white/75"><LoyaltyEarningNotice rate={loyaltyEarningRate(earningSettings?.points_per_star)} /></div></div>
            <Button asChild size="lg" className="h-12 w-fit rounded-full bg-white px-6 text-slate-950 hover:bg-white/90"><Link href="/buy"><Star />Buy Stars</Link></Button>
          </div>
          <div className="relative mt-9 grid gap-3 sm:grid-cols-3">
            {[["Available points", pointsBalance.toLocaleString(undefined, { maximumFractionDigits: 2 }), WalletCards], ["Lifetime earned", lifetimeEarned.toLocaleString(undefined, { maximumFractionDigits: 2 }), Sparkles], ["Reward Stars delivered", deliveredStars.toLocaleString(), Gift]].map(([label, value, Icon]) => {
              const MetricIcon = Icon as typeof Gift;
              return <article key={String(label)} className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><div className="flex items-center justify-between"><p className="text-xs font-bold text-white/50">{String(label)}</p><MetricIcon className="size-4 text-violet-300" /></div><p className="mt-5 text-3xl font-black">{String(value)}</p></article>;
            })}
          </div>
        </section>

        <div className="mt-8 grid gap-6 lg:grid-cols-[.8fr_1.2fr]">
          <section className="premium-card p-5 sm:p-7">
            <div className="flex items-start gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-violet-500/10 text-violet-600"><Gift className="size-5" /></span><div><p className="eyebrow">Redeem points</p><h2 className="mt-1 text-2xl font-black tracking-tight">Create a Stars reward</h2></div></div>
            <p className="mt-4 text-sm leading-6 text-muted-foreground">Choose any Telegram user. We verify the account first, then an on-duty administrator delivers the reward manually through Fragment.</p>
            <div className="mt-6"><LoyaltyRedemptionForm pointsBalance={pointsBalance} /></div>
          </section>

          <section className="premium-card min-w-0 p-5 sm:p-7">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="eyebrow">Reward history</p><h2 className="mt-2 text-2xl font-black tracking-tight">Your redemptions</h2></div><Badge variant="outline" className="w-fit rounded-full">{totals.redemptions} rewards</Badge></div>
            <div className="mt-6 space-y-3">
              {rewardRows.map((reward) => <article key={reward.id} className="rounded-2xl border bg-card p-4"><div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start"><div><p className="font-black">{reward.stars_quantity.toLocaleString()} Stars → @{reward.recipient_username}</p><p className="mt-1 text-xs text-muted-foreground">{reward.recipient_display_name} · Telegram ID {reward.recipient_telegram_user_id}</p><p className="mt-2 font-mono text-[11px] text-muted-foreground">{reward.redemption_number} · {formatDhakaDate(reward.created_at)}</p></div><div className="sm:text-right"><Badge variant={reward.status === "COMPLETED" ? "default" : "outline"} className={`rounded-full ${reward.status === "COMPLETED" ? "bg-emerald-600 text-white" : reward.status === "CANCELLED" ? "border-rose-500/30 text-rose-700 dark:text-rose-300" : "border-violet-500/30 text-violet-700 dark:text-violet-300"}`}>{statusLabel[reward.status] ?? reward.status}</Badge><p className="mt-2 text-xs font-bold">{Number(reward.points_redeemed).toLocaleString()} points</p></div></div>{reward.status === "CANCELLED" && reward.cancellation_reason && <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">{reward.cancellation_reason}</p>}</article>)}
              {rewardRows.length === 0 && <div className="rounded-2xl border border-dashed px-5 py-12 text-center"><Gift className="mx-auto size-7 text-muted-foreground" /><p className="mt-3 font-black">No rewards redeemed yet</p><p className="mt-1 text-sm text-muted-foreground">Your first redemption will appear here.</p></div>}
            </div>
          </section>
        </div>

        <section className="premium-card mt-6 p-5 sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><div className="flex items-center gap-2"><History className="size-5 text-cyan-600" /><h2 className="text-xl font-black">Points activity</h2></div><p className="mt-1 text-sm text-muted-foreground">Every credit, redemption, and returned balance remains recorded.</p></div><p className="text-sm font-black">Net redeemed: {lifetimeRedeemed.toLocaleString(undefined, { maximumFractionDigits: 2 })} points</p></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Activity</TableHead><TableHead>Reference</TableHead><TableHead className="text-right">Change</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader><TableBody>{ledgerRows.map((entry) => <TableRow key={entry.id}><TableCell className="whitespace-nowrap text-xs font-bold">{formatDhakaDate(entry.created_at)}</TableCell><TableCell className="font-black">{entryLabel[entry.entry_type] ?? entry.entry_type}</TableCell><TableCell>{entry.source_order_id ? <Button asChild variant="link" size="sm" className="h-auto p-0"><Link href={`/orders/${entry.source_order_id}`}>View order <ArrowRight /></Link></Button> : <span className="font-mono text-xs text-muted-foreground">Reward ledger</span>}</TableCell><TableCell className={`text-right font-black ${Number(entry.points_delta) > 0 ? "text-emerald-600" : "text-violet-600"}`}>{Number(entry.points_delta) > 0 ? "+" : ""}{Number(entry.points_delta).toLocaleString()}</TableCell><TableCell className="text-right font-black">{Number(entry.resulting_balance).toLocaleString()}</TableCell></TableRow>)}{ledgerRows.length === 0 && <TableRow><TableCell colSpan={5} className="h-28 text-center text-muted-foreground">Completed purchases will begin your points history.</TableCell></TableRow>}</TableBody></Table></div>
          <div className="mt-4 flex items-start gap-2 text-xs leading-5 text-muted-foreground"><CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" /><p>Points are credited only after a paid order is delivered and marked completed. Cancelled or failed purchases do not earn points. Corrections appear separately in your points activity.</p></div>
        </section>
      <RecordPagination page={page} total={Math.max(totals.redemptions,totals.pointEntries)} href="/loyalty" />
      </div>
    </CustomerShell>
  );
}
