"use client";

import { useEffect, useState } from "react";
import { QrCode, TriangleAlert } from "lucide-react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type Props = {
  paymentUri: string;
  paymentAsset: "GRAM" | "USDT";
  tonNetwork: "testnet" | "mainnet";
  disabled?: boolean;
};

export function PaymentAddressQr({
  paymentUri,
  paymentAsset,
  tonNetwork,
  disabled = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || qrDataUrl || failed) return;

    let active = true;
    QRCode.toDataURL(paymentUri, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 320,
      color: {
        dark: "#111827",
        light: "#ffffff",
      },
    })
      .then((value) => {
        if (active) setQrDataUrl(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
    };
  }, [failed, open, paymentUri, qrDataUrl]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled} className="rounded-full">
          <QrCode /> Scan QR code
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm rounded-[1.5rem] p-6 sm:p-7">
        <DialogHeader className="text-center sm:text-center">
          <DialogTitle className="text-xl font-black">Scan to open your TON wallet</DialogTitle>
          <DialogDescription>
            The recipient address will be filled in automatically by compatible TON wallets.
          </DialogDescription>
        </DialogHeader>

        <div className="mx-auto mt-2 grid min-h-64 w-full max-w-72 place-items-center rounded-2xl border bg-white p-4 shadow-sm">
          {failed ? (
            <div className="px-5 text-center text-sm text-slate-700">
              <TriangleAlert className="mx-auto mb-3 size-6 text-amber-500" />
              The QR code could not be prepared. Copy the address instead.
            </div>
          ) : qrDataUrl ? (
            // A data URL keeps the public wallet address local to this page.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt={`TON ${tonNetwork} payment QR code for Starvia`}
              className="size-full"
            />
          ) : (
            <div className="size-10 animate-pulse rounded-xl bg-slate-200" aria-label="Preparing QR code" />
          )}
        </div>

        <div className="rounded-xl bg-muted/60 p-3 text-center text-xs leading-5 text-muted-foreground">
          {paymentAsset === "GRAM"
            ? <>The recipient, exact GRAM amount, and order reference are included. Compare the amount and address before confirming on TON {tonNetwork}.</>
            : <>The recipient is included. Select <b className="text-foreground">USDT</b> on TON {tonNetwork} and enter the exact amount shown above.</>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
