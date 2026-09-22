import { OrderConversation } from "@/components/order-conversation";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, BadgeCheck, CircleCheck, CircleDot, CircleX, Clock3, Package, PackageCheck, Plus, ReceiptText, Repeat2, Sparkles, WalletCards } from "lucide-react";
import { AdminAvailability } from "@/components/admin-availability";
import { AutomaticPaymentStatus } from "@/components/automatic-payment-status";
import { CustomerShell } from "@/components/customer-shell";
import { InvoiceDownloadButton } from "@/components/invoice-download-button";
import { OrderRatingForm } from "@/components/order-rating-form";
import { PaymentQuoteCard } from "@/components/payment-quote-card";
import { OrderRealtimeRefresh } from "@/components/order-realtime-refresh";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { customerAccountIsSuspended, loadCustomerAccess } from "@/lib/customer-access";
import { loyaltyPointsForStars } from "@/lib/loyalty-earning";
import { getInvoiceAvailability } from "@/lib/invoice";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

const statusLabels: Record<string, string> = {
  AWAITING_PAYMENT: "Awaiting payment",
  QUOTE_EXPIRED: "Quote expired",
  PAYMENT_HASH_SUBMITTED: "Confirming payment",
  CHECKING_PAYMENT: "Confirming payment",
  PAYMENT_MATCHED: "Payment verified",
  PAYMENT_REVIEW_REQUIRED: "Payment not verified",
  PAYMENT_APPROVED: "Ready for delivery",
  RECIPIENT_REVIEW_REQUIRED: "Ready for delivery",
  READY_FOR_FULFILLMENT: "Ready for delivery",
  PROCESSING: "Delivery in progress",
  PURCHASED: "Stars purchased",
  DELIVERED: "Delivered",
  COMPLETED: "Completed",
  PAYMENT_REJECTED: "Payment rejected",
  CANCELLED: "Cancelled",
  FAILED: "Failed",
  LATE_PAYMENT: "Payment not verified",
};

export default async function OrderPage({ params }: { params: Params }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/orders/${id}`)}`);
  if (user.app_metadata?.role !== "admin") {
    const access = await loadCustomerAccess(supabase);
    if (customerAccountIsSuspended(access)) redirect("/account-restricted");
  }

  const [
    { data: order, error: orderError },
    { data: quote, error: quoteError },
    { data: history },
    { data: invoice },
    { data: rating },
  ] = await Promise.all([
    supabase
      .from("orders")
      .select("id,order_number,recipient_username,recipient_display_name,stars_quantity,base_sale_price_usd,sale_price_usd,promotion_code_snapshot,promotion_name_snapshot,promotion_discount_usd,loyalty_points_per_star,payment_asset,status,created_at,payment_approved_at,processing_at,completed_at")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("payment_quotes")
      .select("order_id,payment_asset,sale_price_usd,required_payment_amount,gram_usd_rate,gram_price_provider,merchant_ton_address,ton_network,payment_reference,scan_status,last_scanned_at,quoted_at,expires_at,status")
      .eq("order_id", id)
      .maybeSingle(),
    supabase
      .from("order_status_history")
      .select("id,status,note,created_at")
      .eq("order_id", id)
      .order("created_at", { ascending: true }),
    supabase
      .from("order_invoices")
      .select("order_id,invoice_number,issued_at,customer_download_expires_at")
      .eq("order_id", id)
      .maybeSingle(),
    supabase
      .from("order_ratings")
      .select("rating,feedback,updated_at")
      .eq("order_id", id)
      .maybeSingle(),
  ]);

  if (orderError || quoteError) throw new Error("Your order could not load. Please try again.");
  if (!order) notFound();
  if (!quote) throw new Error("Payment details could not load. Please try again.");
  const fulfillmentStatuses = ["PAYMENT_APPROVED", "READY_FOR_FULFILLMENT", "PROCESSING", "PURCHASED", "DELIVERED", "COMPLETED", "RECIPIENT_REVIEW_REQUIRED"];
  const showPaymentControls = !fulfillmentStatuses.includes(order.status) && !["PAYMENT_REJECTED", "CANCELLED", "FAILED"].includes(order.status);
  const invoiceAvailability = invoice
    ? getInvoiceAvailability(invoice.customer_download_expires_at)
    : null;
  const reorderHref = `/buy?reorder=1&recipient=${encodeURIComponent(order.recipient_username)}&stars=${order.stars_quantity}&asset=${order.payment_asset.toLowerCase()}`;
  const paymentVerified = Boolean(order.payment_approved_at) || fulfillmentStatuses.includes(order.status);
  const completed = order.status === "COMPLETED";
  const deliveryInProgress = ["PROCESSING", "PURCHASED", "DELIVERED"].includes(order.status);
  const timeline = [
    {
      label: "Order created",
      description: `${order.stars_quantity.toLocaleString()} Stars for @${order.recipient_username}.`,
      timestamp: order.created_at,
      complete: true,
      current: false,
      icon: BadgeCheck,
    },
    {
      label: paymentVerified ? "Payment verified" : order.status === "CANCELLED" ? "Payment window closed" : "Waiting for payment",
      description: paymentVerified
        ? "The exact TON payment passed Starvia’s automatic checks."
        : order.status === "CANCELLED"
          ? "No matching payment was detected before the confirmation window ended."
          : "Send the exact amount shown above. Payment scanning runs automatically.",
      timestamp: order.payment_approved_at,
      complete: paymentVerified,
      current: !paymentVerified && order.status !== "CANCELLED",
      icon: WalletCards,
    },
    {
      label: completed ? "Manual delivery finished" : deliveryInProgress ? "Stars delivery in progress" : "Manual Stars delivery",
      description: completed
        ? "The fulfilling administrator confirmed the Stars delivery."
        : deliveryInProgress
          ? "An administrator is completing the purchase and delivery through Fragment."
          : "A delivery administrator will claim the verified order and send the Stars.",
      timestamp: order.processing_at,
      complete: completed,
      current: paymentVerified && !completed,
      icon: Package,
    },
    {
      label: "Order completed",
      description: completed ? "The order is complete and now remains in your account history." : "Completion is recorded as soon as delivery is confirmed.",
      timestamp: order.completed_at,
      complete: completed,
      current: false,
      icon: CircleCheck,
    },
  ];
  const pageCopy = order.status === "CANCELLED"
    ? {
        title: "This order was cancelled.",
        description: "No payment was detected during the locked window and confirmation grace period. You can create a new order with a fresh price.",
      }
    : fulfillmentStatuses.includes(order.status)
    ? {
        title: order.status === "COMPLETED" ? "Your order is complete." : "Your Stars order is progressing.",
        description: "Payment was verified automatically. Follow the manual Stars delivery below.",
      }
    : {
        title: "Your payment is ready.",
        description: "The exact crypto amount is locked until the countdown ends.",
      };

  return (
    <CustomerShell>
      <OrderRealtimeRefresh orderId={order.id} />
      <div className="mx-auto max-w-6xl px-5 py-9 sm:px-8 sm:py-12">
        <Button asChild variant="ghost" className="-ml-3 mb-5 rounded-full text-muted-foreground"><Link href="/dashboard"><ArrowLeft /> Dashboard</Link></Button>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div><p className="eyebrow">Order {order.order_number}</p><h1 className="mt-3 text-4xl font-black tracking-[-.05em] sm:text-5xl">{pageCopy.title}</h1><p className="mt-3 text-muted-foreground">{pageCopy.description}</p></div>
          <Badge variant="outline" className="w-fit rounded-full px-3 py-1.5"><Clock3 className="size-3.5 text-violet-500" /> {statusLabels[order.status] ?? order.status}</Badge>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1.05fr_.95fr]">
          <div className="space-y-6">
            {order.status === "CANCELLED" ? <section className="rounded-[1.7rem] border border-amber-500/25 bg-card p-5 shadow-sm sm:p-8">
              <span className="grid size-12 place-items-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-300"><CircleX className="size-6" /></span>
              <h2 className="mt-5 text-2xl font-black">Payment window closed</h2>
              <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">No qualifying payment was detected before the quote and confirmation window ended, so Starvia cancelled this order automatically. Nothing was charged by Starvia.</p>
              <Button asChild className="mt-6 rounded-full bg-violet-600 text-white hover:bg-violet-700"><Link href="/buy">Create a new order</Link></Button>
            </section> : showPaymentControls ? <><PaymentQuoteCard
              paymentAsset={quote.payment_asset}
              requiredPaymentAmount={String(quote.required_payment_amount)}
              merchantTonAddress={quote.merchant_ton_address}
              tonNetwork={quote.ton_network}
              expiresAt={quote.expires_at}
              paymentReference={quote.payment_reference}
            />
            <AutomaticPaymentStatus
              orderId={order.id}
              orderStatus={order.status}
              quoteExpiresAt={quote.expires_at}
              scanStatus={quote.scan_status}
              lastScannedAt={quote.last_scanned_at}
            /></> : <section className="rounded-[1.7rem] border bg-card p-5 shadow-sm sm:p-8">
              <div className="flex items-center gap-2"><Sparkles className="size-5 text-violet-500" /><h2 className="text-xl font-black">Fulfillment progress</h2></div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">Payment is already verified. Only Stars delivery is manual, and this page updates as soon as the administrator confirms it.</p>
              {!completed && <div className="mt-5"><AdminAvailability compact /></div>}
              <div className={`mt-5 flex items-start gap-3 rounded-2xl border p-4 ${completed ? "border-emerald-500/25 bg-emerald-500/7" : "border-violet-500/20 bg-violet-500/7"}`}>
                <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${completed ? "bg-emerald-500 text-white" : "bg-violet-500/15 text-violet-600 dark:text-violet-300"}`}>{completed ? <PackageCheck className="size-5" /> : <Clock3 className="size-5" />}</span>
                <div><p className="font-black">{completed ? "Stars delivered" : deliveryInProgress ? "Delivery is being completed" : "Order is in the delivery queue"}</p><p className="mt-1 text-sm leading-6 text-muted-foreground">{completed ? "Your delivery is confirmed and the final invoice is available below." : deliveryInProgress ? "An administrator is working on this order now." : "The next available administrator can claim this order without any further action from you."}</p></div>
              </div>
            </section>}
          </div>

          <div className="space-y-6">
            <section className="rounded-[1.7rem] border bg-card p-5 sm:p-7">
              <h2 className="font-black">Loyalty points for this order</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{loyaltyPointsForStars(Number(order.stars_quantity), Number(order.loyalty_points_per_star)).toLocaleString(undefined, { maximumFractionDigits: 2 })} points {completed ? "credited on completion" : "after delivery and completion"} · {Number(order.loyalty_points_per_star).toLocaleString(undefined, { maximumFractionDigits: 5 })} points per Star.</p>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">This earning rate was fixed when you created the order. Your existing points and redemption value stay the same.</p>
            </section>
            {order.status === "COMPLETED" && invoice && invoiceAvailability && <section className="rounded-[1.7rem] border border-violet-500/20 bg-card p-5 shadow-sm sm:p-7">
              <div className="flex items-center gap-2"><ReceiptText className="size-4 text-violet-500" /><h2 className="font-black">Your invoice</h2></div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">Your private PDF invoice is available for seven days after delivery. It is generated securely when you download it and is never exposed through a public file link.</p>
              <div className="mt-5 rounded-2xl bg-muted/45 p-4">
                <p className="text-sm font-black">{invoice.invoice_number}</p>
                <p className="mt-1 text-xs text-muted-foreground">{invoiceAvailability.remainingLabel} · Window ends {new Date(invoice.customer_download_expires_at).toLocaleString()}</p>
              </div>
              <div className="mt-5"><InvoiceDownloadButton orderId={order.id} invoiceNumber={invoice.invoice_number} isAvailable={invoiceAvailability.isAvailable} /></div>
              {!invoiceAvailability.isAvailable && <p className="mt-3 text-xs leading-5 text-muted-foreground">The customer download window has ended. The invoice record remains protected for master-administrator oversight.</p>}
            </section>}

            {completed && <OrderRatingForm orderId={order.id} userId={user.id} existingRating={rating ? { rating: Number(rating.rating), feedback: rating.feedback, updated_at: rating.updated_at } : null} />}

            <section className="rounded-[1.7rem] border bg-card p-5 shadow-sm sm:p-7">
              <div className="flex items-center gap-2"><Package className="size-4 text-violet-500" /><h2 className="font-black">Order summary</h2></div>
              <dl className="mt-6 space-y-4 text-sm">
                <div className="flex items-start justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Recipient</dt><dd className="max-w-[65%] text-right font-bold"><span className="block truncate">{order.recipient_display_name}</span><span className="text-xs text-muted-foreground">@{order.recipient_username}</span></dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Stars</dt><dd className="font-black">{order.stars_quantity.toLocaleString()}</dd></div>
                <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">USD price</dt><dd className="font-black">${Number(order.sale_price_usd).toFixed(2)}</dd></div>
                {Number(order.promotion_discount_usd) > 0 && <div className="flex justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Promotion</dt><dd className="text-right"><span className="block font-black text-emerald-700 dark:text-emerald-300">{order.promotion_code_snapshot} · −${Number(order.promotion_discount_usd).toFixed(2)}</span><span className="text-[11px] text-muted-foreground">{order.promotion_name_snapshot}</span></dd></div>}
                <div className="flex justify-between gap-5"><dt className="text-muted-foreground">Payment</dt><dd className="font-bold">{order.payment_asset} on TON</dd></div>
              </dl>
              {quote.gram_usd_rate && <p className="mt-5 rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">GRAM/USD locked at <b className="text-foreground">${Number(quote.gram_usd_rate).toFixed(4)}</b> using {quote.gram_price_provider}.</p>}
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                <Button asChild className="rounded-full bg-violet-600 text-white hover:bg-violet-700"><Link href={reorderHref}><Repeat2 /> Reorder these details</Link></Button>
                <Button asChild variant="outline" className="rounded-full"><Link href="/buy"><Plus /> Start a new order</Link></Button>
              </div>
              <p className="mt-3 text-xs leading-5 text-muted-foreground">Reordering starts a separate checkout with a fresh recipient check and current price. It never changes this order.</p>
            </section>

            <section className="rounded-[1.7rem] border bg-card p-5 shadow-sm sm:p-7">
              <div className="flex items-center gap-2"><CircleDot className="size-4 text-teal-500" /><h2 className="font-black">Order timeline</h2></div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">Four clear milestones show what is finished and what happens next.</p>
              <div className="mt-6 space-y-0">
                {timeline.map((stage, index) => {
                  const StageIcon = stage.icon;
                  const active = stage.complete || stage.current;
                  return <div key={stage.label} className="relative flex gap-4 pb-6 last:pb-0">
                    {index < timeline.length - 1 && <span className={`absolute left-[19px] top-10 h-[calc(100%-2.5rem)] w-px ${stage.complete ? "bg-emerald-500/45" : "bg-border"}`} />}
                    <span className={`relative z-10 grid size-10 shrink-0 place-items-center rounded-full border ${stage.complete ? "border-emerald-500 bg-emerald-500 text-white" : stage.current ? "border-violet-500 bg-violet-500/12 text-violet-600 dark:text-violet-300" : "bg-muted/45 text-muted-foreground"}`}><StageIcon className="size-4" /></span>
                    <div className="min-w-0 pt-0.5"><div className="flex flex-wrap items-center gap-2"><p className={`text-sm font-black ${active ? "text-foreground" : "text-muted-foreground"}`}>{stage.label}</p>{stage.current && <Badge variant="outline" className="rounded-full border-violet-500/25 bg-violet-500/7 text-[10px] text-violet-700 dark:text-violet-300">Current step</Badge>}</div><p className="mt-1 text-xs leading-5 text-muted-foreground">{stage.description}</p>{stage.timestamp && <p className="mt-1 text-[11px] font-semibold text-muted-foreground">{new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dhaka", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(stage.timestamp))} · Dhaka time</p>}</div>
                  </div>;
                })}
              </div>
              {(history ?? []).at(-1)?.note && <p className="mt-6 rounded-xl bg-muted/45 p-3 text-xs leading-5 text-muted-foreground"><b className="text-foreground">Latest update:</b> {(history ?? []).at(-1)?.note}</p>}
            </section>
          </div>
        </div>
        <OrderConversation orderId={order.id} customerId={user.id} />
      </div>
    </CustomerShell>
  );
}
