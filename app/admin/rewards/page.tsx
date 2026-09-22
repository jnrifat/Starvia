
import { redirect } from "next/navigation";
import { BadgeDollarSign, Gift, HandCoins, Trophy } from "lucide-react";
import { MasterRewardsActions } from "@/components/admin/master-rewards-actions";


import { Badge } from "@/components/ui/badge";

import { adjustmentsByDistribution, effectiveDistribution, type ProfitAdjustment, type ProfitDistribution } from "@/lib/admin-profit-sharing";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ month?: string }>;

function currentDhakaMonth() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
}

function validMonth(value: string | undefined) {
  return value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : currentDhakaMonth();
}

function monthRange(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, monthNumber, 1));
  const nextLabel = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
  return {
    start: `${month}-01T00:00:00+06:00`,
    end: `${nextLabel}-01T00:00:00+06:00`,
  };
}

export default async function MasterRewardsPage({ searchParams }: { searchParams: SearchParams }) {
  const selectedMonth = validMonth((await searchParams).month);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/rewards?month=${selectedMonth}`)}`);
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");
  const { data: currentStaff } = await supabase.from("admin_staff").select("staff_role,status").eq("user_id", user.id).maybeSingle();
  if (currentStaff?.staff_role !== "MASTER_ADMIN" || currentStaff.status !== "ACTIVE") redirect("/admin");

  const range = monthRange(selectedMonth);
  const [staffResult, distributionResult, grantsResult, entriesResult, poolsResult] = await Promise.all([
    supabase.from("admin_staff").select("user_id,display_name,status").eq("staff_role", "ADMIN").order("display_name"),
    supabase.from("order_profit_distributions")
      .select("id,order_id,fulfillment_id,completed_by_admin_id,master_admin_id,completed_by_role_snapshot,revenue_usd,actual_cost_usd,additional_fees_usd,other_costs_usd,total_cost_usd,net_profit_usd,commission_rate_snapshot,admin_share_usd,master_share_usd,source,completed_at")
      .eq("completed_by_role_snapshot", "ADMIN")
      .gte("completed_at", range.start)
      .lt("completed_at", range.end)
      .order("completed_at", { ascending: false })
      .limit(2000),
    supabase.from("master_star_grants")
      .select("id,grant_number,recipient_username,recipient_display_name,stars_quantity,estimated_cost_usd,reason,status,created_at,completed_at,cancelled_at,cancellation_reason")
      .order("created_at", { ascending: false })
      .limit(250),
    supabase.from("admin_compensation_entries")
      .select("id,admin_id,entry_type,reward_pool_id,performance_month,performance_orders,performance_profit_usd,performance_weight,amount_usd,payout_asset,payout_amount,payout_status,note,created_at,paid_at")
      .order("created_at", { ascending: false })
      .limit(500),
    supabase.from("admin_reward_pools")
      .select("id,performance_month,total_usd,payout_asset,total_asset_amount,eligible_admin_count,note,created_at")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  const staff = staffResult.data ?? [];
  const distributions = (distributionResult.data ?? []) as ProfitDistribution[];
  const distributionIds = distributions.map((distribution) => distribution.id);
  const { data: adjustmentData } = distributionIds.length
    ? await supabase.from("profit_distribution_adjustments")
      .select("id,distribution_id,order_id,adjustment_type,net_profit_adjustment_usd,admin_share_adjustment_usd,master_share_adjustment_usd,reason,created_at")
      .in("distribution_id", distributionIds)
    : { data: [] };
  const adjustments = (adjustmentData ?? []) as ProfitAdjustment[];
  const adjustmentsById = adjustmentsByDistribution(adjustments);

  const performance = staff.map((member) => {
    const completed = distributions.filter((distribution) => distribution.completed_by_admin_id === member.user_id);
    return {
      adminId: member.user_id,
      displayName: member.display_name,
      status: member.status as "ACTIVE" | "SUSPENDED",
      completedOrders: completed.length,
      orderValueUsd: completed.reduce((sum, distribution) => sum + Number(distribution.revenue_usd), 0),
      generatedProfitUsd: completed.reduce((sum, distribution) => sum + Math.max(effectiveDistribution(distribution, adjustmentsById.get(distribution.id) ?? []).netProfit, 0), 0),
    };
  });
  const totalPerformanceProfit = performance.reduce((sum, row) => sum + row.generatedProfitUsd, 0);
  const performanceWithWeights = performance.map((row) => ({
    ...row,
    weight: totalPerformanceProfit > 0 ? row.generatedProfitUsd / totalPerformanceProfit : 0,
  }));

  return (
    <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">

      <div className="mx-auto max-w-[1500px] px-5 py-7 sm:px-8 lg:py-10">
        <section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1120] via-[#1d1538] to-[#0d3037] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end"><div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Master Admin only</p><h1 className="mt-3 text-3xl font-bold tracking-tight">Rewards &amp; grants</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">Buy sponsored Stars for any verified Telegram user, allocate a monthly performance pool, or record a personal tip. Rewards and tips are added to the admin’s payout balance until settled.</p></div><Badge className="w-fit rounded-full border border-violet-400/20 bg-violet-400/10 px-4 py-2 text-violet-200"><Trophy className="size-3.5" /> Original 30/70 split preserved</Badge></div>
          <div className="mt-8 grid gap-3 sm:grid-cols-3"><div className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><Gift className="size-5 text-violet-300" /><p className="mt-4 font-black">Sponsored Stars</p><p className="mt-1 text-xs leading-5 text-slate-400">Company expense, no customer revenue or commission.</p></div><div className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><Trophy className="size-5 text-amber-300" /><p className="mt-4 font-black">Monthly pool</p><p className="mt-1 text-xs leading-5 text-slate-400">Weighted by positive profit generated in the selected month.</p></div><div className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><HandCoins className="size-5 text-cyan-300" /><p className="mt-4 font-black">Personal tips</p><p className="mt-1 text-xs leading-5 text-slate-400">Any positive value for one regular administrator.</p></div></div>
        </section>

        <MasterRewardsActions
          selectedMonth={selectedMonth}
          staff={staff.map((member) => ({ adminId: member.user_id, displayName: member.display_name, status: member.status as "ACTIVE" | "SUSPENDED" }))}
          performance={performanceWithWeights}
          grants={(grantsResult.data ?? []).map((grant) => ({ ...grant, estimated_cost_usd: Number(grant.estimated_cost_usd) }))}
          entries={(entriesResult.data ?? []).map((entry) => ({ ...entry, performance_profit_usd: Number(entry.performance_profit_usd), performance_weight: Number(entry.performance_weight), amount_usd: Number(entry.amount_usd), payout_amount: Number(entry.payout_amount) }))}
          pools={(poolsResult.data ?? []).map((pool) => ({ ...pool, total_usd: Number(pool.total_usd), total_asset_amount: Number(pool.total_asset_amount) }))}
        />

        <section className="mt-6 rounded-2xl border border-cyan-500/20 bg-cyan-500/7 p-5 text-sm leading-6"><div className="flex items-start gap-3"><BadgeDollarSign className="mt-0.5 size-5 shrink-0 text-cyan-700 dark:text-cyan-300" /><div><p className="font-black">Tips accrue before payment</p><p className="mt-1 text-muted-foreground">Adding a tip increases what the admin is owed. Open Payouts to send it through the company wallet. If you pay outside Starvia, record that external payment with its transaction reference so balances and payout requests stay in sync.</p></div></div></section>
      </div>
    </main>
  );
}
