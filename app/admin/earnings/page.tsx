import Link from "next/link";
import { redirect } from "next/navigation";
import { BadgeDollarSign, CalendarDays, CircleDollarSign, Gift, HandCoins, ReceiptText, Scale, Sparkles, Star, Timer, TrendingUp, Trophy } from "lucide-react";

import { PayoutRequests } from "@/components/admin/payout-requests";
import { AdminPayoutWalletForm } from "@/components/admin/admin-payout-wallet-form";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adjustmentsByDistribution, effectiveDistribution, formatDhakaDate, money, type ProfitAdjustment, type ProfitDistribution, type ProfitOrder } from "@/lib/admin-profit-sharing";
import { deliveryPerformanceByAdmin, emptyDeliveryPerformance, formatDeliveryMinutes } from "@/lib/delivery-performance";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ period?: string }>;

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

type PayoutAccount = {
  order_commission_usd: string | number;
  extra_compensation_usd: string | number;
  reward_funding_usd: string | number;
  settled_usd: string | number;
  reserved_usd: string | number;
  account_balance_usd: string | number;
  available_payout_usd: string | number;
};

const periods = [
  ["30d", "30 days"],
  ["month", "This month"],
  ["all", "All time"],
] as const;

function periodStart(period: string) {
  if (period === "all") return null;
  const dhakaOffset = 6 * 60 * 60 * 1_000;
  const local = new Date(Date.now() + dhakaOffset);
  local.setUTCHours(0, 0, 0, 0);
  if (period === "30d") local.setUTCDate(local.getUTCDate() - 29);
  if (period === "month") local.setUTCDate(1);
  return new Date(local.getTime() - dhakaOffset).toISOString();
}

export default async function AdminEarningsPage({ searchParams }: { searchParams: SearchParams }) {
  const supplied = await searchParams;
  const period = periods.some(([value]) => value === supplied.period) ? supplied.period! : "all";
  const start = periodStart(period);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin/earnings");
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");
  const { data: staff } = await supabase.from("admin_staff").select("display_name,staff_role,status").eq("user_id", user.id).maybeSingle();
  if (staff?.status !== "ACTIVE") redirect("/");
  if (staff.staff_role === "MASTER_ADMIN") redirect("/admin/finance");

  let distributionRequest = supabase
    .from("order_profit_distributions")
    .select("id,order_id,fulfillment_id,completed_by_admin_id,master_admin_id,completed_by_role_snapshot,revenue_usd,actual_cost_usd,additional_fees_usd,other_costs_usd,total_cost_usd,net_profit_usd,commission_rate_snapshot,admin_share_usd,master_share_usd,source,completed_at")
    .eq("completed_by_admin_id", user.id)
    .order("completed_at", { ascending: false })
    .limit(1000);
  if (start) distributionRequest = distributionRequest.gte("completed_at", start);
  const { data: distributionData } = await distributionRequest;
  const distributions = (distributionData ?? []) as ProfitDistribution[];
  const distributionIds = distributions.map((distribution) => distribution.id);
  const orderIds = distributions.map((distribution) => distribution.order_id);
  let compensationRequest = supabase
    .from("admin_compensation_entries")
    .select("id,entry_type,performance_month,performance_orders,performance_profit_usd,performance_weight,amount_usd,payout_asset,payout_amount,payout_status,note,created_at,paid_at")
    .eq("admin_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (start) compensationRequest = compensationRequest.gte("created_at", start);
  let rewardFundingRequest = supabase
    .from("loyalty_reward_funding_allocations")
    .select("id,share_rate,amount_usd,funded_at,funding_event:loyalty_reward_funding_events(stars_quantity,total_cost_usd,regular_admin_count)")
    .eq("admin_id", user.id)
    .order("funded_at", { ascending: false })
    .limit(1000);
  if (start) rewardFundingRequest = rewardFundingRequest.gte("funded_at", start);
  const [
    { data: adjustmentData },
    { data: orderData },
    { data: ratingData },
    { data: compensationData },
    { data: settlementData },
    { data: payoutWallet },
    { data: rewardFundingData },
    { data: payoutAccountData, error: payoutAccountError },
  ] = await Promise.all([
    distributionIds.length
      ? supabase.from("profit_distribution_adjustments").select("id,distribution_id,order_id,adjustment_type,net_profit_adjustment_usd,admin_share_adjustment_usd,master_share_adjustment_usd,reason,created_at").in("distribution_id", distributionIds)
      : Promise.resolve({ data: [] }),
    orderIds.length
      ? supabase.from("orders").select("id,order_number,recipient_username,stars_quantity,payment_asset,payment_approved_at").in("id", orderIds)
      : Promise.resolve({ data: [] }),
    orderIds.length
      ? supabase.from("order_ratings").select("order_id,rating").in("order_id", orderIds)
      : Promise.resolve({ data: [] }),
    compensationRequest,
    supabase.from("admin_payout_settlements").select("id,settlement_number,period_month,order_commission_usd,extra_compensation_usd,reward_funding_usd,total_usd,payout_asset,payout_amount,payout_reference,settled_at").eq("admin_id", user.id).order("settled_at", { ascending: false }).limit(100),
    supabase.from("admin_payout_wallets").select("ton_testnet_address").eq("admin_id", user.id).maybeSingle(),
    rewardFundingRequest,
    supabase.rpc("current_admin_payout_account"),
  ]);
  if (payoutAccountError) throw new Error("Your administrator account balance could not be loaded.");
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

  const totals = distributions.reduce((result, distribution) => {
    const effective = effectiveDistribution(distribution, adjustmentsById.get(distribution.id) ?? []);
    result.orderValue += Number(distribution.revenue_usd);
    result.profit += effective.netProfit;
    result.earnings += effective.adminShare;
    result.masterShare += effective.masterShare;
    return result;
  }, { orderValue: 0, profit: 0, earnings: 0, masterShare: 0 });
  const settlements = (settlementData ?? []).map((settlement) => ({ ...settlement, order_commission_usd: Number(settlement.order_commission_usd), extra_compensation_usd: Number(settlement.extra_compensation_usd), reward_funding_usd: Number(settlement.reward_funding_usd), total_usd: Number(settlement.total_usd), payout_amount: Number(settlement.payout_amount) }));
  const settledTotal = settlements.reduce((sum, settlement) => sum + settlement.total_usd, 0);
  const rewardFunding = (rewardFundingData ?? []) as RewardFundingAllocation[];
  const accountSource = ((payoutAccountData ?? [])[0] ?? null) as PayoutAccount | null;
  const account = {
    orderCommission: Number(accountSource?.order_commission_usd ?? 0),
    extraCompensation: Number(accountSource?.extra_compensation_usd ?? 0),
    rewardFunding: Number(accountSource?.reward_funding_usd ?? 0),
    settled: Number(accountSource?.settled_usd ?? 0),
    reserved: Number(accountSource?.reserved_usd ?? 0),
    balance: Number(accountSource?.account_balance_usd ?? 0),
    available: Number(accountSource?.available_payout_usd ?? 0),
  };
  const performance = deliveryPerformanceByAdmin(
    distributions,
    orders.map((order) => ({ id: order.id, stars_quantity: order.stars_quantity, payment_approved_at: order.payment_approved_at ?? null })),
    (ratingData ?? []).map((rating) => ({ ...rating, rating: Number(rating.rating) })),
  ).get(user.id) ?? emptyDeliveryPerformance();

  const cards = [
    ["Account balance", money(account.balance), account.balance < 0 ? "Reward funding debt carries forward" : `${money(account.available)} available for payout`, HandCoins, account.balance < 0 ? "text-rose-300" : "text-cyan-300"],
    ["Lifetime gross", money(account.orderCommission + account.extraCompensation), "Order commission + rewards + tips", Sparkles, "text-violet-300"],
    ["Reward funding", money(account.rewardFunding), "Your share of the 60% regular-admin pool", Scale, "text-amber-300"],
    ["Settlements paid", money(account.settled), account.reserved > 0 ? `${money(account.reserved)} reserved in an active transfer` : `${settlements.length} recorded payout${settlements.length === 1 ? "" : "s"}`, Gift, "text-emerald-300"],
  ] as const;

  return (
    <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">

      <div className="mx-auto max-w-[1350px] px-5 py-7 sm:px-8 lg:py-10">
        <section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1120] via-[#171734] to-[#0d2d35] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end"><div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Private to your administrator account</p><h1 className="mt-3 text-3xl font-bold tracking-tight">{staff.display_name}&apos;s earnings</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">Your payout balance is lifetime earnings minus completed payouts and your equal share of the regular-admin reward pool. It can remain negative until future earnings cover the cost.</p></div><Badge className="w-fit rounded-full border border-cyan-400/20 bg-cyan-400/10 px-4 py-2 text-cyan-200"><BadgeDollarSign className="size-3.5" /> 60% shared equally</Badge></div>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([label, value, detail, Icon, color]) => <article key={label} className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><div className="flex items-center justify-between"><p className="text-xs font-bold text-slate-400">{label}</p><Icon className={`size-4 ${color}`} /></div><p className="mt-5 text-3xl font-black">{value}</p><p className="mt-1 text-xs text-slate-400">{detail}</p></article>)}</div>
        </section>

        <div className="mt-6 flex flex-wrap gap-2 rounded-2xl border bg-background p-4 shadow-sm">{periods.map(([value, label]) => <Button key={value} asChild size="sm" variant={period === value ? "default" : "outline"} className="rounded-full"><Link href={`/admin/earnings?period=${value}`}>{label}</Link></Button>)}</div>

        <PayoutRequests userId={user.id} />

        <AdminPayoutWalletForm currentAddress={payoutWallet?.ton_testnet_address ?? null} />

        <section className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="text-xs font-bold text-muted-foreground">Stars delivered</p><p className="mt-3 text-2xl font-black">{performance.starsDelivered.toLocaleString()}</p></div>
          <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground"><Timer className="size-3.5" /> Average delivery</p><p className="mt-3 text-2xl font-black">{formatDeliveryMinutes(performance.averageDeliveryMinutes)}</p></div>
          <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground"><Star className="size-3.5" /> Customer rating</p><p className="mt-3 text-2xl font-black">{performance.averageRating === null ? "No ratings" : `${performance.averageRating.toFixed(1)} / 5`}</p><p className="mt-1 text-xs text-muted-foreground">{performance.ratingCount} rated order{performance.ratingCount === 1 ? "" : "s"}</p></div>
        </section>

        <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 className="text-xl font-black">Loyalty reward funding</h2><p className="mt-1 text-sm text-muted-foreground">The Master Admin covers 40%. The remaining 60% is frozen and divided among the active regular admins when delivery is completed.</p></div><Badge variant="outline" className="w-fit rounded-full"><Scale className="size-3.5" /> {rewardFunding.length} allocations</Badge></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Reward</TableHead><TableHead className="text-right">Total cost</TableHead><TableHead className="text-right">Regular admins</TableHead><TableHead className="text-right">Your rate</TableHead><TableHead className="text-right">Your cost</TableHead></TableRow></TableHeader><TableBody>{rewardFunding.map((allocation) => <TableRow key={allocation.id}><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDhakaDate(allocation.funded_at)}</TableCell><TableCell className="font-black">{allocation.funding_event?.stars_quantity.toLocaleString() ?? "—"} Stars</TableCell><TableCell className="text-right font-bold">{money(Number(allocation.funding_event?.total_cost_usd ?? 0))}</TableCell><TableCell className="text-right font-bold">{allocation.funding_event?.regular_admin_count ?? "—"}</TableCell><TableCell className="text-right font-bold">{(Number(allocation.share_rate) * 100).toFixed(2)}%</TableCell><TableCell className="text-right font-black text-amber-700 dark:text-amber-300">−{money(Number(allocation.amount_usd))}</TableCell></TableRow>)}{rewardFunding.length === 0 && <TableRow><TableCell colSpan={6} className="h-28 text-center text-muted-foreground">No completed loyalty reward cost was assigned in this period.</TableCell></TableRow>}</TableBody></Table></div>
        </section>

        <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 className="text-xl font-black">Your completed-order earnings</h2><p className="mt-1 text-sm text-muted-foreground">Every row preserves the rate, profit and split recorded when delivery was completed.</p></div><Badge variant="outline" className="w-fit rounded-full"><CalendarDays className="size-3.5" /> Dhaka time</Badge></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border">
            <Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Order</TableHead><TableHead>Recipient</TableHead><TableHead className="text-right">Order value</TableHead><TableHead className="text-right">Net profit</TableHead><TableHead className="text-right">Your share</TableHead><TableHead className="text-right">Master share</TableHead></TableRow></TableHeader><TableBody>
              {distributions.map((distribution) => { const order = orderById.get(distribution.order_id); const effective = effectiveDistribution(distribution, adjustmentsById.get(distribution.id) ?? []); return <TableRow key={distribution.id}><TableCell className="text-xs text-muted-foreground">{formatDhakaDate(distribution.completed_at)}</TableCell><TableCell><Link href={`/admin/orders/${distribution.order_id}`} className="inline-flex items-center gap-2 font-black hover:text-violet-600"><ReceiptText className="size-4" /> {order?.order_number ?? distribution.order_id.slice(0, 12)}</Link></TableCell><TableCell><p className="font-bold">{order?.stars_quantity.toLocaleString() ?? "—"} Stars</p><p className="text-xs text-muted-foreground">@{order?.recipient_username ?? "recipient"}</p></TableCell><TableCell className="text-right font-bold">{money(Number(distribution.revenue_usd))}</TableCell><TableCell className="text-right font-bold">{money(effective.netProfit)}</TableCell><TableCell className="text-right font-black text-cyan-700 dark:text-cyan-300">{money(effective.adminShare)}</TableCell><TableCell className="text-right font-bold text-violet-700 dark:text-violet-300">{money(effective.masterShare)}</TableCell></TableRow>; })}
              {distributions.length === 0 && <TableRow><TableCell colSpan={7} className="h-36 text-center text-muted-foreground">No completed orders earned commission in this period.</TableCell></TableRow>}
            </TableBody></Table>
          </div>
        </section>

        <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 className="text-xl font-black">Your payout settlements</h2><p className="mt-1 text-sm text-muted-foreground">Testnet TON payouts appear after on-chain confirmation; externally paid balances remain clearly recorded.</p></div><Badge variant="outline" className="w-fit rounded-full"><BadgeDollarSign className="size-3.5" /> {money(settledTotal)} settled</Badge></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Settlement</TableHead><TableHead>Month</TableHead><TableHead className="text-right">Commission</TableHead><TableHead className="text-right">Rewards &amp; tips</TableHead><TableHead className="text-right">Reward cost</TableHead><TableHead className="text-right">Paid</TableHead></TableRow></TableHeader><TableBody>{settlements.map((settlement) => <TableRow key={settlement.id}><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDhakaDate(settlement.settled_at)}</TableCell><TableCell><p className="font-mono text-xs font-black">{settlement.settlement_number}</p>{settlement.payout_reference && <p className="mt-1 max-w-52 truncate text-xs text-muted-foreground">{settlement.payout_reference}</p>}</TableCell><TableCell className="font-bold">{settlement.period_month.slice(0, 7)}</TableCell><TableCell className="text-right font-bold">{money(settlement.order_commission_usd)}</TableCell><TableCell className="text-right font-bold">{money(settlement.extra_compensation_usd)}</TableCell><TableCell className="text-right font-bold text-amber-700 dark:text-amber-300">−{money(settlement.reward_funding_usd)}</TableCell><TableCell className="text-right"><p className="font-black text-emerald-700 dark:text-emerald-300">{settlement.payout_amount.toLocaleString(undefined, { maximumFractionDigits: 9 })} {settlement.payout_asset === "GRAM" ? "TON" : "USDT"}</p><p className="text-xs text-muted-foreground">{money(settlement.total_usd)} USD value</p></TableCell></TableRow>)}{settlements.length === 0 && <TableRow><TableCell colSpan={7} className="h-28 text-center text-muted-foreground">No payout settlement has been recorded yet.</TableCell></TableRow>}</TableBody></Table></div>
        </section>

        <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 className="text-xl font-black">Rewards &amp; personal tips</h2><p className="mt-1 text-sm text-muted-foreground">These are extra earnings issued by the Master Admin and do not change your permanent 30% order commission.</p></div><Badge variant="outline" className="w-fit rounded-full"><Trophy className="size-3.5" /> {compensation.length} entries</Badge></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Performance</TableHead><TableHead>Payout</TableHead><TableHead>Status</TableHead><TableHead className="text-right">USD value</TableHead></TableRow></TableHeader><TableBody>{compensation.map((entry) => <TableRow key={entry.id}><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDhakaDate(entry.created_at)}</TableCell><TableCell className="font-black">{entry.entry_type === "PERFORMANCE_REWARD" ? "Monthly reward" : "Personal tip"}{entry.note && <p className="mt-1 max-w-64 truncate text-xs font-normal text-muted-foreground">{entry.note}</p>}</TableCell><TableCell>{entry.entry_type === "PERFORMANCE_REWARD" ? <><p className="font-bold">{entry.performance_orders} orders</p><p className="text-xs text-muted-foreground">{(entry.performance_weight * 100).toFixed(1)}% pool weight · {money(entry.performance_profit_usd)} profit</p></> : <span className="text-muted-foreground">—</span>}</TableCell><TableCell className="font-bold">{entry.payout_amount.toLocaleString(undefined, { maximumFractionDigits: 9 })} {entry.payout_asset === "GRAM" ? "TON" : "USDT"}</TableCell><TableCell><Badge variant={entry.payout_status === "PAID" ? "default" : "outline"} className="rounded-full">{entry.payout_status.toLowerCase()}</Badge></TableCell><TableCell className="text-right font-black text-cyan-700 dark:text-cyan-300">{money(entry.amount_usd)}</TableCell></TableRow>)}{compensation.length === 0 && <TableRow><TableCell colSpan={6} className="h-32 text-center text-muted-foreground">No performance rewards or personal tips in this period.</TableCell></TableRow>}</TableBody></Table></div>
        </section>

        <section className="mt-6 grid gap-3 md:grid-cols-3"><div className="rounded-2xl border border-cyan-500/20 bg-cyan-500/7 p-5 text-sm leading-6"><CircleDollarSign className="size-5 text-cyan-700 dark:text-cyan-300" /><p className="mt-3 font-black">Order value handled</p><p className="mt-1 text-2xl font-black">{money(totals.orderValue)}</p></div><div className="rounded-2xl border border-amber-500/20 bg-amber-500/7 p-5 text-sm leading-6"><TrendingUp className="size-5 text-amber-700 dark:text-amber-300" /><p className="mt-3 font-black">Profit generated</p><p className="mt-1 text-2xl font-black">{money(totals.profit)}</p></div><div className="rounded-2xl border border-violet-500/20 bg-violet-500/7 p-5 text-sm leading-6"><BadgeDollarSign className="size-5 text-violet-700 dark:text-violet-300" /><p className="mt-3 font-black">How commission works</p><p className="mt-1 text-xs text-muted-foreground">30% of positive net profit. Corrections remain separate immutable adjustments.</p></div></section>
      </div>
    </main>
  );
}
