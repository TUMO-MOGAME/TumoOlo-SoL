// Hand-built pm-AMM instructions (swap, claim_winnings, redeem_pair) with no Anchor in the browser bundle.
// Layout from src/lib/idl/pm_amm.json; tests/trade-ix.test.mjs checks the bytes and accounts against @pm-amm/sdk's
// own builders, so a program or SDK change that moves anything fails the tests.

import { Buffer } from "buffer";
import { PublicKey, TransactionInstruction, type AccountMeta } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { MUSDC_MINT, PM_AMM_PROGRAM, PROTOCOL_DAO, TOKEN_PROGRAM } from "./constants.ts";
import type { Direction } from "./math.ts";

export const SWAP_DISCRIMINATOR = [248, 198, 158, 145, 225, 117, 135, 200] as const;
export const CLAIM_WINNINGS_DISCRIMINATOR = [161, 215, 24, 59, 14, 236, 242, 221] as const;
export const REDEEM_PAIR_DISCRIMINATOR = [157, 102, 125, 192, 31, 48, 165, 114] as const;
/** SwapDirection enum order in the IDL. */
export const DIRECTION_INDEX: Record<Direction, number> = { usdcToYes: 0, usdcToNo: 1, yesToUsdc: 2, noToUsdc: 3 };

export const programId = () => new PublicKey(PM_AMM_PROGRAM);
export const usdcMint = () => new PublicKey(MUSDC_MINT);

const enc = new TextEncoder();
const pda = (seed: string, market: PublicKey) => PublicKey.findProgramAddressSync([enc.encode(seed), market.toBytes()], programId())[0];

export const yesMintOf = (market: PublicKey) => pda("yes_mint", market);
export const noMintOf = (market: PublicKey) => pda("no_mint", market);
export const marketVaultOf = (market: PublicKey) => pda("vault", market);
export const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);

function u64le(v: bigint): Uint8Array {
  if (v < BigInt(0) || v >= BigInt(2) ** BigInt(64)) throw new Error("u64 out of range");
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
}

const w = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: true });
const r = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: false });

/**
 * swap(direction, amount_in, min_output). `creator` is the market's authority; its mUSDC ATA gets half the fee.
 * When the signer IS the creator the optional account is omitted (Anchor's placeholder: the program id).
 */
export function swapIx(p: { signer: PublicKey; market: PublicKey; creator: PublicKey; direction: Direction; amountIn: bigint; minOutput: bigint }): TransactionInstruction {
  const mint = usdcMint();
  const yes = yesMintOf(p.market);
  const no = noMintOf(p.market);
  const data = new Uint8Array(8 + 1 + 8 + 8);
  data.set(SWAP_DISCRIMINATOR, 0);
  data[8] = DIRECTION_INDEX[p.direction];
  data.set(u64le(p.amountIn), 9);
  data.set(u64le(p.minOutput), 17);
  const creatorUsdc = p.creator.equals(p.signer) ? r(programId()) : w(ata(mint, p.creator));
  return new TransactionInstruction({
    programId: programId(),
    keys: [
      { pubkey: p.signer, isSigner: true, isWritable: true },
      w(p.market),
      r(mint),
      w(yes),
      w(no),
      w(marketVaultOf(p.market)),
      w(ata(mint, p.signer)),
      w(ata(yes, p.signer)),
      w(ata(no, p.signer)),
      w(ata(mint, new PublicKey(PROTOCOL_DAO))),
      creatorUsdc,
      r(new PublicKey(TOKEN_PROGRAM)),
    ],
    data: Buffer.from(data),
  });
}

/** claim_winnings(amount): the amount is ignored on-chain (it pays the whole winning balance). */
export function claimWinningsIx(p: { signer: PublicKey; market: PublicKey }): TransactionInstruction {
  const mint = usdcMint();
  const yes = yesMintOf(p.market);
  const no = noMintOf(p.market);
  const data = new Uint8Array(16);
  data.set(CLAIM_WINNINGS_DISCRIMINATOR, 0);
  data.set(u64le(BigInt(1)), 8);
  return new TransactionInstruction({
    programId: programId(),
    keys: [
      { pubkey: p.signer, isSigner: true, isWritable: true },
      r(p.market),
      r(mint),
      w(yes),
      w(no),
      w(marketVaultOf(p.market)),
      w(ata(yes, p.signer)),
      w(ata(no, p.signer)),
      w(ata(mint, p.signer)),
      r(new PublicKey(TOKEN_PROGRAM)),
    ],
    data: Buffer.from(data),
  });
}

/**
 * redeem_pair(amount): burns `amount` YES and `amount` NO (raw, 6 decimals) and pays `amount` mUSDC from the vault.
 * Valid at any time, before or after resolution.
 */
export function redeemPairIx(p: { signer: PublicKey; market: PublicKey; amount: bigint }): TransactionInstruction {
  if (p.amount <= BigInt(0)) throw new Error("redeem amount must be positive");
  const mint = usdcMint();
  const yes = yesMintOf(p.market);
  const no = noMintOf(p.market);
  const data = new Uint8Array(16);
  data.set(REDEEM_PAIR_DISCRIMINATOR, 0);
  data.set(u64le(p.amount), 8);
  return new TransactionInstruction({
    programId: programId(),
    keys: [
      { pubkey: p.signer, isSigner: true, isWritable: true },
      r(p.market),
      r(mint),
      w(yes),
      w(no),
      w(marketVaultOf(p.market)),
      w(ata(yes, p.signer)),
      w(ata(no, p.signer)),
      w(ata(mint, p.signer)),
      r(new PublicKey(TOKEN_PROGRAM)),
    ],
    data: Buffer.from(data),
  });
}
