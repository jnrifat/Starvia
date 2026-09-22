import { AnnouncementBanner } from "@/components/announcement-banner";
import { CustomerNavigation } from "@/components/customer-navigation";


import { BrandMark } from "@/components/brand-mark";
import { LogoutButton } from "@/components/auth/logout-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationCenter } from "@/components/notification-center";


export function CustomerShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/88 backdrop-blur-xl">
        <div className="mx-auto flex h-18 max-w-7xl items-center justify-between px-5 sm:px-8">
          <BrandMark />
          <div className="hidden md:block"><CustomerNavigation /></div>
          <div className="flex items-center gap-1.5">
            <NotificationCenter />
            <ThemeToggle />
            <LogoutButton />
          </div>
        </div>
        <div className="border-t md:hidden"><CustomerNavigation /></div>
      </header>
      <AnnouncementBanner />
      {children}
    </main>
  );
}
