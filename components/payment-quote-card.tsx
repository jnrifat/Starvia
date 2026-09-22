"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Clock3, Copy, ExternalLink, ShieldCheck, TriangleAlert, WalletCards } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PaymentAddressQr } from "@/components/payment-address-qr";
import { buildTonPaymentLink } from "@/lib/ton-payment-link";

type Props = {
  paymentAsset: "GRAM" | "USDT";
  requiredPaymentAmount: string;
  merchantTonAddress: string;
  tonNetwork: "testnet" | "mainnet";
  expiresAt: string;
  paymentReference: string;
};

function displayAmount(value: string) {
  return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
}

function formatCountdown(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function PaymentQuoteCard({
  paymentAsset,
  requiredPaymentAmount,
  merchantTonAddress,
  tonNetwork,
  expiresAt,
  paymentReference,
}: Props) {
  const [remaining, setRemaining] = useState(() => new Date(expiresAt).getTime() - Date.now());
  const [copied, setCopied] = useState<"address" | "amount" | null>(null);
  const amount = displayAmount(requiredPaymentAmount);
  const expired = remaining <= 0;
  const walletLink = useMemo(
    () => buildTonPaymentLink({
      address: merchantTonAddress,
      paymentAsset,
      requiredPaymentAmount,
      paymentReference,
    }),
    [merchantTonAddress, paymentAsset, paymentReference, requiredPaymentAmount],
  );

  useEffect(() => {
    const interval = window.setInterval(() => {
      setRemaining(new Date(expiresAt).getTime() - Date.now());
    }, 1_000);
    return () => window.clearInterval(interval);
  }, [expiresAt]);

  async function copyValue(kind: "address" | "amount", value: string) {
    await navigator.clipboard.writeText(value);
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 1_800);
  }

  return (
    <section className="rounded-[1.7rem] border bg-card p-5 shadow-sm sm:p-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="micro-label">Payment quote</p>
          <h2 className="mt-2 text-2xl font-black">Send the exact amount</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">Send it once on TON. Starvia will find and verify the payment automatically.</p>
        </div>
        <div className="flex items-center gap-2">
          {tonNetwork === "testnet" && <Badge className="rounded-full bg-amber-400 text-black">TEST MODE</Badge>}
          <Badge variant={expired ? "destructive" : "outline"} className="rounded-full px-3 py-1.5 font-black tabular-nums">
            <Clock3 className="size-3.5" /> {expired ? "Expired" : formatCountdown(remaining)}
          </Badge>
        </div>
      </div>

      {expired && (
        <Alert variant="destructive" className="mt-6 border-destructive/30 bg-destructive/6">
          <TriangleAlert />
          <AlertTitle>This quote has expired</AlertTitle>
          <AlertDescription>Do not start a new payment using this quote. Starvia is running a short final confirmation check before the order is cancelled.</AlertDescription>
        </Alert>
      )}

      <div className="mt-7 rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-700 p-5 text-white sm:p-7">
        <p className="text-xs font-black uppercase tracking-[.18em] text-white/65">Exact payment</p>
        <p className="mt-3 break-all text-3xl font-black tracking-[-.04em] sm:text-4xl">{amount} {paymentAsset}</p>
        <p className="mt-2 text-sm font-semibold text-white/70">{paymentAsset === "USDT" ? "USDT on TON" : "Native TON — Testnet"}</p>
        <p className="mt-4 text-xs text-white/55">Order reference · {paymentReference}</p>
        <Button type="button" variant="secondary" onClick={() => copyValue("amount", amount)} disabled={expired} className="mt-5 rounded-full">
          {copied === "amount" ? <Check /> : <Copy />} {copied === "amount" ? "Amount copied" : "Copy amount"}
        </Button>
      </div>

      <div className="mt-5 rounded-2xl border bg-background p-4 sm:p-5">
        <div className="flex items-center gap-2"><WalletCards className="size-4 text-teal-500" /><p className="text-sm font-black">Merchant TON address</p></div>
        <p className="mt-3 break-all rounded-xl bg-muted/60 p-3 font-mono text-xs leading-6">{merchantTonAddress}</p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={() => copyValue("address", merchantTonAddress)} disabled={expired} className="rounded-full">
            {copied === "address" ? <Check /> : <Copy />} {copied === "address" ? "Address copied" : "Copy address"}
          </Button>
          <PaymentAddressQr
            paymentUri={walletLink}
            paymentAsset={paymentAsset}
            tonNetwork={tonNetwork}
            disabled={expired}
          />
          {expired
            ? <Button type="button" variant="outline" disabled className="rounded-full"><ExternalLink /> Open wallet</Button>
            : <Button asChild variant="outline" className="rounded-full"><a href={walletLink}><ExternalLink /> Open wallet</a></Button>}
        </div>
      </div>

      <div className="mt-5 flex items-start gap-3 rounded-2xl bg-teal-500/8 p-4 text-sm leading-6 text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-teal-600" />
        <p>Only send {paymentAsset} on the <b className="text-foreground">TON {tonNetwork}</b> network. Starvia never asks for your wallet seed phrase or private key.</p>
      </div>
    </section>
  );
}
