"use client";

import { FormEvent, useEffect, useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter } from "@/components/ui/alert-dialog";
import { useRouter } from "next/navigation";
import { BadgeCheck, CalendarDays, CheckCircle2, CircleDollarSign, Clock3, ExternalLink, FileCheck2, HandCoins, LoaderCircle, Radio, ReceiptText, Send, ShieldCheck, WalletCards, X } from "lucide-react";
import { TonConnectButton, TonConnectUIProvider, useIsConnectionRestored, useTonConnectUI, useTonWallet } from "@tonconnect/ui-react";
import { createClient } from "@/lib/supabase/client";
import { money } from "@/lib/admin-profit-sharing";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

const manifestUrl = "https://starvia.nayem199918.chatgpt.site/tonconnect-manifest.json";
const recoveryKey = (intentId: string) => `starvia:testnet-ton-payout:${intentId}`;

export type PayoutPreview = {
  admin_id: string;
  display_name: string;
  completed_orders: number;
  order_commission_usd: number;
  extra_compensation_usd: number;
  reward_funding_usd: number;
  payable_usd: number;
  reserved_usd: number;
  account_balance_usd: number;
  settled_usd: number;
  payout_ton_address: string | null;
};

export type PayoutSettlement = {
  id: string;
  settlement_number: string;
  admin_id: string;
  period_month: string;
  order_commission_usd: number;
  extra_compensation_usd: number;
  reward_funding_usd: number;
  total_usd: number;
  payout_asset: "USDT" | "GRAM";
  payout_amount: number;
  payout_reference: string | null;
  payout_network: string | null;
  payout_explorer_url: string | null;
  transaction_comment: string | null;
  transfer_method: "MANUAL_RECORD" | "TON_CONNECT";
  note: string | null;
  settled_at: string;
};

export type PayoutTransferIntent = {
  id: string;
  adminId: string;
  periodMonth: string;
  status: "AWAITING_WALLET" | "BROADCAST";
  rewardFundingUsd: string;
  totalUsd: string;
  payoutAmount: string;
  payoutAmountNano: string;
  sourceAddress: string;
  sourceAddressRaw: string;
  destinationAddress: string;
  transactionComment: string | null;
  transactionPayload: string | null;
  expiresAt: string;
  createdAt: string;
};

type CommerceResponse = {
  intent?: {
    id: string;
    adminId: string;
    periodMonth: string;
    totalUsd: string;
    rewardFundingUsd: string;
    payoutAmount: string;
    payoutAmountNano: string;
    sourceAddress: string;
    sourceAddressRaw: string;
    destinationAddress: string;
    transactionComment: string | null;
    transactionPayload: string | null;
    expiresAt: string;
  };
  pending?: boolean;
  message?: string;
  error?: string;
};

async function invoke(body: Record<string, unknown>) {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke<CommerceResponse>(
    "master-admin-manage-commerce",
    { body },
  );
  if (error || data?.error) {
    const context = (error as { context?: Response } | null)?.context;
    const payload = context ? await context.clone().json().catch(() => null) as { error?: string } | null : null;
    throw new Error(payload?.error ?? data?.error ?? "The payout action could not be completed.");
  }
  return data;
}

function shorten(value: string | null) {
  if (!value) return "Not configured";
  return `${value.slice(0, 6)}…${value.slice(-6)}`;
}

function PayoutSettlementInner({
  month,
  preview,
  settlements,
  activeTransfers,
  companyWalletAddress,
  tonNetwork,
  initialAdminId,
}: {
  month: string;
  initialAdminId?: string;
  preview: PayoutPreview[];
  settlements: PayoutSettlement[];
  activeTransfers: PayoutTransferIntent[];
  companyWalletAddress: string | null;
  tonNetwork: string;
}) {
  const router = useRouter();
  const wallet = useTonWallet();
  const restored = useIsConnectionRestored();
  const [tonConnectUi] = useTonConnectUI();
  const [selectedAdmin, setSelectedAdmin] = useState(initialAdminId ? (preview.some((row) => row.admin_id === initialAdminId) ? initialAdminId : "") : (preview.find((row) => row.payable_usd > 0)?.admin_id ?? preview[0]?.admin_id ?? ""));
  const [manualAsset, setManualAsset] = useState<"USDT" | "GRAM">("USDT");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState("");
  const [reviewIntent,setReviewIntent] = useState<PayoutTransferIntent | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [currentTimeMs, setCurrentTimeMs] = useState<number | null>(null);
  const selected = preview.find((row) => row.admin_id === selectedAdmin);
  const blockedReason = !selected ? "Choose an administrator." : selected.payable_usd <= 0 ? "This administrator has no positive balance available." : !selected.payout_ton_address ? "Ask this administrator to save a testnet payout address in My earnings." : tonNetwork !== "testnet" ? "Configure the company wallet for TON testnet." : !companyWalletAddress ? "Save the company payout address first." : !restored ? "Restoring the wallet connection…" : !wallet ? "Connect the company testnet wallet above." : String(wallet.account.chain)!=="-3" ? "Switch the connected wallet to TON testnet." : null;
  const selectedTransfer = activeTransfers.find((intent) => intent.adminId === selectedAdmin);
  const payoutReadyTotal = preview.reduce((sum, row) => sum + Math.max(0, row.payable_usd), 0);
  const rewardFundingTotal = preview.reduce((sum, row) => sum + row.reward_funding_usd, 0);
  const adminDebtTotal = preview.reduce((sum, row) => sum + Math.max(0, -row.account_balance_usd), 0);
  const settledTotal = preview.reduce((sum, row) => sum + row.settled_usd, 0);

  useEffect(() => {
    const refreshClock = () => setCurrentTimeMs(Date.now());
    refreshClock();
    const timer = window.setInterval(refreshClock, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  function resetFeedback() {
    setError("");
    setMessage("");
  }

  function validateConnectedCompanyWallet(intent: Pick<PayoutTransferIntent, "sourceAddressRaw">) {
    if (!restored || !wallet) throw new Error("Connect the Starvia company testnet wallet first.");
    if (String(wallet.account.chain) !== "-3") throw new Error("The connected wallet is not using TON testnet.");
    if (wallet.account.address.toLowerCase() !== intent.sourceAddressRaw.toLowerCase()) {
      throw new Error("The connected wallet is not Starvia's configured company wallet.");
    }
  }

  async function signAndSend(intent: PayoutTransferIntent) {
    let externalMessageBoc: string | null = null;
    try { externalMessageBoc = window.localStorage.getItem(recoveryKey(intent.id)); } catch { /* Private browsing may disable storage. */ }
    setPending(`send-${intent.id}`);
    resetFeedback();
    try {
      if (!externalMessageBoc) {
        validateConnectedCompanyWallet(intent);
        if (intent.transactionComment && !intent.transactionPayload) {
          throw new Error("The payout comment could not be loaded. Refresh this page before sending.");
        }
        const result = await tonConnectUi.sendTransaction({
          validUntil: Math.floor(new Date(intent.expiresAt).getTime() / 1000),
          network: "-3",
          from: wallet!.account.address,
          messages: [{
            address: intent.destinationAddress, amount: intent.payoutAmountNano,
            ...(intent.transactionPayload
              ? { payload: intent.transactionPayload }
              : {}),
          }],
        });
        externalMessageBoc = result.boc;
        try { window.localStorage.setItem(recoveryKey(intent.id), externalMessageBoc); } catch { /* The server will persist it next. */ }
      }
      const data = await invoke({
        action: "CONFIRM_TESTNET_TON_PAYOUT",
        intentId: intent.id,
        externalMessageBoc,
      });
      try { window.localStorage.removeItem(recoveryKey(intent.id)); } catch { /* No recovery item was available. */ }
      setMessage(data?.message ?? "Testnet TON payout sent.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The company wallet did not complete the payout request.");
      router.refresh();
    } finally {
      setPending("");
    }
  }

  async function prepareAndSend() {
    if (!selected || selected.payable_usd <= 0) return;
    if (!selected.payout_ton_address) {
      setError("This administrator must save a testnet TON payout wallet first.");
      return;
    }
    if (!wallet) {
      setError("Connect the Starvia company testnet wallet first.");
      return;
    }
    setPending("prepare");
    resetFeedback();
    try {
      const data = await invoke({
        action: "PREPARE_TESTNET_TON_PAYOUT",
        requestKey: crypto.randomUUID(),
        adminId: selected.admin_id,
        periodMonth: `${month}-01`,
        transactionCommentSupported: true,
        note,
      });
      if (!data?.intent) throw new Error("Starvia could not prepare the TON payout.");
      const intent: PayoutTransferIntent = {
        ...data.intent,
        status: "AWAITING_WALLET",
        createdAt: new Date().toISOString(),
      };
      try {
        validateConnectedCompanyWallet(intent);
      } catch (cause) {
        await invoke({ action: "CANCEL_TESTNET_TON_PAYOUT", intentId: intent.id }).catch(() => null);
        throw cause;
      }
      setPending("");
      setReviewIntent(intent);
      router.refresh();
    } catch (cause) {
      setPending("");
      setError(cause instanceof Error ? cause.message : "The payout could not be prepared.");
      router.refresh();
    }
  }

  async function checkConfirmation(intentId: string) {
    setPending(`check-${intentId}`);
    resetFeedback();
    try {
      const data = await invoke({ action: "CONFIRM_TESTNET_TON_PAYOUT", intentId });
      setMessage(data?.message ?? "Confirmation checked.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The TON confirmation could not be checked.");
    } finally {
      setPending("");
    }
  }

  async function cancelTransfer(intentId: string) {
    setPending(`cancel-${intentId}`);
    resetFeedback();
    try {
      const data = await invoke({ action: "CANCEL_TESTNET_TON_PAYOUT", intentId });
      try { window.localStorage.removeItem(recoveryKey(intentId)); } catch { /* No recovery item was available. */ }
      setMessage(data?.message ?? "Payout request cancelled.");
      router.refresh();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The payout request could not be cancelled.");
          return false;
    } finally {
      setPending("");
    }
  }

  async function recordManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || selected.payable_usd <= 0) return;
    setPending("manual");
    resetFeedback();
    try {
      const data = await invoke({
        action: "CREATE_PAYOUT_SETTLEMENT",
        requestKey: crypto.randomUUID(),
        adminId: selected.admin_id,
        periodMonth: `${month}-01`,
        payoutAsset: manualAsset,
        payoutReference: reference,
        note,
      });
      setReference("");
      setNote("");
      setMessage(data?.message ?? "External payout recorded.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The external payout could not be recorded.");
    } finally {
      setPending("");
    }
  }

  return (
    <div className="space-y-6">
      <ol aria-label="Payout steps" className="grid grid-cols-2 gap-2 rounded-xl border bg-background p-4 text-sm sm:grid-cols-5">{["1. Choose admin","2. Check wallet","3. Review transfer","4. Sign in wallet","5. Confirm payment"].map(step=><li key={step} className="rounded-lg bg-muted/40 p-3 font-semibold">{step}</li>)}</ol>
      <AlertDialog open={!!reviewIntent} onOpenChange={open=>{if(!open && !pending)setReviewIntent(null);}}><AlertDialogContent className="max-h-[90dvh] overflow-y-auto"><AlertDialogHeader><AlertDialogTitle>Review testnet TON payout</AlertDialogTitle><AlertDialogDescription>Review the exact transfer before opening your wallet. No funds move until you sign.</AlertDialogDescription></AlertDialogHeader>{reviewIntent && <dl className="space-y-3 text-sm"><div><dt className="text-muted-foreground">To administrator</dt><dd className="font-bold">{preview.find(row=>row.admin_id===reviewIntent.adminId)?.display_name}</dd><dd className="break-all font-mono">{reviewIntent.destinationAddress}</dd></div><div><dt className="text-muted-foreground">From company wallet</dt><dd className="break-all font-mono">{reviewIntent.sourceAddress}</dd></div><div><dt className="text-muted-foreground">Exact amount · TON testnet</dt><dd className="text-2xl font-bold">{reviewIntent.payoutAmount} TON</dd><dd>{money(Number(reviewIntent.totalUsd))} · wallet network fee is additional</dd></div><div><dt className="text-muted-foreground">Public comment</dt><dd className="break-words">{reviewIntent.transactionComment ?? "Legacy transfer"}</dd></div><div><dt className="text-muted-foreground">Sign before</dt><dd>{new Date(reviewIntent.expiresAt).toLocaleString()}</dd></div></dl>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}<AlertDialogFooter><Button variant="outline" disabled={!!pending} onClick={async()=>{if(reviewIntent){if(await cancelTransfer(reviewIntent.id))setReviewIntent(null);}}}>Cancel request</Button><Button disabled={!!pending} onClick={async()=>{if(reviewIntent){const intent=reviewIntent;setReviewIntent(null);await signAndSend(intent);}}}>Open wallet to sign</Button></AlertDialogFooter></AlertDialogContent></AlertDialog>
      {(message || error) && <Alert variant={error ? "destructive" : "default"} className={error ? "border-destructive/30 bg-destructive/6" : "border-emerald-500/25 bg-emerald-500/7"}><BadgeCheck /><AlertTitle>{error ? "Payout not completed" : "Payout updated"}</AlertTitle><AlertDescription>{error || message}</AlertDescription></Alert>}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="text-xs font-bold text-muted-foreground">Payout ready</p><p className="mt-3 text-2xl font-black">{money(payoutReadyTotal)}</p><p className="mt-1 text-xs text-muted-foreground">Commission + pending rewards and tips, minus reward funding</p></div>
        <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="text-xs font-bold text-muted-foreground">Reward funding</p><p className="mt-3 text-2xl font-black">{money(rewardFundingTotal)}</p><p className="mt-1 text-xs text-muted-foreground">Unsettled 60% regular-admin shares</p></div>
        <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="text-xs font-bold text-muted-foreground">Negative balances</p><p className="mt-3 text-2xl font-black">{money(adminDebtTotal)}</p><p className="mt-1 text-xs text-muted-foreground">Debt carried into future earnings</p></div>
        <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="text-xs font-bold text-muted-foreground">Already settled</p><p className="mt-3 text-2xl font-black">{money(settledTotal)}</p><p className="mt-1 text-xs text-muted-foreground">Confirmed or externally recorded</p></div>
        <div className="rounded-2xl border bg-background p-5 shadow-sm"><p className="text-xs font-bold text-muted-foreground">Admin wallets</p><p className="mt-3 text-2xl font-black">{preview.filter((row) => row.payout_ton_address).length}/{preview.length}</p><p className="mt-1 text-xs text-muted-foreground">Testnet payout addresses configured</p></div>
      </section>

      <section className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="eyebrow">Carry-forward accounts</p><h2 className="mt-2 text-2xl font-black">Administrator balances</h2><p className="mt-1 text-sm text-muted-foreground">All unsettled sources through this statement month are included. Reward costs remain as debt until earnings cover them.</p></div><Badge variant="outline" className="w-fit rounded-full"><CalendarDays className="size-3.5" /> Through {month}</Badge></div>
        <div className="mt-6 overflow-x-auto rounded-2xl border">
          <Table><TableHeader><TableRow><TableHead>Administrator</TableHead><TableHead>Payout wallet</TableHead><TableHead className="text-right">Orders</TableHead><TableHead className="text-right">Commission</TableHead><TableHead className="text-right">Rewards &amp; tips</TableHead><TableHead className="text-right">Reward cost</TableHead><TableHead className="text-right">Account balance</TableHead><TableHead className="text-right">Available</TableHead><TableHead className="text-right">Settled this month</TableHead></TableRow></TableHeader><TableBody>{preview.map((row) => {
            const transfer = activeTransfers.find((intent) => intent.adminId === row.admin_id);
            return <TableRow key={row.admin_id} className={selectedAdmin === row.admin_id ? "bg-violet-500/5" : ""}><TableCell><button type="button" onClick={() => setSelectedAdmin(row.admin_id)} className="text-left font-black hover:text-violet-600">{row.display_name}<span className="mt-1 block font-mono text-xs font-normal text-muted-foreground">{row.admin_id.slice(0, 12)}</span></button></TableCell><TableCell><p className={`font-mono text-xs font-bold ${row.payout_ton_address ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>{shorten(row.payout_ton_address)}</p>{transfer && <Badge variant="outline" className="mt-1 rounded-full text-xs"><Clock3 className="size-3" /> Transfer active</Badge>}</TableCell><TableCell className="text-right font-bold">{row.completed_orders}</TableCell><TableCell className="text-right font-bold">{money(row.order_commission_usd)}</TableCell><TableCell className="text-right font-bold">{money(row.extra_compensation_usd)}</TableCell><TableCell className="text-right font-bold text-amber-700 dark:text-amber-300">−{money(row.reward_funding_usd)}</TableCell><TableCell className={`text-right font-black ${row.account_balance_usd < 0 ? "text-rose-700 dark:text-rose-300" : "text-cyan-700 dark:text-cyan-300"}`}>{money(row.account_balance_usd)}</TableCell><TableCell className="text-right font-black">{money(row.payable_usd)}</TableCell><TableCell className="text-right font-bold text-emerald-700 dark:text-emerald-300">{money(row.settled_usd)}</TableCell></TableRow>;
          })}{preview.length === 0 && <TableRow><TableCell colSpan={9} className="h-32 text-center text-muted-foreground">No regular administrators found.</TableCell></TableRow>}</TableBody></Table>
        </div>
      </section>

      {activeTransfers.length > 0 && <section className="rounded-[1.8rem] border border-amber-500/20 bg-amber-500/5 p-5 shadow-sm sm:p-7"><div className="flex items-start gap-3"><span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-amber-500/12 text-amber-700 dark:text-amber-300"><Radio className="size-5" /></span><div><p className="eyebrow">In progress</p><h2 className="mt-1 text-xl font-black">Testnet TON transfers</h2><p className="mt-1 text-sm text-muted-foreground">A broadcast transfer remains reserved until its exact outgoing message is confirmed.</p></div></div><div className="mt-5 grid gap-3 lg:grid-cols-2">{activeTransfers.map((intent) => {
        const admin = preview.find((row) => row.admin_id === intent.adminId);
        const expired = intent.status === "AWAITING_WALLET" && currentTimeMs !== null
          && new Date(intent.expiresAt).getTime() <= currentTimeMs;
        return <article key={intent.id} className="rounded-2xl border bg-background p-4">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-black">{admin?.display_name ?? "Administrator"}</p><p className="mt-1 font-mono text-xs text-muted-foreground">{shorten(intent.destinationAddress)} · {intent.periodMonth.slice(0, 7)}</p></div><Badge className={`rounded-full ${intent.status === "BROADCAST" ? "bg-cyan-600 text-white" : "bg-amber-500 text-slate-950"}`}>{intent.status === "BROADCAST" ? "Broadcast" : expired ? "Expired" : "Awaiting wallet"}</Badge></div>
          <div className="mt-4 flex items-end justify-between gap-4 rounded-xl bg-muted/45 p-3"><div><p className="text-xs font-bold text-muted-foreground">Exact transfer</p><p className="mt-1 text-lg font-black">{Number(intent.payoutAmount).toLocaleString(undefined, { maximumFractionDigits: 9 })} TON</p></div><div className="text-right"><p className="text-xs font-bold text-muted-foreground">{money(Number(intent.totalUsd))}</p><p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{money(Number(intent.rewardFundingUsd))} reward cost included</p></div></div>
          {intent.transactionComment && <div className="mt-3 rounded-xl border border-cyan-500/15 bg-cyan-500/5 p-3"><p className="text-xs font-black uppercase tracking-[.15em] text-cyan-700 dark:text-cyan-300">Public TON comment</p><p className="mt-1 break-words font-mono text-xs leading-5 text-muted-foreground">{intent.transactionComment}</p></div>}
          <div className="mt-4 flex flex-wrap gap-2">{intent.status === "AWAITING_WALLET" && !expired && <Button size="sm" disabled={pending !== ""} onClick={() => {resetFeedback();setReviewIntent(intent);}} className="rounded-full"><Send />{pending === `send-${intent.id}` ? "Opening wallet…" : "Sign or resume"}</Button>}{intent.status === "BROADCAST" && <Button size="sm" disabled={pending !== ""} onClick={() => void checkConfirmation(intent.id)} className="rounded-full"><CheckCircle2 />{pending === `check-${intent.id}` ? "Checking…" : "Check confirmation"}</Button>}{intent.status === "AWAITING_WALLET" && <Button size="sm" variant="outline" disabled={pending !== ""} onClick={() => void cancelTransfer(intent.id)} className="rounded-full text-muted-foreground"><X />{pending === `cancel-${intent.id}` ? "Cancelling…" : "Cancel request"}</Button>}</div>
        </article>;
      })}</div></section>}

      <Tabs defaultValue="wallet" className="w-full">
        <TabsList className="grid h-auto w-full grid-cols-2 rounded-2xl p-1 sm:w-[520px]"><TabsTrigger value="wallet" className="min-h-11 rounded-xl"><WalletCards /> Send testnet TON</TabsTrigger><TabsTrigger value="manual" className="min-h-11 rounded-xl"><FileCheck2 /> Record external payout</TabsTrigger></TabsList>
        <TabsContent value="wallet" className="mt-4">
          <section className="grid gap-6 lg:grid-cols-[.88fr_1.12fr]">
            <div className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7"><div className="flex items-start gap-3"><span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-violet-500/10 text-violet-700 dark:text-violet-300"><WalletCards className="size-5" /></span><div><p className="eyebrow">Company signing wallet</p><h2 className="mt-1 text-xl font-black">Connect Starvia’s testnet wallet</h2></div></div><div className="mt-5 rounded-2xl border bg-muted/35 p-4"><p className="text-xs font-bold text-muted-foreground">Configured company address</p><p className="mt-2 break-all font-mono text-xs font-black">{companyWalletAddress ?? "Not configured"}</p><p className="mt-2 text-xs text-muted-foreground">Network: <b>{tonNetwork}</b></p></div><div className="mt-5"><TonConnectButton /></div><div className="mt-5 space-y-2 text-xs leading-5 text-muted-foreground"><p className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />The wallet keeps the private key and asks you to approve the exact destination and amount.</p><p className="flex gap-2"><Radio className="mt-0.5 size-4 shrink-0 text-cyan-600" />Starvia accepts only the configured company address on TON testnet.</p></div></div>

            <div className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7"><div className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"><Send className="size-5" /></span><div><p className="eyebrow">On-chain payout</p><h2 className="mt-1 text-xl font-black">Send and settle</h2></div></div><div className="mt-6"><Label>Administrator</Label><Select value={selectedAdmin} onValueChange={setSelectedAdmin}><SelectTrigger className="mt-2 h-11 w-full rounded-xl"><SelectValue placeholder="Choose an admin" /></SelectTrigger><SelectContent>{preview.map((row) => <SelectItem key={row.admin_id} value={row.admin_id}>{row.display_name} · {money(row.payable_usd)}</SelectItem>)}</SelectContent></Select></div>{selected && <div className="mt-4 rounded-2xl bg-muted/45 p-4"><div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold text-muted-foreground">Available payout</p><p className={`mt-2 text-3xl font-black ${selected.payable_usd < 0 ? "text-rose-700 dark:text-rose-300" : ""}`}>{money(selected.payable_usd)}</p></div><div className="text-right"><p className="text-xs font-bold text-muted-foreground">Admin wallet</p><p className={`mt-2 font-mono text-xs font-black ${selected.payout_ton_address ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>{shorten(selected.payout_ton_address)}</p></div></div><div className="mt-3 grid grid-cols-3 gap-2 border-t pt-3 text-xs"><div><p className="text-muted-foreground">Commission</p><p className="mt-1 font-black">{money(selected.order_commission_usd)}</p></div><div><p className="text-muted-foreground">Extras</p><p className="mt-1 font-black">{money(selected.extra_compensation_usd)}</p></div><div><p className="text-muted-foreground">Reward cost</p><p className="mt-1 font-black text-amber-700 dark:text-amber-300">−{money(selected.reward_funding_usd)}</p></div></div><p className="mt-3 border-t pt-3 text-xs text-muted-foreground">The live TON/USD rate is locked when you continue. Starvia verifies the company balance before opening the wallet.</p></div>}<div className="mt-4"><Label htmlFor="ton-payout-note">Internal settlement note <span className="font-normal text-muted-foreground">(optional)</span></Label><Textarea id="ton-payout-note" value={note} onChange={(event) => setNote(event.target.value.slice(0, 300))} placeholder="Private payout note" className="mt-2 min-h-20 rounded-xl" /><p className="mt-2 text-xs leading-5 text-muted-foreground">Starvia also adds a public TON comment with the payout period, USD value, and reference. The internal note is not published on-chain.</p></div>{selectedTransfer && <Alert className="mt-4 border-amber-500/25 bg-amber-500/7"><Clock3 /><AlertTitle>Transfer already active</AlertTitle><AlertDescription>Finish or cancel the active request above before preparing another payout for this administrator.</AlertDescription></Alert>}{blockedReason && <p role="status" className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm">{blockedReason}</p>}<Button type="button" onClick={() => void prepareAndSend()} disabled={pending !== "" || !!blockedReason || !!selectedTransfer} className="mt-5 w-full rounded-full bg-violet-600 text-white hover:bg-violet-700">{pending === "prepare" ? <><LoaderCircle className="animate-spin" /> Preparing exact amount…</> : <><Send /> Review payout</>}</Button><p className="mt-3 text-xs leading-5 text-muted-foreground">The settlement is created only after Starvia finds the exact outgoing testnet transaction from the company wallet.</p></div>
          </section>
        </TabsContent>

        <TabsContent value="manual" className="mt-4">
          <form onSubmit={recordManual} className="max-w-2xl rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7"><div className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-slate-500/10 text-slate-700 dark:text-slate-300"><HandCoins className="size-5" /></span><div><p className="eyebrow">Accounting only</p><h2 className="mt-1 text-xl font-black">Record an externally sent payout</h2></div></div><Alert className="mt-5 border-amber-500/25 bg-amber-500/7"><ShieldCheck /><AlertTitle>This does not transfer funds</AlertTitle><AlertDescription>Use this only after paying outside Starvia. For an in-app testnet TON transfer, use the first tab.</AlertDescription></Alert><div className="mt-5"><Label>Administrator</Label><Select value={selectedAdmin} onValueChange={setSelectedAdmin}><SelectTrigger className="mt-2 h-11 w-full rounded-xl"><SelectValue placeholder="Choose an admin" /></SelectTrigger><SelectContent>{preview.map((row) => <SelectItem key={row.admin_id} value={row.admin_id}>{row.display_name} · {money(row.payable_usd)}</SelectItem>)}</SelectContent></Select></div>{selected && <div className="mt-4 rounded-2xl bg-muted/45 p-4"><p className="text-xs font-bold text-muted-foreground">Amount to record</p><p className="mt-2 text-3xl font-black">{money(selected.payable_usd)}</p></div>}<div className="mt-4"><Label>Payout asset</Label><Select value={manualAsset} onValueChange={(value) => setManualAsset(value as "USDT" | "GRAM")}><SelectTrigger className="mt-2 h-11 w-full rounded-xl"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="USDT">USDT on TON</SelectItem><SelectItem value="GRAM">TON</SelectItem></SelectContent></Select></div><div className="mt-4"><Label htmlFor="payout-reference">Transaction hash or reference</Label><Input id="payout-reference" value={reference} onChange={(event) => setReference(event.target.value.slice(0, 180))} required minLength={3} placeholder="Transaction hash or internal reference" className="mt-2 h-11 rounded-xl" /></div><div className="mt-4"><Label htmlFor="manual-payout-note">Note <span className="font-normal text-muted-foreground">(optional)</span></Label><Textarea id="manual-payout-note" value={note} onChange={(event) => setNote(event.target.value.slice(0, 300))} placeholder="Short settlement note" className="mt-2 min-h-20 rounded-xl" /></div><Button type="submit" disabled={pending !== "" || !selected || selected.payable_usd <= 0 || !!selectedTransfer} className="mt-5 w-full rounded-full">{pending === "manual" ? <><LoaderCircle className="animate-spin" /> Recording…</> : <><FileCheck2 /> Record as externally settled</>}</Button></form>
        </TabsContent>
      </Tabs>

      <section className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7"><div className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-violet-500/10 text-violet-700 dark:text-violet-300"><ReceiptText className="size-5" /></span><div><p className="eyebrow">Settlement ledger</p><h2 className="mt-1 text-xl font-black">Confirmed payouts</h2></div></div><div className="mt-6 space-y-3">{settlements.map((settlement) => { const admin = preview.find((row) => row.admin_id === settlement.admin_id); return <article key={settlement.id} className="rounded-2xl border p-4"><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start"><div><div className="flex flex-wrap items-center gap-2"><p className="font-black">{admin?.display_name ?? settlement.admin_id.slice(0, 12)}</p><Badge variant="outline" className="rounded-full text-xs">{settlement.transfer_method === "TON_CONNECT" ? "On-chain" : "External record"}</Badge></div><p className="mt-1 break-all font-mono text-xs text-muted-foreground">{settlement.settlement_number}</p></div><div className="sm:text-right"><p className="font-black text-emerald-700 dark:text-emerald-300">{settlement.payout_amount.toLocaleString(undefined, { maximumFractionDigits: 9 })} {settlement.payout_asset === "GRAM" ? "TON" : "USDT"}</p><p className="mt-1 text-xs text-muted-foreground">{money(settlement.total_usd)} USD value</p></div></div><div className="mt-3 grid grid-cols-3 gap-2 text-xs"><div className="rounded-xl bg-muted/45 p-3"><p className="text-muted-foreground">Commission</p><p className="mt-1 font-black">{money(settlement.order_commission_usd)}</p></div><div className="rounded-xl bg-muted/45 p-3"><p className="text-muted-foreground">Rewards &amp; tips</p><p className="mt-1 font-black">{money(settlement.extra_compensation_usd)}</p></div><div className="rounded-xl bg-muted/45 p-3"><p className="text-muted-foreground">Reward funding</p><p className="mt-1 font-black text-amber-700 dark:text-amber-300">−{money(settlement.reward_funding_usd)}</p></div></div><div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground"><span>{new Date(settlement.settled_at).toLocaleString()}</span>{settlement.payout_reference && <span className="font-mono">{shorten(settlement.payout_reference)}</span>}{settlement.payout_explorer_url && <a href={settlement.payout_explorer_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-cyan-700 hover:underline dark:text-cyan-300">Open testnet transaction <ExternalLink className="size-3" /></a>}</div>{settlement.transaction_comment && <div className="mt-3 rounded-xl bg-cyan-500/5 p-3"><p className="text-xs font-black uppercase tracking-[.15em] text-cyan-700 dark:text-cyan-300">On-chain comment</p><p className="mt-1 break-words font-mono text-xs leading-5 text-muted-foreground">{settlement.transaction_comment}</p></div>}{settlement.note && <p className="mt-2 text-xs leading-5 text-muted-foreground">{settlement.note}</p>}</article>; })}{settlements.length === 0 && <div className="rounded-2xl border border-dashed px-5 py-14 text-center"><CircleDollarSign className="mx-auto size-7 text-muted-foreground" /><p className="mt-3 font-black">No payouts recorded for this month</p><p className="mt-1 text-sm text-muted-foreground">Confirmed transfers and external settlement records will remain here.</p></div>}</div></section>
    </div>
  );
}

export function PayoutSettlementActions(props: {
  month: string;
  initialAdminId?: string;
  preview: PayoutPreview[];
  settlements: PayoutSettlement[];
  activeTransfers: PayoutTransferIntent[];
  companyWalletAddress: string | null;
  tonNetwork: string;
}) {
  return <TonConnectUIProvider manifestUrl={manifestUrl}><PayoutSettlementInner {...props} /></TonConnectUIProvider>;
}
