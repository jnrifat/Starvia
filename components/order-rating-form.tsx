"use client";

import { FormEvent, useState } from "react";
import { BadgeCheck, LoaderCircle, MessageSquareText, Star } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type ExistingRating = {
  rating: number;
  feedback: string | null;
  updated_at: string;
} | null;

export function OrderRatingForm({
  orderId,
  userId,
  existingRating,
}: {
  orderId: string;
  userId: string;
  existingRating: ExistingRating;
}) {
  const [rating, setRating] = useState(existingRating?.rating ?? 0);
  const [feedback, setFeedback] = useState(existingRating?.feedback ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(Boolean(existingRating));
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (rating < 1 || rating > 5 || saving) return;
    setSaving(true);
    setError("");

    const supabase = createClient();
    const { error: saveError } = await supabase.from("order_ratings").upsert({
      order_id: orderId,
      user_id: userId,
      rating,
      feedback: feedback.trim() || null,
    }, { onConflict: "order_id" });

    setSaving(false);
    if (saveError) {
      setError("Your rating could not be saved. Please refresh and try again.");
      return;
    }
    setSaved(true);
  }

  return (
    <section className="rounded-[1.7rem] border border-amber-500/20 bg-card p-5 shadow-sm sm:p-7">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-300"><MessageSquareText className="size-5" /></span>
        <div><h2 className="font-black">Rate this delivery</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">Your feedback helps the team improve delivery quality.</p></div>
      </div>

      <form onSubmit={submit} className="mt-5">
        <fieldset>
          <legend className="text-sm font-bold">Delivery rating</legend>
          <div className="mt-2 flex gap-1" aria-label="Choose a rating from one to five stars">
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => { setRating(value); setSaved(false); }}
                aria-label={`${value} star${value === 1 ? "" : "s"}`}
                aria-pressed={rating === value}
                className="grid size-10 place-items-center rounded-xl transition hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <Star className={`size-6 ${value <= rating ? "fill-amber-400 text-amber-500" : "text-muted-foreground/45"}`} />
              </button>
            ))}
          </div>
        </fieldset>

        <div className="mt-4">
          <Label htmlFor={`rating-feedback-${orderId}`}>Short note <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Textarea
            id={`rating-feedback-${orderId}`}
            value={feedback}
            onChange={(event) => { setFeedback(event.target.value.slice(0, 500)); setSaved(false); }}
            placeholder="What went well, or what could be better?"
            rows={3}
            className="mt-2 resize-none rounded-xl"
          />
          <p className="mt-1 text-right text-[11px] text-muted-foreground">{feedback.length}/500</p>
        </div>

        {error && <Alert variant="destructive" className="mt-4 border-destructive/30 bg-destructive/6"><AlertTitle>Rating not saved</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
        {saved && !error && <div className="mt-4 flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-300"><BadgeCheck className="size-4" /> Thank you. Your rating is saved.</div>}

        <Button type="submit" disabled={rating === 0 || saving || saved} className="mt-4 rounded-full bg-amber-500 px-5 text-slate-950 hover:bg-amber-400">
          {saving ? <><LoaderCircle className="animate-spin" /> Saving…</> : saved ? "Rating saved" : "Save rating"}
        </Button>
      </form>
    </section>
  );
}
