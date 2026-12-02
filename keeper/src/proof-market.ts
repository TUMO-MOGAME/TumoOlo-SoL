// Opens ONE short-lived proof market on devnet so the settle route can be shown end to end today: a past day whose
// archive value is already known. Same create_market path, rule and feed as a normal rain market; only end_ts and
// settle_after are moved to "chain now + 360 s" so settle.ts can run against it a few minutes later.
//
//   WALLET=<devnet keypair json> node src/proof-market.ts [--city nairobi] [--date 2026-11-28]
//
// Devnet only (genesis hash checked); 10 mUSDC seed; fallback NO. Never prints the RPC URL or the key.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ComputeBudgetProgram, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { cityById } from "./cities.ts";
import {
  COMPUTE_UNITS,
  MUSDC_MINT,
  SEED_AMOUNT,
  authorityPda,
  createMarketAccounts,
  createMarketIx,
  decodeRule,
  marketAuthority,
  ruleMismatches,
  slotKey,
  tokenAmount,
} from "./chain.ts";
import { rainMarket } from "./templates.ts";
import { chainNow, connectDevnet, errorLogs, keypairFromEnv, sendTx, withRetry } from "./rpc.ts";

const LEAD_S = 360;
const argv = process.argv.slice(2);
const arg = (k: string, d: string) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const city = cityById(arg("--city", "nairobi"));
const date = arg("--date", "2026-11-28");
if (!city) throw new Error("unknown city");

const conn = await connectDevnet();
const kp = keypairFromEnv("WALLET");
if (!kp) {
  console.error("set WALLET to a devnet keypair file");
  process.exit(1);
}

const now = await chainNow(conn);
const base = rainMarket(city, date, { precipitationProbabilityMax: 50, temperatureMax: 0 });
const p = { ...base, endTs: now + LEAD_S, settleAfter: now + LEAD_S, name: `${base.name} (settle proof)` };
const a = createMarketAccounts(kp.publicKey, p.marketId);
console.log(`proof market: ${p.name}`);
console.log(`  pm-AMM market ${a.pmMarket.toBase58()}, rule ${a.rule.toBase58()}, feed ${p.feedHash.toString("hex")}`);
console.log(`  RainMm AtLeast ${Number(p.thresholdE6) / 1e6} mm, end_ts = settle_after = ${p.endTs} (chain now ${now} + ${LEAD_S} s), fallback NO`);

const [ruleInfo, marketInfo] = await withRetry("check", () => conn.getMultipleAccountsInfo([a.rule, a.pmMarket]));
if (ruleInfo || marketInfo) {
  console.error(`REFUSING: ${ruleInfo ? "rule" : "pm-AMM market"} already exists for this question.`);
  process.exit(1);
}
const sol = await withRetry("balance", () => conn.getBalance(kp.publicKey));
const ata = await withRetry("ata", () => conn.getAccountInfo(getAssociatedTokenAddressSync(MUSDC_MINT, kp.publicKey)));
const musdc = ata ? tokenAmount(ata.data) : 0n;
console.log(`  wallet ${kp.publicKey.toBase58()}: ${(sol / LAMPORTS_PER_SOL).toFixed(4)} SOL, ${(Number(musdc) / 1e6).toFixed(2)} mUSDC`);
if (sol < 3.2 * LAMPORTS_PER_SOL || musdc < SEED_AMOUNT) {
  console.error("REFUSING: wallet below the 3.2 SOL floor or under 10 mUSDC.");
  process.exit(1);
}

try {
  const authority = authorityPda();
  if ((await withRetry("balance", () => conn.getBalance(authority))) < 0.2 * LAMPORTS_PER_SOL) {
    const sig = await sendTx(conn, kp, [SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: authority, lamports: 0.5 * LAMPORTS_PER_SOL })], "top-up");
    console.log(`  topped up authority PDA by 0.5 SOL (${sig})`);
  }
  const sig = await sendTx(conn, kp, [ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNITS }), createMarketIx(kp.publicKey, p)], "create_market");

  const [mi, vi, ri] = await withRetry("verify", () => conn.getMultipleAccountsInfo([a.pmMarket, a.vault, a.rule]));
  const problems: string[] = [];
  if (!mi || !marketAuthority(mi.data).equals(authority)) problems.push("pm-AMM market authority is not our PDA");
  if (!vi || tokenAmount(vi.data) < SEED_AMOUNT) problems.push("vault under 10 mUSDC");
  if (!ri) problems.push("rule account missing");
  else problems.push(...ruleMismatches(p, decodeRule(ri.data), a.pmMarket));

  const here = dirname(fileURLToPath(import.meta.url));
  const outFile = join(here, "..", "out", `opened-${date}.json`);
  const out = existsSync(outFile)
    ? JSON.parse(readFileSync(outFile, "utf8"))
    : { date, program: "CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX", authority: authority.toBase58(), cluster: "devnet", markets: [] };
  out.markets.push({
    slot: slotKey(p), marketId: p.marketId.toString(), pmMarket: a.pmMarket.toBase58(), rule: a.rule.toBase58(), name: p.name,
    cityId: p.cityId, metric: p.metric, thresholdE6: p.thresholdE6.toString(), endTs: p.endTs, settleAfter: p.settleAfter,
    signature: sig, note: "settle proof: past day with a known archive value; end_ts = settle_after = create time + 360 s",
  });
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify(out, null, 2) + "\n");
  if (problems.length) {
    console.error(`  VERIFY FAILED: ${problems.join("; ")}`);
    process.exit(1);
  }
  console.log(`  opened (verified: authority PDA, vault ≥ 10 mUSDC, every rule field) ${sig}`);
  console.log(`  settle with: node src/settle.ts --market ${a.pmMarket.toBase58()} (after chain time ${p.settleAfter})`);
} catch (e) {
  console.error(`FAILED: ${(e as Error).message}`);
  const logs = errorLogs(e);
  if (logs) console.error(logs.slice(-14).map((l) => `    ${l}`).join("\n"));
  process.exit(1);
}
