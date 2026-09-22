/** Database rates have five decimal places; points round to two, per order. */
export function loyaltyPointsForStars(stars: number, rate: number): number {
  return Math.round(stars * Math.round(rate * 100_000) / 1_000) / 100;
}

export function loyaltyEarningRate(value: unknown): number | null {
  const rate = Number(value);
  return Number.isFinite(rate) && rate > 0 && rate <= 1 ? rate : null;
}
