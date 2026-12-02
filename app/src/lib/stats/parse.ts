// Turns one devnet transaction (getTransaction, encoding "json") into what /stats counts: a pm-AMM swap, a liquidity
// deposit (the keeper seeding a market), or something else. Pure, so tests/stats.test.mjs runs it on real fixtures.

import { base58Decode } from "../base58.ts";
import { MUSDC_MINT, PM_AMM_PROGRAM } from "../trade/constants.ts";

/** Anchor discriminators from idls/pm_amm.json (tests check them against the IDL). */
export const SWAP_DISCRIMINATOR = [248, 198, 158, 145, 225, 117, 135, 200] as const;
export const DEPOSIT_LIQUIDITY_DISCRIMINATOR = [245, 99, 59, 25, 151, 71, 233, 249] as const;

/** SwapDirection, in the IDL's enum order. */
export const SWAP_DIRECTIONS = ["usdcToYes", "usdcToNo", "yesToUsdc", "noToUsdc", "yesToNo", "noToYes"] as const;
export type SwapDirection = (typeof SWAP_DIRECTIONS)[number];

type RawIx = { programIdIndex: number; accounts: number[]; data: string };
type TokenBalance = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } };

/** The parts of a getTransaction ("json" encoding) result that we read. */
export type RawTx = {
  blockTime?: number | null;
  transaction: {
    signatures: string[];
    message: { accountKeys: string[]; instructions: RawIx[] };
  };
  meta: {
    err: unknown;
    loadedAddresses?: { writable: string[]; readonly: string[] } | null;
    preTokenBalances?: TokenBalance[] | null;
    postTokenBalances?: TokenBalance[] | null;
    innerInstructions?: { index: number; instructions: RawIx[] }[] | null;
  } | null;
};

export type SwapTx = {
  kind: "swap";
  sig: string;
  blockTime: number;
  market: string;
  trader: string;
  direction: SwapDirection;
  /** mUSDC (micro units) that left the trader's wallet on a buy or reached it on a sell. 0 for YES↔NO. */
  usdcMicro: number;
  /** mUSDC (micro units) the market creator's account received in this transaction (its half of the fee). */
  creatorFeeMicro: number;
};

export type SeedTx = { kind: "seed"; sig: string; blockTime: number; market: string; provider: string; usdcMicro: number };
export type OtherTx = { kind: "other" | "failed"; sig: string; blockTime: number };
export type TxSummary = SwapTx | SeedTx | OtherTx;

const startsWith = (data: Uint8Array, d: readonly number[]) => data.length >= d.length && d.every((b, i) => data[i] === b);

function u64At(data: Uint8Array, offset: number): number {
  if (data.length < offset + 8) throw new Error("instruction data too short");
  return Number(new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset, true));
}

/** Net mUSDC change (micro units, post − pre) of every token account owned by `owner`. */
export function usdcDelta(meta: NonNullable<RawTx["meta"]>, owner: string): number {
  const sum = (list: TokenBalance[] | null | undefined) =>
    (list ?? []).filter((b) => b.mint === MUSDC_MINT && b.owner === owner).reduce((s, b) => s + Number(b.uiTokenAmount.amount), 0);
  return sum(meta.postTokenBalances) - sum(meta.preTokenBalances);
}

/** Every instruction, top-level then inner (CPI), with the program and account addresses resolved. */
function allInstructions(tx: RawTx): { program: string; accounts: string[]; data: Uint8Array }[] {
  const meta = tx.meta;
  const keys = [
    ...tx.transaction.message.accountKeys,
    ...(meta?.loadedAddresses?.writable ?? []),
    ...(meta?.loadedAddresses?.readonly ?? []),
  ];
  const resolve = (ix: RawIx) => ({ program: keys[ix.programIdIndex], accounts: ix.accounts.map((i) => keys[i]), raw: ix.data });
  const list = [
    ...tx.transaction.message.instructions.map(resolve),
    ...(meta?.innerInstructions ?? []).flatMap((g) => g.instructions.map(resolve)),
  ];
  return list.flatMap((ix) => {
    try {
      return [{ program: ix.program, accounts: ix.accounts, data: base58Decode(ix.raw) }];
    } catch {
      return [];
    }
  });
}

/**
 * Classify one transaction. A transaction counts as a trade when it succeeded and holds a pm-AMM `swap`
 * instruction (top-level or by CPI). One transaction is one trade, even if it swaps twice.
 */
export function parseTx(tx: RawTx, creator?: string): TxSummary {
  const sig = tx.transaction.signatures[0];
  const blockTime = tx.blockTime ?? 0;
  if (!tx.meta || tx.meta.err !== null) return { kind: "failed", sig, blockTime };
  const meta = tx.meta;
  const pm = allInstructions(tx).filter((ix) => ix.program === PM_AMM_PROGRAM);

  const swap = pm.find((ix) => startsWith(ix.data, SWAP_DISCRIMINATOR));
  if (swap && swap.accounts.length >= 2 && swap.data.length >= 9) {
    const direction = SWAP_DIRECTIONS[swap.data[8]];
    if (direction) {
      const trader = swap.accounts[0];
      let usdcMicro = Math.abs(usdcDelta(meta, trader));
      // A buy whose trader account isn't in the balances list: fall back to amount_in (mUSDC on a buy).
      if (usdcMicro === 0 && (direction === "usdcToYes" || direction === "usdcToNo")) usdcMicro = u64At(swap.data, 9);
      const creatorFeeMicro = creator ? Math.max(0, usdcDelta(meta, creator)) : 0;
      return { kind: "swap", sig, blockTime, market: swap.accounts[1], trader, direction, usdcMicro, creatorFeeMicro };
    }
  }

  const deposit = pm.find((ix) => startsWith(ix.data, DEPOSIT_LIQUIDITY_DISCRIMINATOR));
  if (deposit && deposit.accounts.length >= 2) {
    return { kind: "seed", sig, blockTime, market: deposit.accounts[1], provider: deposit.accounts[0], usdcMicro: u64At(deposit.data, 8) };
  }
  return { kind: "other", sig, blockTime };
}

/** "Abcd…wxyz" for display. */
export const shortAddress = (a: string) => (a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
