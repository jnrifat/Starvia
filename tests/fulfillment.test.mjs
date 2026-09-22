import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

test("fulfillment data is private and fulfillment transitions are service-only", async () => {
  const migration = await source("supabase/migrations/20260830102319_phase_7_manual_fulfillment.sql");

  assert.match(migration, /create table public\.fulfillments/i);
  assert.match(migration, /alter table public\.fulfillments enable row level security/i);
  assert.match(migration, /create policy fulfillments_read_admin/i);
  assert.match(migration, /raw_app_meta_data[\s\S]*role[\s\S]*administrator\.role = 'admin'/i);
  assert.match(migration, /security definer[\s\S]*set search_path = ''/i);
  assert.match(migration, /revoke all on function public\.admin_manage_fulfillment[\s\S]*public, anon, authenticated, service_role/i);
  assert.match(migration, /grant execute on function public\.admin_manage_fulfillment[\s\S]*to service_role/i);
});

test("fulfillment is one manual delivery confirmation with recorded profit", async () => {
  const [migration, ambiguityFix] = await Promise.all([
    source("supabase/migrations/20260830142849_simplify_automatic_payment_and_delivery.sql"),
    source("supabase/migrations/20260830150611_fix_delivery_order_id_ambiguity.sql"),
  ]);

  assert.match(migration, /create or replace function public\.admin_complete_delivery/i);
  assert.match(migration, /status = 'COMPLETED'/i);
  assert.match(migration, /v_order\.sale_price_usd[\s\S]*- p_actual_cost_usd[\s\S]*- coalesce\(p_additional_fees_usd/i);
  assert.doesNotMatch(migration, /p_recipient_telegram_user_id = v_order\.recipient_telegram_user_id/i);
  assert.match(ambiguityFix, /on conflict on constraint fulfillments_order_id_key do update/i);
  assert.doesNotMatch(ambiguityFix, /on conflict \(order_id\) do update/i);
});

test("fulfillment Edge Function verifies the administrator without re-checking Telegram", async () => {
  const edgeFunction = await source("supabase/functions/admin-manage-fulfillment/index.ts");

  assert.match(edgeFunction, /auth\.getUser\(token\)/);
  assert.match(edgeFunction, /app_metadata\?\.role !== "admin"/);
  assert.match(edgeFunction, /profile\?\.role !== "admin"/);
  assert.match(edgeFunction, /admin_complete_delivery/);
  assert.match(edgeFunction, /COMPLETE_DELIVERY/);
  assert.doesNotMatch(edgeFunction, /contacts\.resolveUsername|TELEGRAM_API_ID|TELEGRAM_API_HASH/);
  assert.doesNotMatch(edgeFunction, /Fragment.*password|TELEGRAM.*OTP/i);
  assert.match(edgeFunction, /select\("estimated_cost_usd"\)/);
  assert.match(edgeFunction, /p_actual_cost_usd: actualCostUsd\.toFixed\(6\)/);
  assert.match(edgeFunction, /p_additional_fees_usd: "0"/);
  assert.match(edgeFunction, /p_other_costs_usd: "0"/);
  assert.doesNotMatch(edgeFunction, /outgoingTransactionUrl|extractHash|TONCENTER_API_KEY|body\.actualCostUsd|body\.additionalFeesUsd|body\.otherCostsUsd/);
});

test("admin and customer surfaces expose the simple manual fulfillment workflow", async () => {
  const [actions, adminQueue, adminOrder, customerOrder] = await Promise.all([
    source("components/admin/admin-fulfillment-actions.tsx"),
    source("app/admin/page.tsx"),
    source("app/admin/orders/[id]/page.tsx"),
    source("app/orders/[id]/page.tsx"),
  ]);

  assert.match(actions, /Open Fragment/);
  assert.match(actions, /Confirm delivery/);
  assert.match(actions, /Recorded profit/);
  assert.match(actions, /Confirm Stars delivered/);
  assert.match(actions, /No purchase transaction or fee entry is required/);
  assert.doesNotMatch(actions, /Fragment transaction link|Actual Fragment cost \(USD\)|Network fees \(USD\)|Other costs \(USD\)|Internal note/);
  assert.match(adminQueue, /Delivery control room/);
  assert.doesNotMatch(adminQueue, /https:\/\/fragment\.com\/stars/);
  assert.match(adminQueue, /Claim &amp; deliver|Claim & deliver/);
  assert.match(adminQueue, /Completed today/);
  assert.match(adminOrder, /Manual Stars fulfillment/);
  assert.match(customerOrder, /Fulfillment progress/);
  assert.doesNotMatch(customerOrder, /recipient safety check|paused delivery/i);
  assert.doesNotMatch(adminQueue, /hashes did not pass|Not submitted/i);
  assert.match(adminQueue, /Automatic scan pending/);
});
