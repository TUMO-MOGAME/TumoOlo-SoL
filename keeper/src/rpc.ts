// Shared network helpers for the keeper CLIs that send transactions (settle.ts, proof-market.ts):
// devnet guard, retry/back-off, chain clock, key loading and a paced send. Never prints the RPC URL or keys.

import { readFileSync } from "node:fs";
import { Connection, Keypair, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { DEVNET_GENESIS_HASH } from "./chain.ts";

export const PACE_MS = 1100;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const TRANSIENT = /429|Too Many|rate|timed? ?out|ECONNRESET|fetch failed|503|502|504|blockhash not found/i;

export async function withRetry<T>(what: string, fn: () => Promise<T>, tries = 6): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (!TRANSIENT.test(msg) || i >= tries - 1) throw e;
      const wait = Math.min(20_000, 1500 * 2 ** i);
      console.error(`  ${what}: ${msg.slice(0, 80)} — retry in ${wait / 1000}s`);
      await sleep(wait);
    }
  }
}

/** Connects to RPC_URL (or public devnet) and refuses anything whose genesis hash is not devnet's. */
export async function connectDevnet(): Promise<Connection> {
  const conn = new Connection(process.env.RPC_URL || "https://api.devnet.solana.com", "confirmed");
  const genesis = await withRetry("genesis", () => conn.getGenesisHash());
  if (genesis !== DEVNET_GENESIS_HASH) {
    console.error("REFUSING: the RPC is not Solana devnet (genesis hash mismatch). pm-AMM mainnet holds real money.");
    process.exit(2);
  }
  console.log("cluster: devnet (genesis hash checked)");
  return conn;
}

/** Unix time by the chain clock (block time of the latest slot). */
export const chainNow = (conn: Connection) =>
  withRetry("clock", async () => (await conn.getBlockTime(await conn.getSlot())) ?? Math.floor(Date.now() / 1000));

/** Loads a keypair JSON file named by an env var. The path and the key are never printed. */
export function keypairFromEnv(name: string): Keypair | undefined {
  const path = process.env[name];
  if (!path) return undefined;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]));
}

/** Signs with `payer`, sends with preflight (so failures carry program logs), confirms, then paces. */
export async function sendTx(conn: Connection, payer: Keypair, ixs: TransactionInstruction[], what: string): Promise<string> {
  const tx = new Transaction().add(...ixs);
  const { blockhash, lastValidBlockHeight } = await withRetry("blockhash", () => conn.getLatestBlockhash("confirmed"));
  tx.recentBlockhash = blockhash;
  tx.feePayer = payer.publicKey;
  tx.sign(payer);
  const raw = tx.serialize();
  const sig = await withRetry(what, () => conn.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 5 }));
  const res = await withRetry("confirm", () => conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed"));
  if (res.value.err) throw new Error(`${what} failed on-chain: ${JSON.stringify(res.value.err)} (${sig})`);
  await sleep(PACE_MS);
  return sig;
}

/** Program logs from a failed send, when the error carries them. */
export function errorLogs(e: unknown): string[] | undefined {
  const err = e as { logs?: string[]; transactionLogs?: string[] };
  return err?.logs ?? err?.transactionLogs;
}

/** GET a JSON document with a timeout, backing off on 429 and 5xx. */
export async function fetchJson(url: string, tries = 5): Promise<unknown> {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } }).catch((e: Error) => e);
    const retryable = res instanceof Error || res.status === 429 || res.status >= 500;
    if (!retryable) {
      if (!res.ok) throw new Error(`HTTP ${res.status} from source`);
      return res.json();
    }
    if (i >= tries - 1) throw new Error(`source unavailable: ${res instanceof Error ? res.message : `HTTP ${res.status}`}`);
    const wait = Math.min(30_000, 2000 * 2 ** i);
    console.error(`  source: ${res instanceof Error ? res.message : `HTTP ${res.status}`} — retry in ${wait / 1000}s`);
    await sleep(wait);
  }
}
