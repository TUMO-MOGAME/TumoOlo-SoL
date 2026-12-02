// Settles open Nearcast markets on devnet through the keeper-attested route ("trusted fallback (admin key)"),
// or resolves them to their declared fallback side once the 3-day settle window has passed.
//
//   ATTESTER=<attester keypair json> WALLET=<devnet fee payer json> node src/settle.ts [--dry-run] [--market <pm>]
//
// For each Open rule: rebuild the feed from the rule's own fields and REFUSE unless its hash equals the pinned
// feed_hash; read the number at the pinned JSON path of exactly that URL; sign the 98-byte attestation of the raw
// value; send [ComputeBudget, Ed25519 verify, settle_attested]. The program decides YES/NO, never the keeper.
// Only rules created by the Config admin are touched, and none whose settle_after is before the measured day is
// final (local midnight + margin for weather, next 00:00 UTC for FX) (SR-01, SR-01b).
// Devnet only (genesis hash checked). Never prints the RPC URL or keys.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ComputeBudgetProgram, Ed25519Program, PublicKey, type Keypair } from "@solana/web3.js";
import { utils } from "@anchor-lang/core";
import { MARKET_RULE_DISCRIMINATOR, RESOLVER_PROGRAM_ID, authorityPda, decodeRule, rulePda, type DecodedRule } from "./chain.ts";
import {
  COMPARISON_NAMES,
  MARKET_RULE_SIZE,
  RULE_STATUS,
  attestMessage,
  classifyWindow,
  configAdmin,
  configAttester,
  configPda,
  decide,
  feedFromRule,
  feedHashMatches,
  fxDateCheck,
  observedAt,
  pmMarketName,
  pmResolvedTo,
  readingAt,
  resolveFallbackIx,
  settleAttestedIx,
  signingRefusal,
  toE6,
  weatherDateOk,
  type RuleFeed,
} from "./settleLogic.ts";
import { chainNow, connectDevnet, errorLogs, fetchJson, keypairFromEnv, sendTx, withRetry } from "./rpc.ts";

const COMPUTE_UNITS = 400_000;
const MAX_CONSECUTIVE_FAILURES = 3;

// ---------- args ----------
const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const mIdx = argv.indexOf("--market");
const only = mIdx >= 0 ? new PublicKey(argv[mIdx + 1]) : undefined;

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "out");

type Settled = {
  kind: "attested" | "fallback";
  pmMarket: string;
  rule: string;
  name: string;
  city: string;
  metric: string;
  comparison: string;
  threshold_e6: string;
  value: number | null;
  value_e6: string | null;
  yes_won: boolean;
  source: string | null;
  path: string | null;
  sourceDate: string | null;
  observed_at: number | null;
  signature: string;
  /** Read back after sending: rule status/value/side and the pm-AMM market's resolution all as expected. */
  verified: boolean;
};
type OutFile = { date: string; program: string; authority: string; cluster: "devnet"; markets: Settled[] };

function record(date: string, entry: Settled) {
  const file = join(outDir, `settled-${date}.json`);
  const o: OutFile = existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as OutFile)
    : { date, program: RESOLVER_PROGRAM_ID.toBase58(), authority: authorityPda().toBase58(), cluster: "devnet", markets: [] };
  o.markets = o.markets.filter((m) => m.pmMarket !== entry.pmMarket).concat(entry);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(file, JSON.stringify(o, null, 2) + "\n");
  return `out/settled-${date}.json`;
}

// ---------- main ----------
const conn = await connectDevnet();

let payer: Keypair | undefined;
let attester: Keypair | undefined;
if (!dryRun) {
  payer = keypairFromEnv("WALLET");
  attester = keypairFromEnv("ATTESTER");
  if (!payer || !attester) {
    console.error("set WALLET (devnet fee payer) and ATTESTER (attester keypair) to keypair files, or use --dry-run");
    process.exit(1);
  }
}
// Config: the attester must be ours, and only rules created by the admin are ever signed or resolved (SR-01).
const cfg = await withRetry("config", () => conn.getAccountInfo(configPda()));
if (!cfg) {
  console.error("REFUSING: the program's Config account does not exist.");
  process.exit(1);
}
const admin = configAdmin(cfg.data);
if (attester && !configAttester(cfg.data).equals(attester.publicKey)) {
  console.error("REFUSING: ATTESTER is not the attester in the program's Config account.");
  process.exit(1);
}
if (attester) console.log(`attester matches Config (${attester.publicKey.toBase58()}); fee payer ${payer!.publicKey.toBase58()}`);
console.log(`Config admin ${admin.toBase58()}: rules created by anyone else are ignored.`);

// Rules: by discriminator and the current account size (older-layout accounts are skipped).
type Item = { address: PublicKey; rule: DecodedRule };
let items: Item[];
if (only) {
  const info = await withRetry("rule", () => conn.getAccountInfo(rulePda(only)));
  if (!info) {
    console.error(`no rule account for pm-AMM market ${only.toBase58()}`);
    process.exit(1);
  }
  items = [{ address: rulePda(only), rule: decodeRule(info.data) }];
} else {
  const disc = { memcmp: { offset: 0, bytes: utils.bytes.bs58.encode(MARKET_RULE_DISCRIMINATOR) } };
  const all = await withRetry("rules", () =>
    conn.getProgramAccounts(RESOLVER_PROGRAM_ID, { filters: [disc], dataSlice: { offset: 0, length: 0 } }),
  );
  const current = await withRetry("rules", () => conn.getProgramAccounts(RESOLVER_PROGRAM_ID, { filters: [disc, { dataSize: MARKET_RULE_SIZE }] }));
  items = current.map((a) => ({ address: a.pubkey, rule: decodeRule(a.account.data) }));
  const old = all.length - current.length;
  console.log(`${all.length} rule accounts: ${current.length} current layout${old ? `, ${old} older layout skipped` : ""}.`);
}

const foreign = items.filter((i) => !i.rule.creator.equals(admin));
for (const f of foreign) {
  console.error(`  IGNORED ${f.rule.pmMarket.toBase58()}  ${f.rule.city}: created by ${f.rule.creator.toBase58()}, not the Config admin`);
}
items = items.filter((i) => i.rule.creator.equals(admin));
const open = items.filter((i) => i.rule.status === RULE_STATUS.Open).sort((a, b) => a.rule.settleAfter - b.rule.settleAfter);
const now0 = await chainNow(conn);
const t0 = Date.now();
/** Chain time estimated from one clock read plus wall time elapsed (saves an RPC round trip per market). */
const nowEst = () => now0 + Math.floor((Date.now() - t0) / 1000);
const counts = { early: 0, settle: 0, fallback: 0, closed: items.length - open.length };
for (const i of open) counts[classifyWindow(now0, i.rule.settleAfter).kind]++;
console.log(
  `${open.length} open (${counts.closed} already resolved): ${counts.settle} in the settle window, ${counts.fallback} past it (fallback), ${counts.early} too early.`,
);

const fmtDur = (s: number) => (s >= 86_400 ? `${(s / 86_400).toFixed(1)} d` : s >= 3600 ? `${(s / 3600).toFixed(1)} h` : `${s} s`);
const ruleDateStr = (r: DecodedRule) => String(r.date).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");

/** Reads the pinned source. Returns the value, or null with a reason (wait or refuse). */
async function readSource(rf: RuleFeed, r: DecodedRule, now: number): Promise<{ value: number; sourceDate: string } | { skip: string }> {
  const doc = await fetchJson(rf.url);
  const reading = readingAt(doc, rf.path);
  if (reading.kind !== "ok") return { skip: `${reading.kind === "wait" ? "not yet" : "REJECTED"}: ${reading.reason}` };
  if (rf.metric === "FxPerUsd") {
    const row = (doc as { date?: unknown; base?: unknown; quote?: unknown }[])[0];
    if (row.base !== "USD" || row.quote !== rf.city.currency) return { skip: `REJECTED: source answered ${String(row.base)}/${String(row.quote)}` };
    const ok = fxDateCheck(row.date, rf.date, now, r.settleAfter);
    if (ok !== "ok") return { skip: `${ok === "wait" ? "not yet" : "REJECTED"}: rate dated ${String(row.date)} for a ${rf.date} market` };
    return { value: reading.value, sourceDate: row.date as string };
  }
  if (!weatherDateOk(doc, rf.date)) return { skip: `REJECTED: source row is not for ${rf.date}` };
  return { value: reading.value, sourceDate: rf.date };
}

let done = 0;
let failures = 0;
let consecutive = 0;
let waiting = 0;
for (const { address, rule: r } of open) {
  const pm = r.pmMarket;
  const label = `${pm.toBase58()}  ${r.city} ${["rain", "tmax", "tmin", "fx"][r.metric]} ${ruleDateStr(r)}`;
  try {
    let w = classifyWindow(nowEst(), r.settleAfter);
    if (w.kind === "early") {
      // Check the pinned source now, so a bad rule shows up days before it matters.
      let note = "";
      try {
        const rf = feedFromRule(r);
        const refusal = signingRefusal(rf, r, admin);
        note = !feedHashMatches(rf, r) ? "FEED HASH MISMATCH (will refuse)" : refusal ? `TIMING/CREATOR (will refuse): ${refusal}` : "feed hash and timing ok";
      } catch (e) {
        note = `FEED NOT REBUILDABLE (will refuse): ${(e as Error).message}`;
      }
      console.log(`  wait    ${label}: settles in ${fmtDur(w.secondsLeft)}; ${note}`);
      continue;
    }
    const now = await chainNow(conn); // near a boundary, trust the chain clock, not the estimate
    w = classifyWindow(now, r.settleAfter);
    if (w.kind === "early") {
      console.log(`  wait    ${label}: settles in ${fmtDur(w.secondsLeft)}`);
      continue;
    }

    if (w.kind === "fallback") {
      if (dryRun) {
        console.log(`  would resolve_fallback ${label} → ${r.fallbackYes ? "YES" : "NO"} (declared at creation)`);
        continue;
      }
      const sig = await sendTx(conn, payer!, [resolveFallbackIx(payer!.publicKey, pm)], "resolve_fallback");
      const [ri, mi] = await withRetry("verify", () => conn.getMultipleAccountsInfo([address, pm]));
      const back = decodeRule(ri!.data);
      const problems: string[] = [];
      if (back.status !== RULE_STATUS.FallbackResolved) problems.push(`status ${back.status}`);
      if (back.yesWon !== r.fallbackYes) problems.push("yes_won differs from the fallback side");
      if (!pmResolvedTo(mi!.data, r.fallbackYes)) problems.push(`pm-AMM market not resolved to the fallback side (winning_side byte ${mi!.data[313]})`);
      const file = record(ruleDateStr(r), {
        kind: "fallback", pmMarket: pm.toBase58(), rule: address.toBase58(), name: pmMarketName(mi!.data), city: r.city,
        metric: ["RainMm", "TempMaxC", "TempMinC", "FxPerUsd"][r.metric], comparison: COMPARISON_NAMES[r.comparison],
        threshold_e6: r.thresholdE6.toString(), value: null, value_e6: null, yes_won: back.yesWon, source: null, path: null,
        sourceDate: null, observed_at: null, signature: sig,
        verified: problems.length === 0,
      });
      if (problems.length) throw new Error(`VERIFY FAILED after fallback ${sig}: ${problems.join("; ")}`);
      console.log(`  fallback ${label} → ${back.yesWon ? "YES" : "NO"} (verified) ${sig} → ${file}`);
      done++;
      consecutive = 0;
      continue;
    }

    // Settle window: the source must be the one the market pinned.
    const rf = feedFromRule(r);
    if (!feedHashMatches(rf, r)) {
      console.error(`  REFUSED ${label}: rebuilt feed hash ${rf.hash.toString("hex").slice(0, 12)}… ≠ pinned ${r.feedHash.toString("hex").slice(0, 12)}…`);
      failures++;
      continue;
    }
    // SR-01b: never sign a reading for a day that may not be over yet (precise local-day end + margin), nor for a
    // rule the admin didn't create.
    const refusal = signingRefusal(rf, r, admin);
    if (refusal) {
      console.error(`  REFUSED ${label}: ${refusal}`);
      failures++;
      continue;
    }
    const read = await readSource(rf, r, now);
    if ("skip" in read) {
      console.log(`  ${read.skip.startsWith("not yet") ? "wait   " : "SKIP   "} ${label}: ${read.skip}`);
      if (!read.skip.startsWith("not yet")) failures++;
      else waiting++;
      continue;
    }
    const valueE6 = toE6(read.value);
    const obs = observedAt(await chainNow(conn), r.settleAfter);
    const expectYes = decide(valueE6, r.thresholdE6, r.comparison);
    const thr = (Number(r.thresholdE6) / 1e6).toString();
    console.log(
      `  reading ${label}: ${read.value} (×1e6 = ${valueE6}) ${COMPARISON_NAMES[r.comparison]} ${thr} → expect ${expectYes ? "YES" : "NO"}`,
    );
    if (dryRun) {
      console.log(`  would settle_attested (observed_at ${obs}) from ${rf.url}`);
      continue;
    }

    const msg = attestMessage(pm, r.feedHash, valueE6, BigInt(obs));
    const sig = await sendTx(
      conn,
      payer!,
      [
        ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNITS }),
        // Must sit immediately before settle_attested.
        Ed25519Program.createInstructionWithPrivateKey({ privateKey: attester!.secretKey, message: msg }),
        settleAttestedIx(payer!.publicKey, pm, valueE6, BigInt(obs)),
      ],
      "settle_attested",
    );

    // Read back: rule Settled with our value, yes_won equal to the local decide(), pm-AMM market resolved the same way.
    const [ri, mi] = await withRetry("verify", () => conn.getMultipleAccountsInfo([address, pm]));
    const back = decodeRule(ri!.data);
    const problems: string[] = [];
    if (back.status !== RULE_STATUS.Settled) problems.push(`status ${back.status}`);
    if (back.settledValueE6 !== valueE6) problems.push(`settled_value_e6 ${back.settledValueE6} ≠ ${valueE6}`);
    if (back.yesWon !== expectYes) problems.push(`yes_won ${back.yesWon} ≠ local decide ${expectYes}`);
    if (!pmResolvedTo(mi!.data, expectYes)) problems.push(`pm-AMM market not resolved to the decided side (winning_side byte ${mi!.data[313]})`);
    const file = record(ruleDateStr(r), {
      kind: "attested", pmMarket: pm.toBase58(), rule: address.toBase58(), name: pmMarketName(mi!.data), city: r.city,
      metric: rf.metric, comparison: COMPARISON_NAMES[r.comparison], threshold_e6: r.thresholdE6.toString(),
      value: read.value, value_e6: valueE6.toString(), yes_won: back.yesWon, source: rf.url, path: rf.path,
      sourceDate: read.sourceDate, observed_at: obs, signature: sig,
      verified: problems.length === 0,
    });
    if (problems.length) throw new Error(`VERIFY FAILED after settle ${sig}: ${problems.join("; ")}`);
    console.log(`  settled ${label} → ${back.yesWon ? "YES" : "NO"} (verified: rule Settled, value, side, pm-AMM resolved) ${sig} → ${file}`);
    done++;
    consecutive = 0;
  } catch (e) {
    failures++;
    consecutive++;
    console.error(`  FAILED  ${label}: ${(e as Error).message}`);
    const logs = errorLogs(e);
    if (logs) console.error(logs.slice(-14).map((l) => `    ${l}`).join("\n"));
    if (consecutive >= MAX_CONSECUTIVE_FAILURES) {
      console.error(`STOP: ${consecutive} failures in a row.`);
      break;
    }
  }
}

console.log(`\n${dryRun ? "dry run: nothing sent. " : ""}${done} resolved, ${waiting} waiting for data, ${failures} failed or refused.`);
process.exit(failures ? 1 : 0);
