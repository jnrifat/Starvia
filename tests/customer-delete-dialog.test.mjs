import assert from "node:assert/strict";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({
  appType: "custom", configFile: false, root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true, hmr: false },
});
after(() => vite.close());

const { MasterCustomerControls } = await vite.ssrLoadModule(
  process.env.STARVIA_CONTROLS_TEST_MODULE ?? "/components/admin/master-customer-controls.tsx",
);
const router = { push() {}, refresh() {} };

function renderControls(accountStatus, authDeletionStatus = "NOT_REQUESTED") {
  return renderToStaticMarkup(React.createElement(AppRouterContext.Provider, { value: router },
    React.createElement(MasterCustomerControls, {
      customerId: "11111111-1111-4111-8111-111111111111",
      customerName: "Example customer", customerEmail: "customer@example.invalid",
      control: {
        accountStatus, authDeletionStatus, effectiveStatus: accountStatus, ordersBlocked: false,
        rewardsBlocked: false, suspendedUntil: null, internalReason: null,
        tags: [], changedAt: "2026-09-06T00:00:00Z",
      },
      pointsBalance: 0, notes: [], auditEvents: [],
      risk: {
        level: "CLEAR", rejectedPayments: 0, expiredOrders: 0, failedAttempts: 0,
        ordersLast24Hours: 0, uniqueRecipients30Days: 0, unusualActivity: false,
      },
    })));
}

function deleteButtonAttributes(html) {
  const button = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .find((match) => (match[2].includes("Delete customer account") || match[2].includes("Retry sign-in removal")));
  assert.ok(button, "The customer deletion entry button must be rendered");
  return button[1];
}

for (const status of ["ACTIVE", "PERMANENTLY_SUSPENDED"]) {
  test(`a ${status.toLowerCase()} customer's Delete button opens without filling another form`, () => {
    const attributes = deleteButtonAttributes(renderControls(status));
    assert.doesNotMatch(attributes, /\bdisabled(?:\s|=|$)/);
    assert.match(attributes, /aria-haspopup="dialog"/);
  });
}

test("an already deleted account cannot start another deletion", () => {
  const html = renderControls("DELETED");
  assert.match(deleteButtonAttributes(html), /\bdisabled(?:\s|=|$)/);
  assert.match(html, /This account has already been deleted/);
});

test("a reopened deleted account keeps Auth removal retry available until completion", () => {
  const pending = renderControls("DELETED", "PENDING");
  assert.doesNotMatch(deleteButtonAttributes(pending), /\bdisabled(?:\s|=|$)/);
  assert.match(pending, /Account removal needs completion/);
  const complete = renderControls("DELETED", "COMPLETE");
  assert.match(deleteButtonAttributes(complete), /\bdisabled(?:\s|=|$)/);
});
test("suspension opens without a reason in another form", () => {
  const html=renderControls("ACTIVE");
  for(const label of ["Temporarily suspend","Permanently suspend"]) {
    const button=[...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].find(m=>m[2].includes(label));
    assert.ok(button);assert.doesNotMatch(button[1], /\bdisabled(?:\s|=|$)/);
  }
});
