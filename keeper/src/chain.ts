// Pure on-chain helpers for opening markets: addresses, instruction bytes and the safety filters.
// No network I/O here, so everything is unit-tested; `open.ts` does the sending.

import { Keypair, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY, TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { MarketPlan } from "./templates.ts";

export const RESOLVER_PROGRAM_ID = new PublicKey("CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX");
export const PM_AMM_PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const METAPLEX_PROGRAM_ID = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
/** Devnet mock USDC. The program pins it too; never the mainnet USDC mint. */
export const MUSDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
/** Devnet's genesis hash. pm-AMM mainnet shares the program id and holds real money, so refuse anything else. */
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

/** Program minimum seed (MIN_SEED_AMOUNT): 10 mUSDC, 6 decimals. */
export const SEED_AMOUNT = 10_000_000n;
/** pm-AMM requires end_ts > now + 300 by the chain clock; keep a margin for send/confirm time. */
export const MIN_LEAD_S = 330;
export const COMPUTE_UNITS = 1_400_000;

/** Anchor discriminator of `create_market` (idls/nearcast_resolver.json). */
export const CREATE_MARKET_DISCRIMINATOR = Buffer.from([103, 226, 97, 235, 200, 188, 251, 254]);
/** Anchor discriminators of the accounts we read back. */
export const MARKET_RULE_DISCRIMINATOR = Buffer.from([95, 78, 226, 1, 63, 173, 88, 159]);

const pda = (seeds: (Buffer | Uint8Array)[], program: PublicKey) => PublicKey.findProgramAddressSync(seeds, program)[0];
const u64le = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};

export const authorityPda = () => pda([Buffer.from("authority")], RESOLVER_PROGRAM_ID);
/** The program's single `Config` account (`["config"]`): its admin is the only key that may create markets. */
export const configPda = () => pda([Buffer.from("config")], RESOLVER_PROGRAM_ID);
/** `Config.admin`: the first field after the 8-byte discriminator. */
export const configAdmin = (data: Buffer) => new PublicKey(data.subarray(8, 40));
export const rulePda = (pmMarket: PublicKey) => pda([Buffer.from("rule"), pmMarket.toBuffer()], RESOLVER_PROGRAM_ID);
export const pmMarketPda = (marketId: bigint) => pda([Buffer.from("market"), u64le(marketId)], PM_AMM_PROGRAM_ID);
export const yesMintPda = (m: PublicKey) => pda([Buffer.from("yes_mint"), m.toBuffer()], PM_AMM_PROGRAM_ID);
export const noMintPda = (m: PublicKey) => pda([Buffer.from("no_mint"), m.toBuffer()], PM_AMM_PROGRAM_ID);
export const vaultPda = (m: PublicKey) => pda([Buffer.from("vault"), m.toBuffer()], PM_AMM_PROGRAM_ID);
export const lpPositionPda = (m: PublicKey, owner: PublicKey) =>
  pda([Buffer.from("lp"), m.toBuffer(), owner.toBuffer()], PM_AMM_PROGRAM_ID);
export const metadataPda = (mint: PublicKey) =>
  pda([Buffer.from("metadata"), METAPLEX_PROGRAM_ID.toBuffer(), mint.toBuffer()], METAPLEX_PROGRAM_ID);

/**
 * A stand-in creator for dry runs (no WALLET): any on-curve key works for address derivation. Not the authority PDA:
 * it is off-curve, and deriving its token account throws TokenOwnerOffCurveError.
 */
export const dryRunCreator = () => Keypair.generate().publicKey;

/** Every account `create_market` takes, in IDL order. */
export function createMarketAccounts(creator: PublicKey, marketId: bigint) {
  const authority = authorityPda();
  const pmMarket = pmMarketPda(marketId);
  const yesMint = yesMintPda(pmMarket);
  const noMint = noMintPda(pmMarket);
  return {
    creator,
    config: configPda(),
    authority,
    rule: rulePda(pmMarket),
    pmMarket,
    collateralMint: MUSDC_MINT,
    yesMint,
    noMint,
    vault: vaultPda(pmMarket),
    yesMetadata: metadataPda(yesMint),
    noMetadata: metadataPda(noMint),
    creatorCollateral: getAssociatedTokenAddressSync(MUSDC_MINT, creator),
    lpPosition: lpPositionPda(pmMarket, creator),
    authorityCollateral: getAssociatedTokenAddressSync(MUSDC_MINT, authority, true),
    tokenMetadataProgram: METAPLEX_PROGRAM_ID,
    pmAmmProgram: PM_AMM_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
    tokenProgram: TOKEN_PROGRAM_ID,
    associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    rent: SYSVAR_RENT_PUBKEY,
  };
}
export type CreateMarketAccounts = ReturnType<typeof createMarketAccounts>;

// ---------- Borsh encoding of CreateMarketArgs (field order from the IDL) ----------

const borshString = (s: string) => {
  const bytes = Buffer.from(s, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(bytes.length);
  return Buffer.concat([len, bytes]);
};
const i32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeInt32LE(n);
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const i64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(n);
  return b;
};
const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};

/** `create_market` instruction data: discriminator + CreateMarketArgs. */
export function encodeCreateMarketData(p: MarketPlan, seedAmount: bigint = SEED_AMOUNT): Buffer {
  if (p.feedHash.length !== 32) throw new Error("feed hash must be 32 bytes");
  return Buffer.concat([
    CREATE_MARKET_DISCRIMINATOR,
    borshString(p.city),
    i32(p.latE2),
    i32(p.lonE2),
    Buffer.from([p.metricIndex]),
    Buffer.from([p.comparisonIndex]),
    i64(p.thresholdE6),
    u32(p.dateNum),
    i64(BigInt(p.endTs)),
    i64(BigInt(p.settleAfter)),
    p.feedHash,
    Buffer.from([p.fallbackYes ? 1 : 0]),
    borshString(p.name),
    u16(p.initialPriceBps),
    u64le(seedAmount),
  ]);
}

/** Writable/signer flags per account, as in the IDL. */
const META: Record<keyof CreateMarketAccounts, { w: boolean; s: boolean }> = {
  creator: { w: true, s: true },
  config: { w: false, s: false },
  authority: { w: true, s: false },
  rule: { w: true, s: false },
  pmMarket: { w: true, s: false },
  collateralMint: { w: false, s: false },
  yesMint: { w: true, s: false },
  noMint: { w: true, s: false },
  vault: { w: true, s: false },
  yesMetadata: { w: true, s: false },
  noMetadata: { w: true, s: false },
  creatorCollateral: { w: true, s: false },
  lpPosition: { w: true, s: false },
  authorityCollateral: { w: true, s: false },
  tokenMetadataProgram: { w: false, s: false },
  pmAmmProgram: { w: false, s: false },
  systemProgram: { w: false, s: false },
  tokenProgram: { w: false, s: false },
  associatedTokenProgram: { w: false, s: false },
  rent: { w: false, s: false },
};

export function createMarketIx(creator: PublicKey, p: MarketPlan, seedAmount: bigint = SEED_AMOUNT): TransactionInstruction {
  const accts = createMarketAccounts(creator, p.marketId);
  const keys = (Object.keys(META) as (keyof CreateMarketAccounts)[]).map((k) => ({
    pubkey: accts[k],
    isWritable: META[k].w,
    isSigner: META[k].s,
  }));
  return new TransactionInstruction({ programId: RESOLVER_PROGRAM_ID, keys, data: encodeCreateMarketData(p, seedAmount) });
}

// ---------- filters ----------

/** pm-AMM rejects end_ts <= now + 300 (chain clock). Skip anything that would end too soon to open safely. */
export const isTooSoon = (p: Pick<MarketPlan, "endTs">, chainNow: number, lead = MIN_LEAD_S) => p.endTs <= chainNow + lead;

/** One market per city, metric, comparison and date. Thresholds move with the forecast, so a re-run must not open a twin. */
export const slotKey = (p: Pick<MarketPlan, "cityId" | "metric" | "comparison" | "date">) =>
  `${p.cityId}|${p.metric}|${p.comparison}|${p.date}`;

// ---------- reading accounts back ----------

/** pm-AMM `Market.authority`: the first field after the 8-byte discriminator. */
export const marketAuthority = (data: Buffer) => new PublicKey(data.subarray(8, 40));

/** SPL token account amount (offset 64). */
export const tokenAmount = (data: Buffer) => data.readBigUInt64LE(64);

export type DecodedRule = {
  pmMarket: PublicKey;
  marketId: bigint;
  creator: PublicKey;
  city: string;
  latE2: number;
  lonE2: number;
  metric: number;
  comparison: number;
  thresholdE6: bigint;
  date: number;
  endTs: number;
  settleAfter: number;
  feedHash: Buffer;
  fallbackYes: boolean;
  status: number;
  settledValueE6: bigint;
  yesWon: boolean;
};

/** Decodes the leading fields of a `MarketRule` account (IDL order). */
export function decodeRule(data: Buffer): DecodedRule {
  if (!data.subarray(0, 8).equals(MARKET_RULE_DISCRIMINATOR)) throw new Error("not a MarketRule account");
  let o = 8;
  const key = () => new PublicKey(data.subarray(o, (o += 32)));
  const pmMarket = key();
  const marketId = data.readBigUInt64LE(o);
  o += 8;
  const creator = key();
  const len = data.readUInt32LE(o);
  o += 4;
  const city = data.subarray(o, (o += len)).toString("utf8");
  const latE2 = data.readInt32LE(o);
  const lonE2 = data.readInt32LE(o + 4);
  o += 8;
  const metric = data[o++];
  const comparison = data[o++];
  const thresholdE6 = data.readBigInt64LE(o);
  o += 8;
  const date = data.readUInt32LE(o);
  o += 4;
  const endTs = Number(data.readBigInt64LE(o));
  const settleAfter = Number(data.readBigInt64LE(o + 8));
  o += 16;
  const feedHash = Buffer.from(data.subarray(o, (o += 32)));
  const fallbackYes = data[o++] === 1;
  const status = data[o++];
  const settledValueE6 = data.readBigInt64LE(o);
  o += 8;
  const yesWon = data[o++] === 1;
  return { pmMarket, marketId, creator, city, latE2, lonE2, metric, comparison, thresholdE6, date, endTs, settleAfter, feedHash, fallbackYes, status, settledValueE6, yesWon };
}

/** Returns the list of mismatches between a plan and its on-chain rule (empty = good). */
export function ruleMismatches(p: MarketPlan, r: DecodedRule, pmMarket: PublicKey): string[] {
  const bad: string[] = [];
  const eq = (k: string, a: unknown, b: unknown) => {
    if (a !== b) bad.push(`${k}: plan ${String(a)} vs chain ${String(b)}`);
  };
  eq("pmMarket", pmMarket.toBase58(), r.pmMarket.toBase58());
  eq("marketId", p.marketId, r.marketId);
  eq("city", p.city, r.city);
  eq("latE2", p.latE2, r.latE2);
  eq("lonE2", p.lonE2, r.lonE2);
  eq("metric", p.metricIndex, r.metric);
  eq("comparison", p.comparisonIndex, r.comparison);
  eq("thresholdE6", p.thresholdE6, r.thresholdE6);
  eq("date", p.dateNum, r.date);
  eq("endTs", p.endTs, r.endTs);
  eq("settleAfter", p.settleAfter, r.settleAfter);
  eq("feedHash", p.feedHash.toString("hex"), r.feedHash.toString("hex"));
  eq("fallbackYes", p.fallbackYes, r.fallbackYes);
  eq("status", 0, r.status);
  return bad;
}

export type ExistingRule = { kind: "ours" } | { kind: "foreign"; creator: string; problems: string[] } | { kind: "mismatch"; problems: string[] };

/**
 * SR-01: a rule that already exists at a plan's address is "ours" only if `expectedCreator` (the keeper wallet, or
 * the Config admin in a dry run) created it AND every field matches the plan. Anything else is reported loudly.
 */
export function classifyExistingRule(p: MarketPlan, r: DecodedRule, pmMarket: PublicKey, expectedCreator: PublicKey): ExistingRule {
  const problems = ruleMismatches(p, r, pmMarket).filter((m) => !m.startsWith("status:")); // settled rules are still ours
  if (!r.creator.equals(expectedCreator)) return { kind: "foreign", creator: r.creator.toBase58(), problems };
  if (problems.length) return { kind: "mismatch", problems };
  return { kind: "ours" };
}
