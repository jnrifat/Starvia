import Link from "next/link";
import { redirect } from "next/navigation";
import { Ban, Clock3, Gift, Headphones, ShieldAlert, ShoppingBag } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { LogoutButton } from "@/components/auth/logout-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { loadCustomerAccess } from "@/lib/customer-access";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ area?: string }>;

function dhakaDate(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dhaka",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export default async function AccountRestrictedPage({ searchParams }: { searchParams: SearchParams }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (user.app_metadata?.role === "admin") redirect("/admin");

  const access = await loadCustomerAccess(supabase);
  const { area } = await searchParams;
  const accountSuspended = access.effectiveStatus !== "ACTIVE";
  const requestedFeatureBlocked = area === "orders"
    ? access.ordersBlocked
    : area === "rewards"
      ? access.rewardsBlocked
      : access.ordersBlocked || access.rewardsBlocked;
  if (!accountSuspended && !requestedFeatureBlocked) redirect("/dashboard");

  const deleted = access.effectiveStatus === "DELETED";
  const permanent = access.effectiveStatus === "PERMANENTLY_SUSPENDED";
  const temporary = access.effectiveStatus === "TEMPORARILY_SUSPENDED";
  const featureName = area === "rewards" ? "Loyalty redemptions" : area === "orders" ? "New Star orders" : "Account features";
  const Icon = deleted || permanent ? Ban : temporary ? Clock3 : area === "rewards" ? Gift : ShoppingBag;

  return (
    <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">
      <header className="border-b bg-background/90 backdrop-blur-xl">
        <div className="mx-auto flex h-18 max-w-5xl items-center justify-between px-5 sm:px-8">
          <BrandMark />
          <div className="flex items-center gap-2"><ThemeToggle /><LogoutButton /></div>
        </div>
      </header>
      <div className="mx-auto grid min-h-[calc(100vh-4.5rem)] max-w-5xl place-items-center px-5 py-12 sm:px-8">
        <section className="w-full max-w-2xl overflow-hidden rounded-[2rem] border bg-background shadow-xl shadow-slate-950/5">
          <div className="bg-gradient-to-br from-[#0b1120] via-[#171734] to-[#0d3037] p-7 text-white sm:p-10">
            <span className="grid size-14 place-items-center rounded-2xl border border-white/10 bg-white/10"><Icon className="size-6 text-amber-300" /></span>
            <Badge className="mt-8 rounded-full border border-amber-300/20 bg-amber-300/10 text-amber-100"><ShieldAlert className="size-3.5" /> Access notice</Badge>
            <h1 className="mt-4 text-4xl font-black tracking-[-.05em]">
              {deleted ? "This account was deleted." : permanent ? "This account is permanently suspended." : temporary ? "This account is temporarily suspended." : `${featureName} are unavailable.`}
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-7 text-slate-300">{access.customerMessage}</p>
            {temporary && access.suspendedUntil && <p className="mt-4 text-sm font-black text-cyan-200">Scheduled restoration · {dhakaDate(access.suspendedUntil)} Bangladesh time</p>}
          </div>
          <div className="p-7 sm:p-10">
            <h2 className="font-black">What remains available</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {deleted
                ? "Sign-in and new activity are permanently disabled. Starvia retains order and financial records for audit and compliance purposes."
                : permanent
                  ? "New activity and account sign-in are disabled. Order and financial records remain preserved for audit."
                  : temporary
                    ? "You can still contact support. Existing records remain preserved while the temporary restriction is active."
                    : "Your account and history remain active; only the selected feature has been restricted by the Master Admin."}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              {!deleted && !permanent && <Button asChild className="rounded-full"><Link href="/support"><Headphones />Contact support</Link></Button>}
              {!accountSuspended && <Button asChild variant="outline" className="rounded-full"><Link href="/dashboard">Return to dashboard</Link></Button>}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
