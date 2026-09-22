"use client";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { MessageSquare, Paperclip, Send, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { CHAT_BUCKET, screenshotError, screenshotPath } from "@/lib/chat-attachments";
import { EarlierMessageSentError, sendOrderMessage } from "@/lib/send-order-message";
import { ChatScreenshot } from "@/components/chat-screenshot";
import { QuickReplies } from "@/components/admin/quick-replies";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
type Message = { id: string; sender_id: string; body: string; created_at: string; attachment_path: string | null };

export function OrderConversation({ orderId, customerId, isAdmin = false, onRead }: { orderId: string; customerId: string; isAdmin?: boolean; onRead?: () => void }) {
  const db = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Message[]>([]), [text, setText] = useState(""), [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState(""), [sendError, setSendError] = useState(""), [readError, setReadError] = useState("");
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [page, setPage] = useState(0), [more, setMore] = useState(false);
  const requestId = useRef<string | null>(null), generation = useRef(0), pendingUpload = useRef<string | null>(null), input = useRef<HTMLInputElement>(null);
  const onReadRef = useRef(onRead);
  useEffect(() => { onReadRef.current = onRead; }, [onRead]);
  const lastRead = useRef("");
  const load = useCallback(async () => {
    const version = ++generation.current;
    try {
      const { data, error } = await db.from("order_messages").select("id,sender_id,body,created_at,attachment_path").eq("order_id", orderId).order("created_at", { ascending: false }).order("id", { ascending: false }).range(page * 30, page * 30 + 30);
      if (version !== generation.current) return;
      if (error) throw new Error("Messages could not load. Please retry.");
      setRows((data ?? []).slice(0, 30).reverse()); setMore((data?.length ?? 0) > 30); setError("");
      const newest = data?.[0]?.created_at;
      if (isAdmin && page === 0 && newest && newest !== lastRead.current && document.visibilityState === "visible") {
        const read = await db.rpc("admin_mark_inbox_read", { p_kind: "ORDER", p_id: orderId, p_seen_at: newest });
        if (version !== generation.current) return;
        if (read.error) setReadError("Messages loaded, but unread status could not be saved. It will retry.");
        else { lastRead.current = newest; setReadError(""); onReadRef.current?.(); }
      }
    } catch (e) { if (version === generation.current) setError(e instanceof Error ? e.message : "Messages unavailable."); }
    finally { if (version === generation.current) setLoading(false); }
  }, [db, orderId, page, isAdmin]);
  useEffect(() => {
    const requests = generation;
    const initial = setTimeout(() => void load(), 0);
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 10000);
    return () => { requests.current++; clearTimeout(initial); clearInterval(timer); };
  }, [load]);
  function discardUpload() {
    const path = pendingUpload.current; pendingUpload.current = null;
    if (path) void db.storage.from(CHAT_BUCKET).remove([path]).catch(() => { /* Only unsent uploads are removable. */ });
  }
  function changeFile(value: File | null) {
    if (value) { const issue = screenshotError(value); if (issue) { setSendError(issue); return; } }
    discardUpload(); requestId.current = null; setFile(value); setSendError("");
    if (!value && input.current) input.current.value = "";
  }
  function insertReply(value: string) {
    const next = text.trim() ? `${text.trim()}\n\n${value}` : value;
    if (next.length > 3000) { setSendError("That reply would exceed 3,000 characters. Shorten the draft first."); return; }
    setText(next); setSendError("");
  }
  async function send(e: FormEvent) {
    e.preventDefault(); if ((!text.trim() && !file) || busy) return;
    setBusy(true); setSendError("");
    try {
      const { data: auth, error: authError } = await db.auth.getUser();
      if (authError || !auth.user) throw new Error("Sign in again to send a message.");
      requestId.current ??= crypto.randomUUID();
      if (file) pendingUpload.current = screenshotPath(auth.user.id, orderId, requestId.current, file.type);
      await sendOrderMessage(db, { id: requestId.current, orderId, senderId: auth.user.id, body: text, file });
      requestId.current = null; pendingUpload.current = null; setText(""); setFile(null); if (input.current) input.current.value = "";
      setPage(0); if (page === 0) await load();
    } catch (e) {
      if (e instanceof EarlierMessageSentError) { requestId.current = null; pendingUpload.current = null; await load(); }
      setSendError(e instanceof Error ? e.message : "Message was not sent.");
    }
    finally { setBusy(false); }
  }
  return <section id="conversation" className="mt-6 scroll-mt-24 rounded-2xl border bg-card p-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="flex items-center gap-2 text-xl font-bold"><MessageSquare className="size-5 text-violet-500" />Order conversation</h2><p className="mt-1 text-sm text-muted-foreground">Private to this customer and the Starvia team.</p></div>{!isAdmin && <Button asChild variant="outline"><Link href={`/support?order=${orderId}&issue=1`}>Report a problem</Link></Button>}</div>
    {loading && <p role="status" className="py-5">Loading messages…</p>}{error && <div role="alert" className="my-4 rounded-xl border border-destructive p-3 text-sm">{error}<Button variant="ghost" onClick={() => void load()}>Retry loading</Button></div>}
    <div className="my-5 max-h-[28rem] space-y-3 overflow-y-auto" aria-label="Order messages">{rows.map(row => <article key={row.id} className={`max-w-[95%] whitespace-pre-wrap break-words rounded-2xl p-4 sm:max-w-[90%] ${row.sender_id === customerId ? "mr-auto bg-muted" : "ml-auto bg-violet-500/10"}`}><p className="mb-2 text-xs font-semibold text-muted-foreground">{row.sender_id === customerId ? "Customer" : "Starvia team"} · {new Date(row.created_at).toLocaleString()}</p>{row.body && <p className="text-base leading-6">{row.body}</p>}{row.attachment_path && <ChatScreenshot path={row.attachment_path} />}</article>)}{!loading && !error && !rows.length && <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">No messages on this page. Ask a question about this order below.</p>}</div>
    <div className="mb-5 flex items-center gap-3"><Button variant="outline" size="sm" disabled={!more || busy} onClick={() => setPage(page + 1)}>Older messages</Button><span className="text-sm text-muted-foreground">Page {page + 1}</span><Button variant="outline" size="sm" disabled={page === 0 || busy} onClick={() => setPage(page - 1)}>Newer messages</Button></div>
    {readError && <p role="status" className="mb-3 text-sm text-muted-foreground">{readError}</p>}{sendError && <p role="alert" className="mb-3 text-sm text-destructive">{sendError}</p>}
    <form onSubmit={send} className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><Label htmlFor={`chat-${orderId}`}>Message</Label>{isAdmin && <QuickReplies onInsert={insertReply} disabled={busy} />}</div><Textarea id={`chat-${orderId}`} value={text} disabled={busy} maxLength={3000} required={!file} onChange={e => setText(e.target.value)} placeholder="Ask a question or share an order update…" className="min-h-28" />
      <div className="flex flex-wrap items-center gap-3"><input ref={input} id={`screenshot-${orderId}`} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy} onChange={e => { changeFile(e.target.files?.[0] ?? null); e.target.value = ""; }} /><Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}><Paperclip />Attach screenshot</Button><span className="text-sm text-muted-foreground">PNG, JPG or WebP · up to 5 MB</span></div>
      {file && <div className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"><span className="min-w-0 break-all">{file.name} · {(file.size / 1024 / 1024).toFixed(2)} MB</span><Button type="button" size="icon" variant="ghost" aria-label="Remove screenshot" disabled={busy} onClick={() => changeFile(null)}><X /></Button></div>}
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">Hide passwords, codes and wallet recovery phrases.</p><Button disabled={busy || (!text.trim() && !file)}><Send />{busy ? "Sending…" : "Send message"}</Button></div>
    </form>
  </section>;
}
