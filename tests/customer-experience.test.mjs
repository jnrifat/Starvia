import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

test("saved recipients remain customer-owned and never bypass fresh Telegram verification", async () => {
  const [migration, buyPage, checkout] = await Promise.all([
    source("supabase/migrations/20260903164107_phase_31_customer_experience.sql"),
    source("app/buy/page.tsx"),
    source("components/buy-stars-flow.tsx"),
  ]);

  assert.match(migration, /create table public\.saved_telegram_recipients/i);
  assert.match(migration, /saved_telegram_recipients_read_own/i);
  assert.match(migration, /\(select auth\.uid\(\)\) = user_id/i);
  assert.match(migration, /Checkout still requires a fresh Telegram verification/i);
  assert.match(buyPage, /saved_telegram_recipients/);
  assert.match(checkout, /Choose one to run a fresh Telegram check automatically/);
  assert.match(checkout, /verifyUsername\(saved\.recipient_username\)/);
});

test("completed-order ratings are constrained, user-owned, and visible in delivery reporting", async () => {
  const [migration, ratingForm, customerOrder, team] = await Promise.all([
    source("supabase/migrations/20260903164107_phase_31_customer_experience.sql"),
    source("components/order-rating-form.tsx"),
    source("app/orders/[id]/page.tsx"),
    source("app/admin/team/page.tsx"),
  ]);

  assert.match(migration, /create table public\.order_ratings/i);
  assert.match(migration, /rating smallint not null check \(rating between 1 and 5\)/i);
  assert.match(migration, /rated_order\.status = 'COMPLETED'/i);
  assert.match(migration, /order_ratings_owned_order_fkey/i);
  assert.match(ratingForm, /Rate this delivery/);
  assert.match(customerOrder, /<OrderRatingForm/);
  assert.match(team, /Delivery performance/);
  assert.match(team, /Customer rating/);
});

test("availability exposes a dynamic queue-based estimate without staff identity", async () => {
  const [migration, availability, customerOrder] = await Promise.all([
    source("supabase/migrations/20260903164107_phase_31_customer_experience.sql"),
    source("components/admin-availability.tsx"),
    source("app/orders/[id]/page.tsx"),
  ]);

  assert.match(migration, /ready_order_count integer/i);
  assert.match(migration, /estimated_delivery_min_minutes integer/i);
  assert.match(migration, /percentile_cont\(0\.5\)/i);
  assert.match(availability, /estimated delivery/);
  assert.doesNotMatch(availability, /display_name|admin_id|email/i);
  assert.match(customerOrder, /<AdminAvailability compact/);
});

test("the customer order page uses one four-milestone progress timeline", async () => {
  const orderPage = await source("app/orders/[id]/page.tsx");

  assert.match(orderPage, /Four clear milestones/);
  assert.match(orderPage, /Order created/);
  assert.match(orderPage, /Payment verified/);
  assert.match(orderPage, /Manual Stars delivery/);
  assert.match(orderPage, /Order completed/);
  assert.match(orderPage, /Current step/);
});
