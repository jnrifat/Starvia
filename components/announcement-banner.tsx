"use client";
import { useEffect, useMemo, useState } from "react";
import { Megaphone } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
type Announcement={id:string;title:string;body:string;kind:string};
export function AnnouncementBanner(){const db=useMemo(()=>createClient(),[]);const [rows,setRows]=useState<Announcement[]>([]);
 useEffect(()=>{let active=true;async function load(){const {data,error}=await db.rpc("active_site_announcements");if(active)setRows(error?[]:data??[]);}void load();const timer=setInterval(()=>void load(),60000);return()=>{active=false;clearInterval(timer);};},[db]);
 return rows.length?<aside aria-label="Starvia announcements" className="border-b border-violet-500/20 bg-violet-500/5"><div className="mx-auto max-w-7xl space-y-3 px-5 py-4">{rows.map(row=><article key={row.id} className="flex items-start gap-3"><Megaphone className="mt-1 size-5 shrink-0 text-violet-600 dark:text-violet-300"/><div><p className="text-sm font-bold">{row.title}<span className="ml-2 text-xs font-normal text-muted-foreground">{row.kind.replaceAll("_"," ").toLowerCase()}</span></p><p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6">{row.body}</p></div></article>)}</div></aside>:null;
}
