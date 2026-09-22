"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, LoaderCircle, Send } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type OrderOption = { id: string; order_number: string };

export function SupportInquiryForm({
  userId,
  defaultEmail,
  orders,
  initialOrderId,
  reportProblem = false,
}: {
  userId: string;
  defaultEmail: string;
  orders: OrderOption[];
  initialOrderId?: string;
  reportProblem?: boolean;
}) {
  const router = useRouter();
  const [issueType,setIssueType] = useState(reportProblem ? "MISSING_STARS" : "");
  const [email, setEmail] = useState(defaultEmail.toLowerCase());
  const [category, setCategory] = useState("ORDER");
  const [orderId, setOrderId] = useState(initialOrderId ?? "");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSent(false);
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || subject.trim().length < 4 || message.trim().length < 20) {
      setError("Add a valid email, a short subject, and at least 20 characters of detail.");
      return;
    }

    if (issueType && !orderId) {setError("Select the order affected by this problem.");return;}
    setSubmitting(true);
    try {
    const supabase = createClient();
    const { error: insertError } = await supabase.from("support_inquiries").insert({
      user_id: userId,
      order_id: orderId || null,
      email: normalizedEmail,
      category: issueType === "PAYMENT_PROBLEM" ? "PAYMENT" : issueType ? "DELIVERY" : category,
      issue_type: issueType || null,
      subject: subject.trim(),
      message: message.trim(),
    });
    setSubmitting(false);

    if (insertError) {
      setError("Your inquiry could not be sent. Please review the form and try again.");
      return;
    }

    setSubject("");
    setMessage("");
    setSent(true);
    router.refresh();
    } catch { setError("Your inquiry could not be sent. Your details are kept; please retry."); } finally { setSubmitting(false); }
  }

  return (
    <form onSubmit={submit} className="premium-card p-5 sm:p-8">
      <div>
        <p className="micro-label">New inquiry</p>
        <h2 className="mt-2 text-2xl font-black tracking-[-.035em]">{reportProblem ? "Report an order problem" : "Tell us what happened."}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Include the order when relevant. Never send a wallet seed phrase, private key, Telegram password, or OTP.</p>
      </div>

      <div className="mt-7 grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="support-email">Reply email</Label>
          <Input id="support-email" type="email" value={email} onChange={(event) => setEmail(event.target.value.slice(0, 254))} required className="h-12 rounded-xl" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="support-category">Category</Label>
          <select id="support-category" value={category} onChange={(event) => setCategory(event.target.value)} className="h-12 w-full rounded-xl border bg-background px-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-ring">
            <option value="ORDER">Order</option>
            <option value="PAYMENT">Payment</option>
            <option value="DELIVERY">Stars delivery</option>
            <option value="ACCOUNT">Account</option>
            <option value="OTHER">Other</option>
          </select>
        </div>
      </div>

      <div className="mt-5 space-y-2">
        <Label htmlFor="support-order">Related order <span className="font-normal text-muted-foreground">(optional)</span></Label>
        <select id="support-order" value={orderId} onChange={(event) => setOrderId(event.target.value)} className="h-12 w-full rounded-xl border bg-background px-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-ring">
          <option value="">No specific order</option>
          {orders.map((order) => <option key={order.id} value={order.id}>{order.order_number}</option>)}
        </select>
      </div>

      <div className="mt-5 space-y-2"><Label htmlFor="support-issue">Order problem</Label><select id="support-issue" value={issueType} onChange={e=>setIssueType(e.target.value)} className="h-12 w-full rounded-xl border bg-background px-3 text-sm"><option value="">General inquiry</option><option value="MISSING_STARS">Stars not received</option><option value="PAYMENT_PROBLEM">Payment problem</option><option value="WRONG_DELIVERY">Incorrect delivery</option><option value="OTHER_ORDER">Other order problem</option></select></div>
      <div className="mt-5 space-y-2">
        <Label htmlFor="support-subject">Subject</Label>
        <Input id="support-subject" value={subject} onChange={(event) => setSubject(event.target.value.slice(0, 120))} placeholder="A short summary" required minLength={4} className="h-12 rounded-xl" />
      </div>

      <div className="mt-5 space-y-2">
        <Label htmlFor="support-message">What can we help with?</Label>
        <Textarea id="support-message" value={message} onChange={(event) => setMessage(event.target.value.slice(0, 3000))} placeholder="Share the useful details, what you expected, and what you saw." required minLength={20} className="min-h-36 rounded-xl leading-6" />
        <p className="text-right text-xs text-muted-foreground">{message.length}/3000</p>
      </div>

      {error && <Alert variant="destructive" className="mt-5"><AlertTitle>Inquiry not sent</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {sent && <Alert className="mt-5 border-emerald-500/25 bg-emerald-500/8"><BadgeCheck className="text-emerald-600" /><AlertTitle>Inquiry received</AlertTitle><AlertDescription>It is now in the Starvia support queue. You can follow its status below.</AlertDescription></Alert>}

      <Button type="submit" disabled={submitting} className="mt-6 h-12 rounded-full px-7">
        {submitting ? <><LoaderCircle className="animate-spin" />Sending…</> : <><Send />Send inquiry</>}
      </Button>
    </form>
  );
}
