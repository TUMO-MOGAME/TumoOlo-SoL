// Browser-side trading calls for the trade panel and positions page. Loaded with import() so @solana/web3.js stays
// out of the first page load. Uses the PUBLIC devnet RPC only. Signing goes through the wallet store, i.e. the
// user's own wallet.

import { Connection, PublicKey } from "@solana/web3.js";
import { decodePmMarket, type PmMarket } from "../decode.ts";
import { signTransaction } from "../wallet/store.ts";
import { browserRpcUrl } from "./constants.ts";
import type { Direction } from "./math.ts";
import { noMintOf, yesMintOf } from "./pmAmmIx.ts";
import { buildClaimTx, buildRedeemPairTx, buildSwapTx, QuoteError, readHoldings, signAndSend, simulateQuote, simulateRedeemPair, type Holdings, type SimQuote } from "./tx.ts";

let conn: Connection | null = null;
const connection = () => (conn ??= new Connection(browserRpcUrl(), "confirmed"));

export type { Holdings, SimQuote };

export async function loadMarket(pmMarket: string): Promise<PmMarket | null> {
  const info = await connection().getAccountInfo(new PublicKey(pmMarket), "confirmed");
  if (!info) return null;
  try {
    return decodePmMarket(pmMarket, info.data);
  } catch {
    return null;
  }
}

export const holdings = (owner: string, pmMarket: string): Promise<Holdings> =>
  readHoldings(connection(), new PublicKey(owner), new PublicKey(pmMarket));

/**
 * Simulated quote. When the wallet has no SOL yet the simulation's fees are charged to the market's creator (our
 * SOL-funded authority PDA) inside the simulation only; nothing is signed or sent.
 */
export function quote(p: { owner: string; pmMarket: string; creator: string; direction: Direction; amountIn: bigint; ownerHasSol: boolean }): Promise<SimQuote> {
  const creator = new PublicKey(p.creator);
  return simulateQuote(connection(), {
    owner: new PublicKey(p.owner),
    market: new PublicKey(p.pmMarket),
    creator,
    direction: p.direction,
    amountIn: p.amountIn,
    simPayer: p.ownerHasSol ? undefined : creator,
  });
}

export function swap(p: { owner: string; pmMarket: string; creator: string; direction: Direction; amountIn: bigint; minOutput: bigint; onSent?: (sig: string) => void }): Promise<string> {
  const owner = new PublicKey(p.owner);
  const tx = buildSwapTx({ owner, market: new PublicKey(p.pmMarket), creator: new PublicKey(p.creator), direction: p.direction, amountIn: p.amountIn, minOutput: p.minOutput });
  return signAndSend(connection(), tx, owner, signTransaction, p.onSent);
}

export function claim(p: { owner: string; pmMarket: string; onSent?: (sig: string) => void }): Promise<string> {
  const owner = new PublicKey(p.owner);
  return signAndSend(connection(), buildClaimTx({ owner, market: new PublicKey(p.pmMarket) }), owner, signTransaction, p.onSent);
}

/**
 * Redeem YES+NO pairs for mUSDC: simulate the exact transaction first (it must pay exactly `amount`), then the user
 * signs in their own wallet. Nothing is sent if the simulation fails.
 */
export async function redeemPairs(p: { owner: string; pmMarket: string; amount: bigint; onChecked?: () => void; onSent?: (sig: string) => void }): Promise<string> {
  const owner = new PublicKey(p.owner);
  const market = new PublicKey(p.pmMarket);
  const paid = await simulateRedeemPair(connection(), { owner, market, amount: p.amount });
  if (paid !== p.amount) throw new QuoteError(`redeem simulation paid ${paid}, expected ${p.amount}`);
  p.onChecked?.();
  return signAndSend(connection(), buildRedeemPairTx({ owner, market, amount: p.amount }), owner, signTransaction, p.onSent);
}

/** YES and NO mint addresses for each market (for matching a wallet's token accounts to positions). */
export function outcomeMints(pmMarkets: string[]): Record<string, { yes: string; no: string }> {
  const out: Record<string, { yes: string; no: string }> = {};
  for (const m of pmMarkets) {
    const pk = new PublicKey(m);
    out[m] = { yes: yesMintOf(pk).toBase58(), no: noMintOf(pk).toBase58() };
  }
  return out;
}
