"use client";
import Link from "next/link";
import { Button } from "@/components/ui/button";
export function RouteError({ reset }: { reset: () => void }) {
  return <section role="alert" className="mx-auto my-12 max-w-xl rounded-2xl border bg-card p-8"><h1 className="text-2xl font-bold">This page could not load</h1><p className="my-4 text-muted-foreground">Your records have not been replaced with empty values. Retry to load the latest information.</p><div className="flex gap-3"><Button onClick={reset}>Try again</Button><Button variant="outline" asChild><Link href="/">Return to Starvia</Link></Button></div></section>;
}
