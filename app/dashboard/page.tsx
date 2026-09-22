import { RecordPagination } from "@/components/record-pagination";
import { recordPage } from "@/lib/record-page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, CircleCheck, Clock3, Gift, Headphones, ShoppingBag, Sparkles, Star } from "lucide-react";
import { CustomerOrderHistory } from "@/components/customer-order-history";
import { CustomerShell } from "@/components/customer-shell";
import { OrderRealtimeRefresh } from "@/components/order-realtime-refresh";
import { Button } from "@/components/ui/button";
import { customerAccountIsSuspended, loadCustomerAccess } from "@/lib/customer-access";
import { getInvoiceAvailability } from "@/lib/invoice";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";



export default async function DashboardPage({searchParams}:{searchParams:Promise<{page?:string}>}) {
  const page=recordPage((await searchParams).page);
  const offset=(page-1)*25;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (user.app_metadata?.role === "admin") redirect("/admin");
  const access = await loadCustomerAccess(supabase);
  if (customerAccountIsSuspended(access)) redirect("/account-restricted");

  const results = await Promise.all([
    supabase.from("profiles").select("full_name").eq("id", user.id).single(),
    supabase.from("orders").select("id,order_number,recipient_username,stars_quantity,sale_price_usd,payment_asset,status,created_at").order("created_at", { ascending: false }).order("id",{ascending:false}).range(offset,offset+24),
    Promise.resolve({data:[],error:null}),
    supabase.from("loyalty_accounts").select("points_balance").eq("user_id", user.id).maybeSingle(),
    supabase.from("support_inquiries").select("id", { count: "exact", head: true }).in("status", ["OPEN", "IN_PROGRESS"]),
    supabase.rpc("customer_activity_totals",{p_customer_id:user.id}),
    supabase.from("orders").select("id,order_number,stars_quantity").eq("user_id",user.id).not("status","in","(COMPLETED,CANCELLED,FAILED,PAYMENT_REJECTED,QUOTE_EXPIRED)").order("created_at",{ascending:false}).limit(1),
  ]);
  if(results.some(result=>result.error)) throw new Error("Your account records could not load.");
  const [{data:profile},{data:orders},,{data:loyalty},{count:openSupportCount},{data:totalsData},{data:currentOrders}] = results;
  const totals=totalsData as Record<string,number>;

  const displayName = profile?.full_name ?? user.email?.split("@")[0] ?? "Customer";
  const now = new Date();
  const invoiceResult = orders?.length ? await supabase.from("order_invoices").select("order_id,invoice_number,issued_at,customer_download_expires_at").in("order_id",orders.map(order=>order.id)) : {data:[],error:null};
  if(invoiceResult.error) throw new Error("Invoice records could not load.");
  const invoiceByOrder = new Map((invoiceResult.data ?? []).map((invoice) => [
    invoice.order_id,
    {
      ...invoice,
      ...getInvoiceAvailability(invoice.customer_download_expires_at, now),
    },
  ]));
  const allOrders = (orders ?? []).map((order) => ({
    ...order,
    invoice: invoiceByOrder.get(order.id) ?? null,
  }));
  const totalStars = totals.completedStars;
  const loyaltyPoints = Number(loyalty?.points_balance ?? 0);
  const mostRecentActive = currentOrders?.[0];

  return (
    <CustomerShell>
      <OrderRealtimeRefresh includeLoyalty />
      <div className="mx-auto max-w-7xl px-5 py-9 sm:px-8 sm:py-14">
        <section className="relative overflow-hidden rounded-[2rem] bg-ink p-7 text-white sm:p-10">
          <div className="brand-orbit absolute -right-20 -top-24 size-72 opacity-70" />
          <div className="relative flex flex-col justify-between gap-8 lg:flex-row lg:items-end">
            <div>
              <p className="text-xs font-black uppercase tracking-[.2em] text-violet-300">Your Starvia account</p>
              <h1 className="mt-4 text-4xl font-black tracking-[-.055em] sm:text-5xl">Welcome back, {displayName}.</h1>
              <p className="mt-4 max-w-xl text-sm leading-6 text-white/60">Every quote, payment confirmation, and Stars delivery stays in one private timeline.</p>
            </div>
            <Button asChild size="lg" className="h-12 w-fit rounded-full bg-white px-6 text-slate-950 hover:bg-white/90"><Link href="/buy"><ShoppingBag />Buy Stars</Link></Button>
          </div>
          <div className="relative mt-9 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Active orders", totals.activeOrders.toLocaleString(), Clock3],
              ["Completed", totals.completedOrders.toLocaleString(), CircleCheck],
              ["Stars received", totalStars.toLocaleString(), Star],
              ["Loyalty points", loyaltyPoints.toLocaleString(undefined, { maximumFractionDigits: 2 }), Gift],
            ].map(([label, value, Icon]) => {
              const SummaryIcon = Icon as typeof Clock3;
              return <div key={String(label)} className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><div className="flex items-center justify-between"><p className="text-xs font-bold text-white/50">{String(label)}</p><SummaryIcon className="size-4 text-violet-300" /></div><p className="mt-5 text-3xl font-black">{String(value)}</p></div>;
            })}
          </div>
        </section>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_290px]">
          <section className="premium-card min-w-0 p-5 sm:p-7">
            <div><p className="eyebrow">Order history</p><h2 className="mt-2 text-2xl font-black tracking-[-.035em]">All your Star orders</h2><p className="mt-2 text-sm text-muted-foreground">Review active, completed, and previous orders in one place.</p></div>
            <div className="mt-7"><CustomerOrderHistory orders={allOrders} /><RecordPagination page={page} total={totals.orders} href="/dashboard" /></div>
          </section>

          <aside className="space-y-5">
            {mostRecentActive && <Link href={`/orders/${mostRecentActive.id}`} className="group block rounded-[1.6rem] border border-violet-500/20 bg-violet-500/7 p-6 transition hover:border-violet-500/40"><Sparkles className="size-5 text-violet-500" /><p className="mt-8 text-sm font-black">Continue active order</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{mostRecentActive.order_number} · {mostRecentActive.stars_quantity.toLocaleString()} Stars</p><span className="mt-5 inline-flex items-center gap-2 text-sm font-black text-violet-700 dark:text-violet-300">View order <ArrowRight className="size-4 transition group-hover:translate-x-1" /></span></Link>}
            <Link href="/loyalty" className="group block rounded-[1.6rem] border border-cyan-500/20 bg-cyan-500/7 p-6 transition hover:border-cyan-500/40"><Gift className="size-5 text-cyan-600" /><p className="mt-8 text-sm font-black">Loyalty rewards</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{loyaltyPoints.toLocaleString(undefined, { maximumFractionDigits: 2 })} points available · 100 points earns 50 Stars</p><span className="mt-5 inline-flex items-center gap-2 text-sm font-black text-cyan-700 dark:text-cyan-300">View rewards <ArrowRight className="size-4 transition group-hover:translate-x-1" /></span></Link>
            <section className="premium-card p-6">
              <Headphones className="size-5 text-violet-500" />
              <h2 className="mt-8 font-black">Need a hand?</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">Send an inquiry with your email and link it to an order.</p>
              <Button asChild variant="outline" className="mt-5 w-full rounded-full"><Link href="/support">Open support{(openSupportCount ?? 0) > 0 ? ` · ${openSupportCount} active` : ""}</Link></Button>
            </section>
          </aside>
        </div>
      </div>
    </CustomerShell>
  );
}
