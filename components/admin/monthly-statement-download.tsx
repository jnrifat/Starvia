"use client";

import { useState } from "react";
import { Download, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";

export function MonthlyStatementDownload({ defaultMonth }: { defaultMonth: string }) {
  const [month, setMonth] = useState(defaultMonth);
  const [downloading, setDownloading] = useState(false);

  async function downloadStatement() {
    setDownloading(true);
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Sign in again to download the statement.");

      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      if (!supabaseUrl || !publishableKey) throw new Error("The report service is not configured.");

      const response = await fetch(`${supabaseUrl}/functions/v1/download-monthly-finance-statement`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          apikey: publishableKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ month }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? "The monthly statement could not be generated.");
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `Starvia-Monthly-Statement-${month}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      toast.success(`${month} statement downloaded.`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "The monthly statement could not be generated.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-3 rounded-2xl border border-violet-500/15 bg-violet-500/[.045] p-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="font-black">Monthly management statement</p>
        <p className="mt-1 text-xs text-muted-foreground">Download the selected month&apos;s business totals, Stars sold, profit split, rewards, and per-admin settlement.</p>
      </div>
      <div className="flex shrink-0 items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="statement-month" className="text-xs">Statement month</Label>
          <Input id="statement-month" type="month" value={month} max={defaultMonth} onChange={(event) => setMonth(event.target.value)} className="h-10 w-40 rounded-xl bg-background" />
        </div>
        <Button type="button" onClick={() => void downloadStatement()} disabled={downloading || !month} className="h-10 rounded-full">
          {downloading ? <LoaderCircle className="animate-spin" /> : <Download />}
          {downloading ? "Preparing…" : "Download PDF"}
        </Button>
      </div>
    </div>
  );
}
