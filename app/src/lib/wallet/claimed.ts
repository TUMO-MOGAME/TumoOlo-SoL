// This browser's record of claims it made, so /positions can say "Claimed" after a claim has burned both sides and
// closed the token accounts (nothing is left on-chain to read for that wallet and market). A per-device convenience:
// on another device a claimed market simply drops out of the list. Public data only (wallet and market addresses).
// localStorage["nearcast:claimed:v1"] = JSON { "<wallet>": ["<pmMarket>", ...] }

export const CLAIMED_STORAGE_KEY = "nearcast:claimed:v1";
const MAX_PER_WALLET = 200;

export type ClaimedRecord = Record<string, string[]>;

const isAddress = (s: unknown): s is string => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

/** Parses the stored record, dropping anything malformed. */
export function parseClaimed(raw: string | null): ClaimedRecord {
  if (!raw) return {};
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: ClaimedRecord = {};
  for (const [wallet, list] of Object.entries(v as Record<string, unknown>)) {
    if (!isAddress(wallet) || !Array.isArray(list)) continue;
    const markets = list.filter(isAddress);
    if (markets.length) out[wallet] = [...new Set(markets)].slice(-MAX_PER_WALLET);
  }
  return out;
}

/** The record with one more claim (no duplicates; keeps the most recent MAX_PER_WALLET per wallet). */
export function addClaimed(rec: ClaimedRecord, wallet: string, pmMarket: string): ClaimedRecord {
  if (!isAddress(wallet) || !isAddress(pmMarket)) return rec;
  const list = (rec[wallet] ?? []).filter((m) => m !== pmMarket);
  return { ...rec, [wallet]: [...list, pmMarket].slice(-MAX_PER_WALLET) };
}

export const claimedFor = (rec: ClaimedRecord, wallet: string): Set<string> => new Set(rec[wallet] ?? []);

// ---- browser storage (never throws: private windows and blocked storage just mean "no record") ----

export function readClaimed(): ClaimedRecord {
  try {
    return parseClaimed(window.localStorage.getItem(CLAIMED_STORAGE_KEY));
  } catch {
    return {};
  }
}

export function rememberClaim(wallet: string, pmMarket: string): void {
  try {
    window.localStorage.setItem(CLAIMED_STORAGE_KEY, JSON.stringify(addClaimed(readClaimed(), wallet, pmMarket)));
  } catch {
    // Storage unavailable: /positions just won't list this claim.
  }
}
