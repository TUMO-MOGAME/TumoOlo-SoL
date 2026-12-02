// Adds up the parsed transactions and the rule accounts into the numbers /stats shows. Pure (no I/O).

import { CITIES } from "../../content/cities.ts";
import type { Rule } from "../decode.ts";
import { cityForRule } from "../markets.ts";
import { shortAddress, type SeedTx, type SwapDirection, type SwapTx, type TxSummary } from "./parse.ts";

export type StatsMarket = Pick<Rule, "pmMarket" | "city" | "latE2" | "lonE2" | "status" | "endTs"> & { name: string | null };

export type RecentTrade = {
  sig: string;
  market: string;
  title: string;
  direction: SwapDirection;
  usdcMicro: number;
  /** Shortened address only. */
  trader: string;
  team: boolean;
  blockTime: number;
};

export type Stats = {
  /** When these numbers were read from devnet (ms since epoch). */
  computedAt: number;
  markets: { created: number; open: number; awaiting: number; settled: number; fallback: number; cities: number; countries: number };
  trades: { total: number; external: number; team: number };
  wallets: { total: number; external: number; team: number };
  volume: { totalMicro: number; externalMicro: number };
  /** mUSDC held by the authority PDA's account (its half of the 2% fee), and the part paid by the trades counted here. */
  fees: { authorityMicro: number | null; fromCountedTradesMicro: number };
  /** Liquidity deposits that opened markets (the keeper seeding them), kept apart from trades. */
  seeding: { deposits: number; usdcMicro: number; teamDeposits: number };
  recent: RecentTrade[];
  scan: { marketsScanned: number; signatures: number; cappedMarkets: number; cap: number };
};

export type MarketScan = { market: string; signatures: number; capped: boolean; txs: TxSummary[] };

export function aggregate(input: {
  markets: readonly StatsMarket[];
  scans: readonly MarketScan[];
  feesMicro: number | null;
  team: ReadonlySet<string>;
  nowS: number;
  computedAt: number;
  cap: number;
  recentLimit?: number;
}): Stats {
  const { markets, scans, team, nowS } = input;
  const ours = new Set(markets.map((m) => m.pmMarket));

  // One transaction can show up under several markets: count it once.
  const seen = new Set<string>();
  const swaps: SwapTx[] = [];
  const seeds: SeedTx[] = [];
  for (const s of scans) {
    for (const tx of s.txs) {
      if (seen.has(tx.sig)) continue;
      seen.add(tx.sig);
      if (tx.kind === "swap" && ours.has(tx.market)) swaps.push(tx);
      if (tx.kind === "seed" && ours.has(tx.market)) seeds.push(tx);
    }
  }

  const cityIds = new Set<string>();
  const countries = new Set<string>();
  for (const m of markets) {
    const c = cityForRule(m, CITIES);
    cityIds.add(c?.id ?? m.city);
    if (c) countries.add(c.country);
  }

  const wallets = new Set(swaps.map((s) => s.trader));
  const teamWallets = [...wallets].filter((w) => team.has(w)).length;
  const external = swaps.filter((s) => !team.has(s.trader));
  const sum = (list: { usdcMicro: number }[]) => list.reduce((t, x) => t + x.usdcMicro, 0);
  const names = new Map(markets.map((m) => [m.pmMarket, m.name ?? m.city]));

  return {
    computedAt: input.computedAt,
    markets: {
      created: markets.length,
      open: markets.filter((m) => m.status === "Open" && nowS < m.endTs).length,
      awaiting: markets.filter((m) => m.status === "Open" && nowS >= m.endTs).length,
      settled: markets.filter((m) => m.status === "Settled").length,
      fallback: markets.filter((m) => m.status === "FallbackResolved").length,
      cities: cityIds.size,
      countries: countries.size,
    },
    trades: { total: swaps.length, external: external.length, team: swaps.length - external.length },
    wallets: { total: wallets.size, external: wallets.size - teamWallets, team: teamWallets },
    volume: { totalMicro: sum(swaps), externalMicro: sum(external) },
    fees: { authorityMicro: input.feesMicro, fromCountedTradesMicro: swaps.reduce((t, s) => t + s.creatorFeeMicro, 0) },
    seeding: { deposits: seeds.length, usdcMicro: sum(seeds), teamDeposits: seeds.filter((s) => team.has(s.provider)).length },
    recent: [...swaps]
      .sort((a, b) => b.blockTime - a.blockTime)
      .slice(0, input.recentLimit ?? 20)
      .map((s) => ({
        sig: s.sig,
        market: s.market,
        title: names.get(s.market) ?? shortAddress(s.market),
        direction: s.direction,
        usdcMicro: s.usdcMicro,
        trader: shortAddress(s.trader),
        team: team.has(s.trader),
        blockTime: s.blockTime,
      })),
    scan: {
      marketsScanned: scans.length,
      signatures: scans.reduce((t, s) => t + s.signatures, 0),
      cappedMarkets: scans.filter((s) => s.capped).length,
      cap: input.cap,
    },
  };
}
