"use client";

import Link from "next/link";
import { AlertTriangle, ArrowLeft, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function PayoutsError({ reset }: { reset: () => void }) {
  return (
    <main className="grid min-h-[70vh] place-items-center bg-background p-6">
      <section role="alert" className="w-full max-w-lg rounded-3xl border bg-card p-7 shadow-sm">
        <AlertTriangle className="size-7 text-amber-600" />
        <h1 className="mt-4 text-2xl font-black">Payout settlements could not be loaded</h1>
        <p className="mt-3 text-base leading-6 text-muted-foreground">Please try again. If you recently sent a payment, wait for the page to load and check its confirmation before sending another transfer.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={reset} className="rounded-full"><RefreshCw />Try again</Button>
          <Button asChild variant="outline" className="rounded-full"><Link href="/admin"><ArrowLeft />Back to admin</Link></Button>
        </div>
      </section>
    </main>
  );
}
