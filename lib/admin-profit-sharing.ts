export type ProfitDistribution = {
  id: string;
  order_id: string;
  fulfillment_id: string;
  completed_by_admin_id: string;
  master_admin_id: string;
  completed_by_role_snapshot: "MASTER_ADMIN" | "ADMIN";
  revenue_usd: string | number;
  actual_cost_usd: string | number;
  additional_fees_usd: string | number;
  other_costs_usd: string | number;
  total_cost_usd: string | number;
  net_profit_usd: string | number;
  commission_rate_snapshot: string | number;
  admin_share_usd: string | number;
  master_share_usd: string | number;
  source: "COMPLETION" | "BACKFILL";
  completed_at: string;
};

export type ProfitAdjustment = {
  id: string;
  distribution_id: string;
  order_id: string;
  adjustment_type: "REFUND" | "REVERSAL" | "CORRECTION";
  net_profit_adjustment_usd: string | number;
  admin_share_adjustment_usd: string | number;
  master_share_adjustment_usd: string | number;
  reason: string;
  created_at: string;
};

export type ProfitOrder = {
  id: string;
  order_number: string;
  recipient_username: string;
  stars_quantity: number;
  payment_asset: "GRAM" | "USDT";
  payment_approved_at?: string | null;
};

export function money(value: number) {
  if (value !== 0 && Math.abs(value) < 0.01) {
    return `$${value.toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 6 })}`;
  }
  return `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function adjustmentTotals(adjustments: ProfitAdjustment[]) {
  return adjustments.reduce(
    (total, adjustment) => ({
      net: total.net + Number(adjustment.net_profit_adjustment_usd),
      admin: total.admin + Number(adjustment.admin_share_adjustment_usd),
      master: total.master + Number(adjustment.master_share_adjustment_usd),
    }),
    { net: 0, admin: 0, master: 0 },
  );
}

export function adjustmentsByDistribution(adjustments: ProfitAdjustment[]) {
  const grouped = new Map<string, ProfitAdjustment[]>();
  adjustments.forEach((adjustment) => {
    grouped.set(adjustment.distribution_id, [...(grouped.get(adjustment.distribution_id) ?? []), adjustment]);
  });
  return grouped;
}

export function effectiveDistribution(distribution: ProfitDistribution, adjustments: ProfitAdjustment[]) {
  const totals = adjustmentTotals(adjustments);
  return {
    netProfit: Number(distribution.net_profit_usd) + totals.net,
    adminShare: Number(distribution.admin_share_usd) + totals.admin,
    masterShare: Number(distribution.master_share_usd) + totals.master,
    adjustmentNet: totals.net,
  };
}

export function formatDhakaDate(value: string, includeTime = true) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dhaka",
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(includeTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(new Date(value));
}
