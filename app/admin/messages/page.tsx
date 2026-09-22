import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { StaffMessages, type StaffThread } from "@/components/admin/staff-messages";

export const dynamic = "force-dynamic";
export default async function StaffMessagesPage({ searchParams }: { searchParams: Promise<{ admin?: string }> }) {
  const supplied = await searchParams;
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login?next=/admin/messages");
  const { data: staff, error } = await db.from("admin_staff").select("user_id,display_name,staff_role,status").eq("user_id", user.id).maybeSingle();
  if (error || staff?.status !== "ACTIVE") redirect("/dashboard");
  const isMaster = staff.staff_role === "MASTER_ADMIN";
  let initialThread: StaffThread | null = isMaster ? null : { admin_id: user.id, display_name: staff.display_name, status: staff.status };
  if (isMaster && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(supplied.admin ?? "")) {
    const { data: target } = await db.from("admin_staff").select("user_id,display_name,status").eq("user_id", supplied.admin!).eq("staff_role", "ADMIN").maybeSingle();
    if (target) initialThread = { admin_id: target.user_id, display_name: target.display_name, status: target.status };
  }
  return <StaffMessages key={initialThread?.admin_id ?? "all"} userId={user.id} isMaster={isMaster} initialThread={initialThread} />;
}
