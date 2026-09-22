import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { Cell } from "@ton/core";
import { encodeTonComment } from "../supabase/functions/_shared/ton-comment.ts";
import test from "node:test";

test("the production payout client loads without server-only globals", async () => {
  const script = fileURLToPath(new URL("./helpers/load-payout-client.mjs", import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, ["--experimental-vm-modules", script], { timeout: 15000 });
  assert.match(stdout, /Payout client module loads without Node globals/);
});

test("server-generated payout comments decode to the exact TON plaintext message", () => {
  for (const comment of [
    "Starvia admin payout | 2026-09 | USD 4.04 | Ref ABCD1234",
    "Starvia payment — প্রশাসকের পেমেন্ট",
    "Long payment reference ".repeat(12),
  ]) {
    const payload = encodeTonComment(comment);
    const cells = Cell.fromBoc(Buffer.from(payload, "base64"));
    assert.equal(cells.length, 1);
    const body = cells[0].beginParse();
    assert.equal(body.loadUint(32), 0);
    assert.equal(body.loadStringTail(), comment);
  }
});

test("legacy payouts without comments keep an empty payload", () => {
  assert.equal(encodeTonComment(null), null);
  assert.equal(encodeTonComment(""), null);
});
