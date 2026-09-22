"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Bell, BellRing, CheckCheck, CircleDollarSign, Gift, Headphones, PackageCheck, WalletCards } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

type Notification = {
  id: string;
  notification_type: string;
  title: string;
  body: string;
  href: string | null;
  read_at: string | null;
  created_at: string;
};

const icons = {
  PAYMENT_CONFIRMED: WalletCards,
  ORDER_READY: BellRing,
  ORDER_COMPLETED: PackageCheck,
  SUPPORT_UPDATE: Headphones,
  LOYALTY_UPDATE: Gift,
  PAYOUT_SETTLED: CircleDollarSign,
} as const;

export function NotificationCenter({ floating = false }: { floating?: boolean }) {
  const [items, setItems] = useState<Notification[]>([]);
  const [userId, setUserId] = useState("");
  const [open, setOpen] = useState(false);
  const supabase = useMemo(() => createClient(), []);
  const [unread, setUnread] = useState(0);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const loadSequence = useRef(0);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) throw new Error("Sign in again to load notifications.");
      if(sequence !== loadSequence.current) return;
      setUserId(auth.user.id);
      const [rows, count] = await Promise.all([
        supabase.from("notifications").select("id,notification_type,title,body,href,read_at,created_at")
          .eq("user_id",auth.user.id).order("created_at",{ascending:false}).order("id",{ascending:false}).range(page * 20, page * 20 + 20),
        supabase.from("notifications").select("id",{count:"exact",head:true}).eq("user_id",auth.user.id).is("read_at",null),
      ]);
      if(sequence !== loadSequence.current) return;
      if (rows.error || count.error) throw new Error("Notifications could not load. Try again.");
      setItems((rows.data ?? []).slice(0,20)); setHasMore((rows.data?.length ?? 0)>20); setUnread(count.count ?? 0); setError("");
    } catch(cause) { if(sequence === loadSequence.current) setError(cause instanceof Error ? cause.message : "Notifications could not load."); }
    finally { if(sequence === loadSequence.current) setLoading(false); }
  }, [supabase,page]);

  useEffect(() => {
    const timeout = window.setTimeout(() => { void load(); }, 0);
    return () => {
      window.clearTimeout(timeout);
      // This is a request generation counter, intentionally invalidated on cleanup.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      loadSequence.current++;
    };
  }, [load]);

  useEffect(() => {
    if (!userId) return;
    const channel = supabase.channel(`notifications:${userId}`)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${userId}`,
      }, () => { void load(); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [load, supabase, userId]);

  async function persistRead(id?: string) {
    if (saving) return;
    setSaving(true);
    try {
      let request = supabase.from("notifications").update({read_at:new Date().toISOString()}).eq("user_id",userId).is("read_at",null);
      if (id) request = request.eq("id",id);
      const { error: updateError } = await request;
      if (updateError) throw new Error("Could not mark notifications as read. Try again.");
      await load();
    } catch(cause) { setError(cause instanceof Error ? cause.message : "Update failed."); }
    finally { setSaving(false); }
  }
  const markRead = (id: string) => persistRead(id);
  const markAllRead = () => persistRead();

  return (
    <div className={floating ? "fixed bottom-5 right-5 z-50" : ""}>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button
            variant={floating ? "default" : "ghost"}
            size="icon"
            className={floating ? "relative size-12 rounded-full border border-cyan-300/20 bg-[#111a32] text-cyan-200 shadow-xl hover:bg-[#182546]" : "relative rounded-full"}
            aria-label={unread ? `${unread} unread notifications` : "Notifications"}
          >
            {unread ? <BellRing /> : <Bell />}
            {unread > 0 && <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-black leading-5 text-white">{unread > 9 ? "9+" : unread}</span>}
          </Button>
        </SheetTrigger>
        <SheetContent className="w-[92vw] gap-0 sm:max-w-md">
          <SheetHeader className="border-b p-6 pr-12">
            <div className="flex items-center justify-between gap-3">
              <div><SheetTitle className="text-xl font-black">Notifications</SheetTitle><SheetDescription className="mt-1">Order, support, reward, and payout updates.</SheetDescription></div>
              {unread > 0 && <Button type="button" size="sm" variant="outline" disabled={saving || loading} onClick={() => void markAllRead()} className="rounded-full"><CheckCheck /> Read all</Button>}
            </div>
          </SheetHeader>
          <ScrollArea className="min-h-0 flex-1">
            <div className="space-y-2 p-4">
              {loading && <p role="status" className="p-3 text-sm">Loading notifications…</p>}
              {error && <div role="alert" className="rounded-xl border border-destructive p-3 text-sm"><p>{error}</p><Button variant="outline" size="sm" onClick={() => void load()}>Retry</Button></div>}
              {items.map((item) => {
                const Icon = icons[item.notification_type as keyof typeof icons] ?? Bell;
                const content = (
                  <div className={`flex gap-3 rounded-2xl border p-4 transition hover:border-violet-500/35 ${item.read_at ? "bg-background" : "border-violet-500/20 bg-violet-500/7"}`}>
                    <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${item.read_at ? "bg-muted text-muted-foreground" : "bg-violet-600 text-white"}`}><Icon className="size-4" /></span>
                    <div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-2"><p className="text-sm font-black">{item.title}</p>{!item.read_at && <Badge className="rounded-full px-2 py-0 text-[9px]">New</Badge>}</div><p className="mt-1 text-xs leading-5 text-muted-foreground">{item.body}</p><p className="mt-2 text-[10px] font-semibold text-muted-foreground">{formatDistanceToNow(new Date(item.created_at), { addSuffix: true })}</p></div>
                  </div>
                );
                return item.href ? <SheetClose asChild key={item.id}><Link href={item.href} onClick={() => void markRead(item.id)}>{content}</Link></SheetClose> : <button type="button" key={item.id} onClick={() => void markRead(item.id)} className="block w-full text-left">{content}</button>;
              })}
              {!loading && !error && items.length === 0 && <div className="px-5 py-16 text-center"><Bell className="mx-auto size-8 text-muted-foreground" /><p className="mt-4 font-black">No notifications yet</p><p className="mt-1 text-sm text-muted-foreground">Important activity will appear here automatically.</p></div>}
            </div>
          </ScrollArea>
          <div className="flex items-center justify-between border-t p-4"><Button variant="outline" size="sm" disabled={page === 0 || loading} onClick={() => setPage(page-1)}>Newer</Button><span className="text-sm">Page {page+1}</span><Button variant="outline" size="sm" disabled={!hasMore || loading} onClick={() => setPage(page+1)}>Older</Button></div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
