
import { redirect } from "next/navigation";
import { Settings2, ShieldCheck, Tags } from "lucide-react";

import { MasterCommerceControls } from "@/components/admin/master-commerce-controls";

import { Badge } from "@/components/ui/badge";


import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function CommercePage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin/commerce");
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");
  const { data: staff } = await supabase.from("admin_staff").select("staff_role,status").eq("user_id", user.id).maybeSingle();
  if (staff?.status !== "ACTIVE" || staff.staff_role !== "MASTER_ADMIN") redirect("/admin");

  const [{ data: snapshot, error: snapshotError }, { data: promotions }, { data: redemptions }] = await Promise.all([
    supabase.rpc("master_admin_commerce_snapshot"),
    supabase.from("promotions").select("id,code,name,description,discount_type,discount_value,max_discount_usd,minimum_stars,maximum_stars,max_redemptions,per_user_limit,starts_at,ends_at,is_active,is_featured,created_at").order("created_at", { ascending: false }),
    supabase.from("promotion_redemptions").select("promotion_id"),
  ]);
  if (snapshotError || !snapshot) throw new Error("Commerce settings could not be loaded.");
  const redemptionCounts = new Map<string, number>();
  (redemptions ?? []).forEach((redemption) => redemptionCounts.set(redemption.promotion_id, (redemptionCounts.get(redemption.promotion_id) ?? 0) + 1));

  return <main className="min-h-screen bg-slate-100 dark:bg-[#060914]">
    <div className="mx-auto max-w-[1450px] px-5 py-7 sm:px-8 lg:py-10">
      <section className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0b1120] via-[#1b1535] to-[#0d3037] p-5 text-white shadow-sm sm:p-6"><div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end"><div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Master Admin only</p><h1 className="mt-3 text-3xl font-bold tracking-tight">Pricing &amp; promotions</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">Control the cost basis, protected margins, quote window, payment choices, volume tiers, and limited promotion codes from one workspace.</p></div><Badge className="w-fit rounded-full border border-emerald-400/20 bg-emerald-400/10 px-4 py-2 text-emerald-200"><ShieldCheck className="size-3.5" /> Existing orders stay locked</Badge></div><div className="mt-8 grid gap-3 sm:grid-cols-2"><div className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><Settings2 className="size-5 text-cyan-300" /><p className="mt-4 font-black">Prospective pricing</p><p className="mt-1 text-xs leading-5 text-slate-400">Only new quote calculations use updated values.</p></div><div className="rounded-2xl border border-white/10 bg-white/[.055] p-5"><Tags className="size-5 text-violet-300" /><p className="mt-4 font-black">Bounded promotions</p><p className="mt-1 text-xs leading-5 text-slate-400">Time, quantity, usage, and profit-floor limits are enforced server-side.</p></div></div></section>
      <div className="mt-6"><MasterCommerceControls snapshot={snapshot} promotions={(promotions ?? []).map((promotion) => ({ ...promotion, redemption_count: redemptionCounts.get(promotion.id) ?? 0 }))} /></div>
    </div>
  </main>;
}
