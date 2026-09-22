import assert from "node:assert/strict";
import test from "node:test";
import { buildTonPaymentLink } from "../lib/ton-payment-link.ts";
import { extractHash } from "../supabase/functions/verify-order-payment/hash-input.ts";

test("GRAM payment links prefill the recipient and exact amount", () => {
  assert.equal(
    buildTonPaymentLink({
      address: "0QAf5IZ5ePAtFEQ74dQgLsIQXA5s6XH06rJM5cVI7XJFw5wX",
      paymentAsset: "GRAM",
      requiredPaymentAmount: "1.234567890",
      paymentReference: "SV-26-ABC123",
    }),
    "ton://transfer/0QAf5IZ5ePAtFEQ74dQgLsIQXA5s6XH06rJM5cVI7XJFw5wX?amount=1234567890&text=SV-26-ABC123",
  );
});

test("USDT payment links safely prefill only the recipient without a Jetton identifier", () => {
  assert.equal(
    buildTonPaymentLink({
      address: "0QAf5IZ5ePAtFEQ74dQgLsIQXA5s6XH06rJM5cVI7XJFw5wX",
      paymentAsset: "USDT",
      requiredPaymentAmount: "12.50",
    }),
    "ton://transfer/0QAf5IZ5ePAtFEQ74dQgLsIQXA5s6XH06rJM5cVI7XJFw5wX",
  );
});

test("transaction input accepts exact hashes and common explorer URL formats", () => {
  const hex = "0123456789abcdef".repeat(4);

  assert.equal(extractHash(hex.toUpperCase()), hex);
  assert.equal(
    extractHash(`https://test-explorer.toncoin.org/transaction?account=address&lt=123&hash=${hex}`),
    hex,
  );
  assert.equal(extractHash(`https://testnet.tonviewer.com/transaction/${hex}`), hex);
  assert.equal(extractHash(`https://tonscan.org/tx/${hex}`), hex);
  assert.equal(extractHash("https://tonviewer.com/address/EQexample"), null);
});

test("transaction URLs accept URL-safe base64 hashes", () => {
  const bytes = Buffer.alloc(32, 1);
  const base64Url = bytes.toString("base64url");
  assert.equal(
    extractHash(`https://tonviewer.com/transaction/${base64Url}`),
    bytes.toString("hex"),
  );
});
