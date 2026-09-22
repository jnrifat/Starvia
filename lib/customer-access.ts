import type { SupabaseClient } from "@supabase/supabase-js";

export type CustomerAccess = {
  accountStatus: "ACTIVE" | "TEMPORARILY_SUSPENDED" | "PERMANENTLY_SUSPENDED" | "DELETED";
  effectiveStatus: "ACTIVE" | "TEMPORARILY_SUSPENDED" | "PERMANENTLY_SUSPENDED" | "DELETED";
  ordersBlocked: boolean;
  rewardsBlocked: boolean;
  suspendedUntil: string | null;
  customerMessage: string;
};

export async function loadCustomerAccess(supabase: SupabaseClient): Promise<CustomerAccess> {
  const { data, error } = await supabase.rpc("current_customer_access");
  if (error) throw new Error("Customer access could not be verified.");
  const row = data?.[0] as {
    account_status?: CustomerAccess["accountStatus"];
    effective_status?: CustomerAccess["effectiveStatus"];
    orders_blocked?: boolean;
    rewards_blocked?: boolean;
    suspended_until?: string | null;
    customer_message?: string;
  } | undefined;
  if (!row?.account_status || !row.effective_status) {
    throw new Error("Customer account access is unavailable.");
  }
  return {
    accountStatus: row.account_status,
    effectiveStatus: row.effective_status,
    ordersBlocked: Boolean(row.orders_blocked),
    rewardsBlocked: Boolean(row.rewards_blocked),
    suspendedUntil: row.suspended_until ?? null,
    customerMessage: row.customer_message ?? "Customer access is restricted.",
  };
}

export function customerAccountIsSuspended(access: CustomerAccess) {
  return access.effectiveStatus !== "ACTIVE";
}
