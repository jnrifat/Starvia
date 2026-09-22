import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
async function source(relativePath) { return readFile(path.join(root, relativePath), "utf8"); }

test("signed-in customers can load payment availability without exposing wallet settings", async () => {
  const [migration, checkout] = await Promise.all([
    source("supabase/migrations/20260905050929_fix_checkout_payment_settings_access.sql"),
    source("app/buy/page.tsx"),
  ]);

  assert.match(migration, /revoke select on table public\.payment_settings from anon, authenticated/i);
  assert.match(migration, /grant select \(id, gram_enabled, usdt_enabled\)[\s\S]*to authenticated/i);
  assert.match(migration, /payment_settings_checkout_flags_read[\s\S]*for select[\s\S]*to authenticated[\s\S]*using \(true\)/i);
  assert.doesNotMatch(migration, /grant select \([^)]*merchant_ton_address/i);
  assert.doesNotMatch(migration, /grant select on table public\.payment_settings to authenticated/i);
  assert.match(checkout, /from\("payment_settings"\)\.select\("gram_enabled,usdt_enabled"\)/);
});
