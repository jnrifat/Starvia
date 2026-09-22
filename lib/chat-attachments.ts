export const CHAT_BUCKET = "order-screenshots";
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const extensions: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export function screenshotError(file: Pick<File, "size" | "type">): string | null {
  if (!extensions[file.type]) return "Choose a PNG, JPG or WebP screenshot.";
  if (file.size < 1 || file.size > MAX_SCREENSHOT_BYTES) return "Screenshots must be between 1 byte and 5 MB.";
  return null;
}

export function screenshotPath(senderId: string, orderId: string, messageId: string, mime: string) {
  if (!extensions[mime]) throw new Error("Unsupported screenshot type.");
  return `${senderId}/${orderId}_${messageId}.${extensions[mime]}`;
}
