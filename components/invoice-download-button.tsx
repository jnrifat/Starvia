"use client";

import { useState } from "react";
import { Download, LoaderCircle, LockKeyhole } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

type Props = {
  orderId: string;
  invoiceNumber: string;
  isAvailable: boolean;
  permanentAccess?: boolean;
  compact?: boolean;
};

export function InvoiceDownloadButton({
  orderId,
  invoiceNumber,
  isAvailable,
  permanentAccess = false,
  compact = false,
}: Props) {
  const [downloading, setDownloading] = useState(false);

  async function downloadInvoice() {
    if ((!isAvailable && !permanentAccess) || downloading) return;
    setDownloading(true);
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Sign in again to download this invoice.");

      const response = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/download-order-invoice`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ orderId }),
        },
      );

      if (!response.ok) {
        const result = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error ?? "The invoice could not be downloaded.");
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `Starvia-${invoiceNumber}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
      toast.success("Invoice downloaded");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The invoice could not be downloaded.");
    } finally {
      setDownloading(false);
    }
  }

  const disabled = !permanentAccess && !isAvailable;
  return (
    <Button
      type="button"
      size={compact ? "sm" : "default"}
      variant={compact ? "outline" : "default"}
      className="shrink-0 rounded-full"
      disabled={disabled || downloading}
      onClick={downloadInvoice}
    >
      {downloading
        ? <LoaderCircle className="animate-spin" />
        : disabled
          ? <LockKeyhole />
          : <Download />}
      {downloading ? "Preparing PDF" : disabled ? "Invoice expired" : "Download invoice"}
    </Button>
  );
}
