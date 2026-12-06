// node tests/run-tests.mjs
// Reads the private fixture from private/ (git-ignored) if present; never writes anything.
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const Ledger = require(join(here, "..", "ledger.js"));
const runLedgerTests = require(join(here, "ledger-tests.js"));

const load = (name) => {
  const p = join(here, "..", "private", name);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
};

const results = await runLedgerTests(Ledger, load("example_export.json"), load("expected_results.json"));
let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? (r.skipped ? "SKIP" : "PASS") : "FAIL"}  ${r.name}`);
  if (!r.ok) {
    failed++;
    console.log("      " + r.error.replace(/\n/g, "\n      "));
  }
}
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
