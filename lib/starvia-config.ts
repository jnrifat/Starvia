export const STARVIA_CONFIG = {
  siteName: "Starvia",
  tagline: "Telegram Stars, Made Simple.",
  subtitle: "Buy Stars. Pay on TON. Track Everything.",
  minStars: 50,
  maxStars: 50_000,
  packages: [50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000],
  popularPackages: [100, 250, 500, 1_000, 2_500, 5_000],
  paymentAssets: ["GRAM", "USDT"] as const,
  independenceNotice:
    "Starvia is independently operated and is not affiliated with or endorsed by Telegram or Fragment.",
} as const;
