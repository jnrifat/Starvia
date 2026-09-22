import type { SupabaseClient } from "@supabase/supabase-js";

export async function removeCustomerScreenshots(client: SupabaseClient, customerId: string) {
  const bucket = client.storage.from("order-screenshots");
  // The database has already closed the account, so new uploads cannot pass RLS.
  // Remove pending as well as sent customer uploads, always from the first page.
  for (;;) {
    const listed = await bucket.list(customerId, { limit: 100, sortBy: { column: "name", order: "asc" } });
    if (listed.error) throw listed.error;
    if (!listed.data?.length) break;
    const removed = await bucket.remove(listed.data.map(file => `${customerId}/${file.name}`));
    if (removed.error) throw removed.error;
  }
  // Also remove team screenshots in this customer's conversations. The random
  // paths stay on messages so a partial cleanup can safely be retried.
  let cursor = "";
  for (;;) {
    let query = client.from("order_messages").select("id,attachment_path,orders!inner(user_id)")
      .eq("orders.user_id", customerId).not("attachment_path", "is", null).order("id").limit(100);
    if (cursor) query = query.gt("id", cursor);
    const result = await query;
    if (result.error) throw result.error;
    if (!result.data?.length) break;
    const paths = result.data.map(row => row.attachment_path as string);
    const removed = await bucket.remove(paths);
    if (removed.error) throw removed.error;
    cursor = result.data[result.data.length - 1].id;
  }
}

export function cleanText(value: unknown, maximum: number) {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().slice(0, maximum);
  return cleaned || null;
}

export function friendlyError(message: string) {
  const mappings: Array<[string, string, number]> = [
    ["MASTER_ADMIN_REQUIRED", "Master administrator access is required.", 403],
    ["CUSTOMER_NOT_FOUND", "That customer account could not be found.", 404],
    ["CUSTOMER_ACTION_REASON_REQUIRED", "Enter a reason of at least three characters.", 400],
    ["CUSTOMER_NOTE_REQUIRED", "Enter a private note of at least three characters.", 400],
    ["CUSTOMER_BLOCK_FLAGS_REQUIRED", "Choose both ordering and loyalty access settings.", 400],
    ["INVALID_SUSPENSION_WINDOW", "Choose a temporary suspension between one hour and one year.", 400],
    ["INVALID_CUSTOMER_TAGS", "Use up to 12 tags containing letters, numbers, spaces, or hyphens.", 400],
    ["INVALID_POINT_ADJUSTMENT", "Enter a non-zero point correction.", 400],
    ["POINT_ADJUSTMENT_BELOW_ZERO", "That correction would make the loyalty balance negative.", 409],
    ["CUSTOMER_ACCOUNT_IRREVERSIBLE", "A permanently suspended or deleted account cannot be reactivated.", 409],
    ["CUSTOMER_ACCOUNT_CLOSED", "That customer account has already been deleted.", 409],
  ];
  return mappings.find(([code]) => message.includes(code))
    ?? ["UNKNOWN", "The customer action could not be completed.", 503] as const;
}

export async function fetchAllRows(
  client: SupabaseClient,
  table: string,
  filterColumn: string,
  filterValue: string,
) {
  const rows: Record<string, unknown>[] = [];
  const pageSize = 1000;
  for (let start = 0; start < 10000; start += pageSize) {
    const { data, error } = await client.from(table).select("*")
      .eq(filterColumn, filterValue).range(start, start + pageSize - 1);
    if (error) throw error;
    const page = (data ?? []) as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

export async function fetchRowsForOrderIds(
  client: SupabaseClient,
  table: string,
  orderIds: string[],
) {
  const rows: Record<string, unknown>[] = [];
  for (let start = 0; start < orderIds.length; start += 100) {
    const ids = orderIds.slice(start, start + 100);
    const { data, error } = await client.from(table).select("*").in("order_id", ids);
    if (error) throw error;
    rows.push(...((data ?? []) as Record<string, unknown>[]));
  }
  return rows;
}
