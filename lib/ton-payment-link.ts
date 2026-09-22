type TonPaymentLinkOptions = {
  address: string;
  paymentAsset: "GRAM" | "USDT";
  requiredPaymentAmount: string;
  paymentReference?: string;
};

export function decimalToBaseUnits(value: string, decimals: number) {
  const normalized = value.trim();
  const match = normalized.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) throw new Error("Invalid payment amount");

  const fractional = match[2] ?? "";
  if (fractional.length > decimals && /[1-9]/.test(fractional.slice(decimals))) {
    throw new Error("Payment amount has too many decimal places");
  }

  const paddedFraction = (fractional.slice(0, decimals) + "0".repeat(decimals)).slice(0, decimals);
  return (
    BigInt(match[1]) * 10n ** BigInt(decimals)
    + BigInt(paddedFraction || "0")
  ).toString();
}

export function buildTonPaymentLink({
  address,
  paymentAsset,
  requiredPaymentAmount,
  paymentReference,
}: TonPaymentLinkOptions) {
  const baseLink = `ton://transfer/${encodeURIComponent(address)}`;

  // A native amount is safe only for GRAM. A USDT link also requires the
  // verified Jetton master, so the fallback deliberately prefills the address
  // and lets the customer select USDT and enter the displayed amount.
  if (paymentAsset === "USDT") return baseLink;

  const parameters = new URLSearchParams({
    amount: decimalToBaseUnits(requiredPaymentAmount, 9),
  });
  if (paymentReference) parameters.set("text", paymentReference);
  return `${baseLink}?${parameters.toString()}`;
}
