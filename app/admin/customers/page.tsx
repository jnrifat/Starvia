import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, CircleDollarSign, Clock3, Gift, Inbox, Search, ShieldCheck, ShoppingBag, UsersRound } from "lucide-react";


import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { customerOrderStatusLabel, customerOrderStatusTone, formatCustomerDate, formatCustomerMoney } from "@/lib/customer-insights";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  q?: string;
  filter?: string;
  after_at?: string;
  after_id?: string;
}>;

type CustomerFilter = "ALL" | "ACTIVE" | "PURCHASED" | "REDEEMED" | "NO_ORDERS" | "ACCOUNT_ACTIVE" | "SUSPENDED" | "LIMITED" | "DELETED";

type CustomerMetrics = {
  registered_customers: string | number;
  customers_with_orders: string | number;
  customers_with_active_orders: string | number;
  completed_orders: string | number;
  completed_stars: string | number;
  completed_revenue_usd: string | number;
  redemption_requests: string | number;
  completed_redemptions: string | number;
};

type CustomerDirectoryRow = {
  customer_id: string;
  full_name: string;
  email: string;
  telegram_username: string | null;
  registered_at: string;
  total_orders: string | number;
  active_orders: string | number;
  completed_orders: string | number;
  completed_stars: string | number;
  completed_spend_usd: string | number;
  redemption_requests: string | number;
  completed_redemptions: string | number;
  completed_redeemed_stars: string | number;
  points_balance: string | number;
  lifetime_points_earned: string | number;
  lifetime_points_redeemed: string | number;
  latest_order_id: string | null;
  latest_order_number: string | null;
  latest_order_status: string | null;
  latest_order_at: string | null;
  has_more: boolean;
  account_status?: "ACTIVE" | "TEMPORARILY_SUSPENDED" | "PERMANENTLY_SUSPENDED" | "DELETED";
  orders_blocked?: boolean;
  rewards_blocked?: boolean;
  suspended_until?: string | null;
  tags?: string[];
};

const filterOptions: Array<{ value: CustomerFilter; label: string }> = [
  { value: "ALL", label: "All customers" },
  { value: "ACCOUNT_ACTIVE", label: "Active accounts" },
  { value: "SUSPENDED", label: "Suspended accounts" },
  { value: "LIMITED", label: "Restricted accounts" },
  { value: "DELETED", label: "Deleted accounts" },
  { value: "ACTIVE", label: "Current order" },
  { value: "PURCHASED", label: "Purchased Stars" },
  { value: "REDEEMED", label: "Redeemed points" },
  { value: "NO_ORDERS", label: "No orders yet" },
];

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function selectedFilter(value: string | undefined): CustomerFilter {
  const normalized = value?.toUpperCase();
  return filterOptions.some((option) => option.value === normalized) ? normalized as CustomerFilter : "ALL";
}

function directoryHref(query: string, filter: CustomerFilter, cursor?: { at: string; id: string }) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (filter !== "ALL") params.set("filter", filter);
  if (cursor) {
    params.set("after_at", cursor.at);
    params.set("after_id", cursor.id);
  }
  const serialized = params.toString();
  return serialized ? `/admin/customers?${serialized}` : "/admin/customers";
}

function customerAccess(customer: CustomerDirectoryRow, referenceTime: number) {
  const temporaryActive = customer.account_status === "TEMPORARILY_SUSPENDED"
    && customer.suspended_until
    && new Date(customer.suspended_until).getTime() > referenceTime;
  if (customer.account_status === "DELETED") return { label: "Deleted", tone: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300" };
  if (customer.account_status === "PERMANENTLY_SUSPENDED") return { label: "Permanent suspension", tone: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300" };
  if (temporaryActive) return { label: "Temporarily suspended", tone: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
  if (customer.orders_blocked || customer.rewards_blocked) return { label: "Limited access", tone: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
  return { label: "Active", tone: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" };
}

export default async function MasterCustomersPage({ searchParams }: { searchParams: SearchParams }) {
  const supplied = await searchParams;
  const query = supplied.q?.trim().slice(0, 100) ?? "";
  const filter = selectedFilter(supplied.filter);
  const cursorIsValid = Boolean(
    supplied.after_at
    && !Number.isNaN(Date.parse(supplied.after_at))
    && supplied.after_id
    && uuidPattern.test(supplied.after_id),
  );
  const cursorAt = cursorIsValid ? supplied.after_at! : null;
  const cursorId = cursorIsValid ? supplied.after_id! : null;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(directoryHref(query, filter))}`);
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");
  const { data: staff } = await supabase
    .from("admin_staff")
    .select("staff_role,status")
    .eq("user_id", user.id)
    .maybeSingle();
  if (staff?.status !== "ACTIVE" || staff.staff_role !== "MASTER_ADMIN") redirect("/admin");

  const [{ data: metricsData, error: metricsError }, { data: directoryData, error: directoryError }] = await Promise.all([
    supabase.rpc("master_admin_customer_metrics"),
    supabase.rpc("master_admin_customer_directory", {
      p_search: query || null,
      p_filter: filter,
      p_cursor_registered_at: cursorAt,
      p_cursor_customer_id: cursorId,
      p_page_size: 25,
    }),
  ]);
  if (metricsError || directoryError) throw new Error("Customer activity could not be loaded.");

  const metrics = ((metricsData ?? [])[0] ?? {
    registered_customers: 0,
    customers_with_orders: 0,
    customers_with_active_orders: 0,
    completed_orders: 0,
    completed_stars: 0,
    completed_revenue_usd: 0,
    redemption_requests: 0,
    completed_redemptions: 0,
  }) as CustomerMetrics;
  const directoryRows = (directoryData ?? []) as CustomerDirectoryRow[];
  const customerIds = directoryRows.map((customer) => customer.customer_id);
  const controlsResult = customerIds.length > 0
    ? await supabase.from("customer_account_controls")
        .select("customer_id,account_status,orders_blocked,rewards_blocked,suspended_until,tags")
        .in("customer_id", customerIds)
    : { data: [], error: null };
  if (controlsResult.error) throw new Error("Customer access controls could not be loaded.");
  const controlsByCustomer = new Map((controlsResult.data ?? []).map((control) => [control.customer_id, control]));
  const customers = directoryRows.map((customer) => ({
    ...customer,
    ...(controlsByCustomer.get(customer.customer_id) ?? {}),
  }));
  const lastCustomer = customers.at(-1);
  const hasMore = Boolean(lastCustomer?.has_more);
  const hasScopedView = Boolean(query || filter !== "ALL" || cursorIsValid);
  const referenceTime = new Date().getTime();

  const summaryCards = [
    ["Registered customers", Number(metrics.registered_customers).toLocaleString(), `${Number(metrics.customers_with_orders).toLocaleString()} have placed an order`, UsersRound, "text-cyan-300"],
    ["Customers with current orders", Number(metrics.customers_with_active_orders).toLocaleString(), "Payment or delivery still in progress", Clock3, "text-violet-300"],
    ["Completed Stars purchased", Number(metrics.completed_stars).toLocaleString(), `${Number(metrics.completed_orders).toLocaleString()} completed orders`, ShoppingBag, "text-amber-300"],
    ["Point redemptions", Number(metrics.completed_redemptions).toLocaleString(), `${Number(metrics.redemption_requests).toLocaleString()} total requests`, Gift, "text-emerald-300"],
  ] as const;

  return (
    <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">

      <div className="mx-auto max-w-[1500px] px-5 py-7 sm:px-8 lg:py-10">
        <section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1120] via-[#171734] to-[#0d3037] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Registered customer overview</p><h1 className="mt-3 text-3xl font-bold tracking-tight">Customer directory</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">Find every registered customer and review their identity, completed Star purchases, total and current orders, loyalty balance, and point-redemption history.</p></div>
            <Badge className="w-fit rounded-full border border-violet-400/20 bg-violet-400/10 px-4 py-2 text-violet-200"><ShieldCheck className="size-3.5" /> Master Admin only</Badge>
          </div>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {summaryCards.map(([label, value, detail, Icon, color]) => <article key={label} className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><div className="flex items-center justify-between"><p className="text-xs font-bold text-slate-400">{label}</p><Icon className={`size-4 ${color}`} /></div><p className="mt-5 text-3xl font-black">{value}</p><p className="mt-1 text-xs text-slate-400">{detail}</p></article>)}
          </div>
        </section>

        <section className="mt-6 rounded-[1.6rem] border bg-background p-5 shadow-sm sm:p-7">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
            <div><p className="text-xs font-black uppercase tracking-[.16em] text-violet-600 dark:text-violet-300">Customer records</p><h2 className="mt-2 text-2xl font-black tracking-tight">Search and review</h2><p className="mt-1 text-sm text-muted-foreground">Search by customer name, email, ID, Telegram username, or latest order number.</p></div>
            <form method="get" className="grid w-full gap-2 sm:grid-cols-[minmax(0,1fr)_190px_auto] xl:max-w-3xl">
              <label className="relative">
                <span className="sr-only">Search customers</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input name="q" defaultValue={query} placeholder="Name, email, customer ID…" className="h-11 rounded-xl pl-9" />
              </label>
              <label>
                <span className="sr-only">Customer filter</span>
                <select name="filter" defaultValue={filter} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm font-bold outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
                  {filterOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <Button type="submit" className="h-11 rounded-xl px-5">Apply</Button>
            </form>
          </div>

          <div className="mt-5 flex gap-2 overflow-x-auto pb-1">
            {filterOptions.map((option) => <Button key={option.value} asChild size="sm" variant={filter === option.value ? "default" : "outline"} className="shrink-0 rounded-full"><Link href={directoryHref(query, option.value)}>{option.label}</Link></Button>)}
            {hasScopedView && <Button asChild size="sm" variant="ghost" className="shrink-0 rounded-full"><Link href="/admin/customers">Clear all</Link></Button>}
          </div>

          {customers.length === 0 ? (
            <div className="mt-7 rounded-2xl border border-dashed bg-muted/25 px-6 py-14 text-center"><Inbox className="mx-auto size-8 text-muted-foreground" /><p className="mt-4 font-black">No customers match this view</p><p className="mt-1 text-sm text-muted-foreground">Try a different search or customer filter.</p>{hasScopedView && <Button asChild variant="outline" className="mt-5 rounded-full"><Link href="/admin/customers">Show all customers</Link></Button>}</div>
          ) : (
            <>
              <div className="mt-7 grid gap-3 lg:hidden">
                {customers.map((customer) => {
                  const activeOrders = Number(customer.active_orders);
                  const access = customerAccess(customer, referenceTime);
                  return <article key={customer.customer_id} className="rounded-2xl border bg-card p-5">
                    <div className="flex items-start justify-between gap-4"><div className="min-w-0"><p className="truncate font-black">{customer.full_name}</p><p className="mt-1 truncate text-xs text-muted-foreground">{customer.email}</p><div className="mt-2 flex flex-wrap gap-1.5"><Badge variant="outline" className={`rounded-full ${access.tone}`}>{access.label}</Badge>{(customer.tags ?? []).slice(0, 2).map((tag) => <Badge key={tag} variant="secondary" className="rounded-full">{tag}</Badge>)}</div><p className="mt-2 font-mono text-xs text-muted-foreground">{customer.customer_id}</p></div><Badge variant="outline" className={`shrink-0 rounded-full ${activeOrders > 0 ? "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300" : ""}`}>{activeOrders > 0 ? `${activeOrders} current` : "No current order"}</Badge></div>
                    <div className="mt-5 grid grid-cols-2 gap-3 text-sm"><div className="rounded-xl bg-muted/45 p-3"><p className="text-xs text-muted-foreground">Orders</p><p className="mt-1 font-black">{Number(customer.total_orders).toLocaleString()} total · {Number(customer.completed_orders).toLocaleString()} done</p></div><div className="rounded-xl bg-muted/45 p-3"><p className="text-xs text-muted-foreground">Stars purchased</p><p className="mt-1 font-black">{Number(customer.completed_stars).toLocaleString()}</p></div><div className="rounded-xl bg-muted/45 p-3"><p className="text-xs text-muted-foreground">Redemptions</p><p className="mt-1 font-black">{Number(customer.completed_redemptions).toLocaleString()} completed</p></div><div className="rounded-xl bg-muted/45 p-3"><p className="text-xs text-muted-foreground">Points balance</p><p className="mt-1 font-black">{Number(customer.points_balance).toLocaleString(undefined, { maximumFractionDigits: 2 })}</p></div></div>
                    <div className="mt-4 flex items-center justify-between gap-3 border-t pt-4"><p className="text-xs text-muted-foreground">Joined {formatCustomerDate(customer.registered_at)}</p><Button asChild size="sm" variant="outline" className="rounded-full"><Link href={`/admin/customers/${customer.customer_id}`}>Full record <ArrowRight /></Link></Button></div>
                  </article>;
                })}
              </div>

              <div className="mt-7 hidden overflow-x-auto rounded-2xl border lg:block">
                <Table>
                  <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead>Customer ID</TableHead><TableHead className="text-right">Orders</TableHead><TableHead className="text-right">Stars bought</TableHead><TableHead>Current activity</TableHead><TableHead className="text-right">Redemptions</TableHead><TableHead className="text-right">Points</TableHead><TableHead /></TableRow></TableHeader>
                  <TableBody>{customers.map((customer) => {
                    const activeOrders = Number(customer.active_orders);
                    const access = customerAccess(customer, referenceTime);
                    return <TableRow key={customer.customer_id}>
                      <TableCell className="min-w-56"><p className="font-black">{customer.full_name}</p><p className="mt-0.5 max-w-60 truncate text-xs text-muted-foreground">{customer.email}</p><div className="mt-1.5 flex max-w-64 flex-wrap gap-1"><Badge variant="outline" className={`rounded-full ${access.tone}`}>{access.label}</Badge>{(customer.tags ?? []).slice(0, 2).map((tag) => <Badge key={tag} variant="secondary" className="rounded-full">{tag}</Badge>)}</div><p className="mt-1 text-xs text-muted-foreground">Joined {formatCustomerDate(customer.registered_at)}</p></TableCell>
                      <TableCell><p className="font-mono text-xs">{customer.customer_id.slice(0, 8)}…{customer.customer_id.slice(-6)}</p>{customer.telegram_username && <p className="mt-1 text-xs text-muted-foreground">@{customer.telegram_username.replace(/^@/, "")}</p>}</TableCell>
                      <TableCell className="text-right"><p className="font-black">{Number(customer.total_orders).toLocaleString()}</p><p className="text-xs text-muted-foreground">{Number(customer.completed_orders).toLocaleString()} completed</p></TableCell>
                      <TableCell className="text-right"><p className="font-black text-amber-700 dark:text-amber-300">{Number(customer.completed_stars).toLocaleString()}</p><p className="text-xs text-muted-foreground">{formatCustomerMoney(customer.completed_spend_usd)} spent</p></TableCell>
                      <TableCell className="min-w-48">{customer.latest_order_status ? <><Badge variant="outline" className={`rounded-full ${customerOrderStatusTone(customer.latest_order_status)}`}>{activeOrders > 1 ? `${activeOrders} current · ` : ""}{customerOrderStatusLabel(customer.latest_order_status)}</Badge><p className="mt-1.5 text-xs text-muted-foreground">{customer.latest_order_number} · {formatCustomerDate(customer.latest_order_at)}</p></> : <span className="text-sm text-muted-foreground">No order yet</span>}</TableCell>
                      <TableCell className="text-right"><p className="font-black">{Number(customer.completed_redemptions).toLocaleString()}</p><p className="text-xs text-muted-foreground">{Number(customer.redemption_requests).toLocaleString()} requests</p></TableCell>
                      <TableCell className="text-right"><p className="font-black text-cyan-700 dark:text-cyan-300">{Number(customer.points_balance).toLocaleString(undefined, { maximumFractionDigits: 2 })}</p><p className="text-xs text-muted-foreground">available</p></TableCell>
                      <TableCell className="text-right"><Button asChild size="sm" variant="outline" className="rounded-full"><Link href={`/admin/customers/${customer.customer_id}`}>View <ArrowRight /></Link></Button></TableCell>
                    </TableRow>;
                  })}</TableBody>
                </Table>
              </div>

              <div className="mt-5 flex flex-col gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">Showing up to 25 customers, newest registrations first.</p>
                <div className="flex gap-2">{cursorIsValid && <Button asChild variant="outline" className="rounded-full"><Link href={directoryHref(query, filter)}>First page</Link></Button>}{hasMore && lastCustomer && <Button asChild className="rounded-full"><Link href={directoryHref(query, filter, { at: lastCustomer.registered_at, id: lastCustomer.customer_id })}>Next customers <ArrowRight /></Link></Button>}</div>
              </div>
            </>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-cyan-500/20 bg-cyan-500/7 p-5 text-sm leading-6"><div className="flex items-start gap-3"><CircleDollarSign className="mt-0.5 size-5 shrink-0 text-cyan-700 dark:text-cyan-300" /><div><p className="font-black">Completed purchases only</p><p className="mt-1 text-muted-foreground">Stars bought and customer spend count only completed orders. Total orders includes cancelled, expired, failed, and active attempts so the Master Admin sees the complete customer history.</p></div></div></section>
      </div>
    </main>
  );
}
