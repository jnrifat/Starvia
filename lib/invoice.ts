const dayMs = 24 * 60 * 60 * 1000;

export function getInvoiceAvailability(expiresAt: string, now = new Date()) {
  const expiry = new Date(expiresAt);
  const remainingMs = expiry.getTime() - now.getTime();
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return { isAvailable: false, remainingLabel: "Download window expired" };
  }

  const days = Math.floor(remainingMs / dayMs);
  const hours = Math.ceil((remainingMs % dayMs) / (60 * 60 * 1000));
  return {
    isAvailable: true,
    remainingLabel: days > 0
      ? `${days} day${days === 1 ? "" : "s"}${hours > 0 ? ` ${hours} hour${hours === 1 ? "" : "s"}` : ""} remaining`
      : `${Math.max(1, hours)} hour${hours === 1 ? "" : "s"} remaining`,
  };
}
