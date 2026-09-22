"use client";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Tabs } from "@/components/ui/tabs";
export function CustomerRecordTabs({children}:{children:React.ReactNode}) { const router=useRouter(); const path=usePathname(); const params=useSearchParams(); const value=params.get("tab") ?? "overview"; return <Tabs value={["overview","orders","loyalty","controls","audit"].includes(value)?value:"overview"} onValueChange={tab=>{const query=new URLSearchParams(params.toString());query.set("tab",tab);query.delete("page");router.replace(`${path}?${query}`,{scroll:false});}} className="mt-5">{children}</Tabs>; }
