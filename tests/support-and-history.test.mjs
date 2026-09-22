import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

test("support inquiries are user-owned, admin-managed, and protected by RLS", async () => {
  const migration = await source(
    "supabase/migrations/20260830194000_phase_9_automatic_payments_support_and_customer_history.sql",
  );

  assert.match(migration, /create table public\.support_inquiries/i);
  assert.match(migration, /alter table public\.support_inquiries enable row level security/i);
  assert.match(migration, /support_inquiries_create_own/i);
  assert.match(migration, /support_inquiries_update_admin/i);
  assert.match(migration, /owned_order\.user_id = \(select auth\.uid\(\)\)/i);
  assert.match(migration, /administrator\.role = 'admin'/i);
  assert.match(migration, /support_inquiries_admin_queue_idx/i);
});

test("customer support and administrator queue are complete workflows", async () => {
  const [customerPage, form, adminPage, actions] = await Promise.all([
    source("app/support/page.tsx"),
    source("components/support-inquiry-form.tsx"),
    source("app/admin/support/page.tsx"),
    source("components/admin/support-inquiry-actions.tsx"),
  ]);

  assert.match(customerPage, /Your inquiries/);
  assert.match(form, /support_inquiries/);
  assert.match(form, /Reply email/);
  assert.match(adminPage, /Support queue/);
  assert.match(actions, /Customer-visible note/);
  assert.match(actions, /RESOLVED/);
});

test("dashboard renders every order through the filterable history component", async () => {
  const [dashboard, history] = await Promise.all([
    source("app/dashboard/page.tsx"),
    source("components/customer-order-history.tsx"),
  ]);

  assert.match(dashboard, /CustomerOrderHistory orders=\{allOrders\}/);
  assert.doesNotMatch(dashboard, /slice\(0,\s*5\)/);
  assert.match(history, /Search this page: order or username/);
  assert.match(history, /active/);
  assert.match(history, /completed/);
  assert.doesNotMatch(dashboard, /Signed in as|Theme controls stay/);
  assert.match(history, /RECIPIENT_REVIEW_REQUIRED: "Ready for delivery"/);
});

test("customers can reorder the same details or start a blank order", async () => {
  const [orderPage, buyPage, buyFlow] = await Promise.all([
    source("app/orders/[id]/page.tsx"),
    source("app/buy/page.tsx"),
    source("components/buy-stars-flow.tsx"),
  ]);

  assert.match(orderPage, /Reorder these details/);
  assert.match(orderPage, /Start a new order/);
  assert.match(orderPage, /reorder=1&recipient=/);
  assert.match(buyPage, /initialUsername=\{initialUsername\}/);
  assert.match(buyFlow, /Previous order details copied/);
  assert.match(buyFlow, /fresh recipient check and current price|review the current price/i);
});
