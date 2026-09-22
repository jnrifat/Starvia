"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Ban, BadgeAlert, BadgeCheck, Clock3, Download, FileClock, Gift, LoaderCircle, MessageSquarePlus, Save, ShieldAlert, ShieldCheck, ShoppingBag, Tags, Trash2, WalletCards } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

type AccountStatus = "ACTIVE" | "TEMPORARILY_SUSPENDED" | "PERMANENTLY_SUSPENDED" | "DELETED";

type CustomerControl = {
  accountStatus: AccountStatus;
  effectiveStatus: AccountStatus;
  ordersBlocked: boolean;
  rewardsBlocked: boolean;
  suspendedUntil: string | null;
  internalReason: string | null;
  tags: string[];
  changedAt: string;
  authDeletionStatus?: "NOT_REQUESTED" | "PENDING" | "COMPLETE";
};

type CustomerNote = {
  id: string;
  authorId: string;
  note: string;
  createdAt: string;
};

type AuditEvent = {
  id: string;
  eventType: string;
  details: Record<string, unknown>;
  createdAt: string;
};

type CustomerRisk = {
  level: "CLEAR" | "REVIEW" | "HIGH";
  rejectedPayments: number;
  expiredOrders: number;
  failedAttempts: number;
  ordersLast24Hours: number;
  uniqueRecipients30Days: number;
  unusualActivity: boolean;
};

type FunctionResponse = {
  message?: string;
  error?: string;
  authSyncWarning?: string | null;
  result?: Record<string, unknown>;
  record?: Record<string, unknown>;
};

async function invoke(body: Record<string, unknown>) {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke<FunctionResponse>(
    "master-admin-manage-customers",
    { body },
  );
  if (error || data?.error) {
    const context = (error as { context?: Response } | null)?.context;
    const payload = context
      ? await context.clone().json().catch(() => null) as { error?: string } | null
      : null;
    throw new Error(payload?.error ?? data?.error ?? "The customer action could not be completed.");
  }
  return data ?? {};
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dhaka",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

const eventLabels: Record<string, string> = {
  CUSTOMER_ACCESS_RULES_UPDATED: "Feature access updated",
  CUSTOMER_TEMPORARILY_SUSPENDED: "Temporary suspension applied",
  CUSTOMER_REACTIVATED: "Account reactivated",
  CUSTOMER_PERMANENTLY_SUSPENDED: "Permanent suspension applied",
  CUSTOMER_ACCOUNT_DELETED: "Account deleted and anonymized",
  CUSTOMER_TAGS_UPDATED: "Customer tags updated",
  CUSTOMER_PRIVATE_NOTE_ADDED: "Private note added",
  CUSTOMER_LOYALTY_POINTS_ADJUSTED: "Loyalty balance corrected",
  CUSTOMER_RECORD_EXPORTED: "Customer record exported",
};

function auditDetail(event: AuditEvent) {
  const reason = typeof event.details.reason === "string" ? event.details.reason : null;
  const delta = typeof event.details.points_delta === "number" || typeof event.details.points_delta === "string"
    ? Number(event.details.points_delta)
    : null;
  if (delta !== null && Number.isFinite(delta)) {
    return `${delta > 0 ? "+" : ""}${delta.toLocaleString()} points${reason ? ` · ${reason}` : ""}`;
  }
  return reason ?? "Immutable Master Admin event";
}

export function MasterCustomerControls({
  section = "controls",
  customerId,
  customerName,
  customerEmail,
  control,
  pointsBalance,
  notes,
  auditEvents,
  risk,
}: {
  section?: "controls" | "audit";
  customerId: string;
  customerName: string;
  customerEmail: string;
  control: CustomerControl;
  pointsBalance: number;
  notes: CustomerNote[];
  auditEvents: AuditEvent[];
  risk: CustomerRisk;
}) {
  const router = useRouter();
  const [ordersBlocked, setOrdersBlocked] = useState(control.ordersBlocked);
  const [rewardsBlocked, setRewardsBlocked] = useState(control.rewardsBlocked);
  const [actionDialog, setActionDialog] = useState("");
  const [actionReason, setActionReason] = useState("");
  const [tagReason, setTagReason] = useState("");
  const [reason, setReason] = useState("");
  const [suspensionHours, setSuspensionHours] = useState("168");
  const [tagText, setTagText] = useState(control.tags.join(", "));
  const [note, setNote] = useState("");
  const [pointsDelta, setPointsDelta] = useState("");
  const [pointReason, setPointReason] = useState("");
  const [permanentConfirmation, setPermanentConfirmation] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState("");
  const [warning, setWarning] = useState("");
  const [deleteNeedsRetry, setDeleteNeedsRetry] = useState(false);
  const [error, setError] = useState("");

  const closed = control.accountStatus === "PERMANENTLY_SUSPENDED" || control.accountStatus === "DELETED";
  const statusLabel = control.accountStatus === "TEMPORARILY_SUSPENDED" && control.effectiveStatus === "ACTIVE"
    ? "Temporary suspension expired"
    : control.effectiveStatus.replaceAll("_", " ").toLowerCase();
  const statusTone = control.effectiveStatus === "ACTIVE"
    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
    : control.effectiveStatus === "TEMPORARILY_SUSPENDED"
      ? "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300"
      : "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300";

  function begin(key: string) {
    setPending(key);
    setMessage("");
    setWarning("");
    setError("");
  }

  function failed(cause: unknown) {
    setPending("");
    setError(cause instanceof Error ? cause.message : "The customer action could not be completed.");
  }

  async function accessAction(action: string, extra: Record<string, unknown> = {}) {
    begin(action);
    try {
      const data = await invoke({ action, customerId, reason, ...extra });
      setPending("");
      setMessage(data.authSyncWarning ? "" : (data.message ?? "Customer access updated."));
      setWarning(data.authSyncWarning ?? "");
      if (!data.authSyncWarning) setReason("");
      setPermanentConfirmation("");
      router.refresh();
    } catch (cause) {
      failed(cause);
    }
  }

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending !== "") return;
    if (deleteReason.trim().length < 3 || deleteConfirmation !== "DELETE ACCOUNT") {
      setDeleteError("Enter a reason of at least three characters and type DELETE ACCOUNT to confirm.");
      return;
    }
    begin("DELETE_ACCOUNT");
    setDeleteError("");
    try {
      const data = await invoke({
        action: "DELETE_ACCOUNT",
        customerId,
        reason: deleteReason.trim(),
        confirmation: deleteConfirmation,
      });
      setDeleteNeedsRetry(!!data.authSyncWarning);
      if (data.authSyncWarning) {
        setDeleteError(data.authSyncWarning);
        router.refresh();
        return;
      }
      setDeleteDialogOpen(false);
      setDeleteReason("");
      setDeleteConfirmation("");
      setMessage(data.message ?? "Customer account deleted.");
      router.push("/admin/customers");
      router.refresh();
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : "The customer account could not be deleted. Try again.");
    } finally {
      setPending("");
    }
  }

  async function saveTags(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    begin("SET_TAGS");
    try {
      const tags = tagText.split(",").map((tag) => tag.trim()).filter(Boolean);
      const data = await invoke({ action: "SET_TAGS", customerId, tags, reason: tagReason });
      setPending("");
      setMessage(data.message ?? "Customer tags updated.");
      setTagReason("");
      router.refresh();
    } catch (cause) {
      failed(cause);
    }
  }

  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    begin("ADD_NOTE");
    try {
      const data = await invoke({ action: "ADD_NOTE", customerId, note });
      setPending("");
      setMessage(data.message ?? "Private note added.");
      setNote("");
      router.refresh();
    } catch (cause) {
      failed(cause);
    }
  }

  async function adjustPoints(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    begin("ADJUST_POINTS");
    try {
      const data = await invoke({
        action: "ADJUST_POINTS",
        customerId,
        pointsDelta: Number(pointsDelta),
        reason: pointReason,
      });
      setPending("");
      setMessage(data.message ?? "Loyalty balance corrected.");
      setPointsDelta("");
      setPointReason("");
      router.refresh();
    } catch (cause) {
      failed(cause);
    }
  }

  async function exportRecord() {
    begin("EXPORT_CUSTOMER");
    try {
      const data = await invoke({ action: "EXPORT_CUSTOMER", customerId });
      if (!data.record) throw new Error("The export did not contain a customer record.");
      const blob = new Blob([JSON.stringify(data.record, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `Starvia-Customer-${customerId}-Phase-40.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setPending("");
      setMessage("Customer record downloaded.");
      router.refresh();
    } catch (cause) {
      failed(cause);
    }
  }

  if (section === "audit") return (<section className="rounded-[1.7rem] border bg-background p-5 shadow-sm sm:p-7">
        <div className="flex items-center gap-3"><FileClock className="size-5 text-violet-600" /><div><h2 className="font-black">Master Admin audit trail</h2><p className="text-xs text-muted-foreground">Append-only customer actions, newest first.</p></div></div>
        <div className="mt-5 grid gap-3 lg:grid-cols-2">{auditEvents.map((event) => <article key={event.id} className="rounded-xl border bg-muted/20 p-4"><p className="font-black">{eventLabels[event.eventType] ?? event.eventType.replaceAll("_", " ").toLowerCase()}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{auditDetail(event)}</p><p className="mt-2 font-mono text-xs text-muted-foreground">{formatDate(event.createdAt)} · Event {event.id}</p></article>)}{auditEvents.length === 0 && <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground lg:col-span-2">No customer control actions have been recorded.</p>}</div>
      </section>);

  return (
    <div className="space-y-6">
      <AlertDialog open={!!actionDialog} onOpenChange={open => {if(!open && !pending) setActionDialog("");}}><AlertDialogContent className="max-h-[90dvh] overflow-y-auto"><form className="space-y-4" onSubmit={async e => {
        e.preventDefault(); if(pending || actionReason.trim().length<3) return;
        begin(actionDialog);
        try {const data=await invoke({action:actionDialog,customerId,reason:actionReason.trim(),suspensionHours:Number(suspensionHours),confirmation:permanentConfirmation});if(data.authSyncWarning){setError(data.authSyncWarning);}else{setActionDialog("");setMessage(data.message ?? "Account updated.");}router.refresh();}catch(cause){failed(cause);}finally{setPending("");}
      }}><AlertDialogHeader><AlertDialogTitle>{actionDialog === "REACTIVATE" ? "Reactivate account" : actionDialog === "PERMANENTLY_SUSPEND" ? "Permanently suspend account" : "Temporarily suspend account"}</AlertDialogTitle><AlertDialogDescription>{customerName} · {actionDialog === "PERMANENTLY_SUSPEND" ? "This action cannot be reversed." : actionDialog === "REACTIVATE" ? "Restore sign-in access. Independent order and reward blocks remain as configured." : `Suspend sign-in for ${Number(suspensionHours)/24} days.`}</AlertDialogDescription></AlertDialogHeader><Label htmlFor="account-action-reason">Reason for this action</Label><Textarea id="account-action-reason" value={actionReason} onChange={e => setActionReason(e.target.value)} required minLength={3} maxLength={500} /><p className="text-sm text-muted-foreground">Enter at least 3 characters. Recorded privately in the audit trail.</p>{actionDialog === "PERMANENTLY_SUSPEND" && <><Label htmlFor="permanent-confirmation">Type PERMANENTLY SUSPEND</Label><Input id="permanent-confirmation" value={permanentConfirmation} onChange={e=>setPermanentConfirmation(e.target.value)} /></>}{error && <p role="alert" className="text-sm text-destructive">{error}</p>}<AlertDialogFooter><AlertDialogCancel disabled={!!pending}>Cancel</AlertDialogCancel><Button type="submit" variant={actionDialog === "REACTIVATE" ? "default" : "destructive"} disabled={!!pending || actionReason.trim().length<3 || (actionDialog === "PERMANENTLY_SUSPEND" && permanentConfirmation!=="PERMANENTLY SUSPEND")}>{pending ? "Saving…" : "Confirm action"}</Button></AlertDialogFooter></form></AlertDialogContent></AlertDialog>
      {control.authDeletionStatus === "PENDING" && <Alert><ShieldAlert /><AlertTitle>Account removal needs completion</AlertTitle><AlertDescription>Customer data is anonymized and transactions are blocked. Use Retry sign-in removal below to complete the authentication step. This reminder stays after a refresh.</AlertDescription></Alert>}
      {(message || warning || error) && <Alert variant={error ? "destructive" : "default"} className={error ? "border-destructive/30 bg-destructive/6" : warning ? "border-amber-500/30 bg-amber-500/8" : "border-emerald-500/25 bg-emerald-500/7"}>{error ? <ShieldAlert /> : warning ? <BadgeAlert /> : <BadgeCheck />}<AlertTitle>{error ? "Action not completed" : warning ? "Restriction saved with a warning" : "Saved"}</AlertTitle><AlertDescription>{error || warning || message}</AlertDescription></Alert>}

      <section className="rounded-[1.7rem] border bg-background p-5 shadow-sm sm:p-7">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div><p className="eyebrow">Customer access</p><div className="mt-2 flex flex-wrap items-center gap-2"><h2 className="text-2xl font-black tracking-tight">Account controls</h2><Badge variant="outline" className={`rounded-full capitalize ${statusTone}`}>{statusLabel}</Badge></div><p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">Manage sign-in, ordering, and reward access. Each change is recorded with its reason.</p>{control.internalReason && <p className="mt-2 text-xs text-muted-foreground"><b className="text-foreground">Latest private reason:</b> {control.internalReason} · {formatDate(control.changedAt)}</p>}</div>
          <Button type="button" variant="outline" onClick={() => void exportRecord()} disabled={pending !== ""} className="w-fit rounded-full">{pending === "EXPORT_CUSTOMER" ? <LoaderCircle className="animate-spin" /> : <Download />}{pending === "EXPORT_CUSTOMER" ? "Preparing…" : "Export record"}</Button>
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="rounded-2xl border bg-muted/20 p-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-4 rounded-xl border bg-background p-4"><div><p className="flex items-center gap-2 text-sm font-black"><ShoppingBag className="size-4 text-violet-500" />Block new orders</p><p className="mt-1 text-xs text-muted-foreground">Existing order records remain visible.</p></div><Switch aria-label="Block new orders" checked={ordersBlocked} onCheckedChange={setOrdersBlocked} disabled={closed || pending !== ""} /></div>
              <div className="flex items-center justify-between gap-4 rounded-xl border bg-background p-4"><div><p className="flex items-center gap-2 text-sm font-black"><Gift className="size-4 text-cyan-600" />Block redemptions</p><p className="mt-1 text-xs text-muted-foreground">Points remain in the customer ledger.</p></div><Switch aria-label="Block redemptions" checked={rewardsBlocked} onCheckedChange={setRewardsBlocked} disabled={closed || pending !== ""} /></div>
            </div>
            <div className="mt-4"><Label htmlFor="customer-control-reason">Mandatory reason</Label><Textarea id="customer-control-reason" value={reason} onChange={(event) => setReason(event.target.value.slice(0, 500))} placeholder="Explain the change to ordering or reward access…" className="mt-2 min-h-24 rounded-xl" /></div>
            <p className="mt-2 text-sm text-muted-foreground">Enter at least 3 characters to save feature access.</p><div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" onClick={() => void accessAction("SET_FEATURE_BLOCKS", { ordersBlocked, rewardsBlocked })} disabled={closed || pending !== "" || reason.trim().length < 3} className="rounded-full"><Save />{pending === "SET_FEATURE_BLOCKS" ? "Saving…" : "Save feature access"}</Button>
              {control.accountStatus === "TEMPORARILY_SUSPENDED" && <Button type="button" variant="outline" onClick={() => {setActionDialog("REACTIVATE");setActionReason("");setError("");}} disabled={pending !== ""} className="rounded-full text-emerald-700 dark:text-emerald-300"><ShieldCheck />{pending === "REACTIVATE" ? "Restoring…" : "Reactivate account"}</Button>}
            </div>

            {!closed && <div className="mt-6 border-t pt-5"><div className="flex flex-col gap-3 sm:flex-row sm:items-end"><div className="flex-1"><Label>Temporary suspension</Label><Select value={suspensionHours} onValueChange={setSuspensionHours}><SelectTrigger className="mt-2 h-11 w-full rounded-xl"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="24">24 hours</SelectItem><SelectItem value="168">7 days</SelectItem><SelectItem value="720">30 days</SelectItem><SelectItem value="2160">90 days</SelectItem></SelectContent></Select></div><Button type="button" variant="outline" disabled={pending !== ""} onClick={() => {setActionDialog("SUSPEND_TEMPORARILY");setActionReason("");setError("");}} className="h-11 rounded-full"><Clock3 />Temporarily suspend</Button></div></div>}
          </div>

          <aside className="rounded-2xl border bg-[#0b1120] p-5 text-white">
            <div className="flex items-center justify-between"><div><p className="text-xs font-black uppercase tracking-[.16em] text-cyan-300">Risk indicators</p><h3 className="mt-2 text-xl font-black">Automated review</h3></div><Badge className={risk.level === "HIGH" ? "bg-rose-500 text-white" : risk.level === "REVIEW" ? "bg-amber-400 text-slate-950" : "bg-emerald-500 text-white"}>{risk.level === "CLEAR" ? "Clear" : risk.level === "REVIEW" ? "Review" : "High risk"}</Badge></div>
            <div className="mt-5 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-white/10 bg-white/[.055] p-3"><p className="text-white/50">Rejected payments</p><p className="mt-1 text-xl font-black">{risk.rejectedPayments}</p></div>
              <div className="rounded-xl border border-white/10 bg-white/[.055] p-3"><p className="text-white/50">Expired orders</p><p className="mt-1 text-xl font-black">{risk.expiredOrders}</p></div>
              <div className="rounded-xl border border-white/10 bg-white/[.055] p-3"><p className="text-white/50">Failed attempts</p><p className="mt-1 text-xl font-black">{risk.failedAttempts}</p></div>
              <div className="rounded-xl border border-white/10 bg-white/[.055] p-3"><p className="text-white/50">Orders · 24h</p><p className="mt-1 text-xl font-black">{risk.ordersLast24Hours}</p></div>
            </div>
            <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-white/60"><BadgeAlert className={`mt-0.5 size-4 shrink-0 ${risk.unusualActivity ? "text-amber-300" : "text-emerald-300"}`} />{risk.unusualActivity ? `Unusual activity signal detected across ${risk.uniqueRecipients30Days} recipients in 30 days. Review before restricting.` : `No unusual activity threshold detected. ${risk.uniqueRecipients30Days} unique recipients in 30 days.`}</p>
          </aside>
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-[1.7rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-violet-500/10 text-violet-600"><Tags className="size-5" /></span><div><h2 className="font-black">Private tags and notes</h2><p className="text-xs text-muted-foreground">Visible only to the Master Admin.</p></div></div>
          <form onSubmit={saveTags} className="mt-6"><Label htmlFor="customer-tags">Tags · comma separated</Label><Input id="customer-tags" value={tagText} onChange={(event) => setTagText(event.target.value.slice(0, 400))} disabled={control.accountStatus === "DELETED"} placeholder="vip, payment review, trusted" className="mt-2 h-11 rounded-xl" /><Label htmlFor="tag-reason" className="mt-4">Reason for tag changes</Label><Textarea id="tag-reason" value={tagReason} onChange={e => setTagReason(e.target.value.slice(0,500))} required minLength={3} className="mt-2" /><Button type="submit" variant="outline" disabled={control.accountStatus === "DELETED" || pending !== "" || tagReason.trim().length < 3} className="mt-3 rounded-full"><Tags />{pending === "SET_TAGS" ? "Saving…" : "Save tags"}</Button></form>
          <form onSubmit={addNote} className="mt-6 border-t pt-5"><Label htmlFor="customer-private-note">New private note</Label><Textarea id="customer-private-note" value={note} onChange={(event) => setNote(event.target.value.slice(0, 1000))} placeholder="Record context for the next review…" className="mt-2 min-h-24 rounded-xl" /><Button type="submit" disabled={pending !== "" || note.trim().length < 3} className="mt-3 rounded-full"><MessageSquarePlus />{pending === "ADD_NOTE" ? "Adding…" : "Add immutable note"}</Button></form>
          <div className="mt-6 space-y-3">{notes.map((item) => <article key={item.id} className="rounded-xl border bg-muted/25 p-4"><p className="text-sm leading-6">{item.note}</p><p className="mt-2 font-mono text-xs text-muted-foreground">{formatDate(item.createdAt)} · Admin {item.authorId.slice(0, 8)}</p></article>)}{notes.length === 0 && <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">No private notes yet.</p>}</div>
        </section>

        <section className="rounded-[1.7rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-cyan-500/10 text-cyan-700"><WalletCards className="size-5" /></span><div><h2 className="font-black">Audited point correction</h2><p className="text-xs text-muted-foreground">Current balance · {pointsBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })} points</p></div></div>
          <form onSubmit={adjustPoints} className="mt-6"><div className="grid gap-4 sm:grid-cols-2"><div><Label htmlFor="point-adjustment">Point change</Label><Input id="point-adjustment" type="number" step="0.01" min="-1000000" max="1000000" value={pointsDelta} onChange={(event) => setPointsDelta(event.target.value)} placeholder="+100 or -50" disabled={control.accountStatus === "DELETED"} className="mt-2 h-11 rounded-xl" /></div><div><Label>Balance after correction</Label><div className="mt-2 flex h-11 items-center rounded-xl border bg-muted/30 px-3 font-black">{(pointsBalance + (Number(pointsDelta) || 0)).toLocaleString(undefined, { maximumFractionDigits: 2 })}</div></div></div><div className="mt-4"><Label htmlFor="point-reason">Mandatory correction reason</Label><Textarea id="point-reason" value={pointReason} onChange={(event) => setPointReason(event.target.value.slice(0, 500))} placeholder="Explain the ledger correction…" className="mt-2 min-h-24 rounded-xl" /></div><Button type="submit" disabled={control.accountStatus === "DELETED" || pending !== "" || !Number(pointsDelta) || pointReason.trim().length < 3 || pointsBalance + Number(pointsDelta) < 0} className="mt-4 rounded-full"><WalletCards />{pending === "ADJUST_POINTS" ? "Recording…" : "Record point correction"}</Button></form>
          <p className="mt-4 text-xs leading-5 text-muted-foreground">The correction changes only the available balance. Lifetime purchase earnings and redemption totals remain source-of-truth metrics.</p>
        </section>
      </div>



      <section className="rounded-[1.7rem] border border-rose-500/25 bg-rose-500/[.035] p-5 shadow-sm sm:p-7">
        <div className="flex items-start gap-3"><ShieldAlert className="mt-0.5 size-5 shrink-0 text-rose-600" /><div><h2 className="font-black text-rose-800 dark:text-rose-200">Permanent account actions</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">These actions cannot be reversed in Starvia. Order, payment, payout, and loyalty ledgers remain preserved under customer ID {customerId}.</p></div></div>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button type="button" variant="outline" disabled={closed || pending !== ""} onClick={() => {setActionDialog("PERMANENTLY_SUSPEND");setActionReason("");setError("");setPermanentConfirmation("");}} className="rounded-full border-rose-500/30 text-rose-700 dark:text-rose-300"><Ban />Permanently suspend</Button>

          <AlertDialog open={deleteDialogOpen} onOpenChange={(open) => {
            if (pending === "DELETE_ACCOUNT") return;
            setDeleteDialogOpen(open);
            setDeleteError("");
            setDeleteConfirmation("");
            setDeleteReason(open ? reason : "");
          }}>
            <AlertDialogTrigger asChild>
              <Button type="button" variant="destructive" disabled={(control.accountStatus === "DELETED" && control.authDeletionStatus !== "PENDING" && !deleteNeedsRetry) || pending !== ""} className="rounded-full">
                <Trash2 />{(deleteNeedsRetry || control.authDeletionStatus === "PENDING") ? "Retry sign-in removal" : "Delete customer account"}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
              <form onSubmit={deleteAccount} className="space-y-4" aria-busy={pending === "DELETE_ACCOUNT"}>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete {customerName}&apos;s account?</AlertDialogTitle>
                  <AlertDialogDescription>This permanently removes sign-in access and anonymizes personal profile and support details. Financial records and the customer ID remain. This cannot be undone.</AlertDialogDescription>
                </AlertDialogHeader>
                <div className="rounded-xl border bg-muted/30 p-3 text-sm">
                  <p className="font-black">Account</p>
                  <p className="mt-1 break-all text-muted-foreground">{customerEmail} · {customerId}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="customer-delete-reason">Reason for deletion</Label>
                  <Textarea id="customer-delete-reason" value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} required minLength={3} maxLength={500} disabled={pending === "DELETE_ACCOUNT"} aria-describedby="customer-delete-reason-help" placeholder="Explain why this account should be deleted…" />
                  <p id="customer-delete-reason-help" className="text-sm text-muted-foreground">Required: at least 3 characters. This reason is recorded privately in the admin audit trail.</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="delete-confirmation">Type DELETE ACCOUNT to confirm</Label>
                  <Input id="delete-confirmation" value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} placeholder="DELETE ACCOUNT" required autoComplete="off" spellCheck={false} disabled={pending === "DELETE_ACCOUNT"} />
                </div>
                {deleteError && <Alert variant="destructive"><ShieldAlert /><AlertTitle>Deletion needs attention</AlertTitle><AlertDescription>{deleteError}</AlertDescription></Alert>}
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={pending === "DELETE_ACCOUNT"}>Cancel</AlertDialogCancel>
                  <Button type="submit" variant="destructive" disabled={pending !== "" || deleteReason.trim().length < 3 || deleteConfirmation !== "DELETE ACCOUNT"}>
                    {pending === "DELETE_ACCOUNT" ? <><LoaderCircle className="animate-spin" />Deleting…</> : (deleteNeedsRetry || control.authDeletionStatus === "PENDING") ? "Retry sign-in removal" : "Delete permanently"}
                  </Button>
                </AlertDialogFooter>
              </form>
            </AlertDialogContent>
          </AlertDialog>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">{control.accountStatus === "DELETED" && control.authDeletionStatus !== "PENDING" && !deleteNeedsRetry ? "This account has already been deleted. Its customer ID remains for the retained financial records." : "Select Delete customer account to enter the reason and confirmation in one place."}</p>
      </section>
    </div>
  );
}
