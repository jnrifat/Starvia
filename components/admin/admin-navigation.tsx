"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetTrigger, SheetClose } from "@/components/ui/sheet";
const common = [["/admin", "Operations"], ["/admin/inbox", "Inbox"], ["/admin/messages", "Staff messages"], ["/admin/support", "Support"]];
const master = [["/admin/announcements", "Announcements"], ["/admin/customers", "Customers"], ["/admin/team", "Team"], ["/admin/rewards", "Rewards"], ["/admin/payouts", "Payouts"], ["/admin/finance", "Finance"], ["/admin/commerce", "Pricing & promotions"]];
export function AdminNavigation({ isMaster }: { isMaster: boolean }) {
 const pathname = usePathname();
 const items = [...common, ...(isMaster ? master : [["/admin/earnings", "My earnings"]])];
 const links = (mobile = false) => items.map(([href,label]) => {
 const active = href === "/admin" ? pathname === href : pathname.startsWith(href);
 const link = <Link href={href} aria-current={active ? "page" : undefined} className={`rounded-lg px-3 py-2 text-sm font-semibold ${active ? "bg-violet-600 text-white" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>{label}</Link>;
 return mobile ? <SheetClose key={href} asChild>{link}</SheetClose> : <span key={href}>{link}</span>;
 });
 return <div className="border-b bg-background"><nav aria-label="Admin navigation" className="mx-auto hidden max-w-[1500px] flex-wrap items-center gap-1 px-5 py-4 lg:flex">{links()}</nav><div className="flex items-center justify-between px-5 py-3 lg:hidden"><span className="text-sm font-semibold">{items.find(([href]) => href !== "/admin" && pathname.startsWith(href))?.[1] ?? "Operations"}</span><Sheet><SheetTrigger asChild><Button variant="outline" size="sm"><Menu />Admin menu</Button></SheetTrigger><SheetContent><SheetHeader><SheetTitle>Starvia admin</SheetTitle><SheetDescription>Open a workspace</SheetDescription></SheetHeader><nav aria-label="Mobile admin navigation" className="grid gap-2 p-4">{links(true)}</nav></SheetContent></Sheet></div></div>;
}
