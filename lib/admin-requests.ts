export const ADMIN_PAYOUT_REQUEST_MINIMUM = 5;
export function equivalentAmount(value: string | number) {
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(Number(value));
}
export function payoutRequestBlock(available: number | null, hasPending: boolean, hasTransfer: boolean) {
  if (available === null || !Number.isFinite(available)) return "Your current balance could not be verified. Refresh to try again.";
  if (hasPending) return "You already have an open payout request.";
  if (hasTransfer) return "A payout is already in progress. Wait for it to finish before requesting another.";
  if (available < ADMIN_PAYOUT_REQUEST_MINIMUM) return "You can request a payout when your available balance reaches 5 USDT equivalent.";
  return null;
}
export function adminRequestError(error: unknown, fallback: string) {
  const message = typeof error === "object" && error !== null && "message" in error ? String(error.message) : "";
  const known: Record<string, string> = {
    PAYOUT_REQUEST_MINIMUM_5: "Your available balance must be at least 5 USDT equivalent. Refresh to see your current balance.",
    PAYOUT_REQUEST_ALREADY_OPEN: "You already have an open payout request. Refresh to view it.",
    PAYOUT_TRANSFER_IN_PROGRESS: "A payout is in progress. Wait for it to finish before changing this request.",
    PAYOUT_REQUEST_ALREADY_RESOLVED: "This request has already been resolved. Refresh to see its status.",
    DECLINE_REASON_REQUIRED: "Please enter a reason of at least 3 characters.",
    REQUEST_KEY_CONFLICT: "The previous submission was already saved with different text. Refresh to review it before sending again.",
    PRIVATE_CONVERSATION_UNAVAILABLE: "This private conversation is unavailable. The administrator may be inactive.",
    MASTER_ADMIN_UNAVAILABLE: "No active Master Admin is available to receive your message.",
    ACTIVE_ADMIN_REQUIRED: "Your administrator session is no longer active. Please sign in again.",
    ACTIVE_REGULAR_ADMIN_REQUIRED: "An active regular administrator account is required.",
  };
  if (known[message]) return known[message];
  if (message === "Please wait a minute before sending more messages.") return message;
  return fallback;
}
