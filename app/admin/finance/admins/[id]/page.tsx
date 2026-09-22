import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BadgeDollarSign, CircleDollarSign, Gift, HandCoins, ReceiptText, ShieldCheck, Sparkles, Star, Timer, TrendingUp } from "lucide-react";


import { Badge } from "@/components/ui/badge";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adjustmentsByDistribution, effectiveDistribution, formatDhakaDate, money, type ProfitAdjustment, type ProfitDistribution, type ProfitOrder } from "@/lib/admin-profit-sharing";
import { deliveryPerformanceByAdmin, emptyDeliveryPerformance, formatDeliveryMinutes } from "@/lib/delivery-performance";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

type RewardFundingAllocation = {
  id: string;
  share_rate: string | number;
  amount_usd: string | number;
  funded_at: string;
  funding_event: {
    stars_quantity: number;
    total_cost_usd: string | number;
    regular_admin_count: number;
  } | null;
};

export default async function AdminFinanceProfilePage({ params }: { params: Params }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/finance/admins/${id}`)}`);
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");
  const [{ data: currentStaff }, { data: targetStaff }] = await Promise.all([
    supabase.from("admin_staff").select("staff_role,status").eq("user_id", user.id).maybeSingle(),
    supabase.from("admin_staff").select("user_id,display_name,staff_role,status,created_at").eq("user_id", id).maybeSingle(),
  ]);
  if (currentStaff?.staff_role !== "MASTER_ADMIN" || currentStaff.status !== "ACTIVE") redirect("/admin");
  if (!targetStaff) notFound();

  const [{ data: distributionData }, { data: compensationData }, { data: rewardFundingData }, { data: settlementData }] = await Promise.all([
    supabase
      .from("order_profit_distributions")
      .select("id,order_id,fulfillment_id,completed_by_admin_id,master_admin_id,completed_by_role_snapshot,revenue_usd,actual_cost_usd,additional_fees_usd,other_costs_usd,total_cost_usd,net_profit_usd,commission_rate_snapshot,admin_share_usd,master_share_usd,source,completed_at")
      .eq("completed_by_admin_id", id)
      .order("completed_at", { ascending: false })
      .limit(2000),
    supabase
      .from("admin_compensation_entries")
      .select("id,entry_type,performance_month,performance_orders,performance_profit_usd,performance_weight,amount_usd,payout_asset,payout_amount,payout_status,note,created_at,paid_at")
      .eq("admin_id", id)
      .order("created_at", { ascending: false })
      .limit(2000),
    supabase
      .from("loyalty_reward_funding_allocations")
      .select("id,share_rate,amount_usd,funded_at,funding_event:loyalty_reward_funding_events(stars_quantity,total_cost_usd,regular_admin_count)")
      .eq("admin_id", id)
      .order("funded_at", { ascending: false })
      .limit(2000),
    supabase
      .from("admin_payout_settlements")
      .select("total_usd")
      .eq("admin_id", id)
      .limit(2000),
  ]);
  const distributions = (distributionData ?? []) as ProfitDistribution[];
  const distributionIds = distributions.map((distribution) => distribution.id);
  const orderIds = distributions.map((distribution) => distribution.order_id);
  const [{ data: adjustmentData }, { data: orderData }, { data: ratingData }] = await Promise.all([
    distributionIds.length
      ? supabase.from("profit_distribution_adjustments").select("id,distribution_id,order_id,adjustment_type,net_profit_adjustment_usd,admin_share_adjustment_usd,master_share_adjustment_usd,reason,created_at").in("distribution_id", distributionIds)
      : Promise.resolve({ data: [] }),
    orderIds.length
      ? supabase.from("orders").select("id,order_number,recipient_username,stars_quantity,payment_asset,payment_approved_at").in("id", orderIds)
      : Promise.resolve({ data: [] }),
    orderIds.length
      ? supabase.from("order_ratings").select("order_id,rating").in("order_id", orderIds)
      : Promise.resolve({ data: [] }),
  ]);
  const adjustments = (adjustmentData ?? []) as ProfitAdjustment[];
  const orders = (orderData ?? []) as ProfitOrder[];
  const adjustmentsById = adjustmentsByDistribution(adjustments);
  const orderById = new Map(orders.map((order) => [order.id, order]));
  const compensation = (compensationData ?? []).map((entry) => ({
    ...entry,
    performance_profit_usd: Number(entry.performance_profit_usd),
    performance_weight: Number(entry.performance_weight),
    amount_usd: Number(entry.amount_usd),
    payout_amount: Number(entry.payout_amount),
  }));
  const isMasterProfile = targetStaff.staff_role === "MASTER_ADMIN";
  const totals = distributions.reduce((result, distribution) => {
    const effective = effectiveDistribution(distribution, adjustmentsById.get(distribution.id) ?? []);
    result.orderValue += Number(distribution.revenue_usd);
    result.profit += effective.netProfit;
    result.earnings += isMasterProfile ? effective.masterShare : effective.adminShare;
    result.masterShare += effective.masterShare;
    return result;
  }, { orderValue: 0, profit: 0, earnings: 0, masterShare: 0 });
  const extraEarnings = compensation.reduce((sum, entry) => sum + entry.amount_usd, 0);
  const pendingExtras = compensation.filter((entry) => entry.payout_status === "PENDING").reduce((sum, entry) => sum + entry.amount_usd, 0);
  const rewardFunding = (rewardFundingData ?? []) as RewardFundingAllocation[];
  const rewardFundingTotal = rewardFunding.reduce((sum, allocation) => sum + Number(allocation.amount_usd), 0);
  const settledTotal = (settlementData ?? []).reduce((sum, settlement) => sum + Number(settlement.total_usd), 0);
  const accountBalance = totals.earnings + extraEarnings - rewardFundingTotal - settledTotal;
  const performance = deliveryPerformanceByAdmin(
    distributions,
    orders.map((order) => ({ id: order.id, stars_quantity: order.stars_quantity, payment_approved_at: order.payment_approved_at ?? null })),
    (ratingData ?? []).map((rating) => ({ ...rating, rating: Number(rating.rating) })),
  ).get(id) ?? emptyDeliveryPerformance();

  const cards = [
    ["Orders completed", distributions.length.toLocaleString(), "Attributed to this administrator", Sparkles, "text-violet-300"],
    ["Order value handled", money(totals.orderValue), "Customer revenue", CircleDollarSign, "text-cyan-300"],
    ["Profit generated", money(totals.profit), "Recorded after stored costs", TrendingUp, "text-emerald-300"],
    [isMasterProfile ? "Direct Master earnings" : "30% commission earned", money(totals.earnings), isMasterProfile ? "Directly completed orders only" : "Accrued admin earnings", HandCoins, "text-amber-300"],
    ["Rewards & tips", money(extraEarnings), `${money(pendingExtras)} pending payout`, Gift, "text-cyan-300"],
    ["Reward funding", money(rewardFundingTotal), isMasterProfile ? "Master share of loyalty costs" : "Equal share of the regular-admin pool", Gift, "text-violet-300"],
    [isMasterProfile ? "Direct net" : "Account balance", money(accountBalance), accountBalance < 0 ? "Negative balance carries forward" : `${money(settledTotal)} already settled`, BadgeDollarSign, accountBalance < 0 ? "text-rose-300" : "text-emerald-300"],
  ] as const;

  return (
    <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">

      <div className="mx-auto max-w-[1350px] px-5 py-7 sm:px-8 lg:py-10">
        <section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1120] via-[#171734] to-[#0d2d35] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end"><div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Per-administrator finance record</p><h1 className="mt-3 text-3xl font-bold tracking-tight">{targetStaff.display_name}</h1><p className="mt-3 font-mono text-xs text-slate-400">Admin ID · {targetStaff.user_id}</p></div><Badge className="w-fit rounded-full border border-violet-400/20 bg-violet-400/10 px-4 py-2 text-violet-200"><ShieldCheck className="size-3.5" /> {isMasterProfile ? "Master Admin" : "Regular admin · 30%"} · {targetStaff.status.toLowerCase()}</Badge></div>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-7">{cards.map(([label, value, detail, Icon, color]) => <article key={label} className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><div className="flex items-center justify-between"><p className="text-xs font-bold text-slate-400">{label}</p><Icon className={`size-4 ${color}`} /></div><p className="mt-5 text-3xl font-black">{value}</p><p className="mt-1 text-xs text-slate-400">{detail}</p></article>)}</div>
        </section>

        <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 className="text-xl font-black">Loyalty reward funding charges</h2><p className="mt-1 text-sm text-muted-foreground">Each charge is frozen when the reward delivery completes; roster changes only affect later rewards.</p></div><Badge variant="outline" className="w-fit rounded-full"><Gift className="size-3.5" /> {money(rewardFundingTotal)} total</Badge></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Reward</TableHead><TableHead className="text-right">Reward cost</TableHead><TableHead className="text-right">Regular admins</TableHead><TableHead className="text-right">Share rate</TableHead><TableHead className="text-right">Charged</TableHead></TableRow></TableHeader><TableBody>{rewardFunding.map((allocation) => <TableRow key={allocation.id}><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDhakaDate(allocation.funded_at)}</TableCell><TableCell className="font-black">{allocation.funding_event?.stars_quantity.toLocaleString() ?? "—"} Stars</TableCell><TableCell className="text-right font-bold">{money(Number(allocation.funding_event?.total_cost_usd ?? 0))}</TableCell><TableCell className="text-right font-bold">{allocation.funding_event?.regular_admin_count ?? "—"}</TableCell><TableCell className="text-right font-bold">{(Number(allocation.share_rate) * 100).toFixed(2)}%</TableCell><TableCell className="text-right font-black text-amber-700 dark:text-amber-300">−{money(Number(allocation.amount_usd))}</TableCell></TableRow>)}{rewardFunding.length === 0 && <TableRow><TableCell colSpan={6} className="h-28 text-center text-muted-foreground">No loyalty reward costs are assigned to this administrator.</TableCell></TableRow>}</TableBody></Table></div>
        </section>

        {isMasterProfile && <section className="mt-6 rounded-2xl border border-violet-500/20 bg-violet-500/7 p-5 text-sm leading-6"><div className="flex items-center gap-2 font-black"><BadgeDollarSign className="size-4 text-violet-600" /> Direct completion record</div><p className="mt-1 text-muted-foreground">This profile shows orders personally completed by the Master Admin. The additional 70% share from regular-admin orders is summarized on the main Finance page.</p></section>}

        <section className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="text-xs font-bold text-muted-foreground">Stars delivered</p><p className="mt-3 text-2xl font-black">{performance.starsDelivered.toLocaleString()}</p></div>
          <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground"><Timer className="size-3.5" /> Average paid-to-delivered time</p><p className="mt-3 text-2xl font-black">{formatDeliveryMinutes(performance.averageDeliveryMinutes)}</p></div>
          <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground"><Star className="size-3.5" /> Customer rating</p><p className="mt-3 text-2xl font-black">{performance.averageRating === null ? "No ratings" : `${performance.averageRating.toFixed(1)} / 5`}</p><p className="mt-1 text-xs text-muted-foreground">{performance.ratingCount} rated order{performance.ratingCount === 1 ? "" : "s"}</p></div>
        </section>

        <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div><h2 className="text-xl font-black">Orders that produced this record</h2><p className="mt-1 text-sm text-muted-foreground">Completion-time values are permanent. Later refunds or corrections appear as separate adjustments and are included below.</p></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Order</TableHead><TableHead>Recipient</TableHead><TableHead className="text-right">Revenue</TableHead><TableHead className="text-right">Cost</TableHead><TableHead className="text-right">Net profit</TableHead><TableHead className="text-right">Admin share</TableHead><TableHead className="text-right">Master share</TableHead></TableRow></TableHeader><TableBody>
            {distributions.map((distribution) => { const order = orderById.get(distribution.order_id); const effective = effectiveDistribution(distribution, adjustmentsById.get(distribution.id) ?? []); return <TableRow key={distribution.id}><TableCell className="text-xs text-muted-foreground">{formatDhakaDate(distribution.completed_at)}</TableCell><TableCell><Link href={`/admin/orders/${distribution.order_id}`} className="inline-flex items-center gap-2 font-black hover:text-violet-600"><ReceiptText className="size-4" /> {order?.order_number ?? distribution.order_id.slice(0, 12)}</Link></TableCell><TableCell><p className="font-bold">{order?.stars_quantity.toLocaleString() ?? "—"} Stars</p><p className="text-xs text-muted-foreground">@{order?.recipient_username ?? "recipient"}</p></TableCell><TableCell className="text-right font-bold">{money(Number(distribution.revenue_usd))}</TableCell><TableCell className="text-right font-bold">{money(Number(distribution.total_cost_usd))}</TableCell><TableCell className="text-right font-black">{money(effective.netProfit)}</TableCell><TableCell className="text-right font-black text-cyan-700 dark:text-cyan-300">{money(effective.adminShare)}</TableCell><TableCell className="text-right font-black text-violet-700 dark:text-violet-300">{money(effective.masterShare)}</TableCell></TableRow>; })}
            {distributions.length === 0 && <TableRow><TableCell colSpan={8} className="h-36 text-center text-muted-foreground">No completed orders are attributed to this administrator.</TableCell></TableRow>}
          </TableBody></Table></div>
        </section>

        {!isMasterProfile && <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div><h2 className="text-xl font-black">Performance rewards &amp; personal tips</h2><p className="mt-1 text-sm text-muted-foreground">Extra compensation is recorded separately from the permanent order commission.</p></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Performance basis</TableHead><TableHead>Payout</TableHead><TableHead>Status</TableHead><TableHead className="text-right">USD value</TableHead></TableRow></TableHeader><TableBody>{compensation.map((entry) => <TableRow key={entry.id}><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDhakaDate(entry.created_at)}</TableCell><TableCell className="font-black">{entry.entry_type === "PERFORMANCE_REWARD" ? "Monthly reward" : "Personal tip"}{entry.note && <p className="mt-1 max-w-60 truncate text-xs font-normal text-muted-foreground">{entry.note}</p>}</TableCell><TableCell>{entry.entry_type === "PERFORMANCE_REWARD" ? <><p className="font-bold">{entry.performance_orders} orders</p><p className="text-xs text-muted-foreground">{money(entry.performance_profit_usd)} positive profit · {(entry.performance_weight * 100).toFixed(1)}%</p></> : "—"}</TableCell><TableCell className="font-bold">{entry.payout_amount.toLocaleString(undefined, { maximumFractionDigits: 9 })} {entry.payout_asset === "GRAM" ? "TON" : "USDT"}</TableCell><TableCell><Badge variant={entry.payout_status === "PAID" ? "default" : "outline"} className="rounded-full">{entry.payout_status.toLowerCase()}</Badge></TableCell><TableCell className="text-right font-black text-cyan-700 dark:text-cyan-300">{money(entry.amount_usd)}</TableCell></TableRow>)}{compensation.length === 0 && <TableRow><TableCell colSpan={6} className="h-32 text-center text-muted-foreground">No extra compensation is recorded for this administrator.</TableCell></TableRow>}</TableBody></Table></div>
        </section>}
      </div>
    </main>
  );
}
