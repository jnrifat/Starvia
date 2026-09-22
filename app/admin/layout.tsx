import { AdminNavigation } from "@/components/admin/admin-navigation";
import { redirect } from "next/navigation";
import { AdminPresenceHeartbeat } from "@/components/admin/admin-presence-heartbeat";
import { AdminHeader } from "@/components/admin/admin-header";
import { createClient } from "@/lib/supabase/server";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin");
  if (user.app_metadata?.role !== "admin") redirect("/dashboard");

  const { data: staff } = await supabase
    .from("admin_staff")
    .select("status,staff_role")
    .eq("user_id", user.id)
    .maybeSingle();
  if (staff?.status !== "ACTIVE") redirect("/");

  return <><AdminHeader /><AdminNavigation isMaster={staff.staff_role === "MASTER_ADMIN"} /><AdminPresenceHeartbeat />{children}</>;
}
