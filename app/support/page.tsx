import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Headphones, Mail, MessageSquareText } from "lucide-react";
import { CustomerShell } from "@/components/customer-shell";
import { SupportInquiryForm } from "@/components/support-inquiry-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { loadCustomerAccess } from "@/lib/customer-access";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const statusLabels: Record<string, string> = {
  OPEN: "Received",
  IN_PROGRESS: "In review",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
};

export default async function SupportPage({ searchParams }: { searchParams: SearchParams }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/support");
  if (user.app_metadata?.role === "admin") redirect("/admin/support");
  const access = await loadCustomerAccess(supabase);
  if (access.effectiveStatus === "PERMANENTLY_SUSPENDED" || access.effectiveStatus === "DELETED") {
    redirect("/account-restricted");
  }

  const [{ data: profile }, { data: orders }, { data: inquiries }] = await Promise.all([
    supabase.from("profiles").select("email").eq("id", user.id).single(),
    supabase.from("orders").select("id,order_number").order("created_at", { ascending: false }),
    supabase.from("support_inquiries").select("id,order_id,email,category,issue_type,subject,message,status,admin_note,created_at,updated_at").order("created_at", { ascending: false }),
  ]);
  const params = await searchParams;
  const requestedOrder = typeof params.order === "string" ? params.order : undefined;
  const initialOrderId = (orders ?? []).some((order) => order.id === requestedOrder) ? requestedOrder : undefined;

  return (
    <CustomerShell>
      <div className="mx-auto max-w-7xl px-5 py-9 sm:px-8 sm:py-14">
        <Button asChild variant="ghost" className="-ml-3 mb-5 rounded-full text-muted-foreground"><Link href="/dashboard"><ArrowLeft />Dashboard</Link></Button>
        <div className="grid gap-8 lg:grid-cols-[.72fr_1.28fr] lg:items-end">
          <div>
            <p className="eyebrow">Customer care</p>
            <h1 className="mt-3 text-4xl font-black tracking-[-.05em] sm:text-5xl">Clear help, tied to your order.</h1>
          </div>
          <p className="max-w-2xl text-base leading-7 text-muted-foreground">Send one focused inquiry and include the related order when possible. Your email and inquiry status stay visible in this private account.</p>
        </div>

        <div className="mt-10 grid gap-6 lg:grid-cols-[1.12fr_.88fr]">
          <SupportInquiryForm userId={user.id} defaultEmail={profile?.email ?? user.email ?? ""} orders={orders ?? []} key={`${initialOrderId}-${params.issue}`} initialOrderId={initialOrderId} reportProblem={params.issue === "1"} />
          <aside className="space-y-6">
            <section className="rounded-[1.7rem] bg-ink p-6 text-white sm:p-8">
              <Headphones className="size-6 text-violet-300" />
              <h2 className="mt-8 text-2xl font-black tracking-tight">Useful details get faster answers.</h2>
              <div className="mt-6 space-y-4 text-sm leading-6 text-white/65">
                <p className="flex gap-3"><MessageSquareText className="mt-1 size-4 shrink-0 text-violet-300" />Add the order number and describe the exact screen or status you see.</p>
                <p className="flex gap-3"><Mail className="mt-1 size-4 shrink-0 text-violet-300" />Use an email you can access so the team can reply if more detail is needed.</p>
              </div>
            </section>

            <section className="premium-card p-5 sm:p-7">
              <div className="flex items-end justify-between gap-4"><div><p className="font-black">Your inquiries</p><p className="mt-1 text-xs text-muted-foreground">Newest first</p></div><Badge variant="outline" className="rounded-full">{(inquiries ?? []).length}</Badge></div>
              <div className="mt-5 space-y-3">
                {(inquiries ?? []).map((inquiry) => {
                  const order = (orders ?? []).find((candidate) => candidate.id === inquiry.order_id);
                  return <article id={`issue-${inquiry.id}`} key={inquiry.id} className="rounded-2xl border bg-background p-4"><div className="flex items-start justify-between gap-4"><div className="min-w-0"><p className="truncate text-sm font-black">{inquiry.subject}</p><p className="mt-1 text-xs text-muted-foreground">{order?.order_number ?? inquiry.category} · {new Date(inquiry.created_at).toLocaleDateString()}</p></div><span className="shrink-0 rounded-full bg-violet-500/8 px-2.5 py-1 text-[11px] font-black text-violet-700 dark:text-violet-300">{statusLabels[inquiry.status] ?? inquiry.status}</span></div>{inquiry.order_id && <Link className="mt-3 block text-sm font-semibold text-violet-600 dark:text-violet-300" href={`/orders/${inquiry.order_id}#conversation`}>Open order conversation</Link>}{inquiry.admin_note && <p className="mt-3 border-t pt-3 text-xs leading-5 text-muted-foreground"><b className="text-foreground">Team note:</b> {inquiry.admin_note}</p>}</article>;
                })}
                {(inquiries ?? []).length === 0 && <div className="rounded-2xl border border-dashed px-5 py-9 text-center text-sm text-muted-foreground">No inquiries yet.</div>}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </CustomerShell>
  );
}
