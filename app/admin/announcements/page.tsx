import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AnnouncementEditor } from "@/components/admin/announcement-editor";
import { RecordPagination } from "@/components/record-pagination";
import { recordPage } from "@/lib/record-page";
export const dynamic="force-dynamic";
export default async function AnnouncementsPage({searchParams}:{searchParams:Promise<{page?:string}>}){const db=await createClient();const {data:allowed,error:roleError}=await db.rpc("current_user_is_master_admin");if(roleError)throw new Error("Administrator access could not be checked.");if(!allowed)redirect("/admin");const page=recordPage((await searchParams).page);const {data,error,count}=await db.from("site_announcements").select("id,title,body,kind,starts_at,ends_at,enabled",{count:"exact"}).order("starts_at",{ascending:false}).order("id",{ascending:false}).range((page-1)*20,page*20-1);if(error)throw new Error("Announcements could not load.");return <main className="mx-auto max-w-7xl space-y-6 px-5 py-8"><div><h1 className="text-3xl font-bold">Announcements</h1><p className="mt-2 text-muted-foreground">Schedule maintenance, delivery updates and promotions.</p></div><AnnouncementEditor rows={data??[]}/><RecordPagination page={page} size={20} total={count??0} href="/admin/announcements"/></main>;}
