import { RecordPagination } from "@/components/record-pagination";
import { recordPage } from "@/lib/record-page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, CircleDollarSign, Coins, Gift, HandCoins, Landmark, ReceiptText, Search, Star, TrendingUp, UserRoundCheck, UsersRound, WalletCards } from "lucide-react";
import { FinancePerformanceChart } from "@/components/admin/finance-performance-chart";
import { MonthlyStatementDownload } from "@/components/admin/monthly-statement-download";

import { OrderRealtimeRefresh } from "@/components/order-realtime-refresh";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adjustmentsByDistribution, effectiveDistribution, formatDhakaDate, money, type ProfitAdjustment, type ProfitDistribution } from "@/lib/admin-profit-sharing";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ period?: string; q?: string; page?: string }>;

type LedgerRow = {
  id: string;
  order_id: string;
  direction: "INCOMING" | "OUTGOING";
  transaction_type: "CUSTOMER_PAYMENT" | "FRAGMENT_PURCHASE" | "REFUND" | "NETWORK_FEE" | "OTHER_EXPENSE";
  asset: string;
  asset_amount: string | number | null;
  usd_amount: string | number;
  transaction_hash: string | null;
  reference: string | null;
  verification_status: string;
  occurred_at: string;
};

type OrderRow = {
  id: string;
  order_number: string;
  recipient_username: string;
  stars_quantity: number;
  payment_asset: "GRAM" | "USDT";
  estimated_profit_usd: string | number;
};

type StaffRow = {
  user_id: string;
  display_name: string;
  staff_role: "MASTER_ADMIN" | "ADMIN";
  status: "ACTIVE" | "SUSPENDED";
};




type RewardFundingEventRow = {
  id: string;
  stars_quantity: number;
  total_cost_usd: string | number;
  master_share_rate: string | number;
  regular_pool_rate: string | number;
  regular_admin_count: number;
  funded_at: string;
};


type FinanceReport = {
 summary: Record<string,number>;
 distributions: ProfitDistribution[]; ledger: LedgerRow[]; fundingEvents: RewardFundingEventRow[];
 adjustments: ProfitAdjustment[]; orders: OrderRow[]; staff: StaffRow[];
 adminStats: Array<StaffRow & {orders:number;generatedProfit:number;baseEarned:number;extras:number;rewardFunding:number;earned:number}>;
 chartData: Array<{date:string;revenue:number;cost:number;profit:number}>;
 distributionCount:number; ledgerCount:number; fundingCount:number;
};
const periods = [
  ["today", "Today"],
  ["7d", "7 days"],
  ["30d", "30 days"],
  ["month", "This month"],
  ["all", "All time"],
] as const;

const ledgerLabels: Record<LedgerRow["transaction_type"], string> = {
  CUSTOMER_PAYMENT: "Customer payment",
  FRAGMENT_PURCHASE: "Fragment purchase",
  REFUND: "Refund",
  NETWORK_FEE: "Network fee",
  OTHER_EXPENSE: "Other expense",
};

function periodStart(period: string) {
  if (period === "all") return null;
  const dhakaOffset = 6 * 60 * 60 * 1_000;
  const local = new Date(Date.now() + dhakaOffset);
  local.setUTCHours(0, 0, 0, 0);
  if (period === "7d") local.setUTCDate(local.getUTCDate() - 6);
  if (period === "30d") local.setUTCDate(local.getUTCDate() - 29);
  if (period === "month") local.setUTCDate(1);
  return new Date(local.getTime() - dhakaOffset).toISOString();
}

function shortHash(value: string | null) {
  if (!value) return "—";
  return value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-7)}` : value;
}

function periodHref(period: string, query: string) {
  const params = new URLSearchParams({ period });
  if (query) params.set("q", query);
  return `/admin/finance?${params.toString()}`;
}

function currentDhakaMonth() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  return `${year}-${month}`;
}

export default async function AdminFinancePage({ searchParams }: { searchParams: SearchParams }) {
  const supplied = await searchParams;
  const period = periods.some(([value]) => value === supplied.period) ? supplied.period! : "30d";
  const query = (supplied.q ?? "").trim().slice(0, 100);
  const page = recordPage(supplied.page);
  const start = periodStart(period);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/finance?period=${period}`)}`);
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");
  const { data: currentStaff } = await supabase.from("admin_staff").select("staff_role,status").eq("user_id", user.id).maybeSingle();
  if (currentStaff?.staff_role !== "MASTER_ADMIN" || currentStaff.status !== "ACTIVE") redirect("/admin");

  const { data, error: reportError } = await supabase.rpc("master_finance_report", { p_start: start, p_search: query, p_page: Math.floor(page) });
  if (reportError || !data) throw new Error("The finance report could not load.");
  const report = data as unknown as FinanceReport;
  const { revenue,fulfillmentCost,realizedProfit,adminEarnings,masterEarnings,selectedStarsSold,allTimeStarsSold,sponsoredStarsExpense,loyaltyRewardExpense,loyaltyRewardStars,extraAdminCompensation,pendingAdminCompensation,masterRewardFunding,regularAdminRewardFunding,masterDirectProfit,masterShareFromAdminOrders,gramRevenue,usdtRevenue,refunds } = report.summary;
  const totalAdjustments = { net: report.summary.adjustmentNet };
  const adjustedBusinessResult = realizedProfit-sponsoredStarsExpense-loyaltyRewardExpense;
  const masterAfterExtras = masterEarnings-extraAdminCompensation-masterRewardFunding;
  const realizedMargin = revenue > 0 ? realizedProfit/revenue*100 : 0;
  const matchingDistributions = report.distributions;
  const matchingLedger = report.ledger;
  const rewardFundingEvents = report.fundingEvents;
  const staff = report.staff;
  const adminStats = report.adminStats;
  const chartData = report.chartData;
  const orderById = new Map(report.orders.map(order => [order.id,order]));
  const staffById = new Map(staff.map(member => [member.user_id,member]));
  const adjustmentsById = adjustmentsByDistribution(report.adjustments);
  const businessCards = [
    ["Completed revenue", money(revenue), `${report.summary.completedOrderCount} completed orders`, CircleDollarSign, "text-violet-300"],
    ["Stars sold", selectedStarsSold.toLocaleString(), `${allTimeStarsSold.toLocaleString()} all time`, Star, "text-cyan-300"],
    ["Order costs", money(fulfillmentCost), "Stored testnet cost snapshots", Coins, "text-amber-300"],
    ["Sponsored Stars", money(sponsoredStarsExpense), `${report.summary.grantCount} completed grants`, Gift, "text-violet-300"],
    ["Loyalty rewards", money(loyaltyRewardExpense), `${loyaltyRewardStars.toLocaleString()} Stars delivered`, Gift, "text-cyan-300"],
    ["Business result", money(adjustedBusinessResult), `${realizedMargin.toFixed(1)}% order margin before rewards`, TrendingUp, "text-emerald-300"],
  ] as const;
  const distributionCards = [
    ["Order profit", money(realizedProfit), "Permanent order allocation", TrendingUp, "text-emerald-300"],
    ["Base admin commission", money(adminEarnings), `${report.summary.regularOrderCount} admin-completed orders`, HandCoins, "text-cyan-300"],
    ["Rewards & tips", money(extraAdminCompensation), `${money(pendingAdminCompensation)} pending payout`, Gift, "text-amber-300"],
    ["Master reward funding", money(masterRewardFunding), "40% of completed loyalty reward costs", Landmark, "text-violet-300"],
    ["Admin reward funding", money(regularAdminRewardFunding), "60% split across active regular admins", UsersRound, "text-cyan-300"],
    ["Master retained", money(masterAfterExtras), "Base share minus extras and reward funding", Landmark, "text-emerald-300"],
  ] as const;

  return (
    <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">
      <OrderRealtimeRefresh includeLoyalty />

      <div className="mx-auto max-w-[1500px] px-5 py-7 sm:px-8 lg:py-10">
        <section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1120] via-[#161a38] to-[#102a35] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end"><div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Business performance and ownership</p><h1 className="mt-3 text-3xl font-bold tracking-tight">Finance &amp; profit</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">Business Financials show provisional testnet performance. Profit Distribution shows who owns the recorded profit after each completed delivery.</p></div><Badge className="w-fit rounded-full border border-emerald-400/20 bg-emerald-400/10 px-4 py-2 text-emerald-300"><Landmark className="size-3.5" /> Immutable profit records</Badge></div>
        </section>

        <div className="mt-6 flex flex-col justify-between gap-4 rounded-2xl border bg-background p-4 shadow-sm lg:flex-row lg:items-center">
          <div className="flex flex-wrap gap-2">{periods.map(([value, label]) => <Button key={value} asChild size="sm" variant={period === value ? "default" : "outline"} className="rounded-full"><Link href={periodHref(value, query)}>{label}</Link></Button>)}</div>
          <form action="/admin/finance" method="get" className="flex w-full max-w-lg gap-2"><input type="hidden" name="period" value={period} /><div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input name="q" defaultValue={query} placeholder="Order, username, hash or reference" className="h-10 rounded-full pl-9" /></div><Button type="submit" variant="outline" className="rounded-full">Search</Button></form>
        </div>

        <p className="mt-4 text-sm text-muted-foreground">Totals cover the full selected period. Search filters the record lists.</p><RecordPagination page={page} total={Math.max(report.distributionCount,report.ledgerCount,report.fundingCount)} href={periodHref(period,query)} />
        <div className="mt-4">
          <MonthlyStatementDownload defaultMonth={currentDhakaMonth()} />
        </div>

        <section className="mt-6 rounded-[1.8rem] bg-[#0b1120] p-5 text-white shadow-xl shadow-slate-950/10 sm:p-7">
          <div><p className="text-xs font-black uppercase tracking-[.18em] text-violet-300">Business Financials</p><h2 className="mt-2 text-2xl font-black">Revenue → Order Costs + Reward Expenses → Business Result</h2><p className="mt-1 text-sm text-slate-400">Sponsored Stars are company expenses. The company wallet also pays the actual loyalty Stars delivery; internally, 40% reduces the Master Admin&apos;s allocation and 60% reduces regular-admin payout accounts, so the same cost is never counted twice.</p></div>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{businessCards.map(([label, value, detail, Icon, color]) => <article key={label} className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><div className="flex items-center justify-between"><p className="text-xs font-bold text-slate-400">{label}</p><Icon className={`size-4 ${color}`} /></div><p className="mt-5 text-3xl font-black">{value}</p><p className="mt-1 text-xs text-slate-400">{detail}</p></article>)}</div>
        </section>

        <section className="mt-6 rounded-[1.8rem] bg-gradient-to-br from-violet-950 via-slate-950 to-cyan-950 p-5 text-white shadow-xl shadow-slate-950/10 sm:p-7">
          <div><p className="text-xs font-black uppercase tracking-[.18em] text-cyan-300">Profit Distribution</p><h2 className="mt-2 text-2xl font-black">Order Profit → Base Split → Reward Funding</h2><p className="mt-1 text-sm text-slate-400">The permanent 30/70 order split remains unchanged. Each delivered loyalty reward then charges 40% to the Master Admin and divides 60% equally across the active regular-admin roster frozen at completion.</p></div>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{distributionCards.map(([label, value, detail, Icon, color]) => <article key={label} className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><div className="flex items-center justify-between"><p className="text-xs font-bold text-slate-400">{label}</p><Icon className={`size-4 ${color}`} /></div><p className="mt-5 text-3xl font-black">{value}</p><p className="mt-1 text-xs text-slate-400">{detail}</p></article>)}</div>
          <div className="mt-4 grid gap-3 md:grid-cols-3"><div className="rounded-2xl border border-white/10 bg-black/15 p-4"><p className="text-xs text-slate-400">Master share from admin-completed orders</p><p className="mt-2 text-xl font-black">{money(masterShareFromAdminOrders)}</p></div><div className="rounded-2xl border border-white/10 bg-black/15 p-4"><p className="text-xs text-slate-400">Profit from Master-completed orders</p><p className="mt-2 text-xl font-black">{money(masterDirectProfit)}</p></div><div className="rounded-2xl border border-white/10 bg-black/15 p-4"><p className="text-xs text-slate-400">Regular admins after funding</p><p className="mt-2 text-xl font-black">{money(adminEarnings + extraAdminCompensation - regularAdminRewardFunding)}</p></div></div>
        </section>

        <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="text-xl font-black">Loyalty reward funding ledger</p><p className="mt-1 text-sm text-muted-foreground">Every row is a completion-time snapshot. Later admin additions or status changes do not rewrite it.</p></div><Badge variant="outline" className="w-fit rounded-full"><Gift className="size-3.5" /> {report.fundingCount} funded rewards</Badge></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead className="text-right">Stars</TableHead><TableHead className="text-right">Total cost</TableHead><TableHead className="text-right">Master</TableHead><TableHead className="text-right">Regular pool</TableHead><TableHead className="text-right">Regular admins</TableHead><TableHead className="text-right">Each admin rate</TableHead></TableRow></TableHeader><TableBody>{rewardFundingEvents.map((event) => <TableRow key={event.id}><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDhakaDate(event.funded_at)}</TableCell><TableCell className="text-right font-bold">{event.stars_quantity.toLocaleString()}</TableCell><TableCell className="text-right font-black">{money(Number(event.total_cost_usd))}</TableCell><TableCell className="text-right font-bold text-violet-700 dark:text-violet-300">{(Number(event.master_share_rate) * 100).toFixed(0)}% · {money(Number(event.total_cost_usd) * Number(event.master_share_rate))}</TableCell><TableCell className="text-right font-bold text-cyan-700 dark:text-cyan-300">{(Number(event.regular_pool_rate) * 100).toFixed(0)}% · {money(Number(event.total_cost_usd) * Number(event.regular_pool_rate))}</TableCell><TableCell className="text-right font-bold">{event.regular_admin_count}</TableCell><TableCell className="text-right font-black">{event.regular_admin_count > 0 ? `${((Number(event.regular_pool_rate) / event.regular_admin_count) * 100).toFixed(2)}%` : "—"}</TableCell></TableRow>)}{rewardFundingEvents.length === 0 && <TableRow><TableCell colSpan={7} className="h-28 text-center text-muted-foreground">No completed loyalty rewards in this period.</TableCell></TableRow>}</TableBody></Table></div>
        </section>

        <section className="mt-6 grid gap-6 xl:grid-cols-[1.35fr_.65fr]">
          <article className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7"><div><p className="text-xl font-black">Revenue, cost &amp; recorded profit</p><p className="mt-1 text-sm text-muted-foreground">Up to the latest 14 active days in the selected completion period.</p></div><div className="mt-5"><FinancePerformanceChart data={chartData} /></div></article>
          <article className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7"><div><p className="text-xl font-black">Selected-order reconciliation</p><p className="mt-1 text-sm text-muted-foreground">Stored costs, corrections and payment mix for orders completed in this period.</p></div><dl className="mt-7 space-y-4 text-sm"><div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Recorded fulfillment costs</dt><dd className="font-black">{money(fulfillmentCost)}</dd></div><div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Adjustments on selected orders</dt><dd className="font-black">{money(totalAdjustments.net)}</dd></div><div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Refund ledger</dt><dd className="font-black">{money(refunds)}</dd></div><div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">GRAM revenue</dt><dd className="font-black text-violet-600 dark:text-violet-300">{money(gramRevenue)}</dd></div><div className="flex justify-between gap-5"><dt className="text-muted-foreground">USDT revenue</dt><dd className="font-black text-teal-600 dark:text-teal-300">{money(usdtRevenue)}</dd></div></dl></article>
        </section>

        <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="text-xl font-black">Administrator earnings</p><p className="mt-1 text-sm text-muted-foreground">Net values subtract each person&apos;s immutable loyalty reward funding charges.</p></div><Badge variant="outline" className="w-fit rounded-full"><UsersRound className="size-3.5" /> {staff.length} team members</Badge></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Administrator</TableHead><TableHead>Admin ID</TableHead><TableHead className="text-right">Orders</TableHead><TableHead className="text-right">Profit generated</TableHead><TableHead className="text-right">Base share</TableHead><TableHead className="text-right">Rewards &amp; tips</TableHead><TableHead className="text-right">Reward funding</TableHead><TableHead className="text-right">Net after funding</TableHead><TableHead /></TableRow></TableHeader><TableBody>{adminStats.map((member) => <TableRow key={member.user_id}><TableCell><p className="font-black">{member.display_name}</p><p className="text-xs text-muted-foreground">{member.staff_role === "MASTER_ADMIN" ? "Master Admin" : "Regular admin · 30%"} · {member.status.toLowerCase()}</p></TableCell><TableCell className="font-mono text-xs">{member.user_id.slice(0, 8)}…{member.user_id.slice(-6)}</TableCell><TableCell className="text-right font-bold">{member.orders}</TableCell><TableCell className="text-right font-bold">{money(member.generatedProfit)}</TableCell><TableCell className="text-right font-bold">{money(member.baseEarned)}</TableCell><TableCell className="text-right font-bold text-cyan-700 dark:text-cyan-300">{money(member.extras)}</TableCell><TableCell className="text-right font-bold text-amber-700 dark:text-amber-300">−{money(member.rewardFunding)}</TableCell><TableCell className={`text-right font-black ${member.earned < 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>{money(member.earned)}</TableCell><TableCell className="text-right"><Button asChild size="sm" variant="outline" className="rounded-full"><Link href={`/admin/finance/admins/${member.user_id}`}>View orders</Link></Button></TableCell></TableRow>)}</TableBody></Table></div>
        </section>

        <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="text-xl font-black">Order-level profit records</p><p className="mt-1 text-sm text-muted-foreground">Permanent completion snapshots with the fulfiller, net profit and exact split.</p></div><Badge variant="outline" className="w-fit rounded-full">{report.distributionCount.toLocaleString()} records</Badge></div>
          <div className="mt-6 grid gap-3 lg:grid-cols-2">{matchingDistributions.map((distribution) => { const order = orderById.get(distribution.order_id); const member = staffById.get(distribution.completed_by_admin_id); const effective = effectiveDistribution(distribution, adjustmentsById.get(distribution.id) ?? []); return <Link key={distribution.id} href={`/admin/orders/${distribution.order_id}`} className="rounded-2xl border bg-card p-4 transition hover:border-violet-500/35"><div className="flex items-start justify-between gap-4"><div className="min-w-0"><div className="flex items-center gap-2"><ReceiptText className="size-4 text-violet-500" /><p className="truncate font-black">{order?.order_number ?? "Completed order"}</p></div><p className="mt-1 truncate text-xs text-muted-foreground">{order?.stars_quantity.toLocaleString() ?? "—"} Stars → @{order?.recipient_username ?? "recipient"}</p></div><Badge variant="outline" className="shrink-0 rounded-full">{distribution.completed_by_role_snapshot === "ADMIN" ? "30 / 70" : "Master 100%"}</Badge></div><div className="mt-4 grid grid-cols-2 gap-3 border-t pt-4 text-xs sm:grid-cols-4"><div><p className="text-muted-foreground">Fulfilled by</p><p className="mt-1 truncate font-black">{member?.display_name ?? "Former admin"}</p></div><div><p className="text-muted-foreground">Net profit</p><p className="mt-1 font-black">{money(effective.netProfit)}</p></div><div><p className="text-muted-foreground">Admin share</p><p className="mt-1 font-black text-cyan-700 dark:text-cyan-300">{money(effective.adminShare)}</p></div><div><p className="text-muted-foreground">Master share</p><p className="mt-1 font-black text-violet-700 dark:text-violet-300">{money(effective.masterShare)}</p></div></div><p className="mt-3 text-xs text-muted-foreground">Completed {formatDhakaDate(distribution.completed_at)}</p></Link>; })}{matchingDistributions.length === 0 && <div className="rounded-2xl border border-dashed bg-muted/25 px-6 py-12 text-center text-sm text-muted-foreground lg:col-span-2">No profit records match this period and search.</div>}</div>
        </section>

        <section className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="text-xl font-black">Financial ledger</p><p className="mt-1 text-sm text-muted-foreground">Incoming payments and recorded fulfillment costs remain separate from profit ownership.</p></div><Badge variant="outline" className="w-fit rounded-full">{report.ledgerCount.toLocaleString()} entries</Badge></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Type</TableHead><TableHead>Order</TableHead><TableHead>Asset</TableHead><TableHead>Reference</TableHead><TableHead>Date</TableHead><TableHead className="text-right">USD</TableHead></TableRow></TableHeader><TableBody>{matchingLedger.map((entry) => { const order = orderById.get(entry.order_id); return <TableRow key={entry.id}><TableCell><div className="flex items-center gap-2">{entry.direction === "INCOMING" ? <ArrowDownLeft className="size-4 text-emerald-500" /> : <ArrowUpRight className="size-4 text-amber-500" />}<span className="font-bold">{ledgerLabels[entry.transaction_type]}</span></div></TableCell><TableCell>{order ? <Link href={`/admin/orders/${entry.order_id}`} className="font-bold hover:text-violet-600">{order.order_number}</Link> : "Order"}</TableCell><TableCell><span className="font-bold">{entry.asset}</span>{entry.asset_amount !== null && <span className="ml-1 text-xs text-muted-foreground">{Number(entry.asset_amount).toLocaleString(undefined, { maximumFractionDigits: 9 })}</span>}</TableCell><TableCell className="max-w-52"><p className="truncate font-mono text-xs">{shortHash(entry.transaction_hash)}</p><p className="truncate text-xs text-muted-foreground">{entry.reference ?? entry.verification_status}</p></TableCell><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDhakaDate(entry.occurred_at)}</TableCell><TableCell className={`text-right font-black ${entry.direction === "INCOMING" ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>{entry.direction === "INCOMING" ? "+" : "−"}{money(Number(entry.usd_amount))}</TableCell></TableRow>; })}{matchingLedger.length === 0 && <TableRow><TableCell colSpan={6} className="h-32 text-center text-muted-foreground">No ledger entries match this period and search.</TableCell></TableRow>}</TableBody></Table></div>
        </section>

        <section className="mt-6 grid gap-3 sm:grid-cols-3"><div className="rounded-2xl border bg-background p-5"><WalletCards className="size-5 text-violet-500" /><p className="mt-4 text-sm font-bold">Verified revenue</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Business revenue still comes only from automatically verified customer payments.</p></div><div className="rounded-2xl border bg-background p-5"><Coins className="size-5 text-amber-500" /><p className="mt-4 text-sm font-bold">Testnet cost mode</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Completed deliveries use the order&apos;s locked estimated Fragment cost. Network and other fees are excluded until production.</p></div><div className="rounded-2xl border bg-background p-5"><UserRoundCheck className="size-5 text-teal-500" /><p className="mt-4 text-sm font-bold">Historical ownership</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Each order keeps its fulfiller, rate and split even if team roles or future rates change.</p></div></section>
      </div>
    </main>
  );
}
