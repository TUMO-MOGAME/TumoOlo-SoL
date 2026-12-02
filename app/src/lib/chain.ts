// Server-only chain reads. The RPC URL (which may hold a private key in its query string) never reaches the browser:
// pages call these from Server Components, and only decoded market data is sent on.

import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { onlyAdminRules } from "./admin";
import { base58Encode } from "./base58";
import { decodePmMarket, decodeRule, RULE_ACCOUNT_SIZE, RULE_DISCRIMINATOR, type PmMarket, type Rule } from "./decode";
import { exampleMarkets } from "./fixtures";
import type { Market } from "./markets";

/** Our resolver program (devnet). */
export const RESOLVER_PROGRAM_ID = "CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX";
/** pm-AMM (devnet deploy used by SDK 0.2.0). */
export const PM_AMM_PROGRAM_ID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";

const PUBLIC_DEVNET = "https://api.devnet.solana.com";
const CACHE_SECONDS = 30;

function rpcUrl(): string {
  const url = process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || PUBLIC_DEVNET;
  // Devnet only: pm-AMM mainnet shares the program id and holds real money.
  if (/mainnet/i.test(url)) throw new Error("Refusing a mainnet RPC endpoint");
  return url;
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(rpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store", // cached one level up by unstable_cache
    signal: AbortSignal.timeout(10_000),
  });
  // Never include the URL in errors: it may carry an API key.
  if (!res.ok) throw new Error(`RPC ${method} failed with HTTP ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.error) throw new Error(`RPC ${method} error: ${body.error.message ?? "unknown"}`);
  return body.result as T;
}

type RawAccount = { data: [string, "base64"] } | null;
const bytes = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));

async function fetchRules(): Promise<Rule[]> {
  const accounts = await rpc<{ pubkey: string; account: { data: [string, "base64"] } }[]>("getProgramAccounts", [
    RESOLVER_PROGRAM_ID,
    {
      encoding: "base64",
      filters: [{ dataSize: RULE_ACCOUNT_SIZE }, { memcmp: { offset: 0, bytes: base58Encode(RULE_DISCRIMINATOR) } }],
    },
  ]);
  const rules: Rule[] = [];
  for (const a of accounts) {
    try {
      rules.push(decodeRule(a.pubkey, bytes(a.account.data[0])));
    } catch {
      // An account from an older layout: skip it.
    }
  }
  // SR-01: only markets created by the program's Config admin (constant NEARCAST_ADMIN in lib/admin.ts).
  return onlyAdminRules(rules);
}

async function fetchPmMarkets(addresses: string[]): Promise<Record<string, PmMarket>> {
  const out: Record<string, PmMarket> = {};
  for (let i = 0; i < addresses.length; i += 100) {
    const batch = addresses.slice(i, i + 100);
    const res = await rpc<{ value: RawAccount[] }>("getMultipleAccounts", [batch, { encoding: "base64" }]);
    res.value.forEach((acc, j) => {
      if (!acc) return;
      try {
        out[batch[j]] = decodePmMarket(batch[j], bytes(acc.data[0]));
      } catch {
        // Not a pm-AMM market: leave it out (the UI shows "no price yet").
      }
    });
  }
  return out;
}

/** Every Nearcast market on devnet: rule + pm-AMM state. Cached for 30 s; errors are not cached. */
const loadChainMarkets = unstable_cache(
  async (): Promise<{ rule: Rule; pm: PmMarket | null }[]> => {
    const rules = await fetchRules();
    const pms = await fetchPmMarkets(rules.map((r) => r.pmMarket));
    return rules.map((rule) => ({ rule, pm: pms[rule.pmMarket] ?? null }));
  },
  ["nearcast-markets-v2"],
  { revalidate: CACHE_SECONDS, tags: ["markets"] },
);

export type MarketsResult = {
  markets: Market[];
  /** "live": read from devnet; "examples": devnet has no markets yet; "offline": devnet couldn't be reached. */
  source: "live" | "examples" | "offline";
  /** The request's "now" (unix seconds), so every part of a page agrees on prices and countdowns. */
  nowS: number;
};

/** Markets to show: live ones from devnet, or labelled examples when there are none or the RPC is down. */
export const getMarkets = cache(async (): Promise<MarketsResult> => {
  const nowS = Math.floor(Date.now() / 1000);
  try {
    const live = await loadChainMarkets();
    if (live.length > 0) return { markets: live.map((m) => ({ ...m, example: false })), source: "live", nowS };
    return { markets: exampleMarkets(nowS), source: "examples", nowS };
  } catch (e) {
    console.error("[chain] market load failed:", e instanceof Error ? e.message : "unknown error");
    return { markets: exampleMarkets(nowS), source: "offline", nowS };
  }
});

export const solscanAccountUrl = (address: string) => `https://solscan.io/account/${address}?cluster=devnet`;
