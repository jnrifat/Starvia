import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

test("payment schema enforces RLS and incoming-message uniqueness", async () => {
  const migration = await source("supabase/migrations/20260830080000_phase_5_payment_verification.sql");

  assert.match(migration, /alter table public\.payment_submissions enable row level security/i);
  assert.match(migration, /alter table public\.blockchain_transactions enable row level security/i);
  assert.match(migration, /unique \(network, message_hash\)/i);
  assert.match(migration, /revoke all on function public\.begin_payment_submission[\s\S]*authenticated/i);
  assert.match(migration, /grant execute on function public\.begin_payment_submission[\s\S]*to service_role/i);
});

test("TON automatic verification uses canonical integer comparisons and recent wallet activity", async () => {
  const verifier = await source("supabase/functions/verify-order-payment/index.ts");

  assert.match(verifier, /BigInt\(match\[1\]\)/);
  assert.match(verifier, /testnet\.toncenter\.com\/api\/v3/);
  assert.match(verifier, /\/transactionsByMessage/);
  assert.match(verifier, /account: merchantAddress/);
  assert.match(verifier, /\/jetton\/transfers/);
  assert.match(verifier, /TONCENTER_API_KEY/);
  assert.match(verifier, /status: "MATCHED"/);
  assert.doesNotMatch(verifier, /seed phrase.*Deno\.env|get\("PRIVATE_KEY"\)/i);
});

test("customer order page uses background payment monitoring without a hash form", async () => {
  const [status, page] = await Promise.all([
    source("components/automatic-payment-status.tsx"),
    source("app/orders/[id]/page.tsx"),
  ]);

  assert.match(status, /checks the merchant wallet in the background/i);
  assert.match(status, /router\.refresh/);
  assert.match(page, /AutomaticPaymentStatus/);
  assert.doesNotMatch(page, /PaymentSubmissionForm|payment_submissions/);
});

test("order creation qualifies the recipient expiry column", async () => {
  const migration = await source(
    "supabase/migrations/20260830083000_fix_create_order_quote_expiry_ambiguity.sql",
  );

  assert.match(migration, /from public\.telegram_recipient_checks as recipient/i);
  assert.match(migration, /recipient\.expires_at > now\(\)/i);
  assert.doesNotMatch(migration, /\band expires_at > now\(\)/i);
});

test("payment page offers a wallet-compatible TON payment QR code", async () => {
  const [card, qr] = await Promise.all([
    source("components/payment-quote-card.tsx"),
    source("components/payment-address-qr.tsx"),
  ]);

  assert.match(card, /PaymentAddressQr/);
  assert.match(card, /buildTonPaymentLink/);
  assert.match(qr, /QRCode\.toDataURL\(paymentUri/);
  assert.match(qr, /recipient address will be filled in automatically/i);
});

test("exact matches advance automatically while delivery remains administrator-only", async () => {
  const [migration, edgeFunction, adminPage] = await Promise.all([
    source("supabase/migrations/20260830142849_simplify_automatic_payment_and_delivery.sql"),
    source("supabase/functions/admin-manage-fulfillment/index.ts"),
    source("app/admin/page.tsx"),
  ]);

  assert.match(migration, /when 'MATCHED' then 'READY_FOR_FULFILLMENT'/i);
  assert.match(migration, /payment_approved_at = case[\s\S]*v_final_status = 'MATCHED'/i);
  assert.match(migration, /revoke all on function public\.admin_complete_delivery[\s\S]*public, anon, authenticated, service_role/i);
  assert.match(migration, /grant execute on function public\.admin_complete_delivery[\s\S]*to service_role/i);
  assert.match(edgeFunction, /auth\.getUser\(token\)/);
  assert.match(edgeFunction, /app_metadata\?\.role !== "admin"/);
  assert.match(adminPage, /user\.app_metadata\?\.role !== "admin"/);
  assert.doesNotMatch(adminPage, /AdminPaymentReviewActions|admin-review-payment/);
});

test("scheduled payment scanning is leased, collision-safe, and service-only", async () => {
  const [migration, scanner, orderEdge] = await Promise.all([
    source("supabase/migrations/20260830194000_phase_9_automatic_payments_support_and_customer_history.sql"),
    source("supabase/functions/scan-order-payments/index.ts"),
    source("supabase/functions/create-order-quote/index.ts"),
  ]);

  assert.match(migration, /payment_quotes_active_exact_amount_idx/i);
  assert.match(migration, /for update of candidate_quote skip locked/i);
  assert.match(migration, /record_automatic_payment_match/i);
  assert.match(migration, /AUTOMATIC_SCANNER/);
  assert.match(migration, /expires_at \+ interval '3 minutes'/i);
  assert.match(scanner, /validate_payment_scanner_secret/);
  assert.match(scanner, /\/transactions/);
  assert.match(scanner, /\/jetton\/transfers/);
  assert.match(scanner, /record_automatic_payment_match/);
  assert.doesNotMatch(orderEdge, /refreshRecipient|reconfirmed/i);
});

test("automatic payment scanning runs every 30 seconds", async () => {
  const [migration, status, home] = await Promise.all([
    source("supabase/migrations/20260902043231_phase_27_payment_scan_30_seconds.sql"),
    source("components/automatic-payment-status.tsx"),
    source("components/starvia-home.tsx"),
  ]);

  assert.match(migration, /jobname = 'starvia-scan-order-payments'/i);
  assert.match(migration, /schedule := '30 seconds'/i);
  assert.match(status, /checked every 30 seconds/i);
  assert.match(home, /monitored every 30 seconds/i);
});
