"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { HandCoins, RefreshCw, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { createClient } from "@/lib/supabase/client";
import { adminRequestError, equivalentAmount, payoutRequestBlock } from "@/lib/admin-requests";

type Payment = { link_kind?: "PAYMENT" | "PRIOR_PAYMENT_CORRECTION"; amount_usd: number | string; settlement: { id: string; settlement_number: string; payout_asset: string; payout_amount: number | string; payout_reference: string; payout_explorer_url: string | null; settled_at: string } | null };
type Request = { id: string; admin_id: string; requested_usd: number | string; paid_usd: number | string; note: string; status: "PENDING" | "PAID" | "DECLINED" | "CANCELLED"; decision_note: string; created_at: string; resolved_at: string | null; admin: { display_name: string; status: string } | null; payments: Payment[] };
const labels = { PENDING: "Awaiting payment", PAID: "Paid", DECLINED: "Declined", CANCELLED: "Cancelled" };
const fields = "id,admin_id,requested_usd,paid_usd,note,status,decision_note,created_at,resolved_at,admin:admin_staff!admin_payout_requests_admin_id_fkey(display_name,status),payments:admin_payout_request_settlements(link_kind,amount_usd,settlement:admin_payout_settlements(id,settlement_number,payout_asset,payout_amount,payout_reference,payout_explorer_url,settled_at))";

export function PayoutRequests({ userId, isMaster = false }: { userId: string; isMaster?: boolean }) {
  const db = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Request[]>([]), [total, setTotal] = useState(0), [page, setPage] = useState(1);
  const [filter, setFilter] = useState(isMaster ? "PENDING" : "ALL"), [available, setAvailable] = useState<number | null>(null);
  const [hasPending, setHasPending] = useState(false), [hasTransfer, setHasTransfer] = useState(false);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [actionError, setActionError] = useState(""), [notice, setNotice] = useState("");
  const [note, setNote] = useState(""), [busy, setBusy] = useState(false), [decisionId, setDecisionId] = useState<string | null>(null), [reason, setReason] = useState("");
  const requestKey = useRef<string | null>(null), generation = useRef(0), actionLock = useRef(false);
  const load = useCallback(async () => {
    const current = ++generation.current;
    try {
      let query = db.from("admin_payout_requests").select(fields, { count: "exact" }).order("created_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * 10, page * 10 - 1);
      if (!isMaster) query = query.eq("admin_id", userId);
      if (filter !== "ALL") query = query.eq("status", filter);
      const [history, balance, pending, transfer] = await Promise.all([
        query,
        isMaster ? Promise.resolve({ data: null, error: null }) : db.rpc("current_admin_payout_account").single(),
        isMaster ? Promise.resolve({ data: [], error: null }) : db.from("admin_payout_requests").select("id").eq("admin_id", userId).eq("status", "PENDING").limit(1),
        isMaster ? Promise.resolve({ data: [], error: null }) : db.from("admin_payout_transfer_intents").select("id").eq("admin_id", userId).in("status", ["AWAITING_WALLET", "BROADCAST", "FINALIZING"]).limit(1),
      ]);
      if (current !== generation.current) return;
      if (history.error || balance.error || pending.error || transfer.error) throw new Error("Payout requests could not be loaded. Please refresh.");
      setRows((history.data ?? []) as unknown as Request[]); setTotal(history.count ?? 0);
      const account = balance.data as { available_payout_usd: number | string } | null;
      setAvailable(account ? Number(account.available_payout_usd) : null);
      setHasPending(Boolean(pending.data?.length)); setHasTransfer(Boolean(transfer.data?.length)); setError("");
    } catch { if (current === generation.current) { setError("Payout requests could not be loaded. Please refresh."); setAvailable(null); } }
    finally { if (current === generation.current) setLoading(false); }
  }, [db, filter, isMaster, page, userId]);
  useEffect(() => {
    const requests = generation;
    const initial = setTimeout(() => void load(), 0);
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15000);
    return () => { requests.current++; clearTimeout(initial); clearInterval(timer); };
  }, [load]);
  const blocked = payoutRequestBlock(available, hasPending, hasTransfer);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (actionLock.current || blocked) return;
    actionLock.current = true; setBusy(true); setActionError(""); setNotice("");
    requestKey.current ??= crypto.randomUUID();
    try {
      const result = await db.rpc("create_admin_payout_request", { p_request_key: requestKey.current, p_note: note.trim() });
      if (result.error) throw result.error;
      requestKey.current = null; setNote(""); setNotice("Payout request sent to the Master Admin. No funds have moved.");
      await load();
    } catch (e) { setActionError(adminRequestError(e, "The request could not be confirmed. Retry to check the same request safely.")); if (typeof e === "object" && e && "message" in e && e.message === "REQUEST_KEY_CONFLICT") { requestKey.current = null; await load(); } }
    finally { actionLock.current = false; setBusy(false); }
  }
  async function resolveRequest(event: FormEvent) {
    event.preventDefault();
    if (!decisionId || actionLock.current) return;
    actionLock.current = true; setBusy(true); setActionError(""); setNotice("");
    try {
      const result = await db.from("admin_payout_requests").update({ status: isMaster ? "DECLINED" : "CANCELLED", decision_note: reason.trim() }).eq("id", decisionId).eq("status", "PENDING").select("id").maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) throw { message: "PAYOUT_REQUEST_ALREADY_RESOLVED" };
      setDecisionId(null); setReason(""); setNotice(isMaster ? "Request declined. The admin can read your reason." : "Request cancelled. Your balance is unchanged.");
      await load();
    } catch (e) { setActionError(adminRequestError(e, "The request could not be updated. Refresh its status and try again.")); }
    finally { actionLock.current = false; setBusy(false); }
  }
  return <section id="payout-requests" className="mt-6 scroll-mt-6 rounded-2xl border bg-card p-5 shadow-sm sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="mb-2 flex items-center gap-2 text-sm font-semibold text-violet-600 dark:text-violet-400"><HandCoins className="size-4" />{isMaster ? "Team requests" : "Get paid"}</p><h2 className="text-xl font-bold">Payout requests</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{isMaster ? "Review requests here, then use the settlement controls below. Your manual payouts and tips remain available for any eligible amount." : "Request your full available balance from 5 USDT equivalent. The Master Admin reviews and sends the payment."}</p></div><Button variant="outline" size="icon" aria-label="Refresh payout requests" disabled={busy} onClick={() => void load()}><RefreshCw className="size-4" /></Button></div>
    {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
    {actionError && <p role="alert" className="mt-4 text-sm text-destructive">{actionError}</p>}
    {notice && <p role="status" className="mt-4 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}
    {!isMaster && <form onSubmit={submit} className="mt-5 grid gap-4 rounded-xl bg-muted/50 p-4 sm:grid-cols-[1fr_auto] sm:items-end"><div><p className="text-sm font-medium text-muted-foreground">Available now · USDT equivalent</p><p className="mt-1 text-2xl font-bold tabular-nums">{available === null ? "—" : equivalentAmount(available)}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">After reward funding, paid settlements and funds reserved for a transfer. Requests do not reserve or deduct money.</p><label htmlFor="payout-request-note" className="mt-4 block text-sm font-medium">Note to Master Admin <span className="font-normal text-muted-foreground">(optional)</span></label><Textarea id="payout-request-note" className="mt-2" value={note} maxLength={500} rows={2} disabled={busy || hasPending} onChange={e => setNote(e.target.value)} placeholder="Anything the Master Admin should know…" /><p className="mt-2 text-xs text-muted-foreground">The amount is checked again when you submit. Payment uses the available company payout method.</p>{blocked && <p className="mt-2 text-sm text-muted-foreground">{blocked}</p>}</div><Button type="submit" disabled={busy || loading || Boolean(blocked)}><HandCoins className="size-4" />{busy ? "Working…" : "Request payout"}</Button></form>}
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><div className="flex gap-2"><Button size="sm" variant={filter === "PENDING" ? "default" : "outline"} onClick={() => { if (filter === "PENDING" && page === 1) void load(); else { setFilter("PENDING"); setPage(1); setLoading(true); } }}>Open requests</Button><Button size="sm" variant={filter === "ALL" ? "default" : "outline"} onClick={() => { if (filter === "ALL" && page === 1) void load(); else { setFilter("ALL"); setPage(1); setLoading(true); } }}>All history</Button></div>{!isMaster && <Link className="flex items-center gap-2 text-sm font-medium text-violet-600 dark:text-violet-400 hover:underline" href="/admin/messages"><MessageSquare className="size-4" />Message Master Admin</Link>}</div>
    {loading && <p role="status" className="mt-4 text-sm text-muted-foreground">Loading requests…</p>}
    {!loading && !error && rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{filter === "PENDING" ? "No open payout requests." : "No payout requests yet."}</p>}
    <div className="mt-4 space-y-4">{rows.map(row => <article key={row.id} className="rounded-xl border p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div>{isMaster && <h3 className="mb-1 font-semibold">{row.admin?.display_name ?? "Administrator"}{row.admin?.status !== "ACTIVE" && <span className="ml-2 text-xs text-muted-foreground">Inactive</span>}</h3>}<p className="font-semibold tabular-nums">{equivalentAmount(row.requested_usd)} USDT equivalent</p><p className="mt-1 text-xs text-muted-foreground">Requested {new Date(row.created_at).toLocaleString()} · Ref {row.id.slice(0, 8).toUpperCase()}</p></div><Badge variant={row.status === "PAID" ? "default" : "secondary"}>{labels[row.status]}</Badge></div>
      {row.note && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6">{row.note}</p>}
      {Number(row.paid_usd) > 0 && <p className="mt-3 text-sm font-medium text-emerald-700 dark:text-emerald-300">Paid toward request: {equivalentAmount(row.paid_usd)} USDT equivalent{row.status === "PENDING" && ` · ${equivalentAmount(Math.max(0, Number(row.requested_usd) - Number(row.paid_usd)))} remaining`}</p>}
      {row.payments?.some(payment => payment.link_kind === "PRIOR_PAYMENT_CORRECTION") && <p className="mt-3 rounded-lg bg-amber-500/10 p-3 text-sm leading-6">This request originally included {equivalentAmount(row.payments.filter(payment => payment.link_kind === "PRIOR_PAYMENT_CORRECTION").reduce((total, payment) => total + Number(payment.amount_usd), 0))} USDT equivalent in tips or rewards already marked paid before the request. Those earlier payments are now linked below to correct the balance. No additional transfer was made.</p>}
      {row.decision_note && <p className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-sm">{row.decision_note}</p>}
      {row.payments?.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer font-medium">Payment details ({row.payments.length})</summary><ul className="mt-2 space-y-2">{row.payments.map(payment => payment.settlement && <li key={payment.settlement.id} className="rounded-lg bg-muted p-3"><p className="break-words font-medium [overflow-wrap:anywhere]">{payment.link_kind === "PRIOR_PAYMENT_CORRECTION" && "Previously recorded payment · "}{payment.settlement.settlement_number} · {equivalentAmount(payment.settlement.payout_amount)} {payment.settlement.payout_asset === "GRAM" ? "TON" : payment.settlement.payout_asset}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(payment.settlement.settled_at).toLocaleString()} · {equivalentAmount(payment.amount_usd)} USDT equivalent</p><p className="mt-1 break-all text-xs">Reference: {payment.settlement.payout_reference}</p></li>)}</ul></details>}
      {row.status === "PENDING" && <div className="mt-4 flex flex-wrap gap-2">{isMaster && <><Button asChild size="sm"><Link href={`/admin/payouts?admin=${row.admin_id}#settlement-actions`}>Review &amp; pay</Link></Button><Button asChild variant="outline" size="sm"><Link href={`/admin/messages?admin=${row.admin_id}`}>Message admin</Link></Button></>}<Button size="sm" variant="outline" disabled={busy} onClick={() => { setDecisionId(row.id); setReason(""); setActionError(""); }}>{isMaster ? "Decline request" : "Cancel request"}</Button></div>}
      {decisionId === row.id && <form onSubmit={resolveRequest} className="mt-4 rounded-lg border p-3">{isMaster ? <><label htmlFor={`reason-${row.id}`} className="text-sm font-medium">Reason for declining</label><Textarea id={`reason-${row.id}`} value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={500} required disabled={busy} className="mt-2" /></> : <p className="text-sm">Cancel this request? This does not cancel or reverse a payment.</p>}<div className="mt-3 flex gap-2"><Button type="submit" size="sm" disabled={busy || (isMaster && reason.trim().length < 3)}>{busy ? "Saving…" : isMaster ? "Confirm decline" : "Confirm cancellation"}</Button><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setDecisionId(null)}>Keep request</Button></div></form>}
    </article>)}</div>
    <div className="mt-5 flex items-center justify-between gap-2"><Button size="sm" variant="outline" disabled={page === 1 || loading} onClick={() => { setPage(page - 1); setLoading(true); }}>Previous</Button><span className="text-xs text-muted-foreground">{page} / {Math.max(1, Math.ceil(total / 10))}</span><Button size="sm" variant="outline" disabled={page * 10 >= total || loading} onClick={() => { setPage(page + 1); setLoading(true); }}>Next</Button></div>
  </section>;
}
