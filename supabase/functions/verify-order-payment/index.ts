import { createClient } from "@supabase/supabase-js";
import { bytesToHex, canonicalHash, decodeBase64, extractHash } from "./hash-input.ts";

type PaymentAsset = "GRAM" | "USDT";
type TonNetwork = "testnet" | "mainnet";
type VerificationStatus =
  | "MATCHED"
  | "NOT_FOUND"
  | "WRONG_AMOUNT"
  | "UNDERPAID"
  | "OVERPAID"
  | "WRONG_ASSET"
  | "WRONG_RECIPIENT"
  | "DUPLICATE"
  | "FAILED_ON_CHAIN"
  | "LATE_PAYMENT"
  | "REVIEW_REQUIRED";

type BeginRow = {
  submission_id: string;
  order_number: string;
  payment_asset: PaymentAsset;
  required_payment_amount: string | number;
  merchant_ton_address: string;
  ton_network: TonNetwork;
  usdt_jetton_master: string | null;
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
  out_msgs?: TonMessage[] | null;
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
  source_wallet?: string | null;
  jetton_master?: string | null;
  trace_id?: string | null;
  transaction_aborted?: boolean;
  transaction_hash?: string | null;
  transaction_lt?: string | number | null;
  transaction_now?: number | null;
};

type VerificationResult = {
  status: VerificationStatus;
  message: string;
  transactionHash?: string;
  messageHash?: string;
  transactionLt?: string;
  paymentAsset?: PaymentAsset;
  expectedAmountBaseUnits?: string;
  receivedAmountBaseUnits?: string;
  senderAddress?: string;
  recipientAddress?: string;
  blockTime?: string;
  explorerUrl?: string;
};

type RequestBody = {
  orderId?: unknown;
  transactionHash?: unknown;
};

const productionOrigin = "https://starvia.nayem199918.chatgpt.site";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let nextKeylessRequestAt = 0;

class ProviderError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function allowedOrigins() {
  const configured = Deno.env.get("STARVIA_ALLOWED_ORIGINS")
    ?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean) ?? [];
  return new Set([productionOrigin, "http://localhost:3000", ...configured]);
}

function responseHeaders(request: Request) {
  const origin = request.headers.get("origin");
  const allowOrigin = origin && allowedOrigins().has(origin) ? origin : productionOrigin;
  return {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Origin": allowOrigin,
    "Content-Type": "application/json",
    Vary: "Origin",
  };
}

function json(request: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: responseHeaders(request) });
}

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
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new ProviderError(`TON Center returned ${response.status}.`, response.status);
  }
  return await response.json() as T;
}

function transactionContainsHash(transaction: TonTransaction, submittedHash: string) {
  const hashes = [
    transaction.hash,
    transaction.in_msg?.hash,
    transaction.in_msg?.hash_norm,
    ...(transaction.out_msgs ?? []).flatMap((message) => [message.hash, message.hash_norm]),
  ];
  return hashes.some((candidate) => canonicalProviderHash(candidate) === submittedHash);
}

async function findTransactions(
  network: TonNetwork,
  submittedHash: string,
  merchantAddress: string,
) {
  const direct = await tonCenterGet<{ transactions?: TonTransaction[] }>(
    network,
    "/transactions",
    new URLSearchParams({ hash: submittedHash, limit: "10" }),
  );
  if (direct.transactions?.length) return direct.transactions;

  const byMessage = await tonCenterGet<{ transactions?: TonTransaction[] }>(
    network,
    "/transactionsByMessage",
    new URLSearchParams({ msg_hash: submittedHash, direction: "in", limit: "10" }),
  );
  if (byMessage.transactions?.length) return byMessage.transactions;

  const recent = await tonCenterGet<{ transactions?: TonTransaction[] }>(
    network,
    "/transactions",
    new URLSearchParams({ account: merchantAddress, limit: "100", sort: "desc" }),
  );
  return (recent.transactions ?? []).filter((transaction) =>
    transactionContainsHash(transaction, submittedHash)
  );
}

function transactionSucceeded(transaction: TonTransaction) {
  const description = transaction.description;
  return description?.aborted !== true
    && description?.compute_ph?.success !== false
    && description?.action?.success !== false;
}

function canonicalProviderHash(value: string | null | undefined) {
  return value ? canonicalHash(value) : null;
}

function transactionEvidence(transactions: TonTransaction[], merchantAddress?: string) {
  const merchant = merchantAddress ? canonicalAddress(merchantAddress) : null;
  for (const transaction of transactions) {
    const messages = [transaction.in_msg, ...(transaction.out_msgs ?? [])].filter(Boolean) as TonMessage[];
    for (const message of messages) {
      const destination = canonicalAddress(message.destination);
      if (!merchant || destination === merchant) return { transaction, message };
    }
  }
  const transaction = transactions[0];
  const message = transaction
    ? ([transaction.in_msg, ...(transaction.out_msgs ?? [])].find(Boolean) as TonMessage | undefined)
    : undefined;
  return transaction && message ? { transaction, message } : null;
}

function explorerUrl(network: TonNetwork, transaction: TonTransaction, transactionHash: string) {
  if (!transaction.account || transaction.lt === null || transaction.lt === undefined) return undefined;
  const origin = network === "testnet"
    ? "https://test-explorer.toncoin.org/transaction"
    : "https://explorer.toncoin.org/transaction";
  const query = new URLSearchParams({
    account: transaction.account,
    lt: String(transaction.lt),
    hash: transactionHash,
  });
  return `${origin}?${query}`;
}

function amountResult(expected: bigint, received: bigint) {
  if (received === expected) return null;
  if (received < expected) {
    return {
      status: "UNDERPAID" as const,
      message: "The transaction was found, but the received amount is lower than this order's locked amount, so it was not verified.",
    };
  }
  return {
    status: "OVERPAID" as const,
    message: "The transaction was found, but the received amount is higher than this order's locked amount, so it was not verified.",
  };
}

function nativeGramResult(row: BeginRow, submittedHash: string, transactions: TonTransaction[]): VerificationResult {
  if (!transactions.length) {
    return {
      status: "NOT_FOUND",
      message: `No transaction with this hash was found on TON ${row.ton_network} yet. Check the hash and try again after the wallet confirms it.`,
    };
  }

  const evidence = transactionEvidence(transactions, row.merchant_ton_address);
  if (!evidence) {
    return {
      status: "WRONG_RECIPIENT",
      message: "The transaction exists, but no incoming GRAM transfer to Starvia's locked merchant address was found.",
    };
  }

  const { transaction, message } = evidence;
  const transactionHash = canonicalProviderHash(transaction.hash) ?? submittedHash;
  const messageHash = canonicalProviderHash(message.hash_norm)
    ?? canonicalProviderHash(message.hash)
    ?? transactionHash;
  const recipient = canonicalAddress(message.destination);
  const merchant = canonicalAddress(row.merchant_ton_address);
  const expected = amountToBaseUnits(row.required_payment_amount, 9);
  const received = BigInt(message.value ?? "0");
  const blockTimestamp = message.created_at ?? transaction.now ?? null;
  const blockTime = blockTimestamp ? new Date(blockTimestamp * 1_000).toISOString() : undefined;
  const common: Omit<VerificationResult, "status" | "message"> = {
    transactionHash,
    messageHash,
    transactionLt: transaction.lt === null || transaction.lt === undefined ? undefined : String(transaction.lt),
    paymentAsset: "GRAM",
    expectedAmountBaseUnits: expected.toString(),
    receivedAmountBaseUnits: received.toString(),
    senderAddress: canonicalAddress(message.source) ?? message.source ?? undefined,
    recipientAddress: recipient ?? message.destination ?? undefined,
    blockTime,
    explorerUrl: explorerUrl(row.ton_network, transaction, transactionHash),
  };

  if (recipient !== merchant) {
    return {
      ...common,
      status: "WRONG_RECIPIENT",
      message: "The transaction exists, but its recipient does not match this order's locked merchant address.",
    };
  }
  if (!transactionSucceeded(transaction)) {
    return {
      ...common,
      status: "FAILED_ON_CHAIN",
      message: "The transaction was found, but it did not complete successfully on TON and cannot verify this order.",
    };
  }

  const amountMismatch = amountResult(expected, received);
  if (amountMismatch) return { ...common, ...amountMismatch };

  if (!blockTimestamp) {
    return {
      ...common,
      status: "REVIEW_REQUIRED",
      message: "The amount and recipient match, but the on-chain time could not be confirmed automatically. Please retry shortly.",
    };
  }
  if (blockTimestamp * 1_000 < new Date(row.quoted_at).getTime() - 5 * 60_000) {
    return {
      ...common,
      status: "REVIEW_REQUIRED",
      message: "This transaction predates the order quote and cannot verify this order.",
    };
  }
  return {
    ...common,
    status: "MATCHED",
    message: "Payment verified automatically. The GRAM transfer matches this order and is ready for manual Stars delivery.",
  };
}

async function usdtResult(
  row: BeginRow,
  submittedHash: string,
  transactions: TonTransaction[],
): Promise<VerificationResult> {
  if (!transactions.length) {
    return {
      status: "NOT_FOUND",
      message: `No transaction with this hash was found on TON ${row.ton_network} yet. Check the hash and try again after the wallet confirms it.`,
    };
  }

  const evidence = transactionEvidence(transactions);
  const transaction = evidence?.transaction ?? transactions[0];
  const transactionHash = canonicalProviderHash(transaction.hash) ?? submittedHash;
  const messageHash = canonicalProviderHash(evidence?.message.hash_norm)
    ?? canonicalProviderHash(evidence?.message.hash)
    ?? transactionHash;
  const common: Omit<VerificationResult, "status" | "message"> = {
    transactionHash,
    messageHash,
    transactionLt: transaction.lt === null || transaction.lt === undefined ? undefined : String(transaction.lt),
    paymentAsset: "USDT",
    blockTime: transaction.now ? new Date(transaction.now * 1_000).toISOString() : undefined,
    explorerUrl: explorerUrl(row.ton_network, transaction, transactionHash),
  };

  if (!row.usdt_jetton_master) {
    return {
      ...common,
      status: "REVIEW_REQUIRED",
      message: "Automatic USDT verification is not configured for this network. Please use GRAM or contact support.",
    };
  }

  const start = Math.max(0, Math.floor(new Date(row.quoted_at).getTime() / 1_000) - 300);
  const end = Math.floor(Date.now() / 1_000) + 60;
  const transfersPayload = await tonCenterGet<{ jetton_transfers?: JettonTransfer[] }>(
    row.ton_network,
    "/jetton/transfers",
    new URLSearchParams({
      owner_address: row.merchant_ton_address,
      jetton_master: row.usdt_jetton_master,
      direction: "in",
      start_utime: String(start),
      end_utime: String(end),
      limit: "100",
    }),
  );

  const candidateHashes = new Set([
    submittedHash,
    transactionHash,
    messageHash,
    ...transactions.flatMap((item) => [
      canonicalProviderHash(item.in_msg?.hash),
      canonicalProviderHash(item.in_msg?.hash_norm),
      ...(item.out_msgs ?? []).flatMap((message) => [
        canonicalProviderHash(message.hash),
        canonicalProviderHash(message.hash_norm),
      ]),
    ]),
  ].filter(Boolean));

  const transfer = (transfersPayload.jetton_transfers ?? []).find((item) => {
    const transferHash = canonicalProviderHash(item.transaction_hash);
    const traceHash = canonicalProviderHash(item.trace_id);
    return (transferHash && candidateHashes.has(transferHash))
      || (traceHash && candidateHashes.has(traceHash));
  });

  if (!transfer) {
    return {
      ...common,
      status: "REVIEW_REQUIRED",
      message: "The transaction exists, but the exact incoming USDT transfer could not be linked to this order.",
    };
  }

  const transferHash = canonicalProviderHash(transfer.transaction_hash) ?? transactionHash;
  const transferMaster = canonicalAddress(transfer.jetton_master);
  const configuredMaster = canonicalAddress(row.usdt_jetton_master);
  const recipient = canonicalAddress(transfer.destination);
  const merchant = canonicalAddress(row.merchant_ton_address);
  const expected = amountToBaseUnits(row.required_payment_amount, 6);
  const received = BigInt(transfer.amount ?? "0");
  const blockTimestamp = transfer.transaction_now ?? null;
  const transferCommon: Omit<VerificationResult, "status" | "message"> = {
    ...common,
    transactionHash: transferHash,
    messageHash: transferHash,
    transactionLt: transfer.transaction_lt === null || transfer.transaction_lt === undefined
      ? common.transactionLt
      : String(transfer.transaction_lt),
    expectedAmountBaseUnits: expected.toString(),
    receivedAmountBaseUnits: received.toString(),
    senderAddress: canonicalAddress(transfer.source) ?? transfer.source ?? undefined,
    recipientAddress: recipient ?? transfer.destination ?? undefined,
    blockTime: blockTimestamp ? new Date(blockTimestamp * 1_000).toISOString() : common.blockTime,
  };

  if (!configuredMaster || transferMaster !== configuredMaster) {
    return { ...transferCommon, status: "WRONG_ASSET", message: "The incoming token contract does not match Starvia's configured official USDT Jetton master." };
  }
  if (recipient !== merchant) {
    return { ...transferCommon, status: "WRONG_RECIPIENT", message: "The USDT transfer recipient does not match this order's locked merchant address." };
  }
  if (transfer.transaction_aborted) {
    return { ...transferCommon, status: "FAILED_ON_CHAIN", message: "The USDT transfer was found, but it was aborted on-chain and cannot verify this order." };
  }

  const amountMismatch = amountResult(expected, received);
  if (amountMismatch) return { ...transferCommon, ...amountMismatch };
  if (!blockTimestamp) {
    return { ...transferCommon, status: "REVIEW_REQUIRED", message: "The USDT transfer matches, but its on-chain time could not be confirmed automatically. Please retry shortly." };
  }
  if (blockTimestamp * 1_000 < new Date(row.quoted_at).getTime() - 5 * 60_000) {
    return { ...transferCommon, status: "REVIEW_REQUIRED", message: "This USDT transfer predates the order quote and cannot verify this order." };
  }
  return {
    ...transferCommon,
    status: "MATCHED",
    message: "Payment verified automatically. The USDT transfer matches this order and is ready for manual Stars delivery.",
  };
}

function friendlyBeginError(message: string) {
  const mappings: Array<[string, string, number]> = [
    ["ORDER_NOT_FOUND", "This order could not be found.", 404],
    ["ORDER_NOT_ELIGIBLE", "This order is no longer accepting payment proofs.", 409],
    ["PAYMENT_WINDOW_EXPIRED", "The payment window ended before a transaction was submitted. This order has been cancelled; create a new order for a fresh quote.", 409],
    ["PAYMENT_CHECK_IN_PROGRESS", "A transaction is already being checked for this order. Please wait a moment.", 409],
    ["PAYMENT_CHECK_RATE_LIMITED", "Too many payment checks were requested. Please wait ten minutes and try again.", 429],
    ["PAYMENT_CHECK_ATTEMPTS_EXCEEDED", "This order has reached its daily payment-check limit. Please contact support.", 429],
    ["PAYMENT_NETWORK_CONFIGURATION_CHANGED", "Payment network settings changed after this quote. Please contact support before paying.", 409],
    ["INVALID_TRANSACTION_HASH", "Enter a valid TON transaction hash or explorer transaction URL.", 400],
  ];
  return mappings.find(([code]) => message.includes(code))
    ?? ["UNKNOWN", "The payment proof could not be saved. Please try again.", 503] as const;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: responseHeaders(request) });
  if (request.method !== "POST") return json(request, { error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return json(request, { error: "Authentication required." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const publishableKey = namedEnvironmentKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = namedEnvironmentKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return json(request, { error: "Payment verification is temporarily unavailable." }, 503);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) return json(request, { error: "Authentication required." }, 401);

  let body: RequestBody;
  try {
    body = await request.json();
  } catch {
    return json(request, { error: "Invalid payment proof request." }, 400);
  }

  const orderId = typeof body.orderId === "string" ? body.orderId : "";
  const rawHash = typeof body.transactionHash === "string" ? body.transactionHash : "";
  const submittedHash = rawHash.length <= 500 ? extractHash(rawHash) : null;
  if (!uuidPattern.test(orderId) || !submittedHash) {
    return json(request, { error: "Enter a valid TON transaction hash or explorer transaction URL for this order." }, 400);
  }

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: beginData, error: beginError } = await adminClient.rpc("begin_payment_submission", {
    p_user_id: authData.user.id,
    p_order_id: orderId,
    p_submitted_hash: submittedHash,
  });

  if (beginError || !beginData?.[0]) {
    const [, message, status] = friendlyBeginError(beginError?.message ?? "UNKNOWN");
    return json(request, { error: message }, status);
  }

  const row = beginData[0] as BeginRow;
  let result: VerificationResult;
  try {
    const transactions = await findTransactions(
      row.ton_network,
      submittedHash,
      row.merchant_ton_address,
    );
    result = row.payment_asset === "GRAM"
      ? nativeGramResult(row, submittedHash, transactions)
      : await usdtResult(row, submittedHash, transactions);
  } catch (error) {
    console.error(
      "TON payment verification unavailable",
      error instanceof ProviderError ? `${error.status} ${error.message}` : error,
    );
    result = {
      status: "NOT_FOUND",
      message: "The blockchain service is temporarily unavailable. Your hash is saved; please retry the automatic check shortly.",
    };
  }

  const { data: finalData, error: finalError } = await adminClient.rpc("finalize_payment_submission", {
    p_submission_id: row.submission_id,
    p_verification_status: result.status,
    p_verification_message: result.message,
    p_transaction_hash: result.transactionHash ?? null,
    p_message_hash: result.messageHash ?? null,
    p_transaction_lt: result.transactionLt ?? null,
    p_payment_asset: result.paymentAsset ?? row.payment_asset,
    p_expected_amount_base_units: result.expectedAmountBaseUnits ?? null,
    p_received_amount_base_units: result.receivedAmountBaseUnits ?? null,
    p_sender_address: result.senderAddress ?? null,
    p_recipient_address: result.recipientAddress ?? null,
    p_block_time: result.blockTime ?? null,
    p_explorer_url: result.explorerUrl ?? null,
  });

  if (finalError || !finalData?.[0]) {
    console.error("Payment verification could not be finalized", finalError?.message ?? "missing result");
    return json(request, {
      error: "The transaction was checked, but its result could not be saved. Please contact support with your order number.",
    }, 503);
  }

  const finalized = finalData[0] as {
    submission_id: string;
    submission_status: VerificationStatus;
    order_status: string;
    verification_message: string;
  };
  return json(request, {
    submission: {
      id: finalized.submission_id,
      status: finalized.submission_status,
      orderStatus: finalized.order_status,
      message: finalized.verification_message,
    },
  });
});
