import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

test("invoice records are immutable snapshots with owner-or-master read access", async () => {
  const migration = await source("supabase/migrations/20260901090000_phase_21_seven_day_invoices.sql");

  assert.match(migration, /create table public\.order_invoices/i);
  assert.match(migration, /customer_download_expires_at = issued_at \+ interval '7 days'/i);
  assert.match(migration, /alter table public\.order_invoices enable row level security/i);
  assert.match(migration, /user_id = \(select auth\.uid\(\)\)[\s\S]*current_user_is_master_admin/i);
  assert.match(migration, /create trigger orders_issue_invoice_after_completion/i);
  assert.match(migration, /jsonb_strip_nulls\(jsonb_build_object/i);
  assert.doesNotMatch(migration, /grant (insert|update|delete)[\s\S]*to authenticated/i);
});

test("PDF endpoint enforces owner expiry and permanent master-admin oversight", async () => {
  const endpoint = await source("supabase/functions/download-order-invoice/index.ts");

  assert.match(endpoint, /auth\.getUser\(token\)/);
  assert.match(endpoint, /invoice\.user_id === authData\.user\.id/);
  assert.match(endpoint, /staff\?\.staff_role !== "MASTER_ADMIN"/);
  assert.match(endpoint, /Date\.now\(\) >= new Date\(invoice\.customer_download_expires_at\)/);
  assert.match(endpoint, /INVOICE_EXPIRED[\s\S]*}, 410\)/);
  assert.match(endpoint, /Content-Disposition/);
  assert.match(endpoint, /Content-Type": "application\/pdf/);
  assert.match(endpoint, /Cache-Control": "no-store/);
  assert.doesNotMatch(endpoint, /send.*email|resend|smtp/i);
});

test("customer and master-admin order surfaces expose invoice controls", async () => {
  const [dashboard, history, customerOrder, adminOrder, button] = await Promise.all([
    source("app/dashboard/page.tsx"),
    source("components/customer-order-history.tsx"),
    source("app/orders/[id]/page.tsx"),
    source("app/admin/orders/[id]/page.tsx"),
    source("components/invoice-download-button.tsx"),
  ]);

  assert.match(dashboard, /order_invoices/);
  assert.match(history, /InvoiceDownloadButton/);
  assert.match(history, /remainingLabel/);
  assert.match(customerOrder, /Your invoice/);
  assert.match(adminOrder, /Master invoice access/);
  assert.match(button, /download-order-invoice/);
  assert.match(button, /Invoice expired/);
});
