"use client";

import { FormEvent, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BadgeCheck, CalendarDays, ExternalLink, Gift, HandCoins, Pencil, Save, SearchCheck, Send, Trash2, Trophy, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatDhakaDate, money } from "@/lib/admin-profit-sharing";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

type Staff = { adminId: string; displayName: string; status: "ACTIVE" | "SUSPENDED" };
type Performance = Staff & { completedOrders: number; orderValueUsd: number; generatedProfitUsd: number; weight: number };
type Grant = {
  id: string; grant_number: string; recipient_username: string; recipient_display_name: string;
  stars_quantity: number; estimated_cost_usd: number; reason: string | null;
  status: "READY_FOR_DELIVERY" | "COMPLETED" | "CANCELLED"; created_at: string;
  completed_at: string | null; cancelled_at: string | null; cancellation_reason: string | null;
};
type Entry = {
  id: string; admin_id: string; entry_type: "PERFORMANCE_REWARD" | "DIRECT_TIP";
  reward_pool_id: string | null;
  performance_month: string | null; performance_orders: number; performance_profit_usd: number;
  performance_weight: number; amount_usd: number; payout_asset: "USDT" | "GRAM";
  payout_amount: number; payout_status: "PENDING" | "PAID"; note: string | null;
  created_at: string; paid_at: string | null;
};
type Pool = {
  id: string; performance_month: string; total_usd: number; payout_asset: "USDT" | "GRAM";
  total_asset_amount: number; eligible_admin_count: number; note: string | null; created_at: string;
};
type RecipientResult = {
  checkId: string | null; status: string; username: string; telegramUserId: string | null;
  displayName: string | null; expiresAt: string | null; message: string;
};

const usernamePattern = /^[a-z0-9_]{5,32}$/;

function normalizeUsername(value: string) {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

function assetLabel(asset: "USDT" | "GRAM", amount: number) {
  return `${amount.toLocaleString(undefined, { maximumFractionDigits: 9 })} ${asset === "GRAM" ? "TON" : "USDT"}`;
}

async function invoke(body: Record<string, unknown>) {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke<{ message?: string; error?: string }>(
    "master-admin-manage-rewards",
    { body },
  );
  if (error || data?.error) {
    const context = (error as { context?: Response } | null)?.context;
    const payload = context ? await context.clone().json().catch(() => null) as { error?: string } | null : null;
    throw new Error(payload?.error ?? data?.error ?? "The action could not be completed.");
  }
  return data;
}

export function MasterRewardsActions({ selectedMonth, staff, performance, grants, entries, pools }: {
  selectedMonth: string; staff: Staff[]; performance: Performance[]; grants: Grant[]; entries: Entry[]; pools: Pool[];
}) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [recipient, setRecipient] = useState<RecipientResult | null>(null);
  const [stars, setStars] = useState("100");
  const [grantReason, setGrantReason] = useState("");
  const [poolUsd, setPoolUsd] = useState("");
  const [poolAsset, setPoolAsset] = useState<"USDT" | "GRAM">("USDT");
  const [poolNote, setPoolNote] = useState("");
  const [editingPoolId, setEditingPoolId] = useState("");
  const [editingPoolUsd, setEditingPoolUsd] = useState("");
  const [tipAdmin, setTipAdmin] = useState(staff.find((member) => member.status === "ACTIVE")?.adminId ?? staff[0]?.adminId ?? "");
  const [tipUsd, setTipUsd] = useState("");
  const [tipAsset, setTipAsset] = useState<"USDT" | "GRAM">("USDT");
  const [tipNote, setTipNote] = useState("");
  const [externalEntry, setExternalEntry] = useState<Entry | null>(null);
  const [externalReference, setExternalReference] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const activeGrants = grants.filter((grant) => grant.status === "READY_FOR_DELIVERY");
  const historicalGrants = grants.filter((grant) => grant.status !== "READY_FOR_DELIVERY");
  const pendingEntries = entries.filter((entry) => entry.payout_status === "PENDING");
  const staffById = useMemo(() => new Map(staff.map((member) => [member.adminId, member])), [staff]);
  const selectedMonthPool = pools.find((pool) => pool.performance_month.slice(0, 7) === selectedMonth);
  const selectedMonthAllocations = useMemo(
    () => new Map(entries
      .filter((entry) => entry.reward_pool_id === selectedMonthPool?.id)
      .map((entry) => [entry.admin_id, entry])),
    [entries, selectedMonthPool?.id],
  );
  const hasEligiblePerformance = performance.some((row) => row.generatedProfitUsd > 0);

  function begin(key: string) {
    setPending(key);
    setError("");
    setSuccess("");
  }

  function failed(cause: unknown) {
    setPending("");
    setError(cause instanceof Error ? cause.message : "The action could not be completed.");
  }

  async function verifyRecipient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = normalizeUsername(username);
    setUsername(normalized ? `@${normalized}` : "");
    setRecipient(null);
    if (!usernamePattern.test(normalized)) {
      setError("Use 5–32 letters, numbers, or underscores.");
      return;
    }
    begin("verify");
    const supabase = createClient();
    const { data, error: functionError } = await supabase.functions.invoke<RecipientResult>(
      "verify-telegram-username",
      { body: { username: normalized } },
    );
    setPending("");
    if (functionError || !data) {
      setError("Telegram verification is temporarily unavailable.");
      return;
    }
    setRecipient(data);
    if (data.status !== "VALID_USER") setError(data.message);
    else setSuccess("Telegram recipient verified.");
  }

  async function createGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!recipient?.checkId || recipient.status !== "VALID_USER") {
      setError("Verify a Telegram recipient first.");
      return;
    }
    begin("grant");
    try {
      const data = await invoke({
        action: "CREATE_STAR_GRANT",
        requestKey: crypto.randomUUID(),
        recipientCheckId: recipient.checkId,
        starsQuantity: Number(stars),
        reason: grantReason,
      });
      setRecipient(null);
      setUsername("");
      setStars("100");
      setGrantReason("");
      setPending("");
      setSuccess(data?.message ?? "Sponsored Stars request created.");
      router.refresh();
    } catch (cause) { failed(cause); }
  }

  async function updateGrant(grantId: string, action: "COMPLETE_STAR_GRANT" | "CANCEL_STAR_GRANT") {
    begin(`grant-${grantId}`);
    try {
      const data = await invoke({ action, grantId, cancellationReason: "Cancelled by Master Admin" });
      setPending("");
      setSuccess(data?.message ?? "Sponsored Stars request updated.");
      router.refresh();
    } catch (cause) { failed(cause); }
  }

  async function createPool(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    begin("pool");
    try {
      const data = await invoke({
        action: "CREATE_REWARD_POOL",
        requestKey: crypto.randomUUID(),
        performanceMonth: `${selectedMonth}-01`,
        totalUsd: Number(poolUsd),
        payoutAsset: poolAsset,
        note: poolNote,
      });
      setPoolUsd("");
      setPoolNote("");
      setPending("");
      setSuccess(data?.message ?? "Monthly reward pool allocated.");
      router.refresh();
    } catch (cause) { failed(cause); }
  }

  async function createTip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    begin("tip");
    try {
      const data = await invoke({
        action: "CREATE_DIRECT_TIP",
        requestKey: crypto.randomUUID(),
        adminId: tipAdmin,
        amountUsd: Number(tipUsd),
        payoutAsset: tipAsset,
        note: tipNote,
      });
      setTipUsd("");
      setTipNote("");
      setPending("");
      setSuccess(data?.message ?? "Tip added to payout balance. Open Payouts to send it.");
      router.refresh();
    } catch (cause) { failed(cause); }
  }

  async function updatePool(poolId: string) {
    begin(`pool-update-${poolId}`);
    try {
      const data = await invoke({ action: "UPDATE_REWARD_POOL", poolId, totalUsd: Number(editingPoolUsd) });
      setEditingPoolId("");
      setEditingPoolUsd("");
      setPending("");
      setSuccess(data?.message ?? "Monthly reward pool updated.");
      router.refresh();
    } catch (cause) { failed(cause); }
  }

  async function deletePool(poolId: string) {
    begin(`pool-delete-${poolId}`);
    try {
      const data = await invoke({ action: "DELETE_REWARD_POOL", poolId });
      setPending("");
      setSuccess(data?.message ?? "Accidental reward pool deleted.");
      router.refresh();
    } catch (cause) { failed(cause); }
  }

  async function recordExternalPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!externalEntry || pending || externalReference.trim().length < 3) return;
    const entryId = externalEntry.id;
    begin(`payout-${entryId}`);
    try {
      const data = await invoke({ action: "MARK_COMPENSATION_PAID", compensationEntryId: entryId, payoutReference: externalReference.trim() });
      setPending("");
      setSuccess(data?.message ?? "External payment recorded.");
      setExternalEntry(null); setExternalReference("");
      router.refresh();
    } catch (cause) { failed(cause); }
  }

  return (
    <div className="mt-6 space-y-6">
      {(error || success) && <Alert className={error ? "border-rose-500/30 bg-rose-500/8" : "border-emerald-500/30 bg-emerald-500/8"}>{success ? <BadgeCheck className="text-emerald-600" /> : <X className="text-rose-600" />}<AlertTitle>{success ? "Saved" : "Action not completed"}</AlertTitle><AlertDescription>{success || error}</AlertDescription></Alert>}

      <section className="grid gap-6 xl:grid-cols-[.9fr_1.1fr]">
        <div className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-300"><Gift className="size-5" /></span><div><h2 className="text-xl font-black">Buy Stars for any user</h2><p className="text-xs text-muted-foreground">Verify the Telegram recipient, then create a manual Fragment delivery.</p></div></div>
          <form onSubmit={verifyRecipient} className="mt-6 flex gap-2"><div className="min-w-0 flex-1"><Label htmlFor="grant-username" className="sr-only">Telegram username</Label><Input id="grant-username" value={username} onChange={(event) => { setUsername(event.target.value); setRecipient(null); }} placeholder="@telegram_username" className="h-11 rounded-xl" /></div><Button type="submit" variant="outline" disabled={pending !== ""} className="h-11 rounded-xl"><SearchCheck />{pending === "verify" ? "Checking…" : "Verify"}</Button></form>
          {recipient?.status === "VALID_USER" && <div className="mt-3 rounded-xl border border-emerald-500/20 bg-emerald-500/7 p-3"><p className="font-black text-emerald-700 dark:text-emerald-300">{recipient.displayName}</p><p className="text-xs text-muted-foreground">@{recipient.username} · Telegram ID {recipient.telegramUserId}</p></div>}
          <form onSubmit={createGrant} className="mt-5 space-y-4">
            <div className="space-y-2"><Label htmlFor="grant-stars">Stars amount</Label><Input id="grant-stars" type="number" min={50} max={50000} step={1} value={stars} onChange={(event) => setStars(event.target.value)} required className="h-11 rounded-xl" /></div>
            <div className="space-y-2"><Label htmlFor="grant-reason">Reason <span className="font-normal text-muted-foreground">(optional)</span></Label><Textarea id="grant-reason" value={grantReason} onChange={(event) => setGrantReason(event.target.value.slice(0, 500))} placeholder="Promotion, goodwill, or customer support" className="min-h-20 rounded-xl" /></div>
            <Button type="submit" disabled={pending !== "" || recipient?.status !== "VALID_USER"} className="rounded-full"><Gift />{pending === "grant" ? "Creating…" : "Create sponsored delivery"}</Button>
          </form>
        </div>

        <div className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 className="text-xl font-black">Sponsored delivery queue</h2><p className="mt-1 text-sm text-muted-foreground">These grants never enter the customer order or 30/70 commission ledger.</p></div><Badge variant="outline" className="w-fit rounded-full">{activeGrants.length} awaiting delivery</Badge></div>
          <div className="mt-6 space-y-3">
            {activeGrants.map((grant) => <article key={grant.id} className="rounded-2xl border bg-card p-4"><div className="flex flex-col justify-between gap-4 md:flex-row md:items-start"><div><p className="font-black">{grant.stars_quantity.toLocaleString()} Stars → @{grant.recipient_username}</p><p className="mt-1 text-xs text-muted-foreground">{grant.recipient_display_name} · {grant.grant_number} · estimated expense {money(grant.estimated_cost_usd)}</p>{grant.reason && <p className="mt-2 text-sm text-muted-foreground">{grant.reason}</p>}</div><div className="flex flex-wrap gap-2"><Button asChild size="sm" variant="outline" className="rounded-full"><a href="https://fragment.com/stars" target="_blank" rel="noreferrer">Open Fragment <ExternalLink /></a></Button><Button size="sm" disabled={pending !== ""} onClick={() => void updateGrant(grant.id, "COMPLETE_STAR_GRANT")} className="rounded-full"><BadgeCheck />{pending === `grant-${grant.id}` ? "Saving…" : "Confirm delivered"}</Button><Button size="sm" variant="ghost" disabled={pending !== ""} onClick={() => void updateGrant(grant.id, "CANCEL_STAR_GRANT")} className="rounded-full text-muted-foreground">Cancel</Button></div></div></article>)}
            {activeGrants.length === 0 && <div className="rounded-2xl border border-dashed px-5 py-12 text-center text-sm text-muted-foreground">No sponsored Stars are waiting for delivery.</div>}
          </div>
        </div>
      </section>

      {externalEntry && <AlertDialog open onOpenChange={open => { if (!open && !pending) setExternalEntry(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Record a payment already sent</AlertDialogTitle><AlertDialogDescription>Record {assetLabel(externalEntry.payout_asset, externalEntry.payout_amount)} ({money(externalEntry.amount_usd)}) paid to {staffById.get(externalEntry.admin_id)?.displayName ?? "the administrator"}. This does not send money. It removes this amount from the unpaid balance and updates any open request.</AlertDialogDescription></AlertDialogHeader><form onSubmit={recordExternalPayment}><Label htmlFor="compensation-payment-reference">Transaction hash or payment reference</Label><Input id="compensation-payment-reference" value={externalReference} onChange={e => setExternalReference(e.target.value)} required minLength={3} maxLength={180} disabled={pending !== ""} className="mt-2" placeholder="Reference for the payment already sent" autoFocus /><AlertDialogFooter className="mt-5"><Button type="button" variant="outline" disabled={pending !== ""} onClick={() => setExternalEntry(null)}>Cancel</Button><Button type="submit" disabled={pending !== "" || externalReference.trim().length < 3}>{pending ? "Recording…" : "Confirm external payment"}</Button></AlertDialogFooter></form></AlertDialogContent></AlertDialog>}

      <section className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 className="text-xl font-black">Sponsored delivery history</h2><p className="mt-1 text-sm text-muted-foreground">Completed and cancelled sponsored Stars requests remain permanently available here.</p></div><Badge variant="outline" className="w-fit rounded-full"><CalendarDays className="size-3.5" /> {historicalGrants.length} historical records</Badge></div>
        <div className="mt-6 overflow-x-auto rounded-2xl border">
          <Table><TableHeader><TableRow><TableHead>Finished</TableHead><TableHead>Grant</TableHead><TableHead>Recipient</TableHead><TableHead className="text-right">Stars</TableHead><TableHead className="text-right">Expense</TableHead><TableHead>Reason</TableHead><TableHead>Status</TableHead></TableRow></TableHeader><TableBody>
            {historicalGrants.map((grant) => {
              const finishedAt = grant.completed_at ?? grant.cancelled_at ?? grant.created_at;
              return <TableRow key={grant.id}><TableCell className="whitespace-nowrap"><p className="text-xs font-bold">{formatDhakaDate(finishedAt)}</p><p className="text-xs text-muted-foreground">Created {formatDhakaDate(grant.created_at)}</p></TableCell><TableCell className="font-mono text-xs">{grant.grant_number}</TableCell><TableCell><p className="font-black">@{grant.recipient_username}</p><p className="text-xs text-muted-foreground">{grant.recipient_display_name}</p></TableCell><TableCell className="text-right font-black">{grant.stars_quantity.toLocaleString()}</TableCell><TableCell className="text-right font-black">{money(grant.estimated_cost_usd)}</TableCell><TableCell className="max-w-72"><p className="text-sm">{grant.reason ?? "—"}</p>{grant.status === "CANCELLED" && grant.cancellation_reason && <p className="mt-1 text-xs text-rose-600 dark:text-rose-300">{grant.cancellation_reason}</p>}</TableCell><TableCell><Badge variant={grant.status === "COMPLETED" ? "default" : "outline"} className={`rounded-full ${grant.status === "COMPLETED" ? "bg-emerald-600 text-white" : "border-rose-500/30 text-rose-700 dark:text-rose-300"}`}>{grant.status === "COMPLETED" ? "Completed" : "Cancelled"}</Badge></TableCell></TableRow>;
            })}
            {historicalGrants.length === 0 && <TableRow><TableCell colSpan={7} className="h-32 text-center text-muted-foreground">Completed or cancelled sponsored deliveries will appear here.</TableCell></TableRow>}
          </TableBody></Table>
        </div>
      </section>

      <section className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end"><div><div className="flex items-center gap-3"><Trophy className="size-5 text-amber-500" /><h2 className="text-xl font-black">Monthly performance pool</h2></div><p className="mt-2 text-sm text-muted-foreground">Review each regular admin&apos;s performance share first. Set the final pool amount only after you decide what the business can award for the month.</p></div><form action="/admin/rewards" method="get" className="flex items-end gap-2"><div className="space-y-2"><Label htmlFor="performance-month">Performance month</Label><Input id="performance-month" type="month" name="month" defaultValue={selectedMonth} max={new Date().toISOString().slice(0, 7)} className="h-10 rounded-xl" /></div><Button type="submit" variant="outline" className="rounded-xl">Review</Button></form></div>
        <div className="mt-6 overflow-x-auto rounded-2xl border"><Table><TableHeader><TableRow><TableHead>Administrator</TableHead><TableHead className="text-right">Orders</TableHead><TableHead className="text-right">Order value</TableHead><TableHead className="text-right">Positive profit</TableHead><TableHead className="text-right">Performance share</TableHead>{selectedMonthPool && <TableHead className="text-right">Final allocation</TableHead>}</TableRow></TableHeader><TableBody>{performance.map((row) => { const allocation = selectedMonthAllocations.get(row.adminId); return <TableRow key={row.adminId}><TableCell><p className="font-black">{row.displayName}</p><p className="text-xs text-muted-foreground">{row.status.toLowerCase()}</p></TableCell><TableCell className="text-right font-bold">{row.completedOrders}</TableCell><TableCell className="text-right font-bold">{money(row.orderValueUsd)}</TableCell><TableCell className="text-right font-bold">{money(row.generatedProfitUsd)}</TableCell><TableCell className="text-right font-black text-amber-700 dark:text-amber-300">{(row.weight * 100).toFixed(1)}%</TableCell>{selectedMonthPool && <TableCell className="text-right">{allocation ? <><p className="font-black">{assetLabel(allocation.payout_asset, allocation.payout_amount)}</p><p className="text-xs text-muted-foreground">{money(allocation.amount_usd)} value</p></> : "—"}</TableCell>}</TableRow>; })}{performance.length === 0 && <TableRow><TableCell colSpan={selectedMonthPool ? 6 : 5} className="h-28 text-center text-muted-foreground">No regular administrators are on the roster.</TableCell></TableRow>}</TableBody></Table></div>

        <form onSubmit={createPool} className="mt-5 grid gap-4 rounded-2xl bg-muted/35 p-4 md:grid-cols-[1fr_1fr_2fr_auto] md:items-end">
          <div className="space-y-2"><Label htmlFor="pool-usd">Final pool value (USD)</Label><Input id="pool-usd" type="number" min="0.000001" max="1000000" step="0.01" value={poolUsd} onChange={(event) => setPoolUsd(event.target.value)} placeholder="Enter final amount" required className="h-11 rounded-xl" /></div>
          <div className="space-y-2"><Label>Payout asset</Label><Select value={poolAsset} onValueChange={(value) => setPoolAsset(value as "USDT" | "GRAM")}><SelectTrigger className="h-11 w-full rounded-xl"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="USDT">USDT on TON</SelectItem><SelectItem value="GRAM">TON (GRAM equivalent)</SelectItem></SelectContent></Select></div>
          <div className="space-y-2"><Label htmlFor="pool-note">Note <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="pool-note" value={poolNote} onChange={(event) => setPoolNote(event.target.value.slice(0, 500))} placeholder="September performance reward" className="h-11 rounded-xl" /></div>
          <Button type="submit" disabled={pending !== "" || !hasEligiblePerformance || Boolean(selectedMonthPool) || !(Number(poolUsd) > 0)} className="h-11 rounded-full"><Trophy />{pending === "pool" ? "Finalizing…" : selectedMonthPool ? "Pool already finalized" : "Finalize pool"}</Button>
        </form>
        {selectedMonthPool ? <p className="mt-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">This month has a finalized {money(selectedMonthPool.total_usd)} pool for {selectedMonthPool.eligible_admin_count} eligible administrators. Exact allocations now appear beside the confirmed performance percentages.</p> : !hasEligiblePerformance ? <p className="mt-3 text-xs text-muted-foreground">A pool becomes available after at least one regular admin completes a profitable order in the selected month.</p> : <p className="mt-3 text-xs text-muted-foreground">The percentages above are the preview. No monetary allocation exists until you enter and finalize the month&apos;s pool amount.</p>}
      </section>

      <section className="grid gap-6 xl:grid-cols-[.8fr_1.2fr]">
        <form onSubmit={createTip} className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex items-center gap-3"><HandCoins className="size-5 text-cyan-600 dark:text-cyan-300" /><div><h2 className="text-xl font-black">Personal tip</h2><p className="text-xs text-muted-foreground">Add any positive amount to one regular admin’s payout balance.</p></div></div>
          <div className="mt-6 space-y-4"><div className="space-y-2"><Label>Administrator</Label><Select value={tipAdmin} onValueChange={setTipAdmin}><SelectTrigger className="h-11 w-full rounded-xl"><SelectValue placeholder="Choose administrator" /></SelectTrigger><SelectContent>{staff.map((member) => <SelectItem key={member.adminId} value={member.adminId}>{member.displayName} · {member.status.toLowerCase()}</SelectItem>)}</SelectContent></Select></div><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="tip-usd">Tip value (USD)</Label><Input id="tip-usd" type="number" min="0.000001" max="1000000" step="0.000001" value={tipUsd} onChange={(event) => setTipUsd(event.target.value)} required className="h-11 rounded-xl" /></div><div className="space-y-2"><Label>Payout asset</Label><Select value={tipAsset} onValueChange={(value) => setTipAsset(value as "USDT" | "GRAM")}><SelectTrigger className="h-11 w-full rounded-xl"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="USDT">USDT on TON</SelectItem><SelectItem value="GRAM">TON (GRAM equivalent)</SelectItem></SelectContent></Select></div></div><div className="space-y-2"><Label htmlFor="tip-note">Reason <span className="font-normal text-muted-foreground">(optional)</span></Label><Textarea id="tip-note" value={tipNote} onChange={(event) => setTipNote(event.target.value.slice(0, 500))} placeholder="Excellent support coverage" className="min-h-20 rounded-xl" /></div></div>
          <Button type="submit" disabled={pending !== "" || !tipAdmin} className="mt-5 rounded-full"><Send />{pending === "tip" ? "Recording…" : "Add tip to payout balance"}</Button>
        </form>

        <div className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 className="text-xl font-black">Unpaid rewards &amp; tips</h2><p className="mt-1 text-sm text-muted-foreground">These amounts are included in the admin’s payout balance. Use Payouts to send them. Record an external payment only if you have already sent it yourself.</p></div><Badge variant="outline" className="w-fit rounded-full">{pendingEntries.length} pending</Badge></div>
          <div className="mt-6 space-y-3">{pendingEntries.map((entry) => <article key={entry.id} className="flex flex-col justify-between gap-4 rounded-2xl border bg-card p-4 md:flex-row md:items-center"><div><div className="flex flex-wrap items-center gap-2"><p className="font-black">{staffById.get(entry.admin_id)?.displayName ?? "Former admin"}</p><Badge variant="outline" className="rounded-full">{entry.entry_type === "PERFORMANCE_REWARD" ? "Performance reward" : "Personal tip"}</Badge></div><p className="mt-1 text-sm"><span className="font-black">{assetLabel(entry.payout_asset, entry.payout_amount)}</span> <span className="text-muted-foreground">· {money(entry.amount_usd)} value</span></p>{entry.note && <p className="mt-1 text-xs text-muted-foreground">{entry.note}</p>}</div><div className="flex shrink-0 flex-wrap gap-2"><Button asChild size="sm" className="rounded-full"><Link href={`/admin/payouts?admin=${entry.admin_id}#settlement-actions`}>Open payouts</Link></Button><Button size="sm" variant="outline" disabled={pending !== ""} onClick={() => { setExternalEntry(entry); setExternalReference(""); }} className="rounded-full">Record external payment</Button></div></article>)}{pendingEntries.length === 0 && <div className="rounded-2xl border border-dashed px-5 py-12 text-center text-sm text-muted-foreground">No unpaid rewards or tips.</div>}</div>
        </div>
      </section>

      <section className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 className="text-xl font-black">Reward history</h2><p className="mt-1 text-sm text-muted-foreground">Monthly pools and individual payouts remain auditable after settlement.</p></div><Badge variant="outline" className="w-fit rounded-full"><CalendarDays className="size-3.5" /> Dhaka time</Badge></div>
        <div className="mt-6 grid gap-6 xl:grid-cols-2"><div><p className="mb-3 text-sm font-black">Monthly pools</p><div className="space-y-3">{pools.slice(0, 25).map((pool) => {
          const canCorrect = !entries.some((entry) => entry.reward_pool_id === pool.id && entry.payout_status === "PAID");
          const editing = editingPoolId === pool.id;
          return <article key={pool.id} className="rounded-2xl border p-4"><div className="flex items-start justify-between gap-4"><div><p className="font-black">{new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${pool.performance_month}T00:00:00Z`))}</p><p className="mt-1 text-xs text-muted-foreground">{pool.eligible_admin_count} eligible admins · created {formatDhakaDate(pool.created_at)}</p></div><div className="text-right"><p className="font-black">{money(pool.total_usd)}</p><p className="text-xs text-muted-foreground">{assetLabel(pool.payout_asset, pool.total_asset_amount)}</p></div></div>{pool.note && <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">{pool.note}</p>}
            {canCorrect && <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">{editing ? <><Input type="number" min="0.000001" max="1000000" step="0.01" value={editingPoolUsd} onChange={(event) => setEditingPoolUsd(event.target.value)} className="h-9 max-w-40 rounded-xl" aria-label="Revised pool value in USD" /><Button size="sm" disabled={pending !== "" || !(Number(editingPoolUsd) > 0)} onClick={() => void updatePool(pool.id)} className="rounded-full"><Save />{pending === `pool-update-${pool.id}` ? "Saving…" : "Save amount"}</Button><Button size="sm" variant="ghost" onClick={() => setEditingPoolId("")} className="rounded-full">Cancel</Button></> : <><Button size="sm" variant="outline" disabled={pending !== ""} onClick={() => { setEditingPoolId(pool.id); setEditingPoolUsd(String(pool.total_usd)); }} className="rounded-full"><Pencil />Edit size</Button><AlertDialog><AlertDialogTrigger asChild><Button size="sm" variant="ghost" disabled={pending !== ""} className="rounded-full text-rose-600 hover:text-rose-700"><Trash2 />Delete accidental pool</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete this unpaid pool?</AlertDialogTitle><AlertDialogDescription>This removes the pool and all of its pending admin allocations. This is intended only for accidental creation and cannot be undone.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep pool</AlertDialogCancel><AlertDialogAction onClick={() => void deletePool(pool.id)} className="bg-rose-600 text-white hover:bg-rose-700">Delete pool</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog></>}</div>}
            {!canCorrect && <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">Locked because at least one allocation has been paid.</p>}
          </article>;
        })}{pools.length === 0 && <div className="rounded-2xl border border-dashed px-5 py-10 text-center text-sm text-muted-foreground">No reward pools yet.</div>}</div></div><div><p className="mb-3 text-sm font-black">Recent bonus entries</p><div className="space-y-3">{entries.slice(0, 40).map((entry) => <article key={entry.id} className="rounded-2xl border p-4"><div className="flex items-start justify-between gap-4"><div><p className="font-black">{staffById.get(entry.admin_id)?.displayName ?? "Former admin"}</p><p className="mt-1 text-xs text-muted-foreground">{entry.entry_type === "PERFORMANCE_REWARD" ? `${entry.performance_orders} orders · ${(entry.performance_weight * 100).toFixed(1)}% pool weight` : "Personal tip"} · {formatDhakaDate(entry.created_at)}</p></div><div className="text-right"><p className="font-black">{money(entry.amount_usd)}</p><Badge variant={entry.payout_status === "PAID" ? "default" : "outline"} className="mt-1 rounded-full">{entry.payout_status.toLowerCase()}</Badge></div></div></article>)}{entries.length === 0 && <div className="rounded-2xl border border-dashed px-5 py-10 text-center text-sm text-muted-foreground">No bonus entries yet.</div>}</div></div></div>
      </section>

      <div className="flex flex-wrap gap-2"><Button asChild variant="outline" className="rounded-full"><Link href="/admin/finance">Review finance</Link></Button><Button asChild variant="ghost" className="rounded-full"><Link href="/admin/team">Manage roster</Link></Button></div>
    </div>
  );
}
