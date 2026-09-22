import type { SupabaseClient } from "@supabase/supabase-js";
import { CHAT_BUCKET, screenshotError, screenshotPath } from "@/lib/chat-attachments";

export type MessageDraft = { id: string; orderId: string; senderId: string; body: string; file: File | null };
export class EarlierMessageSentError extends Error {}
export async function sendOrderMessage(db: SupabaseClient, draft: MessageDraft) {
  const body = draft.body.trim();
  if ((!body && !draft.file) || body.length > 3000) throw new Error("Enter a message or choose a screenshot.");
  const path = draft.file ? screenshotPath(draft.senderId, draft.orderId, draft.id, draft.file.type) : null;
  if (draft.file && path) {
    const validation = screenshotError(draft.file);
    if (validation) throw new Error(validation);
    const upload = await db.storage.from(CHAT_BUCKET).upload(path, draft.file, { upsert: false, contentType: draft.file.type, cacheControl: "0" });
    if (upload.error) {
      // A lost upload response must be retryable without replacing a sent image.
      const existing = await db.storage.from(CHAT_BUCKET).download(path);
      if (existing.error || !existing.data || existing.data.size !== draft.file.size) throw new Error("Screenshot was not uploaded. Your draft is kept; try again.");
      const [a, b] = await Promise.all([existing.data.arrayBuffer(), draft.file.arrayBuffer()]);
      const bytes = new Uint8Array(b);
      if (!new Uint8Array(a).every((value, index) => value === bytes[index])) throw new Error("Screenshot could not be confirmed. Choose it again and retry.");
    }
  }
  const values = { id: draft.id, order_id: draft.orderId, sender_id: draft.senderId, body, attachment_path: path };
  const { error } = await db.from("order_messages").insert(values);
  if (error) {
    const receipt = await db.from("order_messages").select("id,order_id,sender_id,body,attachment_path").eq("id", draft.id).maybeSingle();
    const saved = receipt.data;
    if (!receipt.error && saved && saved.id === values.id && saved.order_id === values.order_id && saved.sender_id === values.sender_id && saved.body === body && saved.attachment_path === path) return;
    if (!receipt.error && saved?.sender_id === draft.senderId && saved.order_id === draft.orderId) throw new EarlierMessageSentError("Your earlier message was already sent. Review it above before sending this edited draft.");
    throw new Error(error.code === "23514" ? "Please wait a few seconds, then retry sending your message." : "Message was not sent. Your draft is kept; try again.");
  }
}
