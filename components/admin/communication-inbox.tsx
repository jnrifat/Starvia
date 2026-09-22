"use client";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Headphones, Inbox, MessageSquare, RefreshCw, Search } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { OrderConversation } from "@/components/order-conversation";
import { SupportInquiryActions } from "@/components/admin/support-inquiry-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
type Thread = { kind: "ORDER" | "SUPPORT"; thread_id: string; order_id: string | null; customer_id: string; order_number: string | null; customer_name: string; email: string | null; subject: string; preview: string; activity_at: string; status: string; unread: boolean; awaiting_reply: boolean };
type InboxData = { items: Thread[]; total: number; unread: number; awaiting: number };
type Inquiry = { id: string; subject: string; message: string; status: string; admin_note: string | null; issue_type: string | null; updated_at: string };

function SupportThread({ id, onRead }: { id: string; onRead: () => void }) {
  const db = useMemo(() => createClient(), []);
  const [inquiry, setInquiry] = useState<Inquiry | null>(null), [error, setError] = useState("");
  const onReadRef = useRef(onRead);
  useEffect(() => { onReadRef.current = onRead; }, [onRead]);
  const load = useCallback(async () => {
    try {
      const { data, error } = await db.from("support_inquiries").select("id,subject,message,status,admin_note,issue_type,updated_at").eq("id", id).single();
      if (error || !data) throw new Error("This request could not load. Please retry.");
      setInquiry(data); setError("");
      const read = await db.rpc("admin_mark_inbox_read", { p_kind: "SUPPORT", p_id: id, p_seen_at: data.updated_at });
      if (read.error) setError("The request loaded, but unread status could not be saved. Retry to update it.");
      else onReadRef.current();
    } catch (e) { setError(e instanceof Error ? e.message : "Request unavailable."); }
  }, [db, id]);
  useEffect(() => { const initial = setTimeout(() => void load(), 0); return () => clearTimeout(initial); }, [load]);
  return <section className="mt-6 rounded-2xl border bg-card p-5 sm:p-6">{!inquiry && !error && <p role="status">Loading request…</p>}{error && <p role="alert" className="mb-4 text-sm text-destructive">{error}<Button variant="ghost" size="sm" onClick={() => void load()}>Retry</Button></p>}{inquiry && <><div className="flex flex-wrap gap-2"><Badge variant="secondary">{inquiry.status.replaceAll("_", " ")}</Badge>{inquiry.issue_type && <Badge variant="outline">{inquiry.issue_type.replaceAll("_", " ")}</Badge>}</div><h2 className="mt-4 text-xl font-bold">{inquiry.subject}</h2><p className="mt-3 whitespace-pre-wrap break-words text-base leading-7">{inquiry.message}</p><SupportInquiryActions key={inquiry.updated_at} inquiryId={inquiry.id} initialStatus={inquiry.status} initialNote={inquiry.admin_note} isIssue={Boolean(inquiry.issue_type)} onSaved={() => void load()} /></>}</section>;
}

export function CommunicationInbox() {
  const db = useMemo(() => createClient(), []);
  const [data, setData] = useState<InboxData>({ items: [], total: 0, unread: 0, awaiting: 0 });
  const [search, setSearch] = useState(""), [query, setQuery] = useState(""), [filter, setFilter] = useState("ALL"), [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Thread | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState("");
  const generation = useRef(0);
  const load = useCallback(async () => {
    const version = ++generation.current;
    try {
      const response = await db.rpc("admin_communication_inbox", { p_search: query, p_filter: filter, p_page: page });
      if (version !== generation.current) return;
      if (response.error || !response.data) throw new Error("The inbox could not load. Please retry.");
      setData(response.data as InboxData); setError("");
    } catch (e) { if (version === generation.current) setError(e instanceof Error ? e.message : "Inbox unavailable."); }
    finally { if (version === generation.current) setLoading(false); }
  }, [db, query, filter, page]);
  useEffect(() => {
    const requests = generation;
    const initial = setTimeout(() => void load(), 0);
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15000);
    return () => { requests.current++; clearTimeout(initial); clearInterval(timer); };
  }, [load]);
  function searchInbox(e: FormEvent) { e.preventDefault(); setLoading(true); if (query === search.trim() && page === 1) void load(); else { setQuery(search.trim()); setPage(1); } }
  return <main className="mx-auto max-w-[1500px] px-4 py-6 sm:px-8 sm:py-8"><div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="mb-2 text-sm font-semibold text-violet-600 dark:text-violet-400">Customer care</p><h1 className="text-3xl font-bold tracking-tight">Inbox</h1><p className="mt-2 text-base text-muted-foreground">Order conversations and support requests.</p></div><div className="flex flex-wrap gap-2"><Badge variant="secondary" className="px-3 py-2 text-sm">{data.unread} unread</Badge><Badge variant="outline" className="px-3 py-2 text-sm">{data.awaiting} awaiting reply</Badge><Button variant="outline" size="icon" aria-label="Refresh inbox" onClick={() => void load()}><RefreshCw /></Button></div></div>
    <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)]"><aside aria-label="Customer inbox" className={`${selected ? "hidden lg:block" : ""} min-w-0 self-start overflow-hidden rounded-2xl border bg-card`}><div className="space-y-3 border-b p-4"><form onSubmit={searchInbox} className="flex gap-2"><Input aria-label="Search customer, email or order" placeholder="Customer, email or order…" value={search} maxLength={100} onChange={e => setSearch(e.target.value)} /><Button type="submit" variant="secondary" size="icon" aria-label="Search inbox"><Search /></Button></form><Select value={filter} onValueChange={value => { setLoading(true); setFilter(value); setPage(1); }}><SelectTrigger className="w-full" aria-label="Filter inbox"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="ALL">All conversations</SelectItem><SelectItem value="UNREAD">Unread</SelectItem><SelectItem value="AWAITING">Awaiting reply</SelectItem><SelectItem value="ORDER">Order messages</SelectItem><SelectItem value="SUPPORT">Support requests</SelectItem></SelectContent></Select></div>
      {error && <div role="alert" className="p-4 text-sm text-destructive">{error}<Button variant="ghost" size="sm" onClick={() => void load()}>Retry</Button></div>}{loading && <p role="status" className="p-5 text-sm text-muted-foreground">Loading inbox…</p>}
      <div className="max-h-[65dvh] overflow-y-auto">{data.items.map(thread => { const active = selected?.kind === thread.kind && selected.thread_id === thread.thread_id; return <button key={`${thread.kind}-${thread.thread_id}`} type="button" aria-pressed={active} onClick={() => setSelected(thread)} className={`block w-full border-b p-4 text-left transition-colors last:border-b-0 hover:bg-accent focus-visible:outline-2 focus-visible:outline-violet-500 focus-visible:outline-offset-[-2px] ${active ? "bg-violet-500/10" : ""}`}><span className="flex items-start justify-between gap-3"><span className="min-w-0 truncate text-base font-semibold">{thread.customer_name}</span>{thread.unread && <Badge className="bg-violet-600 text-white">Unread</Badge>}</span><span className="mt-1 block truncate text-sm text-muted-foreground">{thread.email ?? thread.customer_id}</span><span className="mt-3 flex items-center gap-2 text-sm font-semibold">{thread.kind === "ORDER" ? <MessageSquare className="size-4 shrink-0" /> : <Headphones className="size-4 shrink-0" />}<span className="truncate">{thread.subject}</span></span><span className="mt-2 line-clamp-2 break-words text-sm leading-5 text-muted-foreground">{thread.preview}</span><span className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">{new Date(thread.activity_at).toLocaleString()}{thread.awaiting_reply && <span className="text-sm font-medium text-amber-700 dark:text-amber-300">Awaiting reply</span>}</span></button>; })}{!loading && !error && !data.items.length && <div className="px-5 py-12 text-center"><Inbox className="mx-auto mb-3 size-7 text-muted-foreground" /><p className="font-semibold">No conversations found</p><p className="mt-2 text-sm text-muted-foreground">Try another search or filter.</p></div>}</div><div className="flex items-center justify-between gap-2 border-t p-4"><Button variant="outline" size="sm" disabled={page === 1 || loading} onClick={() => { setLoading(true); setPage(page - 1); }}>Previous</Button><span className="text-sm text-muted-foreground">{page} / {Math.max(1, Math.ceil(data.total / 25))}</span><Button variant="outline" size="sm" disabled={page * 25 >= data.total || loading} onClick={() => { setLoading(true); setPage(page + 1); }}>Next</Button></div></aside>
      <div className={`min-w-0 ${selected ? "" : "hidden lg:block"}`}>{selected ? <><Button variant="ghost" size="sm" className="mb-4 lg:hidden" onClick={() => setSelected(null)}><ArrowLeft />Back to inbox</Button><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="break-words text-xl font-bold">{selected.customer_name}</h2><p className="mt-1 break-all text-sm text-muted-foreground">{selected.email ?? selected.customer_id}</p></div>{selected.order_id && <Button asChild variant="outline" size="sm"><Link href={`/admin/orders/${selected.order_id}`}>Open {selected.order_number ?? "order"}</Link></Button>}</div>{selected.kind === "ORDER" ? <OrderConversation key={selected.thread_id} orderId={selected.thread_id} customerId={selected.customer_id} isAdmin onRead={() => void load()} /> : <SupportThread key={selected.thread_id} id={selected.thread_id} onRead={() => void load()} />}</> : <div className="flex min-h-96 flex-col items-center justify-center rounded-2xl border border-dashed p-8 text-center"><MessageSquare className="mb-4 size-9 text-violet-500" /><h2 className="text-xl font-semibold">Select a conversation</h2><p className="mt-2 max-w-sm text-base text-muted-foreground">Read the customer’s message and reply here.</p></div>}</div>
    </div>
  </main>;
}
