export const CUSTOMER_CLOSED_ORDER_STATUSES = new Set([
  "COMPLETED",
  "CANCELLED",
  "FAILED",
  "PAYMENT_REJECTED",
  "QUOTE_EXPIRED",
]);

const statusLabels: Record<string, string> = {
  AWAITING_PAYMENT: "Awaiting payment",
  PAYMENT_HASH_SUBMITTED: "Confirming payment",
  CHECKING_PAYMENT: "Checking payment",
  PAYMENT_MATCHED: "Payment verified",
  PAYMENT_REVIEW_REQUIRED: "Payment review",
  PAYMENT_APPROVED: "Ready for delivery",
  RECIPIENT_REVIEW_REQUIRED: "Recipient review",
  READY_FOR_FULFILLMENT: "Ready for delivery",
  PROCESSING: "Delivery in progress",
  PURCHASED: "Stars purchased",
  DELIVERED: "Delivered",
  COMPLETED: "Completed",
  PAYMENT_REJECTED: "Payment rejected",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  QUOTE_EXPIRED: "Quote expired",
  LATE_PAYMENT: "Late payment review",
};

export function customerOrderStatusLabel(status: string | null) {
  if (!status) return "No order";
  return statusLabels[status] ?? status.replaceAll("_", " ").toLowerCase();
}

export function isCurrentCustomerOrder(status: string) {
  return !CUSTOMER_CLOSED_ORDER_STATUSES.has(status);
}

export function customerOrderStatusTone(status: string | null) {
  if (!status) return "border-border bg-muted text-muted-foreground";
  if (status === "COMPLETED") return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (CUSTOMER_CLOSED_ORDER_STATUSES.has(status)) return "border-border bg-muted text-muted-foreground";
  if (["PAYMENT_REVIEW_REQUIRED", "LATE_PAYMENT"].includes(status)) return "border-amber-500/25 bg-amber-500/10 text-amber-800 dark:text-amber-200";
  return "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300";
}

export function formatCustomerDate(value: string | null, includeTime = false) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dhaka",
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(includeTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(new Date(value));
}

export function formatCustomerMoney(value: string | number | null | undefined) {
  return `$${Number(value ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
