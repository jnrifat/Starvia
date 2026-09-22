import { loyaltyPointsForStars } from "@/lib/loyalty-earning";

export function LoyaltyEarningNotice({ rate }: { rate: number | null }) {
  return <>
    <p>{rate === null
      ? "The current earning rate could not load. Your order will show its loyalty points before payment."
      : <>New purchases earn {rate.toLocaleString(undefined, { maximumFractionDigits: 5 })} points per Star after delivery. A 2,000-Star purchase earns {loyaltyPointsForStars(2_000, rate)} points.</>}
      {" "}Redemptions start at 100 points for 50 reward Stars, then increase in 50-point steps.</p>
    <p className="mt-2">Your existing points keep their value. Each order keeps the earning rate shown before payment.</p>
  </>;
}
