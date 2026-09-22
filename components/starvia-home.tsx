"use client";

import { AnnouncementBanner } from "@/components/announcement-banner";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, BadgeCheck, Check, ChevronRight, Menu, Radar, ShieldCheck, Sparkles, Star, WalletCards } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { AuthNav } from "@/components/auth/auth-nav";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/theme-toggle";
import { STARVIA_CONFIG } from "@/lib/starvia-config";
import { AdminAvailability } from "@/components/admin-availability";

const quickPackages = STARVIA_CONFIG.popularPackages;
const faqs = [
  ["Do I need a Fragment account?", "No. You confirm the Telegram recipient, and Starvia handles the Fragment delivery after payment is verified."],
  ["Do I submit a transaction hash?", "No. Send the exact quoted amount once. Starvia monitors its TON wallet and matches the payment in the background."],
  ["How many Stars can I purchase?", "Choose any whole-number quantity from 50 to 50,000 Stars. Volume pricing is applied automatically."],
  ["Is delivery automatic?", "Payment verification is automatic. Stars delivery remains a manual administrator step through Fragment, with status updates in your dashboard."],
];

function Navigation() {
  const links = [["Packages", "#packages"], ["How it works", "#how-it-works"], ["FAQ", "#faq"]];
  return (
    <header className="sticky top-0 z-40 border-b border-border/65 bg-background/88 backdrop-blur-xl">
      <div className="mx-auto flex h-18 max-w-7xl items-center justify-between px-5 sm:px-8">
        <BrandMark />
        <nav className="hidden items-center gap-7 lg:flex" aria-label="Main navigation">
          {links.map(([label, href]) => <a key={href} href={href} className="text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground">{label}</a>)}
          <Link href="/support" className="text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground">Support</Link>
        </nav>
        <div className="flex items-center gap-1.5">
          <ThemeToggle />
          <AuthNav />
          <Sheet>
            <SheetTrigger asChild><Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu"><Menu /></Button></SheetTrigger>
            <SheetContent className="w-[86%] p-0">
              <SheetHeader className="border-b p-4 text-left"><SheetTitle><BrandMark /></SheetTitle><SheetDescription>{STARVIA_CONFIG.tagline}</SheetDescription></SheetHeader>
              <nav className="grid gap-1 p-4" aria-label="Mobile navigation">
                {links.map(([label, href]) => <SheetClose key={href} asChild><a href={href} className="flex items-center justify-between rounded-xl px-4 py-3 font-semibold hover:bg-accent">{label}<ChevronRight className="size-4 text-muted-foreground" /></a></SheetClose>)}
                <SheetClose asChild><Link href="/support" className="flex items-center justify-between rounded-xl px-4 py-3 font-semibold hover:bg-accent">Support<ChevronRight className="size-4 text-muted-foreground" /></Link></SheetClose>
                <div className="mt-3 border-t pt-4"><AuthNav mobile /></div>
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}

function PurchaseConsole() {
  const [stars, setStars] = useState("1000");
  const [customStars, setCustomStars] = useState("");
  const [asset, setAsset] = useState("usdt");
  const quantity = Number(stars);
  const validQuantity = Number.isInteger(quantity) && quantity >= STARVIA_CONFIG.minStars && quantity <= STARVIA_CONFIG.maxStars;

  function selectPackage(value: string) {
    setStars(value);
    setCustomStars("");
  }

  function updateCustom(value: string) {
    const normalized = value.replace(/\D/g, "").slice(0, 7);
    setCustomStars(normalized);
    setStars(normalized);
  }

  return (
    <div id="buy-stars" className="relative mx-auto w-full max-w-[500px] scroll-mt-24">
      <div className="brand-orbit absolute -right-16 -top-16 -z-10 size-56 opacity-80" />
      <div className="premium-card overflow-hidden shadow-[0_32px_100px_rgba(28,20,45,.13)]">
        <div className="flex items-center justify-between border-b px-5 py-3"><div className="flex items-center gap-2 text-sm font-black"><Sparkles className="size-4 text-violet-500" />Build your order</div><span className="rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[.14em] text-muted-foreground">Testnet</span></div>
        <div className="space-y-4 p-4 sm:p-7">
          <AdminAvailability compact />
          <div>
            <p className="micro-label">Popular packages</p>
            <RadioGroup value={customStars ? "" : stars} onValueChange={selectPackage} className="mt-3 grid grid-cols-3 gap-2.5">
              {quickPackages.map((amount) => <label key={amount} className="cursor-pointer"><RadioGroupItem value={String(amount)} className="peer sr-only" /><span className="grid min-h-14 place-items-center rounded-xl border bg-background px-2 text-sm font-black transition peer-data-[state=checked]:border-violet-500 peer-data-[state=checked]:bg-violet-500/8 peer-data-[state=checked]:text-violet-700 dark:peer-data-[state=checked]:text-violet-300">{amount.toLocaleString()}</span></label>)}
            </RadioGroup>
            <div className="mt-3"><label htmlFor="custom-stars" className="mb-2 block text-xs font-bold text-muted-foreground">Or enter any amount</label><div className="relative"><Input id="custom-stars" type="text" inputMode="numeric" value={customStars} onChange={(event) => updateCustom(event.target.value)} placeholder="50–50,000" aria-invalid={customStars.length > 0 && !validQuantity} className="h-12 rounded-xl pr-16 text-base font-bold" /><span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-xs font-bold text-muted-foreground">Stars</span></div><p className={`mt-2 text-xs font-semibold ${customStars.length > 0 && !validQuantity ? "text-destructive" : "text-muted-foreground"}`}>{customStars.length > 0 && !validQuantity ? "Use a whole number from 50 to 50,000." : "50 minimum · 50,000 maximum"}</p></div>
          </div>
          <div><p className="micro-label">Payment asset</p><RadioGroup value={asset} onValueChange={setAsset} className="mt-3 grid grid-cols-2 gap-3">{[["gram", "TON"], ["usdt", "USDT"]].map(([id, label]) => <label key={id} className="cursor-pointer"><RadioGroupItem value={id} className="peer sr-only" /><span className="flex items-center gap-3 rounded-xl border bg-background p-3.5 transition peer-data-[state=checked]:border-violet-500 peer-data-[state=checked]:bg-violet-500/8"><span className="grid size-9 place-items-center rounded-full bg-foreground text-xs font-black text-background">{label[0]}</span><span><b className="block text-sm">{label}</b><small className="text-muted-foreground">{id === "gram" ? "Testnet" : "TON testnet"}</small></span></span></label>)}</RadioGroup></div>
          <div className="rounded-2xl bg-ink p-4 text-white"><div className="flex items-end justify-between gap-4"><div><p className="text-xs font-semibold text-white/50">Your order</p><p className="mt-1 text-3xl font-black tracking-tight">{validQuantity ? quantity.toLocaleString() : "—"}</p><p className="text-xs text-white/50">Telegram Stars</p></div><div className="text-right"><p className="text-xs text-white/50">Payment</p><p className="font-black">{asset === "gram" ? "TON" : "USDT"} on TON</p></div></div><p className="mt-4 border-t border-white/10 pt-3 text-[11px] leading-5 text-white/50">The live USD price and exact crypto amount are shown before you create an order.</p></div>
          {validQuantity ? <Button asChild className="h-12 w-full rounded-full"><Link href={`/buy?stars=${quantity}&asset=${asset}`}>Continue securely <ArrowRight /></Link></Button> : <Button disabled className="h-12 w-full rounded-full">Enter a valid amount</Button>}
        </div>
      </div>
    </div>
  );
}

export function StarviaHome() {
  return (
    <main id="top" className="min-h-screen overflow-hidden">
      <div className="bg-ink px-5 py-2 text-center text-[11px] font-bold tracking-wide text-white/65">Starvia is currently operating on TON testnet · no mainnet funds</div>
      <Navigation /><AnnouncementBanner />

      <section className="relative">
        <div className="hero-grid absolute inset-0 -z-20 opacity-55" />
        <div className="mx-auto grid max-w-7xl items-center gap-14 px-5 py-8 sm:px-8 sm:py-10 lg:grid-cols-[1.04fr_.96fr] lg:py-12">
          <div>
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border bg-background/75 px-3 py-1.5 text-xs font-bold backdrop-blur"><ShieldCheck className="size-4 text-violet-500" />Automated TON payment checks</div>
            <h1 className="max-w-3xl text-5xl font-black leading-[.96] tracking-[-.065em] sm:text-6xl lg:text-7xl">Telegram Stars.<br /><span className="gradient-text">Bought with clarity.</span></h1>
            <p className="mt-7 max-w-xl text-lg leading-8 text-muted-foreground">Choose 50–50,000 Stars, pay once on TON, and let Starvia handle verification while you follow delivery from a private dashboard.</p>
            <div className="mt-9 flex flex-col gap-3 sm:flex-row"><Button asChild size="lg" className="h-12 rounded-full px-7"><a href="#buy-stars">Start an order <ArrowRight /></a></Button><Button asChild size="lg" variant="outline" className="h-12 rounded-full px-7"><a href="#how-it-works">See the process</a></Button></div>
            <div className="mt-9 flex flex-wrap gap-x-6 gap-y-3 text-sm font-semibold text-muted-foreground">{["No Fragment account", "No transaction hash", "Automatic volume savings"].map((item) => <span key={item} className="flex items-center gap-2"><Check className="size-4 text-violet-500" />{item}</span>)}</div>
          </div>
          <PurchaseConsole />
        </div>
      </section>

      <section className="border-y bg-muted/25"><div className="mx-auto grid max-w-7xl divide-y px-5 sm:grid-cols-3 sm:divide-x sm:divide-y-0 sm:px-8">{[[BadgeCheck, "Recipient confirmed", "Check the Telegram account before money moves."], [Radar, "Payment detected", "Wallet activity is monitored every 30 seconds."], [WalletCards, "Order tracked", "One dashboard keeps every order, old and new."]].map(([Icon, title, copy]) => { const ItemIcon = Icon as typeof BadgeCheck; return <div key={String(title)} className="px-2 py-7 sm:px-7"><ItemIcon className="size-5 text-violet-500" /><p className="mt-4 text-sm font-black">{String(title)}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{String(copy)}</p></div>; })}</div></section>

      <section id="packages" className="scroll-mt-20 py-12 sm:py-16"><div className="mx-auto max-w-7xl px-5 sm:px-8"><div className="grid gap-8 lg:grid-cols-[.8fr_1.2fr] lg:items-end"><div><p className="eyebrow">Flexible quantities</p><h2 className="section-title">A package when it fits. A custom amount when it doesn’t.</h2></div><p className="section-copy lg:ml-auto">Popular shortcuts cover the usual needs, while checkout accepts every whole-number amount from 50 through 50,000 Stars.</p></div><div className="mt-10 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">{quickPackages.map((amount) => <Link key={amount} href={`/buy?stars=${amount}`} className="group rounded-2xl border bg-card p-4 transition hover:-translate-y-1 hover:border-violet-500/35"><Star className="size-4 fill-current text-amber-500" /><p className="mt-8 text-2xl font-black">{amount.toLocaleString()}</p><p className="mt-1 text-xs text-muted-foreground">Stars</p><ArrowRight className="mt-5 size-4 text-muted-foreground transition group-hover:translate-x-1 group-hover:text-violet-500" /></Link>)}</div><div className="mt-5 flex flex-col justify-between gap-4 rounded-2xl border border-dashed bg-muted/25 p-4 sm:flex-row sm:items-center"><div><p className="font-black">Need another quantity?</p><p className="mt-1 text-sm text-muted-foreground">Enter any valid custom amount in the order console.</p></div><Button asChild variant="outline" className="rounded-full"><a href="#buy-stars">Enter custom amount</a></Button></div></div></section>

      <section id="how-it-works" className="scroll-mt-20 border-y bg-ink py-20 text-white sm:py-26"><div className="mx-auto max-w-7xl px-5 sm:px-8"><div className="grid gap-9 lg:grid-cols-[.72fr_1.28fr]"><div><p className="text-xs font-black uppercase tracking-[.2em] text-violet-300">Three clear steps</p><h2 className="mt-4 text-4xl font-black tracking-[-.05em] sm:text-5xl">Less checkout. More certainty.</h2><p className="mt-5 max-w-md text-sm leading-7 text-white/55">The interface only asks for what the order genuinely needs.</p></div><div className="grid gap-4 md:grid-cols-3">{[["01", "Confirm", "Verify the Telegram recipient and choose the Stars amount."], ["02", "Pay", "Send one exact TON or USDT payment on testnet."], ["03", "Track", "Payment verifies itself; manual Fragment delivery follows."]].map(([number, title, copy]) => <article key={number} className="rounded-[1.6rem] border border-white/10 bg-white/[.045] p-4"><span className="text-xs font-black text-violet-300">{number}</span><h3 className="mt-12 text-xl font-black">{title}</h3><p className="mt-2 text-sm leading-6 text-white/55">{copy}</p></article>)}</div></div></div></section>



      <section id="faq" className="scroll-mt-20 border-y bg-muted/25 py-12 sm:py-16"><div className="mx-auto grid max-w-6xl gap-12 px-5 sm:px-8 lg:grid-cols-[.72fr_1.28fr]"><div><p className="eyebrow">Before you buy</p><h2 className="section-title">The important answers, without the fine-print maze.</h2></div><Accordion type="single" collapsible className="rounded-[1.5rem] border bg-card px-6">{faqs.map(([question, answer], index) => <AccordionItem key={question} value={`item-${index}`}><AccordionTrigger className="py-5 text-base font-bold hover:no-underline">{question}</AccordionTrigger><AccordionContent className="max-w-2xl pb-5 leading-7 text-muted-foreground">{answer}</AccordionContent></AccordionItem>)}</Accordion></div></section>

      <footer className="border-t"><div className="mx-auto max-w-7xl px-5 py-12 sm:px-8"><div className="flex flex-col justify-between gap-8 sm:flex-row"><div><BrandMark /><p className="mt-4 max-w-md text-sm leading-6 text-muted-foreground">{STARVIA_CONFIG.subtitle}</p></div><div className="flex flex-wrap gap-x-7 gap-y-3 text-sm font-semibold text-muted-foreground"><a href="#buy-stars">Buy Stars</a><a href="#how-it-works">How it works</a><Link href="/support">Support</Link><a href="#faq">FAQ</a></div></div><div className="mt-10 flex flex-col justify-between gap-4 border-t pt-6 text-xs text-muted-foreground sm:flex-row"><p>© 2026 {STARVIA_CONFIG.siteName}. All rights reserved.</p><p className="max-w-xl sm:text-right">{STARVIA_CONFIG.independenceNotice}</p></div></div></footer>
    </main>
  );
}
