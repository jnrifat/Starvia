"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Save } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { QuickReplies } from "@/components/admin/quick-replies";

export function SupportInquiryActions({
  inquiryId,
  initialStatus,
  initialNote,
  isIssue=false,
  onSaved,
}: {
  inquiryId: string;
  initialStatus: string;
  initialNote: string | null;
  isIssue?:boolean;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(initialStatus);
  const [note, setNote] = useState(initialNote ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(isIssue && ["RESOLVED","CLOSED"].includes(status) && note.trim().length<3){setError("Describe the resolution before closing this report.");return;}
    setSaving(true);
    setError("");
    try {
    const supabase = createClient();
    const { error: updateError } = await supabase
      .from("support_inquiries")
      .update({ status, admin_note: note.trim() || null })
      .eq("id", inquiryId).select("id").single();
    if (updateError) {
      setError("The inquiry could not be updated.");
      return;
    }
    onSaved?.();
    router.refresh();
    } catch { setError("The inquiry could not be updated. Your draft is kept; please retry."); }
    finally { setSaving(false); }
  }

  return (
    <form onSubmit={save} className="mt-5 border-t pt-5">
      <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
        <div className="space-y-2">
          <Label htmlFor={`status-${inquiryId}`}>Status</Label>
          <select id={`status-${inquiryId}`} value={status} onChange={(event) => setStatus(event.target.value)} className="h-11 w-full rounded-xl border bg-background px-3 text-sm font-semibold">
            <option value="OPEN">Open</option>
            <option value="IN_PROGRESS">In progress</option>
            <option value="RESOLVED">Resolved</option>
            <option value="CLOSED">Closed</option>
          </select>
        </div>
        <div className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><Label htmlFor={`note-${inquiryId}`}>Customer-visible note</Label><QuickReplies disabled={saving} onInsert={text => { const next=note.trim() ? `${note.trim()}\n\n${text}` : text; if(next.length>2000){setError("That reply would exceed 2,000 characters. Shorten the note first.");return;}setNote(next); }} /></div><Textarea id={`note-${inquiryId}`} value={note} disabled={saving} onChange={(event) => setNote(event.target.value.slice(0, 2000))} placeholder="Add a short update or resolution." className="min-h-24 rounded-xl" /></div>
      </div>
      {error && <Alert variant="destructive" className="mt-4"><AlertTitle>Not saved</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      <Button type="submit" size="sm" disabled={saving} className="mt-4 rounded-full">{saving ? <><LoaderCircle className="animate-spin" />Saving…</> : <><Save />Save update</>}</Button>
    </form>
  );
}
