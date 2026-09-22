import type { Metadata } from "next";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { STARVIA_CONFIG } from "@/lib/starvia-config";

export const metadata: Metadata = {
  title: `${STARVIA_CONFIG.siteName} — ${STARVIA_CONFIG.tagline}`,
  description:
    "Choose your Stars, pay with GRAM or USDT on TON, and track every order in one place.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
