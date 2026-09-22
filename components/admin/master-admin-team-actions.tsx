"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BadgeCheck, CalendarPlus, ChartNoAxesCombined, LoaderCircle, MailPlus, PauseCircle, PlayCircle, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type Staff = {
  userId: string;
  displayName: string;
  email: string;
  staffRole: "MASTER_ADMIN" | "ADMIN";
  status: "ACTIVE" | "SUSPENDED";
  dutyStatus: "ON_DUTY" | "AWAY" | "OFFLINE";
};

type Shift = {
  id: string;
  adminId: string;
  adminName: string;
  startsAt: string;
  endsAt: string;
  status: "SCHEDULED" | "CANCELLED";
  note: string | null;
};

function rpcMessage(message: string) {
  if (message.includes("SHIFT_OVERLAP")) return "That administrator already has an overlapping shift.";
  if (message.includes("INVALID_SHIFT_WINDOW")) return "Choose a valid shift of no more than 24 hours that has not already ended.";
  if (message.includes("ADMIN_NOT_ACTIVE")) return "Only active administrators can be rostered.";
  return "The roster could not be updated. Check the details and try again.";
}

export function MasterAdminTeamActions({ staff, shifts }: { staff: Staff[]; shifts: Shift[] }) {
  const router = useRouter();
  const activeAdmins = staff.filter((member) => member.status === "ACTIVE");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [shiftAdminId, setShiftAdminId] = useState(activeAdmins.find((member) => member.staffRole === "ADMIN")?.userId ?? activeAdmins[0]?.userId ?? "");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending("invite");
    setError("");
    setSuccess("");
    const supabase = createClient();
    const { data, error: functionError } = await supabase.functions.invoke<{ message?: string; error?: string }>(
      "master-admin-manage-staff",
      { body: { action: "INVITE_ADMIN", email: inviteEmail, fullName: inviteName } },
    );
    setPending("");
    if (functionError || data?.error) {
      const context = (functionError as { context?: Response } | null)?.context;
      const payload = context ? await context.clone().json().catch(() => null) as { error?: string } | null : null;
      setError(payload?.error ?? data?.error ?? "The administrator invitation could not be completed.");
      return;
    }
    setInviteEmail("");
    setInviteName("");
    setSuccess(data?.message ?? "Administrator added.");
    router.refresh();
  }

  async function setStatus(userId: string, status: "ACTIVE" | "SUSPENDED") {
    setPending(`status-${userId}`);
    setError("");
    setSuccess("");
    const supabase = createClient();
    const { data, error: functionError } = await supabase.functions.invoke<{ message?: string; error?: string }>(
      "master-admin-manage-staff",
      { body: { action: "SET_STATUS", userId, status } },
    );
    setPending("");
    if (functionError || data?.error) {
      const context = (functionError as { context?: Response } | null)?.context;
      const payload = context ? await context.clone().json().catch(() => null) as { error?: string } | null : null;
      setError(payload?.error ?? data?.error ?? "The administrator status could not be changed.");
      return;
    }
    setSuccess(data?.message ?? "Administrator updated.");
    router.refresh();
  }

  async function createShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (!shiftAdminId || !startsAt || !endsAt) {
      setError("Choose an administrator and both shift times.");
      return;
    }
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
      setError("Choose valid shift times.");
      return;
    }
    setPending("shift");
    const supabase = createClient();
    const { error: rpcError } = await supabase.rpc("master_create_admin_shift", {
      p_admin_id: shiftAdminId,
      p_starts_at: start.toISOString(),
      p_ends_at: end.toISOString(),
      p_note: note.trim() || null,
    });
    setPending("");
    if (rpcError) {
      setError(rpcMessage(rpcError.message));
      return;
    }
    setStartsAt("");
    setEndsAt("");
    setNote("");
    setSuccess("Shift added to the roster.");
    router.refresh();
  }

  async function cancelShift(shiftId: string) {
    setPending(`shift-${shiftId}`);
    setError("");
    setSuccess("");
    const supabase = createClient();
    const { data, error: rpcError } = await supabase.rpc("master_cancel_admin_shift", { p_shift_id: shiftId });
    setPending("");
    if (rpcError || !data) {
      setError("The shift could not be cancelled.");
      return;
    }
    setSuccess("Shift cancelled.");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {(error || success) && <Alert className={error ? "border-rose-500/30 bg-rose-500/8" : "border-emerald-500/30 bg-emerald-500/8"}>{success ? <BadgeCheck className="text-emerald-600" /> : <X className="text-rose-600" />}<AlertTitle>{success ? "Saved" : "Action not completed"}</AlertTitle><AlertDescription>{success || error}</AlertDescription></Alert>}

      <div className="grid gap-6 xl:grid-cols-2">
        <form onSubmit={invite} className="rounded-[1.6rem] border bg-card p-5 shadow-sm sm:p-7">
          <div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-300"><MailPlus className="size-5" /></span><div><h2 className="font-black">Add an administrator</h2><p className="text-xs text-muted-foreground">Existing accounts are promoted; new accounts receive an invitation.</p></div></div>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="admin-name">Full name</Label><Input id="admin-name" value={inviteName} onChange={(event) => setInviteName(event.target.value.slice(0, 100))} required minLength={2} className="h-11 rounded-xl" /></div>
            <div className="space-y-2"><Label htmlFor="admin-email">Email address</Label><Input id="admin-email" type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} required className="h-11 rounded-xl" /></div>
          </div>
          <Button type="submit" disabled={pending !== ""} className="mt-5 rounded-full"><MailPlus />{pending === "invite" ? "Adding…" : "Invite administrator"}</Button>
        </form>

        <form onSubmit={createShift} className="rounded-[1.6rem] border bg-card p-5 shadow-sm sm:p-7">
          <div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"><CalendarPlus className="size-5" /></span><div><h2 className="font-black">Schedule a shift</h2><p className="text-xs text-muted-foreground">Times are entered in your device timezone and stored safely.</p></div></div>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2"><Label>Administrator</Label><Select value={shiftAdminId} onValueChange={setShiftAdminId}><SelectTrigger className="h-11 w-full rounded-xl"><SelectValue placeholder="Choose administrator" /></SelectTrigger><SelectContent>{activeAdmins.map((member) => <SelectItem key={member.userId} value={member.userId}>{member.displayName} · {member.staffRole === "MASTER_ADMIN" ? "Master" : "Admin"}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label htmlFor="shift-start">Starts</Label><Input id="shift-start" type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} required className="h-11 rounded-xl" /></div>
            <div className="space-y-2"><Label htmlFor="shift-end">Ends</Label><Input id="shift-end" type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} required className="h-11 rounded-xl" /></div>
            <div className="space-y-2 sm:col-span-2"><Label htmlFor="shift-note">Shift note <span className="font-normal text-muted-foreground">(optional)</span></Label><Textarea id="shift-note" value={note} onChange={(event) => setNote(event.target.value.slice(0, 300))} className="min-h-20 rounded-xl" placeholder="Handover or coverage details" /></div>
          </div>
          <Button type="submit" disabled={pending !== "" || activeAdmins.length === 0} className="mt-5 rounded-full"><CalendarPlus />{pending === "shift" ? "Scheduling…" : "Add shift"}</Button>
        </form>
      </div>

      <section className="rounded-[1.6rem] border bg-card p-5 shadow-sm sm:p-7">
        <div><h2 className="text-xl font-black">Administrator access</h2><p className="mt-1 text-sm text-muted-foreground">Suspending an administrator ends duty, releases claimed orders, and cancels future shifts.</p></div>
        <div className="mt-6 grid gap-3 lg:grid-cols-2">
          {staff.map((member) => (
            <article key={member.userId} className="flex flex-col justify-between gap-5 rounded-2xl border bg-background p-4 sm:flex-row sm:items-center">
              <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="truncate font-black">{member.displayName}</p><span className={`rounded-full px-2 py-0.5 text-xs font-black uppercase tracking-wide ${member.staffRole === "MASTER_ADMIN" ? "bg-violet-500/12 text-violet-700 dark:text-violet-300" : "bg-slate-500/10 text-slate-600 dark:text-slate-300"}`}>{member.staffRole === "MASTER_ADMIN" ? "Master admin" : "Admin"}</span><span className={`rounded-full px-2 py-0.5 text-xs font-black uppercase tracking-wide ${member.dutyStatus === "ON_DUTY" ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>{member.dutyStatus.replace("_", " ")}</span></div><p className="mt-1 truncate text-xs text-muted-foreground">{member.email}</p></div>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline" className="rounded-full"><Link href={`/admin/finance/admins/${member.userId}`}><ChartNoAxesCombined /> View finance</Link></Button>
                {member.staffRole !== "MASTER_ADMIN" && (member.status === "ACTIVE" ? (
                  <AlertDialog><AlertDialogTrigger asChild><Button size="sm" variant="outline" disabled={pending !== ""} className="rounded-full text-amber-700 dark:text-amber-300"><PauseCircle /> Suspend</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Suspend {member.displayName}?</AlertDialogTitle><AlertDialogDescription>This immediately removes operational access, ends their duty session, releases claimed orders, and cancels upcoming shifts.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep active</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={() => void setStatus(member.userId, "SUSPENDED")}>Suspend access</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
                ) : <Button size="sm" variant="outline" disabled={pending !== ""} onClick={() => void setStatus(member.userId, "ACTIVE")} className="rounded-full text-emerald-700 dark:text-emerald-300"><PlayCircle /> Reactivate</Button>)}
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="rounded-[1.6rem] border bg-card p-5 shadow-sm sm:p-7">
        <div><h2 className="text-xl font-black">Upcoming roster</h2><p className="mt-1 text-sm text-muted-foreground">The customer availability notice uses live check-in, while this roster shows when coverage is expected.</p></div>
        <div className="mt-6 space-y-3">
          {shifts.filter((shift) => shift.status === "SCHEDULED").length === 0 ? <div className="rounded-2xl border border-dashed px-5 py-10 text-center text-sm text-muted-foreground">No upcoming shifts are scheduled.</div> : shifts.filter((shift) => shift.status === "SCHEDULED").map((shift) => (
            <article key={shift.id} className="flex flex-col justify-between gap-4 rounded-2xl border bg-background p-4 md:flex-row md:items-center"><div><p className="font-black">{shift.adminName}</p><p className="mt-1 text-sm text-muted-foreground">{new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dhaka", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(shift.startsAt))} → {new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dhaka", hour: "numeric", minute: "2-digit" }).format(new Date(shift.endsAt))} · Dhaka time</p>{shift.note && <p className="mt-2 text-xs text-muted-foreground">{shift.note}</p>}</div><AlertDialog><AlertDialogTrigger asChild><Button size="sm" variant="ghost" disabled={pending !== ""} className="rounded-full text-muted-foreground"><X /> Cancel shift</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Cancel this shift?</AlertDialogTitle><AlertDialogDescription>The administrator will no longer appear in the upcoming roster for this time window.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep shift</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={() => void cancelShift(shift.id)}>{pending === `shift-${shift.id}` ? <LoaderCircle className="animate-spin" /> : "Cancel shift"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog></article>
          ))}
        </div>
      </section>
    </div>
  );
}
