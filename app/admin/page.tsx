import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, ArrowRight, BadgeCheck, BarChart3, CircleDollarSign, PackageCheck, SearchCheck, ShieldCheck, Sparkles } from "lucide-react";
import { AdminDutyControl } from "@/components/admin/admin-duty-control";
import { AdminLoyaltyActions } from "@/components/admin/admin-loyalty-actions";

import { OrderRealtimeRefresh } from "@/components/order-realtime-refresh";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const queueStatuses = [
  "PAYMENT_MATCHED",
  "PAYMENT_REVIEW_REQUIRED",
  "LATE_PAYMENT",
  "PAYMENT_APPROVED",
  "READY_FOR_FULFILLMENT",
  "RECIPIENT_REVIEW_REQUIRED",
  "PROCESSING",
  "PURCHASED",
  "DELIVERED",
];

const statusLabels: Record<string, string> = {
  PAYMENT_MATCHED: "Payment verified",
  PAYMENT_REVIEW_REQUIRED: "Payment not verified",
  LATE_PAYMENT: "Payment not verified",
  PAYMENT_APPROVED: "Ready for delivery",
  READY_FOR_FULFILLMENT: "Ready for delivery",
  RECIPIENT_REVIEW_REQUIRED: "Ready for delivery",
  PROCESSING: "Delivery in progress",
  PURCHASED: "Stars purchased",
  DELIVERED: "Delivery recorded",
};

function dhakaDayStartIso() {
  const dhakaOffset = 6 * 60 * 60 * 1_000;
  const local = new Date(Date.now() + dhakaOffset);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - dhakaOffset).toISOString();
}

function statusClasses(status: string) {
  if (status === "COMPLETED") return "border-emerald-400/30 bg-emerald-400/10 text-emerald-700 dark:text-emerald-300";
  if (["PAYMENT_REVIEW_REQUIRED", "LATE_PAYMENT"].includes(status)) return "border-amber-400/35 bg-amber-400/10 text-amber-800 dark:text-amber-200";
  return "border-violet-400/30 bg-violet-400/10 text-violet-700 dark:text-violet-200";
}

export default async function AdminPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin");
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");

  const [{ data: currentStaff }, { data: currentPresence }, { data: nextShifts }] = await Promise.all([
    supabase.from("admin_staff").select("staff_role,status,display_name").eq("user_id", user.id).maybeSingle(),
    supabase.from("admin_presence").select("duty_status,last_seen_at").eq("admin_id", user.id).maybeSingle(),
    supabase.from("admin_shifts").select("starts_at,ends_at").eq("admin_id", user.id).eq("status", "SCHEDULED").gt("ends_at", new Date().toISOString()).order("starts_at").limit(1),
  ]);
  if (currentStaff?.status !== "ACTIVE") redirect("/");
  const isMasterAdmin = currentStaff?.staff_role === "MASTER_ADMIN";

  const { data: orders } = await supabase
    .from("orders")
    .select("id,order_number,user_id,recipient_username,recipient_display_name,stars_quantity,sale_price_usd,estimated_profit_usd,realized_profit_usd,payment_asset,status,created_at")
    .in("status", queueStatuses)
    .order("created_at", { ascending: false })
    .limit(100);
  const { count: _openSupportCount } = await supabase
    .from("support_inquiries")
    .select("id", { count: "exact", head: true })
    .in("status", ["OPEN", "IN_PROGRESS"]);
  const { data: loyaltyRedemptions } = await supabase
    .from("loyalty_redemptions")
    .select("id,redemption_number,user_id,recipient_username,recipient_telegram_user_id,recipient_display_name,points_redeemed,stars_quantity,estimated_cost_usd,status,claimed_by,claimed_at,claim_expires_at,completed_by,completed_at,cancelled_at,cancellation_reason,created_at")
    .order("created_at", { ascending: false })
    .limit(150);
  let completedTodayRequest = supabase
    .from("order_profit_distributions")
    .select("revenue_usd,net_profit_usd,completed_by_admin_id,completed_at")
    .gte("completed_at", dhakaDayStartIso());
  if (!isMasterAdmin) completedTodayRequest = completedTodayRequest.eq("completed_by_admin_id", user.id);
  const { data: completedTodayDistributions } = await completedTodayRequest;

  const queue = orders ?? [];
  const userIds = [...new Set(queue.map((order) => order.user_id))];
  const orderIds = queue.map((order) => order.id);
  const [profiles, quotes, submissions, fulfillments, activeClaims, staffRows] = await Promise.all([
    userIds.length ? supabase.from("profiles").select("id,full_name,email").in("id", userIds).then(({ data }) => data ?? []) : Promise.resolve([]),
    orderIds.length ? supabase.from("payment_quotes").select("order_id,required_payment_amount,ton_network").in("order_id", orderIds).then(({ data }) => data ?? []) : Promise.resolve([]),
    orderIds.length ? supabase.from("payment_submissions").select("order_id,status,submitted_at").in("order_id", orderIds).order("submitted_at", { ascending: false }).then(({ data }) => data ?? []) : Promise.resolve([]),
    orderIds.length ? supabase.from("fulfillments").select("order_id,actual_cost_usd,additional_fees_usd,other_costs_usd").in("order_id", orderIds).then(({ data }) => data ?? []) : Promise.resolve([]),
    orderIds.length ? supabase.from("admin_order_claims").select("order_id,admin_id,expires_at").in("order_id", orderIds).is("released_at", null).gt("expires_at", new Date().toISOString()).then(({ data }) => data ?? []) : Promise.resolve([]),
    supabase.from("admin_staff").select("user_id,display_name").eq("status", "ACTIVE").then(({ data }) => data ?? []),
  ]);

  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const quoteByOrder = new Map(quotes.map((quote) => [quote.order_id, quote]));
  const submissionByOrder = new Map<string, (typeof submissions)[number]>();
  const fulfillmentByOrder = new Map(fulfillments.map((fulfillment) => [fulfillment.order_id, fulfillment]));
  const claimByOrder = new Map(activeClaims.map((claim) => [claim.order_id, claim]));
  const staffNameById = new Map(staffRows.map((staff) => [staff.user_id, staff.display_name]));
  submissions.forEach((submission) => {
    if (!submissionByOrder.has(submission.order_id)) submissionByOrder.set(submission.order_id, submission);
  });

  const paymentExceptions = queue.filter((order) => ["PAYMENT_REVIEW_REQUIRED", "LATE_PAYMENT"].includes(order.status));
  const readyOrders = queue.filter((order) => ["PAYMENT_MATCHED", "PAYMENT_APPROVED", "READY_FOR_FULFILLMENT", "RECIPIENT_REVIEW_REQUIRED"].includes(order.status));
  const processingOrders = queue.filter((order) => ["PROCESSING", "PURCHASED", "DELIVERED"].includes(order.status));
  const completedToday = completedTodayDistributions ?? [];
  const todayRevenue = completedToday.reduce((total, distribution) => total + Number(distribution.revenue_usd), 0);
  const todayProfit = completedToday.reduce((total, distribution) => total + Number(distribution.net_profit_usd), 0);

  const sections = [
    ["Ready for delivery", "Payments verified automatically. Claim an order before opening Fragment.", readyOrders, Sparkles],
    ["Delivery in progress", "Legacy in-progress orders that still need completion.", processingOrders, SearchCheck],
    ["Payment exceptions", "The automatic wallet checks did not find an exact payment match. No manual approval is required.", paymentExceptions, AlertTriangle],
  ] as const;

  const masterSummaryCards = [
    ["Ready to deliver", readyOrders.length.toLocaleString(), "Protected claim queue", Sparkles, "text-violet-300"],
    ["In progress", processingOrders.length.toLocaleString(), "Legacy delivery work", SearchCheck, "text-cyan-300"],
    ["Today’s revenue", `$${todayRevenue.toFixed(2)}`, `${completedToday.length} completed · Dhaka time`, CircleDollarSign, "text-emerald-300"],
    ["Today’s profit", `$${todayProfit.toFixed(2)}`, "Recorded testnet profit", BarChart3, "text-amber-300"],
  ] as const;
  const regularSummaryCards = [
    ["Ready to deliver", readyOrders.length.toLocaleString(), "Protected claim queue", Sparkles, "text-violet-300"],
    ["Claimed by you", activeClaims.filter((claim) => claim.admin_id === user.id).length.toLocaleString(), "Protected active work", ShieldCheck, "text-emerald-300"],
    ["In progress", processingOrders.length.toLocaleString(), "Delivery work", SearchCheck, "text-cyan-300"],
    ["Completed today", completedToday.length.toLocaleString(), "Your deliveries · Dhaka time", PackageCheck, "text-amber-300"],
  ] as const;
  const summaryCards = isMasterAdmin ? masterSummaryCards : regularSummaryCards;
  const nextShiftLabel = nextShifts?.[0]
    ? new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dhaka", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(nextShifts[0].starts_at))
    : null;

  return (
    <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">
      <OrderRealtimeRefresh includeLoyalty /><div className="mx-auto max-w-[1500px] px-5 pt-4 text-sm"><Link href="/admin/support" className="font-semibold text-violet-700 dark:text-violet-300">Open support requests · {_openSupportCount ?? 0}</Link></div>

      <div className="mx-auto grid max-w-[1500px] gap-6 px-5 py-7 sm:px-8  lg:py-10">


        <div className="min-w-0">
          <section id="overview" className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1120] via-[#111a32] to-[#13213a] p-5 text-white shadow-sm sm:p-6">
            <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
              <div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Live business operations</p><h1 className="mt-3 text-3xl font-bold tracking-tight">Delivery control room</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">Payments are checked automatically. Your only active job is purchasing and delivering Stars through Fragment.</p></div>
              <div className="inline-flex w-fit items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-4 py-2 text-xs font-black text-emerald-300"><span className="size-2 rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,.9)]" /> Live queue</div>
            </div>
            <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {summaryCards.map(([label, value, detail, Icon, color]) => <article key={label} className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><div className="flex items-center justify-between"><p className="text-xs font-bold text-slate-400">{label}</p><Icon className={`size-4 ${color}`} /></div><p className="mt-5 text-3xl font-black">{value}</p><p className="mt-1 text-xs text-slate-400">{detail}</p></article>)}
            </div>
            <div className="mt-4"><AdminDutyControl initialStatus={(currentPresence?.duty_status ?? "OFFLINE") as "ON_DUTY" | "AWAY" | "OFFLINE"} nextShift={nextShiftLabel} /></div>
          </section>

          <section id="delivery-queue" className="mt-6 rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div><p className="text-xl font-black tracking-tight">Operations board</p><p className="mt-1 text-sm text-muted-foreground">Open a paid order, claim it to prevent duplicate work, then continue to Fragment.</p></div>
              <Badge variant="outline" className="w-fit rounded-full px-3 py-1.5"><BadgeCheck className="size-3.5 text-emerald-500" /> Payments automated</Badge>
            </div>

            {queue.length === 0 ? (
              <div className="mt-7 rounded-2xl border border-dashed bg-muted/35 px-5 py-14 text-center"><BadgeCheck className="mx-auto size-8 text-emerald-500" /><p className="mt-3 font-bold">No active order work</p><p className="mt-1 text-sm text-muted-foreground">Automatically verified orders will appear here.</p></div>
            ) : (
              <div className="mt-8 space-y-9">
                {sections.map(([title, description, sectionOrders, Icon]) => sectionOrders.length > 0 && (
                  <div key={title} id={title === "Payment exceptions" ? "payment-exceptions" : undefined}>
                    <div className="mb-3 flex items-center justify-between gap-4"><div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-xl bg-slate-900 text-cyan-300 dark:bg-slate-800"><Icon className="size-4" /></span><div><p className="font-black">{title} <span className="text-muted-foreground">· {sectionOrders.length}</span></p><p className="text-xs text-muted-foreground">{description}</p></div></div></div>
                    <div className="grid gap-3">
                      {sectionOrders.map((order) => {
                        const profile = profileById.get(order.user_id);
                        const quote = quoteByOrder.get(order.id);
                        const submission = submissionByOrder.get(order.id);
                        const fulfillment = fulfillmentByOrder.get(order.id);
                        const claim = claimByOrder.get(order.id);
                        return (
                          <article key={order.id} className="grid gap-4 rounded-2xl border bg-card p-4 transition hover:border-violet-500/35 md:grid-cols-[1.2fr_1fr_.85fr_auto] md:items-center">
                            <div className="min-w-0"><Link href={`/admin/orders/${order.id}`} className="group inline-flex max-w-full items-center gap-2 font-black hover:text-violet-600"><span className="truncate">{order.order_number}</span><ArrowRight className="size-4 shrink-0 transition group-hover:translate-x-0.5" /></Link><p className="mt-1 truncate text-xs text-muted-foreground">{profile?.full_name ?? "Customer"} · {profile?.email ?? "Email unavailable"}</p></div>
                            <div className="min-w-0"><p className="truncate text-sm font-black">{order.stars_quantity.toLocaleString()} Stars → @{order.recipient_username}</p><p className="mt-1 text-xs text-muted-foreground">${Number(order.sale_price_usd).toFixed(2)} · {quote ? `${Number(quote.required_payment_amount)} ${order.payment_asset}` : order.payment_asset}</p></div>
                            <div><Badge variant="outline" className={`rounded-full ${statusClasses(order.status)}`}>{statusLabels[order.status] ?? order.status}</Badge><p className="mt-1 text-xs text-muted-foreground">{claim ? `Claimed by ${claim.admin_id === user.id ? "you" : staffNameById.get(claim.admin_id) ?? "another admin"}` : fulfillment?.actual_cost_usd !== null && fulfillment?.actual_cost_usd !== undefined && isMasterAdmin ? `Cost $${Number(fulfillment.actual_cost_usd).toFixed(2)} · Profit $${Number(order.realized_profit_usd ?? 0).toFixed(2)}` : `Check: ${submission?.status ?? "Automatic scan pending"}`}</p></div>
                            <div className="flex items-center gap-2"><Button asChild size="sm" variant="outline" className="rounded-full"><Link href={`/admin/orders/${order.id}`}>{readyOrders.some((candidate) => candidate.id === order.id) ? "Claim & deliver" : "Details"}</Link></Button></div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <AdminLoyaltyActions
            redemptions={loyaltyRedemptions ?? []}
            currentAdminId={user.id}
            isMasterAdmin={isMasterAdmin}
            onDuty={currentPresence?.duty_status === "ON_DUTY"}
            currentTime={new Date().toISOString()}
            staffNames={Object.fromEntries(staffRows.map((staff) => [staff.user_id, staff.display_name]))}
          />
        </div>
      </div>
    </main>
  );
}
