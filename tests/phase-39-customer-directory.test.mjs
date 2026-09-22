import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
async function source(relativePath) { return readFile(path.join(root, relativePath), "utf8"); }

test("customer intelligence RPCs are Master-Admin-only and keyset paginated", async () => {
  const [migration, hardening] = await Promise.all([
    source("supabase/migrations/20260906042554_phase_39_master_customer_directory.sql"),
    source("supabase/migrations/20260906043620_phase_39_customer_rpc_invoker_security.sql"),
  ]);

  assert.match(migration, /create or replace function public\.master_admin_customer_metrics/i);
  assert.match(migration, /create or replace function public\.master_admin_customer_directory/i);
  assert.match(migration, /current_user_is_master_admin[\s\S]*MASTER_ADMIN_REQUIRED/i);
  assert.match(migration, /security invoker[\s\S]*set search_path = ''/i);
  assert.match(hardening, /master_admin_customer_metrics\(\)[\s\S]*security invoker/i);
  assert.match(hardening, /master_admin_customer_directory\(text, text, timestamptz, uuid, integer\)[\s\S]*security invoker/i);
  assert.match(migration, /\(customer\.registered_at, customer\.customer_id\) < \(p_cursor_registered_at, p_cursor_customer_id\)/i);
  assert.match(migration, /limit v_page_size \+ 1/i);
  assert.match(migration, /revoke all on function public\.master_admin_customer_directory[\s\S]*from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.master_admin_customer_directory[\s\S]*to authenticated, service_role/i);
});

test("customer totals distinguish completed purchases, current orders, and redemptions", async () => {
  const migration = await source("supabase/migrations/20260906042554_phase_39_master_customer_directory.sql");

  assert.match(migration, /sum\(order_record\.stars_quantity\) filter \(where order_record\.status = 'COMPLETED'\)/i);
  assert.match(migration, /order_record\.status not in \([\s\S]*'COMPLETED'[\s\S]*'QUOTE_EXPIRED'[\s\S]*\)/i);
  assert.match(migration, /count\(\*\) filter \(where redemption\.status = 'COMPLETED'\)/i);
  assert.match(migration, /left join public\.loyalty_accounts as loyalty/i);
  assert.match(migration, /where profile\.role = 'customer'/i);
});

test("Master Admin gets a searchable directory and full customer record", async () => {
  const [directory, detail, , helper] = await Promise.all([
    source("app/admin/customers/page.tsx"),
    source("app/admin/customers/[id]/page.tsx"),
    source("app/admin/page.tsx"),
    source("lib/customer-insights.ts"),
  ]);

  assert.match(directory, /staff\?\.status !== "ACTIVE" \|\| staff\.staff_role !== "MASTER_ADMIN"/);
  assert.match(directory, /Customer directory/);
  assert.match(directory, /Search by customer name, email, ID, Telegram username, or latest order number/);
  assert.match(directory, /Current order/);
  assert.match(directory, /Stars bought/);
  assert.match(directory, /Point redemptions/);
  assert.match(directory, /master_admin_customer_directory/);
  assert.match(detail, /Account details/);
  assert.match(detail, /All Star orders/);
  assert.match(detail, /Point redemption history/);
  assert.match(detail, /Loyalty point ledger/);
  assert.match(detail, /Customer ID/);
  assert.match(await source("components/admin/admin-navigation.tsx"), /"\/admin\/customers"/);
  assert.match(helper, /QUOTE_EXPIRED/);
});
