// Day-1 spike: the full pm-AMM devnet lifecycle with @pm-amm/sdk 0.2.0.
// faucet -> create market (+seed) -> buy YES -> sell YES -> wait for end -> resolve -> claim.
// Adapted from sparkfun-labs/pm-amm examples/quickstart-devnet (MIT).
//
//   WALLET=<path to throwaway devnet keypair> node flow.cjs
//
// Devnet + mUSDC only. Writes signatures to results.json.

const fs = require("fs");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, priceFromReserves, estimateSwapOutput } = require("@pm-amm/sdk/math");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
if (!/devnet/.test(RPC) && !/localhost|127\.0\.0\.1/.test(RPC)) throw new Error("devnet only");
const APP = "https://pm-amm-devnet.vercel.app";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // devnet mUSDC
const DURATION = Number(process.env.DURATION || 300); // on-chain minimum is 300 s

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = { programId: PROGRAM_ID.toBase58(), mint: USDC_MINT.toBase58(), rpc: RPC, steps: {}, notes: [] };
const save = () => fs.writeFileSync("results.json", JSON.stringify(results, null, 2));

function state(m) {
  const now = Math.floor(Date.now() / 1000);
  const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(m.endTs.toNumber() - now, 1));
  const x = i80f48ToNumber(m.reserveYes), y = i80f48ToNumber(m.reserveNo);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff) };
}

async function tokenBal(conn, mint, owner) {
  try {
    return (await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner))).value;
  } catch { return { amount: "0", uiAmount: 0 }; }
}

// Quote by simulating the real swap with minOutput 0 and reading the output ATA (same approach as
// pm-amm app/src/hooks/use-swap-quote.ts). The SDK's float math ignores the accrual that runs first.
async function simQuote(conn, client, owner, market, direction, amountIn) {
  const { ComputeBudgetProgram, Transaction } = require("@solana/web3.js");
  const { createAssociatedTokenAccountIdempotentInstruction } = require("@solana/spl-token");
  const { PROTOCOL_DAO } = require("@pm-amm/sdk");
  const yesMint = client.yesMint(market), noMint = client.noMint(market);
  const outMint = direction === "usdcToYes" ? yesMint : direction === "usdcToNo" ? noMint : USDC_MINT;
  const outAta = getAssociatedTokenAddressSync(outMint, owner);
  const pre = BigInt((await tokenBal(conn, outMint, owner)).amount);
  const ata = (mint, who) =>
    createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(mint, who, true), who, mint);
  const ix = await client.ix.swap({ signer: owner, market, direction, amountIn, minOutput: 0 });
  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
    ata(yesMint, owner), ata(noMint, owner), ata(USDC_MINT, PROTOCOL_DAO), ix,
  );
  tx.feePayer = owner;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  const sim = await conn.simulateTransaction(tx, undefined, [outAta]);
  if (sim.value.err) throw new Error("quote sim failed: " + JSON.stringify(sim.value.err) + "\n" + sim.value.logs?.join("\n"));
  const data = Buffer.from(sim.value.accounts[0].data[0], "base64");
  return data.readBigUInt64LE(64) - pre;
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.WALLET, "utf8"))));
  results.wallet = kp.publicKey.toBase58();
  console.log("wallet", results.wallet, (await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL, "SOL");

  // 1. faucet
  if ((await tokenBal(conn, USDC_MINT, kp.publicKey)).uiAmount < 100) {
    const res = await fetch(`${APP}/api/faucet`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: kp.publicKey.toBase58() }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(`faucet ${res.status}: ${body.error}`);
    await conn.confirmTransaction(body.signature, "confirmed");
    results.steps.faucet = body.signature;
  }
  console.log("mUSDC", (await tokenBal(conn, USDC_MINT, kp.publicKey)).uiAmount);
  save();

  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  // 2. create + seed in one tx
  const created = await client.send.createMarket({
    name: `Nearcast spike ${new Date().toISOString().slice(0, 16)}`,
    durationSecs: DURATION, initialPriceBps: 5000, depositUsdc: 50,
  });
  const market = new PublicKey(created.marketPda);
  Object.assign(results, { marketId: created.marketId, marketPda: created.marketPda });
  results.steps.create = created.signature;
  console.log("market", created.marketId, created.marketPda);
  save();

  // 3. buy YES with 5 mUSDC (simulated quote, 1% slippage)
  let m;
  const amountIn = 5_000_000;
  const q = await simQuote(conn, client, kp.publicKey, market, "usdcToYes", amountIn);
  results.buyQuoteRaw = q.toString();
  results.steps.buy = await client.send.swap(market, "usdcToYes", amountIn, Number((q * 99n) / 100n));
  const yesMint = client.yesMint(market);
  const yes1 = await tokenBal(conn, yesMint, kp.publicKey);
  console.log("bought", yes1.uiAmount, "YES; price", (state(await client.fetchMarket(market)).price * 100).toFixed(2) + "%");
  save();

  // 4. sell half the YES back. GOTCHA: we are also the market creator, so the simulated USDC delta
  // includes the creator's 1% fee share, but minOutput is checked on the trader's output only.
  // Spike uses a 3% bound; the app must subtract the creator share when trader == creator.
  const sellAmt = Math.floor(Number(yes1.amount) / 2);
  const qs = await simQuote(conn, client, kp.publicKey, market, "yesToUsdc", sellAmt);
  results.sellQuoteRaw = qs.toString();
  results.steps.sell = await client.send.swap(market, "yesToUsdc", sellAmt, Number((qs * 97n) / 100n));
  console.log("sold", sellAmt / 1e6, "YES");
  save();

  // 5. wait for end_ts, then resolve YES
  m = await client.fetchMarket(market);
  const waitMs = (m.endTs.toNumber() + 5) * 1000 - Date.now();
  if (waitMs > 0) { console.log(`waiting ${Math.ceil(waitMs / 1000)} s for end_ts…`); await sleep(waitMs); }
  results.steps.resolve = await client.send.resolveMarket(market, "yes");
  console.log("resolved YES");
  save();

  // 6. claim
  const before = (await tokenBal(conn, USDC_MINT, kp.publicKey)).uiAmount;
  results.steps.claim = await client.send.claimWinnings(market);
  const after = (await tokenBal(conn, USDC_MINT, kp.publicKey)).uiAmount;
  results.claimedUsdc = +(after - before).toFixed(6);
  console.log("claimed", results.claimedUsdc, "mUSDC");
  save();
  console.log(JSON.stringify(results.steps, null, 2));
}

main().catch((e) => { results.error = String(e?.message || e); save(); console.error(e); process.exit(1); });
