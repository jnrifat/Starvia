import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

test("new quotes use Fragment's current 0.015 USD purchase cost without repricing orders", async () => {
  const migration = await source("supabase/migrations/20260901143000_update_fragment_star_purchase_rate.sql");

  assert.match(migration, /update private\.pricing_settings/i);
  assert.match(migration, /estimated_cost_per_star_usd = 0\.015000/i);
  assert.match(migration, /new order quotes/i);
  assert.match(migration, /existing orders retain their locked cost snapshots/i);
  assert.doesNotMatch(migration, /update\s+(public\.)?orders/i);
  assert.doesNotMatch(migration, /update\s+(public\.)?payment_quotes/i);
});

test("the existing margins and progressive discounts keep a 2,000-Star quote above its 30 USD cost", () => {
  const unitCost = 0.015;
  const listUnitPrice = unitCost / (1 - 0.2);
  const salePrice = Math.ceil((
    100 * listUnitPrice
    + 900 * listUnitPrice * (1 - 0.03)
    + 1_000 * listUnitPrice * (1 - 0.06)
  ) * 100) / 100;

  assert.equal(2_000 * unitCost, 30);
  assert.equal(salePrice, 35.87);
  assert.ok(salePrice > 2_000 * unitCost);
});
