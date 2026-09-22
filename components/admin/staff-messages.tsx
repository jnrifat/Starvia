"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, MessageSquare, RefreshCw, Send, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { createClient } from "@/lib/supabase/client";
import { adminRequestError } from "@/lib/admin-requests";

export type StaffThread = { admin_id: string; display_name: string; status: string; preview?: string | null; activity_at?: string | null; unread?: boolean };
type Message = { id: string; admin_id: string; sender_id: string; body: string; created_at: string };
type Cursor = { time: string; id: string };

function StaffConversation({ thread, userId, isMaster, onRead }: { thread: StaffThread; userId: string; isMaster: boolean; onRead: () => void }) {
  const db = useMemo(() => createClient(), []);
  const [messages, setMessages] = useState<Message[]>([]), [cursors, setCursors] = useState<Cursor[]>([]), [hasOlder, setHasOlder] = useState(false);
  const [body, setBody] = useState(""), [loading, setLoading] = useState(true), [sending, setSending] = useState(false);
  const [error, setError] = useState(""), [sendError, setSendError] = useState(""), [notice, setNotice] = useState("");
  const generation = useRef(0), requestKey = useRef<string | null>(null), sendingLock = useRef(false), readCallback = useRef(onRead), lastMarked = useRef<string | null>(null);
  const cursor = cursors.at(-1);
  useEffect(() => { readCallback.current = onRead; }, [onRead]);
  const load = useCallback(async () => {
    const current = ++generation.current;
    try {
      let query = db.from("admin_direct_messages").select("id,admin_id,sender_id,body,created_at").eq("admin_id", thread.admin_id).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(31);
      if (cursor) query = query.or(`created_at.lt.${cursor.time},and(created_at.eq.${cursor.time},id.lt.${cursor.id})`);
      const result = await query;
      if (current !== generation.current) return;
      if (result.error) throw result.error;
      const fetched = (result.data ?? []) as Message[];
      const visible = fetched.slice(0, 30);
      setMessages(visible.reverse()); setHasOlder(fetched.length > 30); setError("");
      const newest = fetched[0];
      if (!cursor && newest && newest.id !== lastMarked.current && document.visibilityState === "visible") {
        const marked = await db.rpc("mark_admin_message_read", { p_message_id: newest.id });
        if (current !== generation.current) return;
        if (!marked.error) { lastMarked.current = newest.id; readCallback.current(); }
      }
    } catch { if (current === generation.current) setError("Messages could not be loaded. Please retry."); }
    finally { if (current === generation.current) setLoading(false); }
  }, [db, thread.admin_id, cursor]);
  useEffect(() => {
    const requests = generation;
    const initial = setTimeout(() => void load(), 0);
    const timer = setInterval(() => { if (!cursor && document.visibilityState === "visible") void load(); }, 10000);
    return () => { requests.current++; clearTimeout(initial); clearInterval(timer); };
  }, [load, cursor]);
  async function send(event: FormEvent) {
    event.preventDefault();
    if (sendingLock.current || !body.trim() || thread.status !== "ACTIVE") return;
    sendingLock.current = true; setSending(true); setSendError(""); setNotice("");
    requestKey.current ??= crypto.randomUUID();
    try {
      const result = await db.rpc("send_admin_direct_message", { p_admin_id: thread.admin_id, p_request_key: requestKey.current, p_body: body.trim() });
      if (result.error) throw result.error;
      requestKey.current = null; setBody(""); setNotice("Message sent.");
      if (cursors.length) { setCursors([]); setLoading(true); } else await load();
      readCallback.current();
    } catch (e) {
      setSendError(adminRequestError(e, "Your message could not be confirmed. Retry to check the same message safely."));
      if (typeof e === "object" && e && "message" in e && e.message === "REQUEST_KEY_CONFLICT") { requestKey.current = null; await load(); }
    } finally { sendingLock.current = false; setSending(false); }
  }
  const title = isMaster ? thread.display_name : "Master Admin";
  return <section aria-label={`Conversation with ${title}`} className="overflow-hidden rounded-2xl border bg-card">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:p-5"><div><h2 className="text-lg font-semibold">{title}</h2><p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><ShieldCheck className="size-3.5" />Private staff conversation{thread.status !== "ACTIVE" && " · Administrator inactive"}</p></div><Button variant="outline" size="icon" aria-label="Refresh messages" onClick={() => void load()}><RefreshCw className="size-4" /></Button></header>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"><Button variant="ghost" size="sm" disabled={!hasOlder || loading} onClick={() => { const oldest = messages[0]; if (oldest) { setCursors([...cursors, { time: oldest.created_at, id: oldest.id }]); setLoading(true); } }}>Older messages</Button><span className="text-xs text-muted-foreground">{cursors.length ? "Earlier messages" : "Latest messages"}</span><Button variant="ghost" size="sm" disabled={!cursors.length || loading} onClick={() => { setCursors(cursors.slice(0, -1)); setLoading(true); }}>Newer messages</Button></div>
    {error && <p role="alert" className="p-4 text-sm text-destructive">{error}<Button variant="ghost" size="sm" onClick={() => void load()}>Retry</Button></p>}
    <div className="max-h-[60dvh] min-h-64 space-y-4 overflow-y-auto p-4 sm:p-5" aria-label="Messages">
      {loading && <p role="status" className="text-center text-sm text-muted-foreground">Loading messages…</p>}
      {!loading && !error && !messages.length && <div className="py-12 text-center"><MessageSquare className="mx-auto mb-3 size-8 text-violet-500" /><p className="font-semibold">Start a conversation</p><p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted-foreground">Discuss orders, earnings or anything you need help with. Only this admin and the Master Admin can read this conversation.</p></div>}
      {messages.map(message => { const own = message.sender_id === userId; return <article key={message.id} className={`max-w-[90%] rounded-2xl px-4 py-3 sm:max-w-[85%] ${own ? "ml-auto bg-violet-600 text-white" : "mr-auto bg-muted"}`}><p className={`mb-1 text-xs font-semibold ${own ? "text-violet-100" : "text-muted-foreground"}`}>{own ? "You" : message.sender_id === thread.admin_id ? thread.display_name : "Master Admin"}</p><p className="whitespace-pre-wrap break-words text-sm leading-6 [overflow-wrap:anywhere]">{message.body}</p><p className={`mt-2 text-[11px] ${own ? "text-violet-100" : "text-muted-foreground"}`}>{new Date(message.created_at).toLocaleString()}</p></article>; })}
    </div>
    <form onSubmit={send} className="border-t p-4 sm:p-5"><label htmlFor={`staff-message-${thread.admin_id}`} className="text-sm font-semibold">Message {title}</label><Textarea id={`staff-message-${thread.admin_id}`} className="mt-2" rows={3} maxLength={3000} value={body} onChange={e => setBody(e.target.value)} disabled={sending || thread.status !== "ACTIVE"} placeholder="Write a private message…" />{thread.status !== "ACTIVE" && <p className="mt-2 text-sm text-muted-foreground">Messaging is unavailable while this administrator is inactive.</p>}{sendError && <p role="alert" className="mt-2 text-sm text-destructive">{sendError}</p>}{notice && <p role="status" className="mt-2 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}<div className="mt-3 flex items-center justify-between gap-3"><p className="text-xs text-muted-foreground">{body.length.toLocaleString()} / 3,000</p><Button type="submit" disabled={sending || !body.trim() || thread.status !== "ACTIVE"}><Send className="size-4" />{sending ? "Sending…" : "Send message"}</Button></div></form>
  </section>;
}

export function StaffMessages({ userId, isMaster, initialThread = null }: { userId: string; isMaster: boolean; initialThread?: StaffThread | null }) {
  const db = useMemo(() => createClient(), []);
  const [threads, setThreads] = useState<StaffThread[]>([]), [selected, setSelected] = useState<StaffThread | null>(initialThread);
  const [page, setPage] = useState(1), [total, setTotal] = useState(0), [unread, setUnread] = useState(0), [loading, setLoading] = useState(true), [error, setError] = useState("");
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = ++generation.current;
    try {
      const result = await db.rpc("admin_direct_message_threads", { p_page: page });
      if (current !== generation.current) return;
      if (result.error || !result.data) throw result.error;
      const data = result.data as { items: StaffThread[]; total: number; unread: number };
      setThreads(data.items); setTotal(data.total); setUnread(data.unread); setError("");
      setSelected(previous => (previous ? data.items.find(row => row.admin_id === previous.admin_id) ?? previous : !isMaster ? data.items[0] ?? null : null));
    } catch { if (current === generation.current) setError("Staff conversations could not be loaded. Please retry."); }
    finally { if (current === generation.current) setLoading(false); }
  }, [db, isMaster, page]);
  useEffect(() => {
    const requests = generation;
    const initial = setTimeout(() => void load(), 0);
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15000);
    return () => { requests.current++; clearTimeout(initial); clearInterval(timer); };
  }, [load]);
  return <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-8 sm:py-8"><header className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="mb-2 text-sm font-semibold text-violet-600 dark:text-violet-400">Team workspace</p><h1 className="text-3xl font-bold tracking-tight">Staff messages</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{isMaster ? "Private conversations with each administrator. Reply, discuss a request, and keep the team informed." : "Contact the Master Admin directly about your work, account or payout."}</p></div><Button asChild variant="outline" size="sm"><Link href={isMaster ? "/admin/payouts#payout-requests" : "/admin/earnings#payout-requests"}>Payout requests</Link></Button></header>
    {error && <p role="alert" className="mb-4 text-sm text-destructive">{error}<Button size="sm" variant="ghost" onClick={() => void load()}>Retry</Button></p>}
    <div className={isMaster ? "grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]" : "mx-auto max-w-3xl"}>
      {isMaster && <aside aria-label="Staff conversations" className={`min-w-0 self-start overflow-hidden rounded-2xl border bg-card ${selected ? "hidden lg:block" : ""}`}><div className="flex items-center justify-between border-b p-4"><h2 className="font-semibold">Administrators</h2><Badge variant="secondary">{unread} unread</Badge></div>{loading && <p role="status" className="p-4 text-sm text-muted-foreground">Loading conversations…</p>}<div className="max-h-[65dvh] overflow-y-auto">{threads.map(thread => <button key={thread.admin_id} type="button" aria-pressed={selected?.admin_id === thread.admin_id} onClick={() => setSelected(thread)} className={`block w-full border-b p-4 text-left transition-colors last:border-b-0 hover:bg-accent focus-visible:outline-2 focus-visible:outline-violet-500 focus-visible:outline-offset-[-2px] ${selected?.admin_id === thread.admin_id ? "bg-violet-500/10" : ""}`}><span className="flex items-center justify-between gap-3"><span className="min-w-0 truncate font-semibold">{thread.display_name}</span>{thread.unread && <Badge className="bg-violet-600 text-white">New</Badge>}</span><span className="mt-2 line-clamp-2 break-words text-sm leading-5 text-muted-foreground">{thread.preview ?? "Start a private conversation"}</span><span className="mt-3 block text-xs text-muted-foreground">{thread.status !== "ACTIVE" ? "Inactive administrator" : thread.activity_at ? new Date(thread.activity_at).toLocaleString() : "No messages yet"}</span></button>)}</div>{!loading && !error && !threads.length && <p className="p-6 text-sm text-muted-foreground">No regular administrators found.</p>}<div className="flex items-center justify-between gap-2 border-t p-3"><Button size="sm" variant="outline" disabled={page === 1 || loading} onClick={() => { setPage(page - 1); setLoading(true); }}>Previous</Button><span className="text-xs text-muted-foreground">{page} / {Math.max(1, Math.ceil(total / 25))}</span><Button size="sm" variant="outline" disabled={page * 25 >= total || loading} onClick={() => { setPage(page + 1); setLoading(true); }}>Next</Button></div></aside>}
      <div className={`min-w-0 ${isMaster && !selected ? "hidden lg:block" : ""}`}>{selected ? <>{isMaster && <Button className="mb-4 lg:hidden" size="sm" variant="ghost" onClick={() => setSelected(null)}><ArrowLeft className="size-4" />All conversations</Button>}<StaffConversation key={selected.admin_id} thread={selected} userId={userId} isMaster={isMaster} onRead={() => void load()} /></> : <div className="flex min-h-80 flex-col items-center justify-center rounded-2xl border border-dashed p-8 text-center"><MessageSquare className="mb-3 size-8 text-violet-500" /><h2 className="text-xl font-semibold">{isMaster ? "Choose an administrator" : "Loading your conversation…"}</h2><p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">{isMaster ? "Each conversation is visible only to that administrator and the Master Admin." : "Your private messages will appear here."}</p></div>}</div>
    </div>
  </main>;
}
