import Link from "next/link";
import { redirect } from "next/navigation";
import { Headphones, Mail } from "lucide-react";
import { SupportInquiryActions } from "@/components/admin/support-inquiry-actions";


import { Badge } from "@/components/ui/badge";


import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const statusTone: Record<string, string> = {
  OPEN: "border-amber-400/30 bg-amber-400/10 text-amber-700 dark:text-amber-200",
  IN_PROGRESS: "border-violet-400/30 bg-violet-400/10 text-violet-700 dark:text-violet-200",
  RESOLVED: "border-emerald-400/30 bg-emerald-400/10 text-emerald-700 dark:text-emerald-200",
  CLOSED: "border-border bg-muted text-muted-foreground",
};

export default async function AdminSupportPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin/support");
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");

  const { data: inquiries } = await supabase
    .from("support_inquiries")
    .select("id,user_id,order_id,email,category,issue_type,subject,message,status,admin_note,created_at,updated_at")
    .order("created_at", { ascending: false })
    .limit(200);
  const userIds = [...new Set((inquiries ?? []).map((inquiry) => inquiry.user_id))];
  const orderIds = [...new Set((inquiries ?? []).flatMap((inquiry) => inquiry.order_id ? [inquiry.order_id] : []))];
  const [profiles, orders] = await Promise.all([
    userIds.length ? supabase.from("profiles").select("id,full_name,email").in("id", userIds).then(({ data }) => data ?? []) : Promise.resolve([]),
    orderIds.length ? supabase.from("orders").select("id,order_number,recipient_username,stars_quantity,status").in("id", orderIds).then(({ data }) => data ?? []) : Promise.resolve([]),
  ]);
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const orderById = new Map(orders.map((order) => [order.id, order]));
  const openCount = (inquiries ?? []).filter((inquiry) => inquiry.status === "OPEN").length;
  const activeCount = (inquiries ?? []).filter((inquiry) => inquiry.status === "IN_PROGRESS").length;

  return (
    <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">

      <div className="mx-auto max-w-[1400px] px-5 py-8 sm:px-8 sm:py-11">
        <section className="rounded-[2rem] bg-[#0b1120] p-6 text-white shadow-2xl sm:p-9">
          <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-end"><div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Customer care</p><h1 className="mt-3 text-4xl font-black tracking-[-.05em] sm:text-5xl">Support queue</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">Customer messages, related orders, and team updates in one focused workspace.</p></div><div className="grid grid-cols-2 gap-3"><div className="rounded-2xl border border-white/10 bg-white/5 px-5 py-4"><p className="text-xs text-slate-400">New</p><p className="mt-1 text-2xl font-black">{openCount}</p></div><div className="rounded-2xl border border-white/10 bg-white/5 px-5 py-4"><p className="text-xs text-slate-400">In review</p><p className="mt-1 text-2xl font-black">{activeCount}</p></div></div></div>
        </section>

        <section className="mt-6 space-y-4">
          {(inquiries ?? []).map((inquiry) => {
            const profile = profileById.get(inquiry.user_id);
            const order = inquiry.order_id ? orderById.get(inquiry.order_id) : undefined;
            return <article id={`issue-${inquiry.id}`} key={inquiry.id} className="rounded-[1.7rem] border bg-background p-5 shadow-sm sm:p-7"><div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><Badge variant="outline" className={`rounded-full ${statusTone[inquiry.status] ?? ""}`}>{inquiry.status.replace("_", " ")}</Badge><span className="text-xs font-bold text-muted-foreground">{inquiry.issue_type ? inquiry.issue_type.replaceAll("_"," ") : inquiry.category}</span></div><h2 className="mt-4 text-xl font-black">{inquiry.subject}</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">{inquiry.message}</p></div><div className="shrink-0 rounded-2xl bg-muted/45 p-4 text-xs leading-5 sm:w-72"><p className="font-black">{profile?.full_name ?? "Customer"}</p><p className="mt-1 flex items-center gap-2 text-muted-foreground"><Mail className="size-3.5" />{inquiry.email}</p>{order && <div className="mt-3 border-t pt-3"><Link href={`/admin/orders/${order.id}`} className="font-black text-violet-600 hover:underline">{order.order_number}</Link><p className="mt-1 text-muted-foreground">{order.stars_quantity.toLocaleString()} Stars → @{order.recipient_username}</p></div>}<p className="mt-3 text-muted-foreground">Received {new Date(inquiry.created_at).toLocaleString()}</p></div></div><SupportInquiryActions inquiryId={inquiry.id} isIssue={Boolean(inquiry.issue_type)} initialStatus={inquiry.status} initialNote={inquiry.admin_note} /></article>;
          })}
          {(inquiries ?? []).length === 0 && <div className="rounded-[1.7rem] border border-dashed bg-background px-6 py-16 text-center"><Headphones className="mx-auto size-8 text-muted-foreground" /><p className="mt-4 font-black">Support queue is clear</p><p className="mt-1 text-sm text-muted-foreground">New customer inquiries will appear here.</p></div>}
        </section>
      </div>
    </main>
  );
}
