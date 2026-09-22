"use client";
import { useEffect, useMemo, useState } from "react";
import { ImageIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { CHAT_BUCKET } from "@/lib/chat-attachments";
import { Button } from "@/components/ui/button";

export function ChatScreenshot({ path }: { path: string }) {
  const db = useMemo(() => createClient(), []);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  async function open() {
    setBusy(true); setError("");
    try {
      // Authenticated download rechecks RLS; no shareable signed URL is issued.
      const { data, error } = await db.storage.from(CHAT_BUCKET).download(path);
      if (error || !data) throw new Error("Screenshot could not open. Please retry.");
      setUrl(URL.createObjectURL(data));
    } catch (e) { setError(e instanceof Error ? e.message : "Screenshot unavailable."); }
    finally { setBusy(false); }
  }
  return <div className="mt-3">{url ? <a href={url} target="_blank" rel="noreferrer" aria-label="Open screenshot at full size"><img src={url} alt="Screenshot attached to this order message" className="max-h-80 max-w-full rounded-lg border object-contain" /></a> : <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void open()}><ImageIcon />{busy ? "Opening…" : "View screenshot"}</Button>}{error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}</div>;
}
