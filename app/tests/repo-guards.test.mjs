// Repo-wide guards, run with `pnpm test` (node:test, no extra deps).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const SKIP = new Set(["node_modules", ".next", "target", ".git", "test-ledger", ".anchor", ".surfpool", ".worktrees", ".claude"]);

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) yield* files(p);
    else if (s.size < 5_000_000) yield p;
  }
}

test("the mainnet USDC mint never appears in the repo (pm-AMM mainnet shares the program id)", () => {
  const needle = ["EPjFWdd5", "AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"].join("");
  const hits = [...files(repo)].filter((p) => readFileSync(p, "latin1").includes(needle));
  assert.deepEqual(hits, []);
});

test("only the devnet mUSDC mint is referenced as collateral", () => {
  const src = readFileSync(join(repo, "programs/nearcast_resolver/src/constants.rs"), "utf8");
  assert.match(src, /3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ/);
});

test("every translation only uses keys that exist in English", () => {
  const dir = join(here, "..", "src/content/messages");
  const en = JSON.parse(readFileSync(join(dir, "en.json"), "utf8"));
  const keys = (o, pre = "") =>
    Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? keys(v, `${pre}${k}.`) : [`${pre}${k}`]));
  const enKeys = new Set(keys(en));
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "en.json")) {
    const extra = keys(JSON.parse(readFileSync(join(dir, f), "utf8"))).filter((k) => !enKeys.has(k));
    assert.deepEqual(extra, [], `${f} has keys missing from en.json`);
  }
});
