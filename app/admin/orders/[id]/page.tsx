import { OrderConversation } from "@/components/order-conversation";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ExternalLink, HandCoins, ReceiptText, ShieldCheck, Sparkles, UserRound, WalletCards } from "lucide-react";
import { AdminFulfillmentActions } from "@/components/admin/admin-fulfillment-actions";

import { InvoiceDownloadButton } from "@/components/invoice-download-button";
import { OrderRealtimeRefresh } from "@/components/order-realtime-refresh";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { effectiveDistribution, formatDhakaDate, money, type ProfitAdjustment, type ProfitDistribution } from "@/lib/admin-profit-sharing";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

const statusLabels: Record<string, string> = {
  PAYMENT_MATCHED: "Payment verified",
  PAYMENT_REVIEW_REQUIRED: "Payment not verified",
  LATE_PAYMENT: "Payment not verified",
  PAYMENT_APPROVED: "Ready for delivery",
  PAYMENT_REJECTED: "Payment rejected",
  READY_FOR_FULFILLMENT: "Ready for delivery",
  RECIPIENT_REVIEW_REQUIRED: "Ready for delivery",
  PROCESSING: "Processing",
  PURCHASED: "Purchase recorded",
  DELIVERED: "Delivered",
  COMPLETED: "Completed",
};

function formatBaseUnits(value: string | number | null, asset: string) {
  if (value === null) return "Unavailable";
  const decimals = asset === "USDT" ? 6 : 9;
  const raw = String(value).padStart(decimals + 1, "0");
  const whole = raw.slice(0, -decimals);
  const fraction = raw.slice(-decimals).replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""} ${asset}`;
}

export default async function AdminOrderPage({ params }: { params: Params }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/orders/${id}`)}`);
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");

  const [
    { data: order },
    { data: quote },
    { data: submissions },
    { data: transactions },
    { data: history },
    { data: invoice },
    { data: distributionData },
  ] = await Promise.all([
    supabase.from("orders").select("id,order_number,user_id,recipient_username,recipient_display_name,recipient_telegram_user_id,recipient_verified_at,stars_quantity,estimated_cost_usd,base_sale_price_usd,sale_price_usd,promotion_code_snapshot,promotion_name_snapshot,promotion_discount_usd,estimated_profit_usd,realized_profit_usd,payment_asset,status,created_at,payment_checked_at,payment_reviewed_at").eq("id", id).single(),
    supabase.from("payment_quotes").select("order_id,required_payment_amount,merchant_ton_address,ton_network,quoted_at,expires_at").eq("order_id", id).single(),
    supabase.from("payment_submissions").select("id,status,submitted_hash,verification_message,submitted_at,checked_at,blockchain_transaction_id").eq("order_id", id).order("submitted_at", { ascending: false }).limit(8),
    supabase.from("blockchain_transactions").select("id,transaction_hash,message_hash,payment_asset,expected_amount_base_units,received_amount_base_units,sender_address,recipient_address,verification_status,block_time,verified_at,explorer_url").eq("order_id", id).order("created_at", { ascending: false }).limit(8),
    supabase.from("order_status_history").select("id,status,note,created_at,actor_user_id").eq("order_id", id).order("created_at", { ascending: true }),
    supabase.from("order_invoices").select("order_id,invoice_number,issued_at,customer_download_expires_at,download_count").eq("order_id", id).maybeSingle(),
    supabase.from("order_profit_distributions").select("id,order_id,fulfillment_id,completed_by_admin_id,master_admin_id,completed_by_role_snapshot,revenue_usd,actual_cost_usd,additional_fees_usd,other_costs_usd,total_cost_usd,net_profit_usd,commission_rate_snapshot,admin_share_usd,master_share_usd,source,completed_at").eq("order_id", id).maybeSingle(),
  ]);

  if (!order || !quote) notFound();
  const [{ data: profile }, { data: currentStaff }, { data: activeClaim }] = await Promise.all([
    supabase.from("profiles").select("id,full_name,email,telegram_username").eq("id", order.user_id).single(),
    supabase.from("admin_staff").select("staff_role,status").eq("user_id", user.id).maybeSingle(),
    supabase.from("admin_order_claims").select("admin_id,expires_at").eq("order_id", order.id).is("released_at", null).gt("expires_at", new Date().toISOString()).maybeSingle(),
  ]);
  if (currentStaff?.status !== "ACTIVE") redirect("/");
  const isMasterAdmin = currentStaff?.staff_role === "MASTER_ADMIN";
  const distribution = distributionData as ProfitDistribution | null;
  const [{ data: claimOwner }, { data: distributionAdjustments }, { data: distributionAdmin }] = await Promise.all([
    activeClaim
      ? supabase.from("admin_staff").select("display_name").eq("user_id", activeClaim.admin_id).maybeSingle()
      : Promise.resolve({ data: null }),
    distribution
      ? supabase.from("profit_distribution_adjustments").select("id,distribution_id,order_id,adjustment_type,net_profit_adjustment_usd,admin_share_adjustment_usd,master_share_adjustment_usd,reason,created_at").eq("distribution_id", distribution.id)
      : Promise.resolve({ data: [] }),
    distribution
      ? supabase.from("admin_staff").select("display_name").eq("user_id", distribution.completed_by_admin_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const effectiveProfit = distribution
    ? effectiveDistribution(distribution, (distributionAdjustments ?? []) as ProfitAdjustment[])
    : null;
  const latestSubmission = submissions?.[0] ?? null;
  const transaction = latestSubmission?.blockchain_transaction_id
    ? transactions?.find((candidate) => candidate.id === latestSubmission.blockchain_transaction_id) ?? null
    : transactions?.[0] ?? null;
  const showPaymentEvidence = Boolean(latestSubmission || transaction);

  return (
    <main className="min-h-screen bg-muted/30">
      <OrderRealtimeRefresh orderId={order.id} />

      <div className="mx-auto max-w-6xl px-5 py-9 sm:px-8 sm:py-12">
        <Button asChild variant="ghost" className="-ml-3 mb-5 rounded-full text-muted-foreground"><Link href="/admin"><ArrowLeft /> Order queue</Link></Button>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div><p className="eyebrow">Delivery workspace</p><h1 className="mt-3 text-4xl font-black tracking-[-.05em] sm:text-5xl">{order.order_number}</h1><p className="mt-3 text-muted-foreground">Payment verification is automatic. Open Fragment, deliver to the recipient saved with this order, and confirm completion.</p></div>
          <Badge variant="outline" className="w-fit rounded-full px-3 py-1.5"><ShieldCheck className="size-3.5 text-violet-500" /> {statusLabels[order.status] ?? order.status}</Badge>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1.05fr_.95fr]">
          <div className="space-y-6">
            {showPaymentEvidence && <section className="rounded-[1.7rem] border bg-card p-5 shadow-sm sm:p-7">
              <div className="flex items-center gap-2"><WalletCards className="size-4 text-teal-500" /><h2 className="font-black">Automatic payment verification</h2></div>
              <dl className="mt-6 space-y-4 text-sm">
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Expected</dt><dd className="text-right font-black">{Number(quote.required_payment_amount)} {order.payment_asset}</dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Received</dt><dd className="text-right font-black">{formatBaseUnits(transaction?.received_amount_base_units ?? null, order.payment_asset)}</dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Blockchain check</dt><dd className="text-right font-bold">{transaction?.verification_status ?? latestSubmission?.status ?? "No result"}</dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Sender</dt><dd className="max-w-[70%] break-all text-right font-mono text-xs">{transaction?.sender_address ?? "Unavailable"}</dd></div>
                <div className="flex justify-between gap-5"><dt className="text-muted-foreground">Recipient</dt><dd className="max-w-[70%] break-all text-right font-mono text-xs">{transaction?.recipient_address ?? quote.merchant_ton_address}</dd></div>
              </dl>
              {latestSubmission && <div className="mt-5 rounded-xl bg-muted/60 p-3 text-sm leading-6 text-muted-foreground"><p className="break-all font-mono text-xs text-foreground">{latestSubmission.submitted_hash}</p><p className="mt-2">{latestSubmission.verification_message}</p>{transaction?.explorer_url && <Button asChild variant="link" className="mt-2 h-auto p-0"><a href={transaction.explorer_url} target="_blank" rel="noreferrer">Open TON explorer <ExternalLink /></a></Button>}</div>}
            </section>}

            <section className="rounded-[1.7rem] border bg-card p-5 shadow-sm sm:p-7">
              <div className="flex items-center gap-2"><Sparkles className="size-4 text-violet-500" /><h2 className="font-black">Manual Stars fulfillment</h2></div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">This is the only manual part: purchase the Stars on Fragment, then confirm delivery once.</p>
              <div className="mt-6">
                <AdminFulfillmentActions
                  orderId={order.id}
                  orderNumber={order.order_number}
                  orderStatus={order.status}
                  recipientUsername={order.recipient_username}
                  recipientDisplayName={order.recipient_display_name}
                  starsQuantity={order.stars_quantity}
                  salePriceUsd={Number(order.sale_price_usd)}
                  estimatedProfitUsd={Number(order.estimated_profit_usd)}
                  currentAdminId={user.id}
                  isMasterAdmin={isMasterAdmin}
                  initialClaim={activeClaim ? { adminId: activeClaim.admin_id, adminName: claimOwner?.display_name ?? "Another administrator", expiresAt: activeClaim.expires_at } : null}
                />
              </div>
            </section>
          </div>

          <div className="space-y-6">
            {distribution && effectiveProfit && <section className="rounded-[1.7rem] border border-cyan-500/20 bg-card p-5 shadow-sm sm:p-7">
              <div className="flex items-center justify-between gap-4"><div className="flex items-center gap-2"><HandCoins className="size-4 text-cyan-600" /><h2 className="font-black">{isMasterAdmin ? "Profit distribution" : "Your earnings from this order"}</h2></div><Badge variant="outline" className="rounded-full">{distribution.completed_by_role_snapshot === "ADMIN" ? `${(Number(distribution.commission_rate_snapshot) * 100).toFixed(0)} / ${(100 - Number(distribution.commission_rate_snapshot) * 100).toFixed(0)}` : "Master 100%"}</Badge></div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">This permanent snapshot was created only when the order reached Completed. Later corrections remain separate.</p>
              <dl className="mt-6 space-y-4 text-sm">
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Fulfilled by</dt><dd className="text-right font-black">{distributionAdmin?.display_name ?? "Administrator"}</dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Revenue</dt><dd className="font-bold">{money(Number(distribution.revenue_usd))}</dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Recorded fulfillment cost</dt><dd className="font-bold">{money(Number(distribution.total_cost_usd))}</dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Net profit</dt><dd className="font-black">{money(effectiveProfit.netProfit)}</dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Admin commission</dt><dd className="font-black text-cyan-700 dark:text-cyan-300">{money(effectiveProfit.adminShare)}</dd></div>
                <div className="flex justify-between gap-5"><dt className="text-muted-foreground">Master Admin share</dt><dd className="font-black text-violet-700 dark:text-violet-300">{money(effectiveProfit.masterShare)}</dd></div>
              </dl>
              <p className="mt-5 text-xs text-muted-foreground">Completed {formatDhakaDate(distribution.completed_at)} · {distribution.source === "BACKFILL" ? "Historical record backfilled" : "Recorded at completion"}</p>
            </section>}

            {isMasterAdmin && order.status === "COMPLETED" && invoice && <section className="rounded-[1.7rem] border border-violet-500/20 bg-card p-5 shadow-sm sm:p-7">
              <div className="flex items-center gap-2"><ReceiptText className="size-4 text-violet-500" /><h2 className="font-black">Master invoice access</h2></div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">Customer access ends seven days after issue. Your master-administrator copy remains available for support and financial oversight.</p>
              <dl className="mt-5 space-y-3 rounded-2xl bg-muted/45 p-4 text-sm">
                <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Invoice</dt><dd className="font-black">{invoice.invoice_number}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Customer window ended</dt><dd className="text-right font-bold">{new Date(invoice.customer_download_expires_at).toLocaleString()}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Downloads</dt><dd className="font-black">{Number(invoice.download_count).toLocaleString()}</dd></div>
              </dl>
              <div className="mt-5"><InvoiceDownloadButton orderId={order.id} invoiceNumber={invoice.invoice_number} isAvailable permanentAccess /></div>
            </section>}

            {isMasterAdmin && <section className="rounded-[1.7rem] border bg-card p-5 shadow-sm sm:p-7">
              <div className="flex items-center gap-2"><ReceiptText className="size-4 text-violet-500" /><h2 className="font-black">Order</h2></div>
              <dl className="mt-6 space-y-4 text-sm">
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Stars</dt><dd className="font-black">{order.stars_quantity.toLocaleString()}</dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Revenue</dt><dd className="font-black">${Number(order.sale_price_usd).toFixed(2)}</dd></div>
                {Number(order.promotion_discount_usd) > 0 && <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Promotion</dt><dd className="text-right font-black text-emerald-700 dark:text-emerald-300">{order.promotion_code_snapshot} · −${Number(order.promotion_discount_usd).toFixed(2)}</dd></div>}
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Estimated cost</dt><dd className="font-bold">${Number(order.estimated_cost_usd).toFixed(2)}</dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Estimated profit</dt><dd className="font-black text-emerald-600 dark:text-emerald-400">${Number(order.estimated_profit_usd).toFixed(2)}</dd></div>
                <div className="flex justify-between gap-5"><dt className="text-muted-foreground">Recorded profit</dt><dd className={`font-black ${Number(order.realized_profit_usd ?? 0) < 0 ? "text-destructive" : "text-emerald-600 dark:text-emerald-400"}`}>{order.realized_profit_usd === null ? "Not recorded" : `$${Number(order.realized_profit_usd).toFixed(2)}`}</dd></div>
              </dl>
              <p className="mt-5 text-xs leading-5 text-muted-foreground">Testnet figures use the cost snapshot stored with this order.</p>
            </section>}

            <section className="rounded-[1.7rem] border bg-card p-5 shadow-sm sm:p-7">
              <div className="flex items-center gap-2"><UserRound className="size-4 text-teal-500" /><h2 className="font-black">Customer &amp; recipient</h2></div>
              <dl className="mt-6 space-y-4 text-sm">
                <div className="border-b pb-4"><dt className="text-muted-foreground">Customer</dt><dd className="mt-1 font-bold">{profile?.full_name ?? "Customer"}</dd><dd className="text-xs text-muted-foreground">{profile?.email ?? "Email unavailable"}</dd></div>
                <div><dt className="text-muted-foreground">Telegram recipient</dt><dd className="mt-1 font-bold">{order.recipient_display_name}</dd><dd className="text-xs text-muted-foreground">@{order.recipient_username} · ID {String(order.recipient_telegram_user_id)}</dd></div>
              </dl>
            </section>

            <section className="rounded-[1.7rem] border bg-card p-5 shadow-sm sm:p-7">
              <h2 className="font-black">Timeline</h2>
              <div className="mt-5 space-y-4">{(history ?? []).map((event) => <div key={event.id} className="border-l-2 border-violet-500/25 pl-4"><p className="text-sm font-bold">{statusLabels[event.status] ?? event.status}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{event.note ?? new Date(event.created_at).toLocaleString()}</p></div>)}</div>
            </section>
          </div>
        </div>
        <OrderConversation orderId={order.id} customerId={order.user_id} isAdmin />
      </div>
    </main>
  );
}
