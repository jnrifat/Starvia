"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, LoaderCircle, ShieldCheck, WalletCards } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function AdminPayoutWalletForm({ currentAddress }: { currentAddress: string | null }) {
  const router = useRouter();
  const [address, setAddress] = useState(currentAddress ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    const supabase = createClient();
    const { data, error: functionError } = await supabase.functions.invoke<{ message?: string; error?: string }>(
      "master-admin-manage-commerce",
      { body: { action: "SAVE_PAYOUT_WALLET", tonTestnetAddress: address.trim() } },
    );
    setPending(false);
    if (functionError || data?.error) {
      const context = (functionError as { context?: Response } | null)?.context;
      const payload = context ? await context.clone().json().catch(() => null) as { error?: string } | null : null;
      setError(payload?.error ?? data?.error ?? "The payout wallet could not be saved.");
      return;
    }
    setMessage(data?.message ?? "Testnet TON payout wallet saved.");
    router.refresh();
  }

  return (
    <section className="mt-6 rounded-[1.8rem] border border-cyan-500/20 bg-background p-5 shadow-sm sm:p-7">
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"><WalletCards className="size-5" /></span>
          <div><p className="eyebrow">Your payout destination</p><h2 className="mt-1 text-xl font-black">Testnet TON wallet</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">The Master Admin can send your confirmed payout directly to this address. Only a testnet-only address beginning with <b>0Q</b> or <b>kQ</b> is accepted.</p></div>
        </div>
        <span className="inline-flex w-fit items-center gap-2 rounded-full border bg-muted/40 px-3 py-1.5 text-xs font-bold text-muted-foreground"><ShieldCheck className="size-3.5" /> Mainnet addresses rejected</span>
      </div>
      {(message || error) && <Alert variant={error ? "destructive" : "default"} className={`mt-5 ${error ? "border-destructive/30 bg-destructive/6" : "border-emerald-500/25 bg-emerald-500/7"}`}><BadgeCheck /><AlertTitle>{error ? "Wallet not saved" : "Wallet saved"}</AlertTitle><AlertDescription>{error || message}</AlertDescription></Alert>}
      <form onSubmit={save} className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1"><Label htmlFor="admin-payout-wallet">Testnet TON address</Label><Input id="admin-payout-wallet" value={address} onChange={(event) => setAddress(event.target.value.slice(0, 80))} required autoComplete="off" spellCheck={false} placeholder="0Q… or kQ…" className="mt-2 h-11 rounded-xl font-mono text-xs" /></div>
        <Button type="submit" disabled={pending || address.trim().length !== 48} className="h-11 rounded-full px-6">{pending ? <><LoaderCircle className="animate-spin" /> Saving…</> : <><WalletCards /> {currentAddress ? "Update wallet" : "Save wallet"}</>}</Button>
      </form>
      <p className="mt-3 text-xs leading-5 text-muted-foreground">Changing this address affects future payouts only. Starvia checks its checksum and testnet flag before saving it.</p>
    </section>
  );
}
