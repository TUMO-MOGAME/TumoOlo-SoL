// Our hand-built pm-AMM instructions must match @pm-amm/sdk's own builders byte for byte (data) and key for key
// (accounts, signer/writable flags), and the discriminators must match the IDL the app ships.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register, createRequire } from "node:module";

register("./helpers/ts-hooks.mjs", import.meta.url);

const require = createRequire(import.meta.url);
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
// The SDK's ESM build fails under raw Node (a BN named-import quirk), so load its CJS build.
const { PmAmmClient } = require("@pm-amm/sdk");
const idl = require("../src/lib/idl/pm_amm.json");

const ix = await import("../src/lib/trade/pmAmmIx.ts");
const C = await import("../src/lib/trade/constants.ts");

const conn = new Connection("http://127.0.0.1:1"); // never called: every builder input is passed in
const sdk = PmAmmClient.readOnly(conn, new PublicKey(C.PM_AMM_PROGRAM), new PublicKey(C.MUSDC_MINT));
const market = Keypair.generate().publicKey;
const trader = Keypair.generate().publicKey;
const creator = Keypair.generate().publicKey; // our authority PDA in production

const flat = (i) => ({
  programId: i.programId.toBase58(),
  keys: i.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]),
  data: Buffer.from(i.data).toString("hex"),
});

test("discriminators and the SwapDirection order match the shipped IDL", () => {
  const byName = (n) => idl.instructions.find((i) => i.name === n);
  assert.deepEqual([...ix.SWAP_DISCRIMINATOR], byName("swap").discriminator);
  assert.deepEqual([...ix.CLAIM_WINNINGS_DISCRIMINATOR], byName("claim_winnings").discriminator);
  assert.deepEqual([...ix.REDEEM_PAIR_DISCRIMINATOR], byName("redeem_pair").discriminator);
  const variants = idl.types.find((t) => t.name === "SwapDirection").type.variants.map((v) => v.name);
  for (const [dir, i] of Object.entries(ix.DIRECTION_INDEX)) assert.equal(variants[i].toLowerCase(), dir.toLowerCase());
});

for (const direction of ["usdcToYes", "usdcToNo", "yesToUsdc", "noToUsdc"]) {
  test(`swap ${direction} matches the SDK builder (trader is not the creator)`, async () => {
    const ours = ix.swapIx({ signer: trader, market, creator, direction, amountIn: 5_000_000n, minOutput: 4_321_000n });
    const theirs = await sdk.ix.swap({ signer: trader, market, direction, amountIn: 5_000_000, minOutput: 4_321_000, creatorAuthority: creator, collateralMint: new PublicKey(C.MUSDC_MINT) });
    assert.deepEqual(flat(ours), flat(theirs));
  });
}

test("swap where the signer is the creator passes the optional-account placeholder like the SDK", async () => {
  const ours = ix.swapIx({ signer: trader, market, creator: trader, direction: "usdcToYes", amountIn: 1n, minOutput: 0n });
  const theirs = await sdk.ix.swap({ signer: trader, market, direction: "usdcToYes", amountIn: 1, minOutput: 0, creatorAuthority: trader, collateralMint: new PublicKey(C.MUSDC_MINT) });
  assert.deepEqual(flat(ours), flat(theirs));
});

test("claim_winnings matches the SDK builder", async () => {
  const ours = ix.claimWinningsIx({ signer: trader, market });
  const theirs = await sdk.ix.claimWinnings({ signer: trader, market, collateralMint: new PublicKey(C.MUSDC_MINT) });
  assert.deepEqual(flat(ours), flat(theirs));
});

for (const amount of [1n, 3_930_000n, 2n ** 64n - 1n]) {
  test(`redeem_pair(${amount}) matches the SDK builder`, async () => {
    const ours = ix.redeemPairIx({ signer: trader, market, amount });
    const { BN } = require("@anchor-lang/core");
    const theirs = await sdk.ix.redeemPair({ signer: trader, market, amount: new BN(amount.toString()), collateralMint: new PublicKey(C.MUSDC_MINT) });
    assert.deepEqual(flat(ours), flat(theirs));
  });
}

test("redeem_pair accounts follow the IDL order and flags", () => {
  const spec = idl.instructions.find((i) => i.name === "redeem_pair").accounts;
  const keys = ix.redeemPairIx({ signer: trader, market, amount: 1n }).keys;
  assert.equal(keys.length, spec.length);
  spec.forEach((a, i) => {
    assert.equal(keys[i].isSigner, Boolean(a.signer), a.name);
    assert.equal(keys[i].isWritable, Boolean(a.writable), a.name);
  });
});

test("redeem_pair refuses zero, negative and over-u64 amounts", () => {
  assert.throws(() => ix.redeemPairIx({ signer: trader, market, amount: 0n }));
  assert.throws(() => ix.redeemPairIx({ signer: trader, market, amount: -1n }));
  assert.throws(() => ix.redeemPairIx({ signer: trader, market, amount: 2n ** 64n }));
});

test("YES/NO mint and vault PDAs match the SDK", () => {
  assert.equal(ix.yesMintOf(market).toBase58(), sdk.yesMint(market).toBase58());
  assert.equal(ix.noMintOf(market).toBase58(), sdk.noMint(market).toBase58());
  assert.equal(ix.marketVaultOf(market).toBase58(), sdk.marketVault(market).toBase58());
});

test("u64 amounts are range-checked", () => {
  assert.throws(() => ix.swapIx({ signer: trader, market, creator, direction: "usdcToYes", amountIn: -1n, minOutput: 0n }));
  assert.throws(() => ix.swapIx({ signer: trader, market, creator, direction: "usdcToYes", amountIn: 2n ** 64n, minOutput: 0n }));
});

test("devnet only: the collateral is mUSDC, never the mainnet USDC mint", () => {
  assert.equal(C.MUSDC_MINT, "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
  assert.notEqual(C.MUSDC_MINT, C.MAINNET_USDC_MINT);
  const keys = ix.swapIx({ signer: trader, market, creator, direction: "usdcToYes", amountIn: 1n, minOutput: 0n }).keys.map((k) => k.pubkey.toBase58());
  assert.ok(!keys.includes(C.MAINNET_USDC_MINT));
});
