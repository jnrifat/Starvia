import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
async function source(relativePath) { return readFile(path.join(root, relativePath), "utf8"); }

test("settled administrators receive one detailed in-app payment notification", async () => {
  const [migration, center, adminLayout] = await Promise.all([
    source("supabase/migrations/20260905142745_phase_37_payout_notifications_and_comments.sql"),
    source("components/notification-center.tsx"),
    source("app/admin/layout.tsx"),
  ]);

  assert.match(migration, /'PAYOUT_SETTLED',[\s\S]*'Payment received'/i);
  assert.match(migration, /new\.payout_amount[\s\S]*new\.total_usd[\s\S]*new\.settlement_number/i);
  assert.match(migration, /'payout-settled:' \|\| new\.id::text[\s\S]*on conflict \(dedupe_key\) do nothing/i);
  assert.match(migration, /update public\.notifications as notification[\s\S]*notification\.dedupe_key = 'payout-settled:' \|\| settlement\.id::text/i);
  assert.match(center, /PAYOUT_SETTLED: CircleDollarSign/);
  assert.match(center, /postgres_changes/);
  assert.match(adminLayout, /<AdminHeader/);
});

test("new TON payouts carry and verify a standardized public comment", async () => {
  const [migration, edge, actions, payoutPage, encoder] = await Promise.all([
    source("supabase/migrations/20260905142745_phase_37_payout_notifications_and_comments.sql"),
    source("supabase/functions/master-admin-manage-commerce/index.ts"),
    source("components/admin/payout-settlement-actions.tsx"),
    source("app/admin/payouts/page.tsx"),
    source("supabase/functions/_shared/ton-comment.ts"),
  ]);

  assert.match(migration, /add column transaction_comment text/i);
  assert.match(migration, /Starvia admin payout[\s\S]*YYYY-MM[\s\S]*USD[\s\S]*Ref/i);
  assert.match(migration, /before insert on public\.admin_payout_transfer_intents/i);
  assert.match(migration, /copy_admin_payout_transaction_comment/i);
  assert.match(encoder, /storeUint\(0, 32\)\.storeStringTail\(comment\)/);
  assert.match(actions, /payload: intent\.transactionPayload/);
  assert.doesNotMatch(actions, /from "@ton\/core"/);
  assert.match(actions, /Internal settlement note/);
  assert.match(actions, /The internal note is not published on-chain/);
  assert.match(edge, /messageHasPlainTextComment/);
  assert.match(edge, /body\.loadUint\(32\) === 0 && body\.loadStringTail\(\) === expectedComment/);
  assert.match(edge, /destination, amount, and comment/);
  assert.match(payoutPage, /transaction_comment/);
});

test("legacy in-flight TON payouts remain confirmable", async () => {
  const [migration, rollout, edge, actions] = await Promise.all([
    source("supabase/migrations/20260905142745_phase_37_payout_notifications_and_comments.sql"),
    source("supabase/migrations/20260905143950_phase_37_payout_comment_rollout_safety.sql"),
    source("supabase/functions/master-admin-manage-commerce/index.ts"),
    source("components/admin/payout-settlement-actions.tsx"),
  ]);

  assert.match(migration, /transaction_comment is null or/i);
  assert.match(edge, /if \(!expectedComment\) return true; \/\/ Preserve confirmation for legacy in-flight payouts\./);
  assert.match(rollout, /transaction_comment_required boolean not null default false/i);
  assert.match(actions, /transactionCommentSupported: true/);
  assert.match(edge, /body\.transactionCommentSupported === true/);
  assert.match(edge, /update\(\{ transaction_comment_required: true \}\)/);
  assert.match(edge, /existing\.transaction_comment_required \? existing\.transaction_comment : null/);
});
