"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
export function CustomerNavigation() { const path = usePathname(); return <nav aria-label="Customer navigation" className="flex items-center gap-1 overflow-x-auto p-2">{[["/dashboard","Orders"],["/buy","Buy Stars"],["/loyalty","Loyalty"],["/support","Support"]].map(([href,label]) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${path === href ? "bg-violet-600 text-white" : "hover:bg-muted"}`}>{label}</Link>)}</nav>; }
