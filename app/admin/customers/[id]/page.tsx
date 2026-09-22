import { CopyId } from "@/components/copy-id";
import { RecordPagination } from "@/components/record-pagination";
import { recordPage } from "@/lib/record-page";
import { CustomerRecordTabs } from "@/components/customer-record-tabs";
import { TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowRight, BadgeCheck, CalendarDays, CircleDollarSign, Clock3, ContactRound, Gift, History, Mail, MapPin, ReceiptText, ShoppingBag, Star, UserRound } from "lucide-react";

import { MasterCustomerControls } from "@/components/admin/master-customer-controls";
import { OrderRealtimeRefresh } from "@/components/order-realtime-refresh";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { customerOrderStatusLabel, customerOrderStatusTone, formatCustomerDate, formatCustomerMoney } from "@/lib/customer-insights";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

type CustomerOrder = {
  id: string;
  order_number: string;
  recipient_username: string;
  recipient_display_name: string;
  stars_quantity: number;
  sale_price_usd: string | number;
  payment_asset: string;
  status: string;
  created_at: string;
  completed_at: string | null;
  promotion_code_snapshot: string | null;
  promotion_discount_usd: string | number;
};

type LoyaltyRedemption = {
  id: string;
  redemption_number: string;
  recipient_username: string;
  recipient_display_name: string;
  points_redeemed: string | number;
  stars_quantity: number;
  estimated_cost_usd: string | number;
  status: string;
  created_at: string;
  completed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
};

type LoyaltyPointEntry = {
  id: string;
  entry_type: string;
  source_order_id: string | null;
  redemption_id: string | null;
  adjustment_id: string | null;
  points_delta: string | number;
  resulting_balance: string | number;
  created_at: string;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const redemptionLabels: Record<string, string> = {
  READY_FOR_DELIVERY: "Ready for delivery",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

const pointEntryLabels: Record<string, string> = {
  PURCHASE_EARN: "Points earned from purchase",
  REDEMPTION_DEBIT: "Points redeemed",
  REDEMPTION_REFUND: "Redemption refund",
  ADMIN_ADJUSTMENT: "Master Admin correction",
};

function redemptionTone(status: string) {
  if (status === "COMPLETED") return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (status === "CANCELLED") return "border-border bg-muted text-muted-foreground";
  return "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300";
}

export default async function MasterCustomerDetailPage({ params, searchParams }: { params: Params; searchParams: Promise<{page?:string}> }) {
  const { id } = await params;
  const page = recordPage((await searchParams).page);
  const offset = (page-1)*25;
  if (!uuidPattern.test(id)) notFound();

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/customers/${id}`)}`);
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");
  const { data: staff } = await supabase
    .from("admin_staff")
    .select("staff_role,status")
    .eq("user_id", user.id)
    .maybeSingle();
  if (staff?.status !== "ACTIVE" || staff.staff_role !== "MASTER_ADMIN") redirect("/admin");

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id,full_name,email,telegram_username,role,created_at,updated_at")
    .eq("id", id)
    .eq("role", "customer")
    .maybeSingle();
  if (profileError) throw new Error("The customer profile could not be loaded.");
  if (!profile) notFound();

  const [ordersResult, loyaltyResult, redemptionsResult, pointsResult, controlResult, notesResult, auditResult, totalsResult, currentResult] = await Promise.all([
    supabase
      .from("orders")
      .select("id,order_number,recipient_username,recipient_display_name,stars_quantity,sale_price_usd,payment_asset,status,created_at,completed_at,promotion_code_snapshot,promotion_discount_usd")
      .eq("user_id", id)
      .order("created_at", { ascending: false })
      .order("id", {ascending:false}).range(offset,offset+24),
    supabase
      .from("loyalty_accounts")
      .select("points_balance,lifetime_points_earned,lifetime_points_redeemed,created_at,updated_at")
      .eq("user_id", id)
      .maybeSingle(),
    supabase
      .from("loyalty_redemptions")
      .select("id,redemption_number,recipient_username,recipient_display_name,points_redeemed,stars_quantity,estimated_cost_usd,status,created_at,completed_at,cancelled_at,cancellation_reason")
      .eq("user_id", id)
      .order("created_at", { ascending: false })
      .order("id", {ascending:false}).range(offset,offset+24),
    supabase
      .from("loyalty_point_entries")
      .select("id,entry_type,source_order_id,redemption_id,adjustment_id,points_delta,resulting_balance,created_at")
      .eq("user_id", id)
      .order("created_at", { ascending: false })
      .order("id", {ascending:false}).range(offset,offset+24),
    supabase
      .from("customer_account_controls")
      .select("account_status,orders_blocked,rewards_blocked,suspended_until,internal_reason,tags,changed_at,auth_deletion_status")
      .eq("customer_id", id)
      .maybeSingle(),
    supabase
      .from("customer_admin_notes")
      .select("id,author_id,note,created_at",{count:"exact"})
      .eq("customer_id", id)
      .order("created_at", { ascending: false })
      .order("id", {ascending:false}).range(offset,offset+24),
    supabase
      .from("admin_audit_events")
      .select("id,event_type,details,created_at",{count:"exact"})
      .eq("target_type", "CUSTOMER")
      .eq("target_id", id)
      .order("created_at", { ascending: false })
      .order("id", {ascending:false}).range(offset,offset+24),
    supabase.rpc("customer_activity_totals", {p_customer_id:id}),
    supabase.from("orders").select("id,order_number,recipient_username,stars_quantity,sale_price_usd,status,created_at").eq("user_id",id).not("status","in","(COMPLETED,CANCELLED,FAILED,PAYMENT_REJECTED,QUOTE_EXPIRED)").order("created_at",{ascending:false}).order("id",{ascending:false}).range(offset,offset+24),
  ]);
  if (totalsResult.error || currentResult.error || ordersResult.error || loyaltyResult.error || redemptionsResult.error || pointsResult.error || controlResult.error || notesResult.error || auditResult.error) {
    throw new Error("The customer activity record could not be loaded.");
  }

  const orders = (ordersResult.data ?? []) as CustomerOrder[];
  const loyalty = loyaltyResult.data;
  const redemptions = (redemptionsResult.data ?? []) as LoyaltyRedemption[];
  const pointEntries = (pointsResult.data ?? []) as LoyaltyPointEntry[];
  const totals = totalsResult.data as Record<string,number>;
  const currentOrders = (currentResult.data ?? []) as CustomerOrder[];
  const {completedStars,completedSpend,redeemedStars,uniqueRecipients,ordersLast24Hours,uniqueRecipientsThirtyDays,rejectedPayments,expiredOrders,failedAttempts} = totals;
  const pointsBalance = Number(loyalty?.points_balance ?? 0);
  const lifetimeEarned = Number(loyalty?.lifetime_points_earned ?? 0);
  const lifetimeRedeemed = Number(loyalty?.lifetime_points_redeemed ?? 0);
  const earnedUsage = lifetimeEarned > 0 ? Math.min((lifetimeRedeemed / lifetimeEarned) * 100, 100) : 0;
  const rawControl = controlResult.data ?? {
    account_status: "ACTIVE",
    auth_deletion_status: "NOT_REQUESTED",
    orders_blocked: false,
    rewards_blocked: false,
    suspended_until: null,
    internal_reason: null,
    tags: [],
    changed_at: profile.created_at,
  };
  const now = new Date().getTime();
  const effectiveStatus = rawControl.account_status === "TEMPORARILY_SUSPENDED"
    && rawControl.suspended_until
    && new Date(rawControl.suspended_until).getTime() <= now
    ? "ACTIVE"
    : rawControl.account_status;
  const unusualActivity = ordersLast24Hours >= 6 || uniqueRecipientsThirtyDays >= 5 || failedAttempts >= 5;
  const riskLevel = rejectedPayments >= 3 || failedAttempts >= 5 || ordersLast24Hours >= 6
    ? "HIGH"
    : rejectedPayments >= 1 || expiredOrders >= 2 || failedAttempts >= 3 || ordersLast24Hours >= 4 || uniqueRecipientsThirtyDays >= 4
      ? "REVIEW"
      : "CLEAR";

  const summaryCards = [
    ["Completed Stars bought", completedStars.toLocaleString(), `${totals.completedOrders.toLocaleString()} completed orders`, Star, "text-amber-300"],
    ["Orders placed", totals.orders.toLocaleString(), `${totals.activeOrders.toLocaleString()} current`, ShoppingBag, "text-cyan-300"],
    ["Completed spend", formatCustomerMoney(completedSpend), "Completed orders only", CircleDollarSign, "text-emerald-300"],
    ["Point redemptions", totals.completedRedemptions.toLocaleString(), `${totals.redemptions.toLocaleString()} total requests`, Gift, "text-violet-300"],
  ] as const;

  return <main className="min-h-screen bg-slate-100 dark:bg-[#060914]"><OrderRealtimeRefresh includeLoyalty /><div className="mx-auto max-w-[1450px] px-5 py-6 sm:px-8">
<section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1120] via-[#171734] to-[#0d3037] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Registered customer</p><h1 className="mt-3 text-3xl font-bold tracking-tight">{profile.full_name}</h1><p className="mt-3 break-all font-mono text-xs text-slate-400">Customer ID · {profile.id}</p><div className="mt-3"><CopyId value={profile.id} /></div></div>
            <Badge className={`w-fit rounded-full px-4 py-2 ${totals.activeOrders > 0 ? "border border-violet-400/20 bg-violet-400/10 text-violet-200" : "border border-emerald-400/20 bg-emerald-400/10 text-emerald-200"}`}>{totals.activeOrders > 0 ? <Clock3 className="size-3.5" /> : <BadgeCheck className="size-3.5" />}{totals.activeOrders > 0 ? `${totals.activeOrders} current order${totals.activeOrders === 1 ? "" : "s"}` : "No current order"}</Badge>
          </div>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {summaryCards.map(([label, value, detail, Icon, color]) => <article key={label} className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><div className="flex items-center justify-between"><p className="text-xs font-bold text-slate-400">{label}</p><Icon className={`size-4 ${color}`} /></div><p className="mt-5 text-3xl font-black">{value}</p><p className="mt-1 text-xs text-slate-400">{detail}</p></article>)}
          </div>
        </section>
<CustomerRecordTabs><TabsList className="h-auto max-w-full flex-wrap justify-start gap-1">{[["overview","Overview"],["orders","Orders"],["loyalty","Loyalty"],["controls","Controls"],["audit","Audit"]].map(([value,label])=><TabsTrigger key={value} value={value} className="min-h-10 px-4">{label}</TabsTrigger>)}</TabsList>
<TabsContent value="overview"><div className="grid gap-5 lg:grid-cols-[1fr_330px]"><section className="rounded-[1.6rem] border bg-background p-5 shadow-sm sm:p-7">
              <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-black uppercase tracking-[.16em] text-violet-600 dark:text-violet-300">Live activity</p><h2 className="mt-2 text-2xl font-black tracking-tight">Current orders</h2><p className="mt-1 text-sm text-muted-foreground">Orders that still require payment confirmation, review, or Star delivery.</p></div><Badge variant="outline" className="rounded-full">{totals.activeOrders}</Badge></div>
              {totals.activeOrders === 0 ? <div className="mt-6 rounded-2xl border border-dashed bg-muted/25 px-6 py-10 text-center"><BadgeCheck className="mx-auto size-7 text-emerald-500" /><p className="mt-3 font-black">No current order</p><p className="mt-1 text-sm text-muted-foreground">This customer has no open payment or delivery work.</p></div> : <div className="mt-6 grid gap-3">{currentOrders.map((order) => <Link key={order.id} href={`/admin/orders/${order.id}`} className="group grid gap-4 rounded-2xl border bg-card p-4 transition hover:border-violet-500/35 sm:grid-cols-[1.2fr_.8fr_.8fr_auto] sm:items-center"><div className="min-w-0"><p className="truncate font-black">{order.order_number}</p><p className="mt-1 truncate text-xs text-muted-foreground">@{order.recipient_username} · {formatCustomerDate(order.created_at, true)}</p></div><div><p className="font-black">{order.stars_quantity.toLocaleString()} Stars</p><p className="mt-1 text-xs text-muted-foreground">{formatCustomerMoney(order.sale_price_usd)}</p></div><Badge variant="outline" className={`w-fit rounded-full ${customerOrderStatusTone(order.status)}`}>{customerOrderStatusLabel(order.status)}</Badge><ArrowRight className="size-4 text-muted-foreground transition group-hover:translate-x-1" /></Link>)}</div>}
            </section><aside className="space-y-5"><section className="rounded-[1.6rem] border bg-background p-6 shadow-sm">
              <ContactRound className="size-5 text-violet-600 dark:text-violet-300" /><h2 className="mt-6 text-xl font-black">Account details</h2>
              <dl className="mt-5 space-y-5 text-sm">
                <div><dt className="flex items-center gap-2 text-xs font-bold text-muted-foreground"><Mail className="size-3.5" /> Email ID</dt><dd className="mt-1.5 break-all font-black">{profile.email}</dd></div>
                <div><dt className="flex items-center gap-2 text-xs font-bold text-muted-foreground"><UserRound className="size-3.5" /> Customer ID</dt><dd className="mt-1.5 break-all font-mono text-xs">{profile.id}</dd></div>
                <div><dt className="flex items-center gap-2 text-xs font-bold text-muted-foreground"><MapPin className="size-3.5" /> Telegram username</dt><dd className="mt-1.5 font-black">{profile.telegram_username ? `@${profile.telegram_username.replace(/^@/, "")}` : "Not added"}</dd></div>
                <div><dt className="flex items-center gap-2 text-xs font-bold text-muted-foreground"><CalendarDays className="size-3.5" /> Registered</dt><dd className="mt-1.5 font-black">{formatCustomerDate(profile.created_at, true)}</dd></div>
                <div><dt className="flex items-center gap-2 text-xs font-bold text-muted-foreground"><History className="size-3.5" /> Profile updated</dt><dd className="mt-1.5 font-black">{formatCustomerDate(profile.updated_at, true)}</dd></div>
                <div><dt className="flex items-center gap-2 text-xs font-bold text-muted-foreground"><ReceiptText className="size-3.5" /> Unique recipients</dt><dd className="mt-1.5 font-black">{uniqueRecipients.toLocaleString()}</dd></div>
              </dl>
            </section><section className="rounded-[1.6rem] border bg-background p-6 shadow-sm">
              <Gift className="size-5 text-cyan-700 dark:text-cyan-300" /><h2 className="mt-6 text-xl font-black">Loyalty account</h2>
              <div className="mt-5 rounded-2xl bg-slate-950 p-5 text-white"><p className="text-xs font-bold text-slate-400">Available points</p><p className="mt-2 text-3xl font-black">{pointsBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })}</p></div>
              <div className="mt-5"><div className="flex items-center justify-between text-xs"><span className="font-bold text-muted-foreground">Lifetime points used</span><span className="font-black">{earnedUsage.toFixed(0)}%</span></div><Progress value={earnedUsage} className="mt-2 h-2" /></div>
              <dl className="mt-5 grid grid-cols-2 gap-3 text-sm"><div className="rounded-xl bg-muted/45 p-3"><dt className="text-xs text-muted-foreground">Earned</dt><dd className="mt-1 font-black">{lifetimeEarned.toLocaleString(undefined, { maximumFractionDigits: 2 })}</dd></div><div className="rounded-xl bg-muted/45 p-3"><dt className="text-xs text-muted-foreground">Redeemed</dt><dd className="mt-1 font-black">{lifetimeRedeemed.toLocaleString(undefined, { maximumFractionDigits: 2 })}</dd></div><div className="rounded-xl bg-muted/45 p-3"><dt className="text-xs text-muted-foreground">Reward Stars</dt><dd className="mt-1 font-black">{redeemedStars.toLocaleString()}</dd></div><div className="rounded-xl bg-muted/45 p-3"><dt className="text-xs text-muted-foreground">Requests</dt><dd className="mt-1 font-black">{totals.redemptions.toLocaleString()}</dd></div></dl>
            </section></aside></div><RecordPagination page={page} total={totals.activeOrders} href={`/admin/customers/${id}?tab=overview`} /></TabsContent>
<TabsContent value="orders"><section className="rounded-[1.6rem] border bg-background p-5 shadow-sm sm:p-7">
              <div><p className="text-xs font-black uppercase tracking-[.16em] text-cyan-700 dark:text-cyan-300">Purchase history</p><h2 className="mt-2 text-2xl font-black tracking-tight">All Star orders</h2><p className="mt-1 text-sm text-muted-foreground">Every order attempt, including completed, active, cancelled, failed, and expired orders.</p></div>
              <div className="mt-6 overflow-x-auto rounded-2xl border">
                <Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Order</TableHead><TableHead>Recipient</TableHead><TableHead className="text-right">Stars</TableHead><TableHead className="text-right">Price</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader><TableBody>
                  {orders.map((order) => <TableRow key={order.id}><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatCustomerDate(order.created_at, true)}</TableCell><TableCell><p className="font-mono text-xs font-black">{order.order_number}</p>{order.promotion_code_snapshot && <p className="mt-1 text-xs text-violet-600 dark:text-violet-300">Promo · {order.promotion_code_snapshot}</p>}</TableCell><TableCell><p className="font-bold">{order.recipient_display_name}</p><p className="text-xs text-muted-foreground">@{order.recipient_username}</p></TableCell><TableCell className="text-right font-black">{order.stars_quantity.toLocaleString()}</TableCell><TableCell className="text-right"><p className="font-black">{formatCustomerMoney(order.sale_price_usd)}</p><p className="text-xs text-muted-foreground">{order.payment_asset}</p></TableCell><TableCell><Badge variant="outline" className={`rounded-full ${customerOrderStatusTone(order.status)}`}>{customerOrderStatusLabel(order.status)}</Badge></TableCell><TableCell className="text-right"><Button asChild size="sm" variant="ghost" className="rounded-full"><Link href={`/admin/orders/${order.id}`}>Open <ArrowRight /></Link></Button></TableCell></TableRow>)}
                  {orders.length === 0 && <TableRow><TableCell colSpan={7} className="h-28 text-center text-muted-foreground">This customer has not placed an order yet.</TableCell></TableRow>}
                </TableBody></Table>
              </div>
            </section><RecordPagination page={page} total={totals.orders} href={`/admin/customers/${id}?tab=orders`} /></TabsContent>
<TabsContent value="loyalty"><div className="space-y-5"><section className="rounded-[1.6rem] border bg-background p-5 shadow-sm sm:p-7">
              <div><p className="text-xs font-black uppercase tracking-[.16em] text-violet-600 dark:text-violet-300">Reward activity</p><h2 className="mt-2 text-2xl font-black tracking-tight">Point redemption history</h2><p className="mt-1 text-sm text-muted-foreground">Every redemption request, including its points, funded Stars, recipient, and final outcome.</p></div>
              <div className="mt-6 overflow-x-auto rounded-2xl border">
                <Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Redemption</TableHead><TableHead>Recipient</TableHead><TableHead className="text-right">Points</TableHead><TableHead className="text-right">Stars</TableHead><TableHead>Status</TableHead></TableRow></TableHeader><TableBody>
                  {redemptions.map((redemption) => <TableRow key={redemption.id}><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatCustomerDate(redemption.created_at, true)}</TableCell><TableCell><p className="font-mono text-xs font-black">{redemption.redemption_number}</p><p className="mt-1 text-xs text-muted-foreground">Cost {formatCustomerMoney(redemption.estimated_cost_usd)}</p></TableCell><TableCell><p className="font-bold">{redemption.recipient_display_name}</p><p className="text-xs text-muted-foreground">@{redemption.recipient_username}</p></TableCell><TableCell className="text-right font-black">{Number(redemption.points_redeemed).toLocaleString()}</TableCell><TableCell className="text-right font-black text-amber-700 dark:text-amber-300">{redemption.stars_quantity.toLocaleString()}</TableCell><TableCell><Badge variant="outline" className={`rounded-full ${redemptionTone(redemption.status)}`}>{redemptionLabels[redemption.status] ?? redemption.status}</Badge>{redemption.cancellation_reason && <p className="mt-1 max-w-56 whitespace-normal text-xs text-muted-foreground">{redemption.cancellation_reason}</p>}</TableCell></TableRow>)}
                  {redemptions.length === 0 && <TableRow><TableCell colSpan={6} className="h-28 text-center text-muted-foreground">This customer has never redeemed points.</TableCell></TableRow>}
                </TableBody></Table>
              </div>
            </section><section className="rounded-[1.6rem] border bg-background p-5 shadow-sm sm:p-7">
              <div><p className="text-xs font-black uppercase tracking-[.16em] text-cyan-700 dark:text-cyan-300">Audit trail</p><h2 className="mt-2 text-2xl font-black tracking-tight">Loyalty point ledger</h2><p className="mt-1 text-sm text-muted-foreground">An immutable history of points earned, redeemed, and refunded.</p></div>
              <div className="mt-6 overflow-x-auto rounded-2xl border">
                <Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Activity</TableHead><TableHead>Source</TableHead><TableHead className="text-right">Change</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader><TableBody>
                  {pointEntries.map((entry) => <TableRow key={entry.id}><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatCustomerDate(entry.created_at, true)}</TableCell><TableCell className="font-bold">{pointEntryLabels[entry.entry_type] ?? entry.entry_type.replaceAll("_", " ")}</TableCell><TableCell className="font-mono text-xs text-muted-foreground">{entry.source_order_id ? `Order · ${entry.source_order_id.slice(0, 8)}…` : entry.redemption_id ? `Redemption · ${entry.redemption_id.slice(0, 8)}…` : entry.adjustment_id ? `Correction · ${entry.adjustment_id.slice(0, 8)}…` : "System"}</TableCell><TableCell className={`text-right font-black ${Number(entry.points_delta) < 0 ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}>{Number(entry.points_delta) > 0 ? "+" : ""}{Number(entry.points_delta).toLocaleString(undefined, { maximumFractionDigits: 2 })}</TableCell><TableCell className="text-right font-black">{Number(entry.resulting_balance).toLocaleString(undefined, { maximumFractionDigits: 2 })}</TableCell></TableRow>)}
                  {pointEntries.length === 0 && <TableRow><TableCell colSpan={5} className="h-28 text-center text-muted-foreground">No loyalty point activity has been recorded.</TableCell></TableRow>}
                </TableBody></Table>
              </div>
            </section></div><RecordPagination page={page} total={Math.max(totals.redemptions,totals.pointEntries)} href={`/admin/customers/${id}?tab=loyalty`} /></TabsContent>
<TabsContent value="controls"><MasterCustomerControls section="controls"
            key={`${profile.id}-${page}`}
            customerId={profile.id}
            customerName={profile.full_name}
            customerEmail={profile.email}
            control={{
              accountStatus: rawControl.account_status as "ACTIVE" | "TEMPORARILY_SUSPENDED" | "PERMANENTLY_SUSPENDED" | "DELETED",
              effectiveStatus: effectiveStatus as "ACTIVE" | "TEMPORARILY_SUSPENDED" | "PERMANENTLY_SUSPENDED" | "DELETED",
              ordersBlocked: rawControl.orders_blocked,
              rewardsBlocked: rawControl.rewards_blocked,
              suspendedUntil: rawControl.suspended_until,
              internalReason: rawControl.internal_reason,
              tags: rawControl.tags ?? [],
              changedAt: rawControl.changed_at,
              authDeletionStatus: rawControl.auth_deletion_status ?? "NOT_REQUESTED",
            }}
            pointsBalance={pointsBalance}
            notes={(notesResult.data ?? []).map((note) => ({
              id: String(note.id),
              authorId: note.author_id,
              note: note.note,
              createdAt: note.created_at,
            }))}
            auditEvents={(auditResult.data ?? []).map((event) => ({
              id: String(event.id),
              eventType: event.event_type,
              details: event.details as Record<string, unknown>,
              createdAt: event.created_at,
            }))}
            risk={{
              level: riskLevel,
              rejectedPayments,
              expiredOrders,
              failedAttempts,
              ordersLast24Hours,
              uniqueRecipients30Days: uniqueRecipientsThirtyDays,
              unusualActivity,
            }}
          /><RecordPagination page={page} total={notesResult.count ?? (notesResult.data?.length === 25 ? page*25+1 : offset+(notesResult.data?.length??0))} href={`/admin/customers/${id}?tab=controls`} /></TabsContent>
<TabsContent value="audit"><MasterCustomerControls section="audit"
            key={`${profile.id}-${page}`}
            customerId={profile.id}
            customerName={profile.full_name}
            customerEmail={profile.email}
            control={{
              accountStatus: rawControl.account_status as "ACTIVE" | "TEMPORARILY_SUSPENDED" | "PERMANENTLY_SUSPENDED" | "DELETED",
              effectiveStatus: effectiveStatus as "ACTIVE" | "TEMPORARILY_SUSPENDED" | "PERMANENTLY_SUSPENDED" | "DELETED",
              ordersBlocked: rawControl.orders_blocked,
              rewardsBlocked: rawControl.rewards_blocked,
              suspendedUntil: rawControl.suspended_until,
              internalReason: rawControl.internal_reason,
              tags: rawControl.tags ?? [],
              changedAt: rawControl.changed_at,
              authDeletionStatus: rawControl.auth_deletion_status ?? "NOT_REQUESTED",
            }}
            pointsBalance={pointsBalance}
            notes={(notesResult.data ?? []).map((note) => ({
              id: String(note.id),
              authorId: note.author_id,
              note: note.note,
              createdAt: note.created_at,
            }))}
            auditEvents={(auditResult.data ?? []).map((event) => ({
              id: String(event.id),
              eventType: event.event_type,
              details: event.details as Record<string, unknown>,
              createdAt: event.created_at,
            }))}
            risk={{
              level: riskLevel,
              rejectedPayments,
              expiredOrders,
              failedAttempts,
              ordersLast24Hours,
              uniqueRecipients30Days: uniqueRecipientsThirtyDays,
              unusualActivity,
            }}
          /><RecordPagination page={page} total={auditResult.count ?? (auditResult.data?.length === 25 ? page*25+1 : offset+(auditResult.data?.length??0))} href={`/admin/customers/${id}?tab=audit`} /></TabsContent>
</CustomerRecordTabs></div></main>;
}
