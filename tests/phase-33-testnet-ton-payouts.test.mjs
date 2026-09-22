import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
async function source(relativePath) { return readFile(path.join(root, relativePath), "utf8"); }

test("regular administrators own a validated testnet-only payout destination", async () => {
  const [migration, edge, earnings, form] = await Promise.all([
    source("supabase/migrations/20260904153000_phase_33_testnet_ton_admin_payouts.sql"),
    source("supabase/functions/master-admin-manage-commerce/index.ts"),
    source("app/admin/earnings/page.tsx"),
    source("components/admin/admin-payout-wallet-form.tsx"),
  ]);
  assert.match(migration, /create table public\.admin_payout_wallets/i);
  assert.match(migration, /admin_payout_wallets_read_own_or_master[\s\S]*auth\.uid\(\)/i);
  assert.match(migration, /service_save_admin_payout_wallet/i);
  assert.match(migration, /staff\.staff_role = 'ADMIN'[\s\S]*staff\.status = 'ACTIVE'/i);
  assert.match(edge, /SAVE_PAYOUT_WALLET/);
  assert.match(edge, /crc16Xmodem/);
  assert.match(edge, /addressTag !== 0x11 && addressTag !== 0x51/);
  assert.match(earnings, /AdminPayoutWalletForm/);
  assert.match(form, /Mainnet addresses rejected/);
});

test("payout preparation reserves exact earnings and prevents replay", async () => {
  const [migration, indexes] = await Promise.all([
    source("supabase/migrations/20260904153000_phase_33_testnet_ton_admin_payouts.sql"),
    source("supabase/migrations/20260904154500_phase_33_payout_index_advisors.sql"),
  ]);
  assert.match(migration, /create table public\.admin_payout_transfer_intents/i);
  assert.match(migration, /create table public\.admin_payout_transfer_intent_items/i);
  assert.match(migration, /admin_payout_transfer_one_active_per_admin_month/i);
  assert.match(migration, /admin_payout_transfer_normalized_message_unique/i);
  assert.match(migration, /admin_payout_transfer_transaction_unique/i);
  assert.match(migration, /pg_advisory_xact_lock\(hashtextextended\('admin-payout:/i);
  assert.match(migration, /not exists \(select 1 from public\.admin_payout_transfer_intent_items/i);
  assert.match(migration, /prevent_settlement_during_active_transfer/i);
  assert.match(indexes, /admin_payout_transfer_intents_created_by_idx/i);
  assert.match(indexes, /admin_payout_wallets_updated_by_idx/i);
});

test("TON Connect sends only the exact testnet recipient and nanogram amount", async () => {
  const [edge, actions, manifest] = await Promise.all([
    source("supabase/functions/master-admin-manage-commerce/index.ts"),
    source("components/admin/payout-settlement-actions.tsx"),
    source("public/tonconnect-manifest.json"),
  ]);
  assert.match(actions, /network: "-3"/);
  assert.match(actions, /from: wallet!\.account\.address/);
  assert.match(actions, /address: intent\.destinationAddress, amount: intent\.payoutAmountNano/);
  assert.match(actions, /starvia:testnet-ton-payout/);
  assert.match(edge, /normalizedExternalMessageHash/);
  assert.match(edge, /internal\.length !== 1/);
  assert.match(edge, /message\.info\.dest\.toRawString\(\)\.toLowerCase\(\) === destinationRaw/);
  assert.match(edge, /message\.info\.value\.coins === amountNano/);
  assert.equal(JSON.parse(manifest).url, "https://starvia.nayem199918.chatgpt.site");
});

test("on-chain verification finalizes the immutable settlement atomically", async () => {
  const migration = await source("supabase/migrations/20260904153000_phase_33_testnet_ton_admin_payouts.sql");
  assert.match(migration, /service_finalize_admin_testnet_ton_payout/i);
  assert.match(migration, /set status = 'FINALIZING'/i);
  assert.match(migration, /insert into public\.admin_payout_settlement_items/i);
  assert.match(migration, /set payout_status = 'PAID'/i);
  assert.match(migration, /set status = 'CONFIRMED', transaction_hash/i);
  assert.match(migration, /'TON_CONNECT'/i);
  assert.match(migration, /'ADMIN_TON_PAYOUT_CONFIRMED'/i);
});

test("the TON Connect icon is a valid 180 pixel PNG", async () => {
  const icon = await readFile(path.join(root, "public/icon-180.png"));
  assert.deepEqual([...icon.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(icon.readUInt32BE(16), 180);
  assert.equal(icon.readUInt32BE(20), 180);
});
