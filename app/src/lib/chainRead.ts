// Reads Nearcast's markets from devnet through any JSON-RPC caller. No Next.js imports, so the server (lib/chain.ts)
// and node scripts (scripts/stats-snapshot.mjs) share exactly the same decoding and admin filter.

import { onlyAdminRules } from "./admin.ts";
import { base58Encode } from "./base58.ts";
import { decodePmMarket, decodeRule, RULE_ACCOUNT_SIZE, RULE_DISCRIMINATOR, type PmMarket, type Rule } from "./decode.ts";

/** Our resolver program (devnet). */
export const RESOLVER_PROGRAM_ID = "CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX";

export type Rpc = <T>(method: string, params: unknown[]) => Promise<T>;

type RawAccount = { data: [string, "base64"] } | null;
const bytes = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));

export async function fetchRules(rpc: Rpc): Promise<Rule[]> {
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

export async function fetchPmMarkets(rpc: Rpc, addresses: string[]): Promise<Record<string, PmMarket>> {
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

/** Every Nearcast market on devnet: rule + pm-AMM state. */
export async function fetchChainMarkets(rpc: Rpc): Promise<{ rule: Rule; pm: PmMarket | null }[]> {
  const rules = await fetchRules(rpc);
  const pms = await fetchPmMarkets(rpc, rules.map((r) => r.pmMarket));
  return rules.map((rule) => ({ rule, pm: pms[rule.pmMarket] ?? null }));
}
