import assert from "node:assert/strict";
import test from "node:test";

const developmentPreviewMeta =
  /<meta(?=[^>]*\bname=["']codex-preview["'])(?=[^>]*\bcontent=["']development["'])[^>]*>/i;

test("renders the production-safe Starvia document", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/html\b/i,
  );
  const html = await response.text();
  assert.match(html, /Starvia/i);
  assert.doesNotMatch(html, developmentPreviewMeta);
});


test("the production checkout redirect preserves the complete order selection", async () => {
  const { default: worker } = await import("../dist/server/index.js");
  const destination = "/buy?stars=500&asset=gram&recipient=example_name&reorder=1";
  const response = await worker.fetch(new Request("http://localhost" + destination), {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 307);
  const login = new URL(response.headers.get("location"));
  assert.equal(login.pathname, "/login");
  assert.equal(login.searchParams.get("next"), destination);
});
