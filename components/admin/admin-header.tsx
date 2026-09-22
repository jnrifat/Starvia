import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { LogoutButton } from "@/components/auth/logout-button";
import { NotificationCenter } from "@/components/notification-center";
export function AdminHeader() { return <header className="border-b bg-background"><div className="mx-auto flex h-16 max-w-[1500px] items-center justify-between px-5 sm:px-8"><BrandMark /><div className="flex gap-2"><NotificationCenter /><ThemeToggle /><LogoutButton /></div></div></header>; }
