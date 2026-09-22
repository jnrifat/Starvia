"use client";
import { useMemo, useState } from "react";
import { MessageSquareText, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog";
type Reply = { id: string; title: string; body: string };
const starters: Reply[] = [
  { id: "payment", title: "Payment review", body: "Thanks for contacting Starvia. We’re checking the payment details for your order and will share an update here." },
  { id: "delivery", title: "Delivery check", body: "Thanks for letting us know. We’re checking your Stars delivery. Please confirm the Telegram username that should receive this order." },
  { id: "details", title: "Request a screenshot", body: "Could you attach a screenshot of the issue and describe what happened? Please hide any passwords, verification codes and wallet recovery phrases." },
];
export function QuickReplies({ onInsert, disabled = false }: { onInsert: (text: string) => void; disabled?: boolean }) {
  const db = useMemo(() => createClient(), []);
  const [open, setOpen] = useState(false), [rows, setRows] = useState<Reply[]>([]), [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<string | null>(null), [title, setTitle] = useState(""), [body, setBody] = useState("");
  async function load() {
    setLoading(true);
    try {
      const result = await db.from("admin_quick_replies").select("id,title,body").order("title");
      if (result.error) throw new Error("Your saved replies could not load. Please retry.");
      setRows(result.data ?? []); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Replies unavailable."); }
    finally { setLoading(false); }
  }
  function edit(reply?: Reply, saved = false) { setEditing(saved && reply ? reply.id : null); setTitle(reply?.title ?? ""); setBody(reply?.body ?? ""); setError(""); }
  async function save() {
    if (busy || !title.trim() || !body.trim()) return;
    setBusy(true); setError("");
    try {
      const values = { title: title.trim(), body: body.trim() };
      const result = editing ? await db.from("admin_quick_replies").update(values).eq("id", editing).select("id").single() : await db.from("admin_quick_replies").insert(values).select("id").single();
      if (result.error) throw new Error(result.error.code === "23505" ? "You already have a reply with that title." : result.error.code === "23514" ? "Keep up to 50 saved replies, with a title of 3–80 characters." : "Reply was not saved. Your text is kept; try again.");
      edit(); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Reply was not saved."); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!editing || busy) return;
    setBusy(true); setError("");
    try {
      const result = await db.from("admin_quick_replies").delete().eq("id", editing).select("id").single();
      if (result.error) throw new Error("Reply could not be removed. Try again.");
      edit(); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Reply could not be removed."); }
    finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={value => { if (busy) return; setOpen(value); if (value) void load(); }}><DialogTrigger asChild><Button type="button" variant="outline" size="sm" disabled={disabled}><MessageSquareText />Quick replies</Button></DialogTrigger><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>Quick replies</DialogTitle><DialogDescription>Choose a starting point or save your own. Inserting a reply adds it to your draft.</DialogDescription></DialogHeader><div className="grid gap-5 sm:grid-cols-2"><div className="space-y-4"><div><h3 className="mb-2 text-sm font-semibold">Starting points</h3>{starters.map(reply => <Button key={reply.id} type="button" variant="ghost" className="h-auto w-full justify-start whitespace-normal text-left" disabled={busy} onClick={() => edit(reply)}>{reply.title}</Button>)}</div><div><h3 className="mb-2 text-sm font-semibold">My saved replies · {rows.length}/50</h3>{loading ? <p role="status" className="text-sm text-muted-foreground">Loading…</p> : rows.map(reply => <Button key={reply.id} type="button" variant={editing === reply.id ? "secondary" : "ghost"} className="h-auto w-full justify-start whitespace-normal text-left" disabled={busy} onClick={() => edit(reply, true)}>{reply.title}</Button>)}{!loading && !rows.length && <p className="mb-3 text-sm text-muted-foreground">No saved replies yet.</p>}<Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => edit()}><Plus />New reply</Button></div></div><div className="space-y-3"><Label htmlFor="reply-title">Title</Label><Input id="reply-title" value={title} minLength={3} maxLength={80} disabled={busy} onChange={e => setTitle(e.target.value)} /><Label htmlFor="reply-body">Reply text</Label><Textarea id="reply-body" value={body} maxLength={2000} className="min-h-44" disabled={busy} onChange={e => setBody(e.target.value)} /><Button type="button" className="w-full" disabled={busy || !body.trim()} onClick={() => { onInsert(body.trim()); setOpen(false); }}>Insert into draft</Button><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" disabled={busy || title.trim().length < 3 || !body.trim()} onClick={() => void save()}>{busy ? "Saving…" : editing ? "Save changes" : "Save as my reply"}</Button>{editing && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void remove()}>Remove saved reply</Button>}</div></div></div>{error && <p role="alert" className="text-sm text-destructive">{error}<Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void load()}>Retry loading</Button></p>}</DialogContent></Dialog>;
}
