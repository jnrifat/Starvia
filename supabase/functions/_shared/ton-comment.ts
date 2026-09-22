import { beginCell } from "@ton/core";

// Use only in server/Edge code. @ton/core requires Node's Buffer at import time.
// The browser forwards this encoded payload unchanged to the signing wallet.
export function encodeTonComment(comment: string | null): string | null {
  if (!comment) return null;
  return beginCell().storeUint(0, 32).storeStringTail(comment).endCell().toBoc().toString("base64");
}
