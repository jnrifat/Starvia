import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity, CalendarClock, PackageCheck, Radio, ShieldCheck, Timer, UsersRound } from "lucide-react";
import { MasterAdminTeamActions } from "@/components/admin/master-admin-team-actions";


import { Badge } from "@/components/ui/badge";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { deliveryPerformanceByAdmin, emptyDeliveryPerformance, formatDeliveryMinutes } from "@/lib/delivery-performance";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AdminTeamPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin/team");
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");

  const { data: currentStaff } = await supabase.from("admin_staff").select("staff_role,status").eq("user_id", user.id).maybeSingle();
  if (currentStaff?.staff_role !== "MASTER_ADMIN" || currentStaff.status !== "ACTIVE") redirect("/admin");

  const now = new Date();
  const lookback = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const dhakaOffset = 6 * 60 * 60 * 1_000;
  const dhakaMonth = new Date(now.getTime() + dhakaOffset);
  dhakaMonth.setUTCDate(1);
  dhakaMonth.setUTCHours(0, 0, 0, 0);
  const monthStart = new Date(dhakaMonth.getTime() - dhakaOffset).toISOString();
  const [{ data: staffRows }, { data: profileRows }, { data: presenceRows }, { data: shiftRows }, { data: claimRows }, { data: auditRows }, { data: availabilityRows }, { data: performanceRows }] = await Promise.all([
    supabase.from("admin_staff").select("user_id,display_name,staff_role,status,timezone,created_at").order("created_at"),
    supabase.from("profiles").select("id,email"),
    supabase.from("admin_presence").select("admin_id,duty_status,last_seen_at,duty_started_at"),
    supabase.from("admin_shifts").select("id,admin_id,starts_at,ends_at,status,note").gte("ends_at", lookback).order("starts_at"),
    supabase.from("admin_order_claims").select("id,order_id,admin_id,expires_at").is("released_at", null).gt("expires_at", now.toISOString()),
    supabase.from("admin_audit_events").select("id,actor_id,event_type,target_type,target_id,details,created_at").order("created_at", { ascending: false }).limit(40),
    supabase.rpc("get_admin_availability"),
    supabase.from("order_profit_distributions").select("order_id,completed_by_admin_id,completed_at").gte("completed_at", monthStart),
  ]);

  const performanceOrderIds = (performanceRows ?? []).map((record) => record.order_id);
  const [{ data: performanceOrders }, { data: performanceRatings }] = await Promise.all([
    performanceOrderIds.length
      ? supabase.from("orders").select("id,stars_quantity,payment_approved_at").in("id", performanceOrderIds)
      : Promise.resolve({ data: [] }),
    performanceOrderIds.length
      ? supabase.from("order_ratings").select("order_id,rating").in("order_id", performanceOrderIds)
      : Promise.resolve({ data: [] }),
  ]);

  const profiles = new Map((profileRows ?? []).map((profile) => [profile.id, profile]));
  const presence = new Map((presenceRows ?? []).map((row) => [row.admin_id, row]));
  const staffName = new Map((staffRows ?? []).map((row) => [row.user_id, row.display_name]));
  const activeNow = Number(availabilityRows?.[0]?.active_admin_count ?? 0);
  const scheduledToday = (shiftRows ?? []).filter((shift) => shift.status === "SCHEDULED" && new Date(shift.starts_at).toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" }) === now.toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" }));

  const staff = (staffRows ?? []).map((row) => ({
    userId: row.user_id,
    displayName: row.display_name,
    email: profiles.get(row.user_id)?.email ?? "Email unavailable",
    staffRole: row.staff_role as "MASTER_ADMIN" | "ADMIN",
    status: row.status as "ACTIVE" | "SUSPENDED",
    dutyStatus: (presence.get(row.user_id)?.duty_status ?? "OFFLINE") as "ON_DUTY" | "AWAY" | "OFFLINE",
  }));
  const shifts = (shiftRows ?? []).map((shift) => ({
    id: shift.id,
    adminId: shift.admin_id,
    adminName: staffName.get(shift.admin_id) ?? "Administrator",
    startsAt: shift.starts_at,
    endsAt: shift.ends_at,
    status: shift.status as "SCHEDULED" | "CANCELLED",
    note: shift.note,
  }));
  const audit = auditRows ?? [];
  const performanceByAdmin = deliveryPerformanceByAdmin(
    performanceRows ?? [],
    performanceOrders ?? [],
    (performanceRatings ?? []).map((rating) => ({ ...rating, rating: Number(rating.rating) })),
  );

  return (
    <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">

      <div className="mx-auto max-w-[1500px] px-5 py-7 sm:px-8 lg:py-10">
        <section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1120] via-[#171734] to-[#0d2d35] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end"><div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">People, coverage and accountability</p><h1 className="mt-3 text-3xl font-bold tracking-tight">Team &amp; roster</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">Invite administrators, schedule coverage, see who is on duty, and review protected staff activity without sharing master-level finance access.</p></div><Badge className="w-fit rounded-full border border-violet-400/20 bg-violet-400/10 px-4 py-2 text-violet-200"><ShieldCheck className="size-3.5" /> Master admin only</Badge></div>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[["Active staff", staff.filter((member) => member.status === "ACTIVE").length, UsersRound], ["On duty now", activeNow, Radio], ["Shifts today", scheduledToday.length, CalendarClock], ["Claimed orders", (claimRows ?? []).length, Activity]].map(([label, value, Icon]) => { const SummaryIcon = Icon as typeof UsersRound; return <article key={String(label)} className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><div className="flex items-center justify-between"><p className="text-xs font-bold text-slate-400">{String(label)}</p><SummaryIcon className="size-4 text-cyan-300" /></div><p className="mt-5 text-3xl font-black">{String(value)}</p></article>; })}
          </div>
        </section>

        <div className="mt-6"><MasterAdminTeamActions staff={staff} shifts={shifts} /></div>

        <section className="mt-6 rounded-[1.6rem] border bg-card p-5 shadow-sm sm:p-7">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 className="text-xl font-black">Delivery performance</h2><p className="mt-1 text-sm text-muted-foreground">This month’s completed orders, Stars, paid-to-delivered time, and customer ratings.</p></div><Badge variant="outline" className="w-fit rounded-full"><CalendarClock className="size-3.5" /> Current month · Dhaka time</Badge></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border">
            <Table><TableHeader><TableRow><TableHead>Administrator</TableHead><TableHead className="text-right">Orders</TableHead><TableHead className="text-right">Stars delivered</TableHead><TableHead>Average delivery</TableHead><TableHead>Customer rating</TableHead></TableRow></TableHeader><TableBody>{staff.map((member) => {
              const performance = performanceByAdmin.get(member.userId) ?? emptyDeliveryPerformance();
              return <TableRow key={member.userId}><TableCell><Link href={`/admin/finance/admins/${member.userId}`} className="font-black hover:text-violet-600">{member.displayName}</Link><p className="mt-0.5 text-xs text-muted-foreground">{member.staffRole === "MASTER_ADMIN" ? "Master Admin" : "Administrator"} · {member.status.toLowerCase()}</p></TableCell><TableCell className="text-right font-black"><span className="inline-flex items-center gap-1.5"><PackageCheck className="size-3.5 text-violet-500" />{performance.completedOrders.toLocaleString()}</span></TableCell><TableCell className="text-right font-black">{performance.starsDelivered.toLocaleString()}</TableCell><TableCell><span className="inline-flex items-center gap-1.5 font-bold"><Timer className="size-3.5 text-cyan-600" />{formatDeliveryMinutes(performance.averageDeliveryMinutes)}</span></TableCell><TableCell>{performance.averageRating === null ? <span className="text-muted-foreground">No ratings</span> : <><span className="font-black text-amber-600 dark:text-amber-300">{performance.averageRating.toFixed(1)} / 5</span><p className="mt-0.5 text-xs text-muted-foreground">{performance.ratingCount} rating{performance.ratingCount === 1 ? "" : "s"}</p></>}</TableCell></TableRow>;
            })}</TableBody></Table>
          </div>
        </section>

        <section className="mt-6 rounded-[1.6rem] border bg-card p-5 shadow-sm sm:p-7">
          <div><h2 className="text-xl font-black">Recent administrator activity</h2><p className="mt-1 text-sm text-muted-foreground">A master-only audit trail of roster, presence, claim and delivery actions.</p></div>
          <div className="mt-6 overflow-x-auto rounded-2xl border">
            <Table><TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Administrator</TableHead><TableHead>Event</TableHead><TableHead>Target</TableHead></TableRow></TableHeader><TableBody>{audit.length === 0 ? <TableRow><TableCell colSpan={4} className="h-24 text-center text-muted-foreground">No administrator activity has been recorded yet.</TableCell></TableRow> : audit.map((event) => <TableRow key={event.id}><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dhaka", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(event.created_at))}</TableCell><TableCell className="font-semibold">{event.actor_id ? staffName.get(event.actor_id) ?? "Former administrator" : "System"}</TableCell><TableCell><Badge variant="outline" className="rounded-full">{event.event_type.replaceAll("_", " ")}</Badge></TableCell><TableCell className="text-xs text-muted-foreground">{event.target_type}{event.target_id ? ` · ${event.target_id.slice(0, 12)}` : ""}</TableCell></TableRow>)}</TableBody></Table>
          </div>
        </section>
      </div>
    </main>
  );
}
