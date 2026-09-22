"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Inbox, ReceiptText, Search, Star } from "lucide-react";
import { InvoiceDownloadButton } from "@/components/invoice-download-button";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export type CustomerOrder = {
  id: string;
  order_number: string;
  recipient_username: string;
  stars_quantity: number;
  sale_price_usd: string | number;
  payment_asset: string;
  status: string;
  created_at: string;
  invoice: {
    invoice_number: string;
    issued_at: string;
    customer_download_expires_at: string;
    isAvailable: boolean;
    remainingLabel: string;
  } | null;
};

const statusLabels: Record<string, string> = {
  AWAITING_PAYMENT: "Awaiting payment",
  PAYMENT_HASH_SUBMITTED: "Confirming payment",
  CHECKING_PAYMENT: "Confirming payment",
  PAYMENT_MATCHED: "Payment verified",
  PAYMENT_REVIEW_REQUIRED: "Confirming payment",
  PAYMENT_APPROVED: "Ready for delivery",
  RECIPIENT_REVIEW_REQUIRED: "Ready for delivery",
  READY_FOR_FULFILLMENT: "Ready for delivery",
  PROCESSING: "Delivery in progress",
  PURCHASED: "Stars purchased",
  DELIVERED: "Delivered",
  COMPLETED: "Completed",
  PAYMENT_REJECTED: "Payment rejected",
  CANCELLED: "Cancelled",
  QUOTE_EXPIRED: "Quote expired",
  FAILED: "Failed",
  LATE_PAYMENT: "Payment review",
};

const closedStatuses = new Set(["COMPLETED", "CANCELLED", "FAILED", "PAYMENT_REJECTED", "QUOTE_EXPIRED"]);

function statusTone(status: string) {
  if (status === "COMPLETED") return "border-emerald-500/20 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300";
  if (["CANCELLED", "FAILED", "PAYMENT_REJECTED", "QUOTE_EXPIRED"].includes(status)) return "border-border bg-muted text-muted-foreground";
  return "border-violet-500/20 bg-violet-500/8 text-violet-700 dark:text-violet-300";
}

export function CustomerOrderHistory({ orders }: { orders: CustomerOrder[] }) {
  const [filter, setFilter] = useState<"all" | "active" | "completed">("all");
  const [query, setQuery] = useState("");
  const visibleOrders = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return orders.filter((order) => {
      if (filter === "active" && closedStatuses.has(order.status)) return false;
      if (filter === "completed" && order.status !== "COMPLETED") return false;
      if (!normalized) return true;
      return [order.order_number, order.recipient_username, order.payment_asset, statusLabels[order.status] ?? order.status]
        .some((value) => value.toLowerCase().includes(normalized));
    });
  }, [filter, orders, query]);

  if (orders.length === 0) {
    return (
      <div className="rounded-[1.6rem] border border-dashed bg-muted/25 px-6 py-14 text-center">
        <Inbox className="mx-auto size-8 text-muted-foreground" />
        <p className="mt-4 font-black">No orders yet</p>
        <p className="mt-1 text-sm text-muted-foreground">No orders on this page. Use the page controls to browse your history.</p>
        <Button asChild className="mt-5 rounded-full"><Link href="/buy">Buy your first Stars</Link></Button>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-col gap-3 border-b pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex gap-1 overflow-x-auto">
          {(["all", "active", "completed"] as const).map((value) => (
            <Button key={value} type="button" size="sm" variant={filter === value ? "default" : "ghost"} onClick={() => setFilter(value)} className="shrink-0 rounded-full capitalize">{value}</Button>
          ))}
        </div>
        <div className="relative w-full lg:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search this page: order or username" className="h-10 rounded-full pl-9" />
        </div>
      </div>

      <div className="mt-3 overflow-hidden rounded-2xl border">
        {visibleOrders.map((order, index) => (
          <div key={order.id} className={index > 0 ? "border-t" : ""}>
            <Link href={`/orders/${order.id}`} className="group grid gap-4 bg-card p-4 transition hover:bg-muted/35 sm:grid-cols-[1.3fr_.75fr_.75fr_auto] sm:items-center sm:px-5">
              <div className="min-w-0">
                <p className="truncate text-sm font-black">{order.order_number}</p>
                <p className="mt-1 truncate text-xs text-muted-foreground">@{order.recipient_username} · {new Date(order.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</p>
              </div>
              <div><p className="flex items-center gap-1.5 text-sm font-black"><Star className="size-3.5 fill-current text-amber-500" />{order.stars_quantity.toLocaleString()}</p><p className="mt-1 text-[11px] text-muted-foreground">Telegram Stars</p></div>
              <div><p className="text-sm font-black">${Number(order.sale_price_usd).toFixed(2)}</p><p className="mt-1 text-[11px] text-muted-foreground">{order.payment_asset} on TON</p></div>
              <div className="flex items-center justify-between gap-3 sm:justify-end"><span className={`rounded-full border px-2.5 py-1 text-[11px] font-black ${statusTone(order.status)}`}>{statusLabels[order.status] ?? order.status}</span><ArrowUpRight className="size-4 text-muted-foreground transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5" /></div>
            </Link>
            {order.invoice && <div className="flex flex-col gap-3 border-t bg-muted/20 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-300"><ReceiptText className="size-4" /></span>
                <div className="min-w-0"><p className="truncate text-xs font-black">{order.invoice.invoice_number}</p><p className="mt-0.5 text-[11px] text-muted-foreground">{order.invoice.remainingLabel}</p></div>
              </div>
              <InvoiceDownloadButton orderId={order.id} invoiceNumber={order.invoice.invoice_number} isAvailable={order.invoice.isAvailable} compact />
            </div>}
          </div>
        ))}
        {visibleOrders.length === 0 && <div className="bg-card px-6 py-12 text-center text-sm text-muted-foreground">No orders match this view.</div>}
      </div>
    </div>
  );
}
