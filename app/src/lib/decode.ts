// Account decoders for our MarketRule and pm-AMM's Market. Pure (bytes in, plain objects out) so they run in node:test.
// Layouts follow src/lib/idl/*.json (copied from the repo's idls/); tests/decode.test.mjs checks the discriminators
// and sizes against those IDLs, so a program change that moves a field fails the tests.

import { base58Encode } from "./base58.ts";
import { i80f48ToNumber } from "@pm-amm/sdk/math";

export const METRICS = ["RainMm", "TempMaxC", "TempMinC", "FxPerUsd"] as const;
export type Metric = (typeof METRICS)[number];
export const COMPARISONS = ["AtLeast", "Below"] as const;
export type Comparison = (typeof COMPARISONS)[number];
export const RULE_STATUSES = ["Open", "Settled", "FallbackResolved"] as const;
export type RuleStatus = (typeof RULE_STATUSES)[number];

/** Anchor account discriminators (first 8 bytes), from the IDLs. */
export const RULE_DISCRIMINATOR = [95, 78, 226, 1, 63, 173, 88, 159] as const;
export const PM_MARKET_DISCRIMINATOR = [219, 190, 213, 55, 0, 227, 198, 154] as const;

/** 8 + MarketRule::INIT_SPACE with MAX_CITY_LEN = 32 (programs/nearcast_resolver/src/state.rs). */
export const RULE_ACCOUNT_SIZE = 198;

export type Rule = {
  /** The rule account (PDA ["rule", pm_market]). */
  address: string;
  pmMarket: string;
  marketId: string;
  creator: string;
  city: string;
  latE2: number;
  lonE2: number;
  metric: Metric;
  comparison: Comparison;
  thresholdE6: number;
  /** Local date as yyyymmdd. */
  date: number;
  endTs: number;
  settleAfter: number;
  feedHash: string;
  fallbackYes: boolean;
  status: RuleStatus;
  settledValueE6: number;
  yesWon: boolean;
};

export type PmMarket = {
  address: string;
  authority: string;
  startTs: number;
  endTs: number;
  lZero: number;
  reserveYes: number;
  reserveNo: number;
  resolved: boolean;
  winningSide: number;
  name: string;
  initialPriceBps: number;
};

// No TS parameter properties here: Node's type stripping (used by node:test) does not support them.
class Reader {
  private bytes: Uint8Array;
  private view: DataView;
  o: number;
  constructor(bytes: Uint8Array, offset: number) {
    this.bytes = bytes;
    this.o = offset;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  need(n: number) {
    if (this.o + n > this.bytes.length) throw new Error("account data too short");
  }
  u8() { this.need(1); return this.view.getUint8(this.o++); }
  bool() { const v = this.u8(); if (v > 1) throw new Error("bad bool"); return v === 1; }
  u16() { this.need(2); const v = this.view.getUint16(this.o, true); this.o += 2; return v; }
  i32() { this.need(4); const v = this.view.getInt32(this.o, true); this.o += 4; return v; }
  u32() { this.need(4); const v = this.view.getUint32(this.o, true); this.o += 4; return v; }
  i64() { this.need(8); const v = this.view.getBigInt64(this.o, true); this.o += 8; return Number(v); }
  u64() { this.need(8); const v = this.view.getBigUint64(this.o, true); this.o += 8; return v; }
  u128() { const lo = this.u64(); const hi = this.u64(); return (hi << BigInt(64)) | lo; }
  bytesN(n: number) { this.need(n); const b = this.bytes.subarray(this.o, this.o + n); this.o += n; return b; }
  pubkey() { return base58Encode(this.bytesN(32)); }
  string() { const len = this.u32(); return new TextDecoder("utf-8", { fatal: true }).decode(this.bytesN(len)); }
}

function checkDiscriminator(data: Uint8Array, d: readonly number[]) {
  if (data.length < 8 || d.some((b, i) => data[i] !== b)) throw new Error("wrong account type");
}

function pick<T>(list: readonly T[], i: number): T {
  if (i >= list.length) throw new Error("unknown enum variant");
  return list[i];
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function decodeRule(address: string, data: Uint8Array): Rule {
  checkDiscriminator(data, RULE_DISCRIMINATOR);
  const r = new Reader(data, 8);
  const pmMarket = r.pubkey();
  const marketId = r.u64().toString();
  const creator = r.pubkey();
  const city = r.string();
  if (city.length === 0 || new TextEncoder().encode(city).length > 32) throw new Error("bad city");
  return {
    address,
    pmMarket,
    marketId,
    creator,
    city,
    latE2: r.i32(),
    lonE2: r.i32(),
    metric: pick(METRICS, r.u8()),
    comparison: pick(COMPARISONS, r.u8()),
    thresholdE6: r.i64(),
    date: r.u32(),
    endTs: r.i64(),
    settleAfter: r.i64(),
    feedHash: hex(r.bytesN(32)),
    fallbackYes: r.bool(),
    status: pick(RULE_STATUSES, r.u8()),
    settledValueE6: r.i64(),
    yesWon: r.bool(),
  };
}

export function decodePmMarket(address: string, data: Uint8Array): PmMarket {
  checkDiscriminator(data, PM_MARKET_DISCRIMINATOR);
  const r = new Reader(data, 8);
  const authority = r.pubkey();
  r.u64(); // market_id
  r.bytesN(32 * 4); // collateral_mint, yes_mint, no_mint, vault
  const startTs = r.i64();
  const endTs = r.i64();
  const lZero = i80f48ToNumber(r.u128());
  const reserveYes = i80f48ToNumber(r.u128());
  const reserveNo = i80f48ToNumber(r.u128());
  r.i64(); // last_accrual_ts
  r.bytesN(16 * 2 + 8 * 2 + 16); // cum_yes/no_per_share, total_yes/no_distributed, total_lp_shares
  const resolved = r.bool();
  const winningSide = r.u8();
  r.u8(); // bump
  const nameBytes = r.bytesN(64);
  const end = nameBytes.indexOf(0);
  const name = new TextDecoder().decode(end === -1 ? nameBytes : nameBytes.subarray(0, end));
  const initialPriceBps = r.u16();
  return { address, authority, startTs, endTs, lZero, reserveYes, reserveNo, resolved, winningSide, name, initialPriceBps };
}
