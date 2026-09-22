
import { redirect } from "next/navigation";
import { FileCheck2, HandCoins, ShieldCheck } from "lucide-react";

import { PayoutRequests } from "@/components/admin/payout-requests";
import { PayoutSettlementActions } from "@/components/admin/payout-settlement-actions";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { createClient } from "@/lib/supabase/server";
import { encodeTonComment } from "@/supabase/functions/_shared/ton-comment";

export const dynamic = "force-dynamic";
type SearchParams = Promise<{ month?: string; admin?: string }>;

function currentDhakaMonth() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit" }).format(new Date());
}

export default async function PayoutsPage({ searchParams }: { searchParams: SearchParams }) {
  const supplied = await searchParams;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(supplied.month ?? "") ? supplied.month! : currentDhakaMonth();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/payouts?month=${month}`)}`);
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");
  const { data: staff } = await supabase.from("admin_staff").select("staff_role,status").eq("user_id", user.id).maybeSingle();
  if (staff?.status !== "ACTIVE" || staff.staff_role !== "MASTER_ADMIN") redirect("/admin");

  const [
    { data: preview, error: previewError },
    { data: settlements, error: settlementsError },
    { data: payoutWallets, error: payoutWalletsError },
    { data: activeTransfers, error: activeTransfersError },
    { data: payoutConfiguration, error: payoutConfigurationError },
  ] = await Promise.all([
    supabase.rpc("master_admin_payout_preview", { p_period_month: `${month}-01` }),
    supabase.from("admin_payout_settlements").select("id,settlement_number,admin_id,period_month,order_commission_usd,extra_compensation_usd,reward_funding_usd,total_usd,payout_asset,payout_amount,payout_reference,payout_network,payout_explorer_url,transaction_comment,transfer_method,note,settled_at").eq("period_month", `${month}-01`).order("settled_at", { ascending: false }),
    supabase.from("admin_payout_wallets").select("admin_id,ton_testnet_address"),
    supabase.from("admin_payout_transfer_intents").select("id,admin_id,period_month,status,reward_funding_usd,total_usd,payout_amount,payout_amount_nano,source_ton_address,source_ton_address_raw,destination_ton_address,transaction_comment,expires_at,created_at").in("status", ["AWAITING_WALLET", "BROADCAST"]).order("created_at", { ascending: false }),
    supabase.rpc("master_admin_payout_configuration").maybeSingle(),
  ]);
  if (previewError) throw new Error("Administrator payout balances could not be loaded.");
  if (payoutConfigurationError) throw new Error("Company payout configuration could not be loaded.");
  if (settlementsError || payoutWalletsError || activeTransfersError) {
    console.error("Payout records could not be loaded", { settlementsError, payoutWalletsError, activeTransfersError });
    throw new Error("Payout records could not be loaded. Please try again.");
  }
  const walletByAdmin = new Map((payoutWallets ?? []).map((wallet: { admin_id: string; ton_testnet_address: string }) => [wallet.admin_id, wallet.ton_testnet_address]));

  return <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">
    <div className="mx-auto max-w-[1450px] px-5 py-7 sm:px-8 lg:py-10">
      <section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1120] via-[#131b35] to-[#0d3037] p-5 text-white shadow-sm sm:p-6"><div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end"><div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Master Admin only</p><h1 className="mt-3 text-3xl font-bold tracking-tight">Admin payout settlements</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">Reconcile lifetime unpaid commission, rewards, and tips after each admin&apos;s loyalty reward funding share, then send only the positive balance from Starvia&apos;s company wallet.</p></div><Badge className="w-fit rounded-full border border-emerald-400/20 bg-emerald-400/10 px-4 py-2 text-emerald-200"><ShieldCheck className="size-3.5" /> No source can be paid twice</Badge></div><div className="mt-8 grid gap-3 sm:grid-cols-2"><div className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><HandCoins className="size-5 text-cyan-300" /><p className="mt-4 font-black">Carry-forward account balance</p><p className="mt-1 text-xs leading-5 text-slate-400">A negative reward balance stays on the admin account until later earnings cover it.</p></div><div className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><FileCheck2 className="size-5 text-violet-300" /><p className="mt-4 font-black">On-chain settlement trail</p><p className="mt-1 text-xs leading-5 text-slate-400">A payout settles only after the exact outgoing testnet transaction is verified.</p></div></div></section>
      <PayoutRequests userId={user.id} isMaster />
      <div className="mt-6 flex flex-wrap items-center gap-3 rounded-2xl border bg-background p-4 shadow-sm"><span className="text-sm font-black">Statement month</span><form method="get" className="flex items-center gap-2"><input type="month" name="month" defaultValue={month} className="h-10 rounded-xl border bg-background px-3 text-sm font-bold" /><Button type="submit" size="sm" variant="outline" className="rounded-full">Open month</Button></form></div>
      <div id="settlement-actions" className="mt-6 scroll-mt-6"><PayoutSettlementActions
        key={`${month}:${supplied.admin ?? "default"}`}
        initialAdminId={supplied.admin}
        month={month}
        preview={(preview ?? []).map((row) => ({
          ...row,
          completed_orders: Number(row.completed_orders),
          order_commission_usd: Number(row.order_commission_usd),
          extra_compensation_usd: Number(row.extra_compensation_usd),
          reward_funding_usd: Number(row.reward_funding_usd),
          payable_usd: Number(row.payable_usd),
          reserved_usd: Number(row.reserved_usd),
          account_balance_usd: Number(row.account_balance_usd),
          settled_usd: Number(row.settled_usd),
          payout_ton_address: walletByAdmin.get(row.admin_id) ?? null,
        }))}
        settlements={(settlements ?? []).map((settlement) => ({
          ...settlement,
          order_commission_usd: Number(settlement.order_commission_usd),
          extra_compensation_usd: Number(settlement.extra_compensation_usd),
          reward_funding_usd: Number(settlement.reward_funding_usd),
          total_usd: Number(settlement.total_usd),
          payout_amount: Number(settlement.payout_amount),
        }))}
        activeTransfers={(activeTransfers ?? []).map((intent) => ({
          id: intent.id,
          adminId: intent.admin_id,
          periodMonth: intent.period_month,
          status: intent.status as "AWAITING_WALLET" | "BROADCAST",
          rewardFundingUsd: String(intent.reward_funding_usd),
          totalUsd: String(intent.total_usd),
          payoutAmount: String(intent.payout_amount),
          payoutAmountNano: String(intent.payout_amount_nano),
          sourceAddress: intent.source_ton_address,
          sourceAddressRaw: intent.source_ton_address_raw,
          destinationAddress: intent.destination_ton_address,
          transactionComment: intent.transaction_comment,
          transactionPayload: encodeTonComment(intent.transaction_comment),
          expiresAt: intent.expires_at,
          createdAt: intent.created_at,
        }))}
        companyWalletAddress={payoutConfiguration?.company_wallet_address ?? null}
        tonNetwork={payoutConfiguration?.ton_network ?? "unconfigured"}
      /></div>
    </div>
  </main>;
}
