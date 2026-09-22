import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

test("finance ledger is admin-only and posts verified revenue plus actual fulfillment costs", async () => {
  const migration = await source("supabase/migrations/20260830152530_phase_8_finance_and_automatic_expiry.sql");

  assert.match(migration, /create table public\.financial_ledger/i);
  assert.match(migration, /alter table public\.financial_ledger enable row level security/i);
  assert.match(migration, /create policy financial_ledger_read_admin/i);
  assert.match(migration, /revoke all on table public\.financial_ledger from public, anon, authenticated/i);
  assert.match(migration, /'CUSTOMER_PAYMENT'/);
  assert.match(migration, /'FRAGMENT_PURCHASE'/);
  assert.match(migration, /'NETWORK_FEE'/);
  assert.match(migration, /'OTHER_EXPENSE'/);
  assert.match(migration, /orders_sync_customer_payment_ledger/i);
  assert.match(migration, /fulfillments_sync_financial_ledger/i);
});

test("expired unpaid orders are cancelled after the automatic confirmation grace period", async () => {
  const [migration, automaticStatus, paymentCard, orderPage] = await Promise.all([
    source("supabase/migrations/20260830194000_phase_9_automatic_payments_support_and_customer_history.sql"),
    source("components/automatic-payment-status.tsx"),
    source("components/payment-quote-card.tsx"),
    source("app/orders/[id]/page.tsx"),
  ]);

  assert.match(migration, /expires_at \+ interval '3 minutes' <= now\(\)/i);
  assert.match(migration, /not exists[\s\S]*public\.payment_submissions/i);
  assert.match(migration, /for update of candidate_order, quote skip locked/i);
  assert.match(migration, /status = 'CANCELLED'/i);
  assert.match(automaticStatus, /three more minutes/i);
  assert.match(paymentCard, /final confirmation check/i);
  assert.match(orderPage, /Payment window closed/);
  assert.match(orderPage, /No qualifying payment was detected/);
  assert.doesNotMatch(orderPage, /No transaction was submitted/);
});

test("admin finance workspace exposes reporting, filters, search, and ledger records", async () => {
  const [page, chart] = await Promise.all([
    source("app/admin/finance/page.tsx"),
    source("components/admin/finance-performance-chart.tsx"),
  ]);

  assert.match(page, /Finance &amp; profit/);
  assert.match(page, /master_finance_report/);
  assert.match(page, /Completed revenue/);
  assert.match(page, /Business result/);
  assert.match(page, /Sponsored Stars/);
  assert.match(page, /Testnet cost mode/);
  assert.match(page, /Network and other fees are excluded until production/);
  assert.match(page, /Today/);
  assert.match(page, /7 days/);
  assert.match(page, /30 days/);
  assert.match(page, /This month/);
  assert.match(page, /All time/);
  assert.match(page, /Order, username, hash or reference/);
  assert.match(chart, /ChartContainer/);
  assert.match(await source("components/admin/admin-navigation.tsx"), /Finance/);
});
