import vm from "node:vm";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const assets = fileURLToPath(new URL("../../dist/client/assets/", import.meta.url));
const filename = (await readdir(assets)).find((name) => /^payout-settlement-actions-.*\.js$/.test(name));
if (!filename) throw new Error("Build the payout client before running its regression test.");

// Module evaluation only: router bootstrap and the SDK stylesheet target are
// stubbed. No DOM rendering, wallet connection, or network request is performed.
// In particular there is no Node Buffer or process global in this context.
const location = new URL("https://starvia.example/admin/payouts");
const window = {
  location,
  addEventListener() {},
  removeEventListener() {},
  history: { state: null, pushState() {}, replaceState() {} },
  _goober: { firstChild: { data: "" } },
};
const context = vm.createContext({
  console, TextEncoder, TextDecoder, URL, URLSearchParams, atob, btoa,
  setTimeout, clearTimeout, setInterval, clearInterval,
  window, location, navigator: { userAgent: "payout-module-regression-test" },
});
const modules = new Map();
function load(filename) {
  if (!modules.has(filename)) {
    modules.set(filename, readFile(filename, "utf8").then((code) =>
      new vm.SourceTextModule(code, { identifier: filename, context })));
  }
  return modules.get(filename);
}
const entry = await load(path.join(assets, filename));
await entry.link((specifier, referrer) => load(path.resolve(path.dirname(referrer.identifier), specifier)));
await entry.evaluate();
if (typeof entry.namespace.PayoutSettlementActions !== "function") {
  throw new Error("The payout component export is unavailable.");
}
console.log("Payout client module loads without Node globals.");
