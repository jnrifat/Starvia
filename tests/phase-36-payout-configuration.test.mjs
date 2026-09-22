import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
async function source(relativePath) { return readFile(path.join(root, relativePath), "utf8"); }

test("Master Admin payout configuration is available without reopening customer access", async () => {
  const [migration, payoutPage, checkoutAccess] = await Promise.all([
    source("supabase/migrations/20260905132147_fix_master_payout_configuration_access.sql"),
    source("app/admin/payouts/page.tsx"),
    source("supabase/migrations/20260905050929_fix_checkout_payment_settings_access.sql"),
  ]);

  assert.match(migration, /create or replace function public\.master_admin_payout_configuration\(\)/i);
  assert.match(migration, /current_user_is_master_admin\(\)[\s\S]*is distinct from true/i);
  assert.match(migration, /security definer[\s\S]*set search_path = ''/i);
  assert.match(migration, /revoke all on function public\.master_admin_payout_configuration\(\)[\s\S]*from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.master_admin_payout_configuration\(\)[\s\S]*to authenticated, service_role/i);
  assert.match(payoutPage, /rpc\("master_admin_payout_configuration"\)\.maybeSingle\(\)/);
  assert.match(payoutPage, /payoutConfigurationError[\s\S]*Company payout configuration could not be loaded/);
  assert.match(payoutPage, /payoutConfiguration\?\.company_wallet_address/);
  assert.match(payoutPage, /payoutConfiguration\?\.ton_network/);
  assert.doesNotMatch(payoutPage, /from\("payment_settings"\)\.select\("merchant_ton_address,ton_network"\)/);

  assert.match(checkoutAccess, /grant select \(id, gram_enabled, usdt_enabled\)[\s\S]*to authenticated/i);
  assert.doesNotMatch(checkoutAccess, /grant select \([^)]*merchant_ton_address/i);
});

