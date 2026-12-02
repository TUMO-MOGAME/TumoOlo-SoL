// Opens one day's markets on devnet through the nearcast_resolver program (one create_market tx per market).
//
//   WALLET=<path to devnet keypair json> node src/open.ts 2026-12-04 [--focus] [--dry-run] [--limit N]
//
// Safety: devnet genesis hash checked before anything is sent; mUSDC only (pinned in chain.ts and in the program);
// the wallet keeps a SOL floor. Idempotent: skips markets whose rule account exists, and slots already in
// out/opened-<date>.json (thresholds move with the forecast, so a re-run must not open a twin). WALLET must be the
// Config admin (only it may create markets); a pre-existing rule that the keeper did not create, or that differs from
// the plan, is reported loudly (HIJACKED? / MISMATCH) and fails the run (SR-01).
// Never prints the RPC URL or the key.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AccountInfo,
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { CITIES } from "./cities.ts";
import { loadDayPlans } from "./day.ts";
import { focusCities } from "./focus.ts";
import {
  COMPUTE_UNITS,
  DEVNET_GENESIS_HASH,
  MUSDC_MINT,
  SEED_AMOUNT,
  authorityPda,
  classifyExistingRule,
  configAdmin,
  configPda,
  createMarketAccounts,
  createMarketIx,
  decodeRule,
  dryRunCreator,
  isTooSoon,
  marketAuthority,
  pmMarketPda,
  ruleMismatches,
  slotKey,
  tokenAmount,
} from "./chain.ts";
import type { MarketPlan } from "./templates.ts";

// ---------- settings ----------
const AUTHORITY_MIN_LAMPORTS = 0.2 * LAMPORTS_PER_SOL;
const AUTHORITY_TOPUP_LAMPORTS = 0.5 * LAMPORTS_PER_SOL;
/** Never let the dev wallet drop below this (other work shares it). */
const WALLET_FLOOR_LAMPORTS = 3.2 * LAMPORTS_PER_SOL;
const FAUCET_BELOW = 50_000_000n; // 50 mUSDC
const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const PACE_MS = 1100;
const MAX_CONSECUTIVE_FAILURES = 3;

// ---------- args ----------
const argv = process.argv.slice(2);
const date = argv.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
if (!date) {
  console.error("usage: node src/open.ts YYYY-MM-DD [--focus] [--dry-run] [--limit N]");
  process.exit(1);
}
const dryRun = argv.includes("--dry-run");
const limitIdx = argv.indexOf("--limit");
const limit = limitIdx >= 0 ? Number(argv[limitIdx + 1]) : Infinity;
if (!(limit > 0)) throw new Error("--limit must be a positive number");
const cities = argv.includes("--focus") ? focusCities() : CITIES;

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "out");
const outFile = join(outDir, `opened-${date}.json`);

// ---------- helpers ----------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sol = (l: number) => (l / LAMPORTS_PER_SOL).toFixed(4);
const usdc = (n: bigint) => (Number(n) / 1e6).toFixed(2);

async function withRetry<T>(what: string, fn: () => Promise<T>, tries = 6): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      const transient = /429|Too Many|rate|timed? ?out|ECONNRESET|fetch failed|503|502/i.test(msg);
      if (!transient || i >= tries - 1) throw e;
      const wait = Math.min(20_000, 1500 * 2 ** i);
      console.error(`  ${what}: ${msg.slice(0, 80)} — retry in ${wait / 1000}s`);
      await sleep(wait);
    }
  }
}

type Opened = {
  slot: string;
  marketId: string;
  pmMarket: string;
  rule: string;
  name: string;
  cityId: string;
  metric: string;
  thresholdE6: string;
  endTs: number;
  settleAfter: number;
  signature: string;
};
type OutFile = { date: string; program: string; authority: string; cluster: "devnet"; markets: Opened[] };

function readOut(): OutFile {
  if (existsSync(outFile)) return JSON.parse(readFileSync(outFile, "utf8")) as OutFile;
  return { date: date!, program: "CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX", authority: authorityPda().toBase58(), cluster: "devnet", markets: [] };
}
function writeOut(o: OutFile) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(outFile, JSON.stringify(o, null, 2) + "\n");
}

// ---------- main ----------
const conn = new Connection(process.env.RPC_URL || "https://api.devnet.solana.com", "confirmed");

const genesis = await withRetry("genesis", () => conn.getGenesisHash());
if (genesis !== DEVNET_GENESIS_HASH) {
  console.error("REFUSING: the RPC is not Solana devnet (genesis hash mismatch). pm-AMM mainnet holds real money.");
  process.exit(2);
}
console.log("cluster: devnet (genesis hash checked)");

const plans = await loadDayPlans(cities, date);
const chainNow = await withRetry("clock", async () => (await conn.getBlockTime(await conn.getSlot())) ?? Math.floor(Date.now() / 1000));
const out = readOut();
const done = new Set(out.markets.map((m) => m.slot));

let creator: PublicKey;
let kp: Keypair | undefined;
if (process.env.WALLET) {
  kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.WALLET, "utf8")) as number[]));
  creator = kp.publicKey;
} else if (dryRun) {
  creator = dryRunCreator(); // an on-curve placeholder: the authority PDA is off-curve and its ATA can't be derived
} else {
  console.error("set WALLET to a devnet keypair file");
  process.exit(1);
}

// Classify every plan (one batched read for the rule accounts).
const rules = plans.map((p) => createMarketAccounts(creator, p.marketId).rule);
const ruleInfos: (AccountInfo<Buffer> | null)[] = [];
for (let i = 0; i < rules.length; i += 100) {
  ruleInfos.push(...(await withRetry("rules", () => conn.getMultipleAccountsInfo(rules.slice(i, i + 100)))));
}
const todo: MarketPlan[] = [];
const counts = { exists: 0, inFile: 0, tooSoon: 0 };
// Only the Config admin may create markets (SR-01). An existing rule counts as ours only if the admin (the keeper
// wallet) created it and every field matches the plan; anything else is reported loudly.
const cfgInfo = await withRetry("config", () => conn.getAccountInfo(configPda()));
if (!cfgInfo) {
  console.error("REFUSING: the program's Config account does not exist.");
  process.exit(1);
}
const admin = configAdmin(cfgInfo.data);
if (kp && !kp.publicKey.equals(admin)) {
  console.error(`REFUSING: WALLET ${kp.publicKey.toBase58()} is not the Config admin ${admin.toBase58()}; create_market would fail (NotAdmin).`);
  process.exit(1);
}
let alarms = 0;
/** Logs a pre-existing rule that isn't exactly ours. Returns true if it is ours. */
function checkExisting(p: MarketPlan, data: Buffer): boolean {
  const pm = pmMarketPda(p.marketId);
  const c = classifyExistingRule(p, decodeRule(data), pm, kp?.publicKey ?? admin);
  if (c.kind === "ours") return true;
  alarms++;
  if (c.kind === "foreign") {
    console.error(`  HIJACKED? ${pm.toBase58()} ${p.name}: rule created by ${c.creator}, not the keeper. ${c.problems.join("; ")}`);
  } else {
    console.error(`  MISMATCH ${pm.toBase58()} ${p.name}: on-chain rule differs from the plan: ${c.problems.join("; ")}`);
  }
  return false;
}
plans.forEach((p, i) => {
  const info = ruleInfos[i];
  if (info) {
    if (checkExisting(p, info.data)) counts.exists++;
  } else if (done.has(slotKey(p))) counts.inFile++;
  else if (isTooSoon(p, chainNow)) counts.tooSoon++;
  else todo.push(p);
});
const batch = todo.slice(0, limit);
console.log(
  `${plans.length} planned for ${date}: ${counts.exists} already on-chain (ours, verified), ${alarms} pre-existing NOT ours, ${counts.inFile} slot already opened, ` +
    `${counts.tooSoon} too soon (ends ≤ chain now + 330 s), ${todo.length} to open${batch.length < todo.length ? `, limited to ${batch.length}` : ""}.`,
);

if (dryRun) {
  for (const p of batch) console.log(`  would open ${createMarketAccounts(creator, p.marketId).pmMarket.toBase58()}  ${p.name}`);
  console.log(`dry run: nothing sent. Cost ≈ ${(batch.length * 0.03).toFixed(2)} SOL + ${batch.length * 10} mUSDC.`);
  process.exit(alarms ? 1 : 0);
}
const signer = kp!;

async function send(ixs: TransactionInstruction[], what: string): Promise<string> {
  const tx = new Transaction().add(...ixs);
  const { blockhash, lastValidBlockHeight } = await withRetry("blockhash", () => conn.getLatestBlockhash("confirmed"));
  tx.recentBlockhash = blockhash;
  tx.feePayer = signer.publicKey;
  tx.sign(signer);
  const raw = tx.serialize();
  const sig = await withRetry(what, () => conn.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 5 }));
  const res = await withRetry("confirm", () => conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed"));
  if (res.value.err) throw new Error(`${what} failed on-chain: ${JSON.stringify(res.value.err)} (${sig})`);
  await sleep(PACE_MS);
  return sig;
}

const creatorAta = getAssociatedTokenAddressSync(MUSDC_MINT, signer.publicKey);
async function musdcBalance(): Promise<bigint> {
  const info = await withRetry("ata", () => conn.getAccountInfo(creatorAta));
  return info ? tokenAmount(info.data) : 0n;
}

const startSol = await withRetry("balance", () => conn.getBalance(signer.publicKey));
const startMusdc = await musdcBalance();
const authority = authorityPda();
const startAuth = await withRetry("balance", () => conn.getBalance(authority));
console.log(`wallet ${signer.publicKey.toBase58()}: ${sol(startSol)} SOL, ${usdc(startMusdc)} mUSDC; authority PDA ${sol(startAuth)} SOL`);

let opened = 0;
let failures = 0;
let consecutive = 0;
let topups = 0;
for (const p of batch) {
  const a = createMarketAccounts(signer.publicKey, p.marketId);
  try {
    // SOL floor for the wallet (it is shared with other work).
    const bal = await withRetry("balance", () => conn.getBalance(signer.publicKey));
    if (bal < WALLET_FLOOR_LAMPORTS + AUTHORITY_TOPUP_LAMPORTS) {
      console.error(`STOP: wallet at ${sol(bal)} SOL, floor is ${sol(WALLET_FLOOR_LAMPORTS)} SOL + one top-up.`);
      break;
    }
    // The authority PDA pays pm-AMM's rent for each market.
    const authBal = await withRetry("balance", () => conn.getBalance(authority));
    if (authBal < AUTHORITY_MIN_LAMPORTS) {
      const sig = await send(
        [SystemProgram.transfer({ fromPubkey: signer.publicKey, toPubkey: authority, lamports: AUTHORITY_TOPUP_LAMPORTS })],
        "top-up",
      );
      topups++;
      console.log(`  topped up authority PDA by ${sol(AUTHORITY_TOPUP_LAMPORTS)} SOL (${sig})`);
    }
    // mUSDC for the seed.
    let m = await musdcBalance();
    if (m < FAUCET_BELOW) {
      const res = await fetch(FAUCET_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: signer.publicKey.toBase58() }),
      });
      console.log(`  faucet: HTTP ${res.status}`);
      for (let i = 0; i < 15 && m < FAUCET_BELOW; i++) {
        await sleep(2000);
        m = await musdcBalance();
      }
      if (m < SEED_AMOUNT) {
        console.error(`STOP: only ${usdc(m)} mUSDC and the faucet gave nothing (1,000 per wallet per hour).`);
        break;
      }
    }
    // Last check right before sending: the market or rule may have appeared meanwhile.
    const [ruleInfo, marketInfo] = await withRetry("check", () => conn.getMultipleAccountsInfo([a.rule, a.pmMarket]));
    if (ruleInfo) {
      if (checkExisting(p, ruleInfo.data)) console.log(`  exists  ${p.name} (ours, verified)`);
      else failures++;
      continue;
    }
    if (marketInfo) {
      console.error(`  SQUATTED ${a.pmMarket.toBase58()} exists without our rule; skipping ${p.name}`);
      failures++;
      continue;
    }

    const sig = await send(
      [ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNITS }), createMarketIx(signer.publicKey, p)],
      "create_market",
    );

    // Verify: pm-AMM authority is our PDA, the vault holds the seed, the rule matches the plan.
    const [mi, vi, ri] = await withRetry("verify", () => conn.getMultipleAccountsInfo([a.pmMarket, a.vault, a.rule]));
    const problems: string[] = [];
    if (!mi || !marketAuthority(mi.data).equals(authority)) problems.push("pm-AMM market authority is not our PDA");
    if (!vi || tokenAmount(vi.data) < SEED_AMOUNT) problems.push(`vault holds ${vi ? usdc(tokenAmount(vi.data)) : "nothing"}`);
    if (!ri) problems.push("rule account missing");
    else problems.push(...ruleMismatches(p, decodeRule(ri.data), a.pmMarket));
    if (problems.length) console.error(`  VERIFY FAILED ${a.pmMarket.toBase58()}: ${problems.join("; ")}`);

    out.markets.push({
      slot: slotKey(p),
      marketId: p.marketId.toString(),
      pmMarket: a.pmMarket.toBase58(),
      rule: a.rule.toBase58(),
      name: p.name,
      cityId: p.cityId,
      metric: p.metric,
      thresholdE6: p.thresholdE6.toString(),
      endTs: p.endTs,
      settleAfter: p.settleAfter,
      signature: sig,
    });
    writeOut(out);
    opened++;
    consecutive = 0;
    console.log(`  opened  ${a.pmMarket.toBase58()}  ${p.name}  ${problems.length ? "(verify FAILED)" : "(verified)"}  ${sig}`);
  } catch (e) {
    failures++;
    consecutive++;
    const err = e as Error & { logs?: string[]; transactionLogs?: string[] };
    console.error(`  FAILED  ${p.name}: ${err.message}`);
    const logs = err.logs ?? err.transactionLogs;
    if (logs) console.error(logs.slice(-12).map((l) => `    ${l}`).join("\n"));
    if (consecutive >= MAX_CONSECUTIVE_FAILURES) {
      console.error(`STOP: ${consecutive} failures in a row.`);
      break;
    }
  }
}

const endSol = await withRetry("balance", () => conn.getBalance(signer.publicKey));
const endAuth = await withRetry("balance", () => conn.getBalance(authority));
const endMusdc = await musdcBalance();
console.log(
  `\n${opened} opened, ${failures} failed, ${topups} authority top-ups. ` +
    `Wallet ${sol(startSol)} → ${sol(endSol)} SOL; authority ${sol(startAuth)} → ${sol(endAuth)} SOL; ` +
    `mUSDC ${usdc(startMusdc)} → ${usdc(endMusdc)}. Log: out/opened-${date}.json`,
);
process.exit(failures || alarms ? 1 : 0);
