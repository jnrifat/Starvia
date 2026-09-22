import { createClient } from "@supabase/supabase-js";
import { bytesToHex, canonicalHash, decodeBase64 } from "./hash-input.ts";

type PaymentAsset = "GRAM" | "USDT";
type TonNetwork = "testnet" | "mainnet";

type ClaimRow = {
  quote_id: string;
  order_id: string;
  user_id: string;
  order_number: string;
  payment_asset: PaymentAsset;
  required_payment_amount: string | number;
  merchant_ton_address: string;
  ton_network: TonNetwork;
  usdt_jetton_master: string | null;
  payment_reference: string;
  quoted_at: string;
  expires_at: string;
};

type TonMessage = {
  destination?: string | null;
  source?: string | null;
  value?: string | null;
  created_at?: number | null;
  hash?: string | null;
  hash_norm?: string | null;
};

type TonTransaction = {
  account?: string | null;
  hash?: string | null;
  lt?: string | number | null;
  now?: number | null;
  in_msg?: TonMessage | null;
  description?: {
    aborted?: boolean;
    compute_ph?: { success?: boolean } | null;
    action?: { success?: boolean } | null;
  } | null;
};

type JettonTransfer = {
  amount?: string | null;
  destination?: string | null;
  source?: string | null;
  jetton_master?: string | null;
  transaction_aborted?: boolean;
  transaction_hash?: string | null;
  trace_id?: string | null;
  transaction_lt?: string | number | null;
  transaction_now?: number | null;
};

type Match = {
  transactionHash: string;
  messageHash: string;
  transactionLt: string | null;
  expectedAmountBaseUnits: string;
  receivedAmountBaseUnits: string;
  senderAddress: string | null;
  recipientAddress: string | null;
  blockTime: string;
  explorerUrl: string | null;
};

let nextKeylessRequestAt = 0;

function namedEnvironmentKey(jsonName: string, legacyName: string) {
  const namedKeys = Deno.env.get(jsonName);
  if (namedKeys) {
    try {
      const parsed = JSON.parse(namedKeys) as Record<string, string>;
      if (parsed.default) return parsed.default;
    } catch {
      // Fall through for projects that still use legacy keys.
    }
  }
  return Deno.env.get(legacyName) ?? "";
}

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function crc16Xmodem(bytes: Uint8Array) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function canonicalAddress(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim();
  const raw = trimmed.match(/^(-?\d+):([0-9a-f]{64})$/i);
  if (raw) return `${Number(raw[1])}:${raw[2].toLowerCase()}`;

  const bytes = decodeBase64(trimmed);
  if (!bytes || bytes.length !== 36) return null;
  const tag = bytes[0] & 0x7f;
  if (tag !== 0x11 && tag !== 0x51) return null;
  const expectedCrc = (bytes[34] << 8) | bytes[35];
  if (crc16Xmodem(bytes.slice(0, 34)) !== expectedCrc) return null;
  const workchain = bytes[1] > 127 ? bytes[1] - 256 : bytes[1];
  return `${workchain}:${bytesToHex(bytes.slice(2, 34))}`;
}

function amountToBaseUnits(value: string | number, decimals: number) {
  const normalized = String(value).trim();
  const match = normalized.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) throw new Error("INVALID_EXPECTED_AMOUNT");
  const fractional = match[2] ?? "";
  if (fractional.length > decimals && /[1-9]/.test(fractional.slice(decimals))) {
    throw new Error("INVALID_EXPECTED_AMOUNT_PRECISION");
  }
  return BigInt(match[1]) * (10n ** BigInt(decimals))
    + BigInt((fractional.slice(0, decimals) + "0".repeat(decimals)).slice(0, decimals) || "0");
}

function transactionSucceeded(transaction: TonTransaction) {
  const description = transaction.description;
  return description?.aborted !== true
    && description?.compute_ph?.success !== false
    && description?.action?.success !== false;
}

function withinPaymentWindow(row: ClaimRow, unixSeconds: number) {
  const time = unixSeconds * 1_000;
  return time >= new Date(row.quoted_at).getTime() - 5 * 60_000
    && time <= new Date(row.expires_at).getTime() + 2 * 60_000;
}

function tonCenterBase(network: TonNetwork) {
  return network === "testnet"
    ? "https://testnet.toncenter.com/api/v3"
    : "https://toncenter.com/api/v3";
}

async function waitForKeylessSlot() {
  const delay = Math.max(0, nextKeylessRequestAt - Date.now());
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  nextKeylessRequestAt = Date.now() + 1_100;
}

async function tonCenterGet<T>(network: TonNetwork, path: string, parameters: URLSearchParams) {
  const apiKey = Deno.env.get("TONCENTER_API_KEY")?.trim() ?? "";
  if (!apiKey) await waitForKeylessSlot();

  const headers = new Headers({ Accept: "application/json" });
  if (apiKey) headers.set("X-API-Key", apiKey);
  const response = await fetch(`${tonCenterBase(network)}${path}?${parameters}`, {
    headers,
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`TONCENTER_${response.status}`);
  return await response.json() as T;
}

function explorerUrl(row: ClaimRow, transaction: TonTransaction, transactionHash: string) {
  if (!transaction.account || transaction.lt === null || transaction.lt === undefined) return null;
  const origin = row.ton_network === "testnet"
    ? "https://test-explorer.toncoin.org/transaction"
    : "https://explorer.toncoin.org/transaction";
  const query = new URLSearchParams({
    account: transaction.account,
    lt: String(transaction.lt),
    hash: transactionHash,
  });
  return `${origin}?${query}`;
}

function findGramMatch(row: ClaimRow, transactions: TonTransaction[]): Match | null {
  const merchant = canonicalAddress(row.merchant_ton_address);
  const expected = amountToBaseUnits(row.required_payment_amount, 9);

  for (const transaction of transactions) {
    const message = transaction.in_msg;
    const timestamp = message?.created_at ?? transaction.now ?? null;
    if (!message || !timestamp || !withinPaymentWindow(row, timestamp)) continue;
    if (canonicalAddress(message.destination) !== merchant) continue;
    if (!transactionSucceeded(transaction)) continue;

    let received: bigint;
    try {
      received = BigInt(message.value ?? "0");
    } catch {
      continue;
    }
    if (received !== expected) continue;

    const transactionHash = canonicalHash(transaction.hash);
    const messageHash = canonicalHash(message.hash_norm)
      ?? canonicalHash(message.hash)
      ?? transactionHash;
    if (!transactionHash || !messageHash) continue;

    return {
      transactionHash,
      messageHash,
      transactionLt: transaction.lt === null || transaction.lt === undefined
        ? null
        : String(transaction.lt),
      expectedAmountBaseUnits: expected.toString(),
      receivedAmountBaseUnits: received.toString(),
      senderAddress: canonicalAddress(message.source) ?? message.source ?? null,
      recipientAddress: canonicalAddress(message.destination) ?? message.destination ?? null,
      blockTime: new Date(timestamp * 1_000).toISOString(),
      explorerUrl: explorerUrl(row, transaction, transactionHash),
    };
  }
  return null;
}

function findUsdtMatch(row: ClaimRow, transfers: JettonTransfer[]): Match | null {
  if (!row.usdt_jetton_master) return null;
  const merchant = canonicalAddress(row.merchant_ton_address);
  const master = canonicalAddress(row.usdt_jetton_master);
  const expected = amountToBaseUnits(row.required_payment_amount, 6);

  for (const transfer of transfers) {
    const timestamp = transfer.transaction_now ?? null;
    if (!timestamp || !withinPaymentWindow(row, timestamp)) continue;
    if (transfer.transaction_aborted) continue;
    if (canonicalAddress(transfer.destination) !== merchant) continue;
    if (canonicalAddress(transfer.jetton_master) !== master) continue;

    let received: bigint;
    try {
      received = BigInt(transfer.amount ?? "0");
    } catch {
      continue;
    }
    if (received !== expected) continue;

    const transactionHash = canonicalHash(transfer.transaction_hash)
      ?? canonicalHash(transfer.trace_id);
    if (!transactionHash) continue;

    return {
      transactionHash,
      messageHash: transactionHash,
      transactionLt: transfer.transaction_lt === null || transfer.transaction_lt === undefined
        ? null
        : String(transfer.transaction_lt),
      expectedAmountBaseUnits: expected.toString(),
      receivedAmountBaseUnits: received.toString(),
      senderAddress: canonicalAddress(transfer.source) ?? transfer.source ?? null,
      recipientAddress: canonicalAddress(transfer.destination) ?? transfer.destination ?? null,
      blockTime: new Date(timestamp * 1_000).toISOString(),
      explorerUrl: null,
    };
  }
  return null;
}

function groupKey(row: ClaimRow) {
  return [
    row.ton_network,
    row.payment_asset,
    canonicalAddress(row.merchant_ton_address) ?? row.merchant_ton_address,
    row.usdt_jetton_master ?? "",
  ].join("|");
}

function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : "UNKNOWN_SCAN_ERROR";
  return message.replace(/[^A-Z0-9_ .:-]/gi, "").slice(0, 180) || "UNKNOWN_SCAN_ERROR";
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const secretKey = namedEnvironmentKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  const scannerSecret = request.headers.get("x-starvia-scanner-secret")?.trim() ?? "";
  if (!supabaseUrl || !secretKey || !scannerSecret) {
    return json({ error: "Scanner authentication required." }, 401);
  }

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: secretValid, error: secretError } = await adminClient.rpc(
    "validate_payment_scanner_secret",
    { p_secret: scannerSecret },
  );
  if (secretError || secretValid !== true) {
    return json({ error: "Scanner authentication required." }, 401);
  }

  const { data: claimedData, error: claimError } = await adminClient.rpc(
    "claim_automatic_payment_scan",
    { p_limit: 40 },
  );
  if (claimError) {
    console.error("Payment scan queue unavailable", claimError.message);
    return json({ error: "Payment scan queue unavailable." }, 503);
  }

  const rows = (claimedData ?? []) as ClaimRow[];
  if (rows.length === 0) return json({ claimed: 0, matched: 0, pending: 0, failed: 0 });

  const groups = new Map<string, ClaimRow[]>();
  for (const row of rows) {
    const key = groupKey(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  let matched = 0;
  let pending = 0;
  let failed = 0;

  for (const groupRows of groups.values()) {
    const first = groupRows[0];
    const start = Math.max(
      0,
      Math.floor(Math.min(...groupRows.map((row) => new Date(row.quoted_at).getTime())) / 1_000) - 300,
    );
    const end = Math.floor(Date.now() / 1_000) + 120;

    try {
      let gramTransactions: TonTransaction[] = [];
      let usdtTransfers: JettonTransfer[] = [];
      if (first.payment_asset === "GRAM") {
        const payload = await tonCenterGet<{ transactions?: TonTransaction[] }>(
          first.ton_network,
          "/transactions",
          new URLSearchParams({
            account: first.merchant_ton_address,
            start_utime: String(start),
            end_utime: String(end),
            limit: "100",
            sort: "desc",
          }),
        );
        gramTransactions = payload.transactions ?? [];
      } else if (first.usdt_jetton_master) {
        const payload = await tonCenterGet<{ jetton_transfers?: JettonTransfer[] }>(
          first.ton_network,
          "/jetton/transfers",
          new URLSearchParams({
            owner_address: first.merchant_ton_address,
            jetton_master: first.usdt_jetton_master,
            direction: "in",
            start_utime: String(start),
            end_utime: String(end),
            limit: "100",
          }),
        );
        usdtTransfers = payload.jetton_transfers ?? [];
      } else {
        throw new Error("USDT_MASTER_NOT_CONFIGURED");
      }

      for (const row of groupRows) {
        const match = row.payment_asset === "GRAM"
          ? findGramMatch(row, gramTransactions)
          : findUsdtMatch(row, usdtTransfers);

        if (!match) {
          await adminClient.rpc("release_automatic_payment_scan", {
            p_quote_id: row.quote_id,
            p_error: null,
          });
          pending += 1;
          continue;
        }

        const { error: recordError } = await adminClient.rpc("record_automatic_payment_match", {
          p_quote_id: row.quote_id,
          p_transaction_hash: match.transactionHash,
          p_message_hash: match.messageHash,
          p_transaction_lt: match.transactionLt,
          p_payment_asset: row.payment_asset,
          p_expected_amount_base_units: match.expectedAmountBaseUnits,
          p_received_amount_base_units: match.receivedAmountBaseUnits,
          p_sender_address: match.senderAddress,
          p_recipient_address: match.recipientAddress,
          p_block_time: match.blockTime,
          p_explorer_url: match.explorerUrl,
        });

        if (recordError) {
          console.error("Automatic payment match could not be recorded", row.order_number, recordError.message);
          await adminClient.rpc("release_automatic_payment_scan", {
            p_quote_id: row.quote_id,
            p_error: safeError(recordError),
          });
          failed += 1;
        } else {
          matched += 1;
        }
      }
    } catch (error) {
      const message = safeError(error);
      console.error("TON payment scan group failed", message);
      for (const row of groupRows) {
        await adminClient.rpc("release_automatic_payment_scan", {
          p_quote_id: row.quote_id,
          p_error: message,
        });
        failed += 1;
      }
    }
  }

  return json({ claimed: rows.length, matched, pending, failed });
});
