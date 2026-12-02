// End-to-end devnet trade with a fresh burner keypair, through the SAME lib code the trade panel uses
// (src/lib/trade/*, src/lib/wallet/faucet.ts, src/lib/wallet/burnerFormat.ts):
//   faucet (mUSDC) -> SOL for fees -> live open market -> simulated quote -> buy YES 5 mUSDC -> sell half.
//
//   SPONSOR_WALLET=<devnet keypair json, only used to send the burner 0.02 SOL if the faucet and airdrop can't>
//   OUT=<results json path>  node scripts/e2e-trade.mjs [pmMarket]
//
// Devnet + mUSDC only. Prints public keys and signatures, never secret keys or the RPC URL.
import { register } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";

register("../tests/helpers/ts-hooks.mjs", import.meta.url);

const { Connection, Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } = await import("@solana/web3.js");
const C = await import("../src/lib/trade/constants.ts");
const M = await import("../src/lib/trade/math.ts");
const T = await import("../src/lib/trade/tx.ts");
const { requestTestMoney } = await import("../src/lib/wallet/faucet.ts");
const { encodeBurner, decodeBurner } = await import("../src/lib/wallet/burnerFormat.ts");
const { decodeRule, decodePmMarket, RULE_ACCOUNT_SIZE, RULE_DISCRIMINATOR } = await import("../src/lib/decode.ts");
const { base58Encode } = await import("../src/lib/base58.ts");

const RPC = C.PUBLIC_DEVNET_RPC; // the browser's RPC: public devnet
const RESOLVER = "CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX";
const OUT = process.env.OUT || "e2e-trade-results.json";
const conn = new Connection(RPC, "confirmed");
const results = { rpc: "public devnet", mint: C.MUSDC_MINT, steps: {}, notes: [] };
const save = () => writeFileSync(OUT, JSON.stringify(results, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
const log = (...a) => console.log(...a);

async function pickMarket(arg) {
  if (arg) return arg;
  const accs = await conn.getProgramAccounts(new PublicKey(RESOLVER), {
    filters: [{ dataSize: RULE_ACCOUNT_SIZE }, { memcmp: { offset: 0, bytes: base58Encode(RULE_DISCRIMINATOR) } }],
  });
  const now = Math.floor(Date.now() / 1000);
  const rules = accs
    .map((a) => { try { return decodeRule(a.pubkey.toBase58(), a.account.data); } catch { return null; } })
    .filter((r) => r && r.status === "Open" && r.endTs > now + 3600)
    .sort((a, b) => a.endTs - b.endTs);
  if (!rules.length) throw new Error("no open market");
  return rules[0].pmMarket;
}

async function main() {
  // 1. Burner, stored and reloaded in the same format the browser uses.
  const kp0 = Keypair.generate();
  const stored = encodeBurner(kp0.secretKey, Date.now());
  const kp = Keypair.fromSecretKey(decodeBurner(stored).secretKey);
  if (!kp.publicKey.equals(kp0.publicKey)) throw new Error("burner round-trip failed");
  results.burner = kp.publicKey.toBase58();
  log("burner", results.burner);

  // 2. Test money from the faucet (role "player": it would also drip SOL if its reserve allows).
  const f = await requestTestMoney(results.burner);
  results.steps.faucet = f;
  if (!f.ok) throw new Error(`faucet: ${f.message}`);
  await T.confirm(conn, f.signature, (await conn.getBlockHeight()) + 150);
  log("faucet", f.signature, `${f.usdc} mUSDC, ${f.sol} SOL`, f.solSkipped ? `(SOL skipped: ${f.solSkipped})` : "");

  // 3. SOL for fees and token-account rent: faucet drip -> requestAirdrop -> sponsor transfer.
  let lamports = await conn.getBalance(kp.publicKey);
  if (lamports < C.MIN_SOL_LAMPORTS) {
    try {
      const sig = await conn.requestAirdrop(kp.publicKey, 0.02 * LAMPORTS_PER_SOL);
      await T.confirm(conn, sig, (await conn.getBlockHeight()) + 150);
      results.steps.airdrop = sig;
    } catch (e) {
      results.steps.airdrop = { error: String(e?.message || e).slice(0, 160) };
      log("requestAirdrop failed:", results.steps.airdrop.error);
    }
    lamports = await conn.getBalance(kp.publicKey);
  }
  if (lamports < C.MIN_SOL_LAMPORTS) {
    if (!process.env.SPONSOR_WALLET) throw new Error("burner has no SOL and no SPONSOR_WALLET was given");
    const sponsor = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.SPONSOR_WALLET, "utf8"))));
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: kp.publicKey, lamports: 0.02 * LAMPORTS_PER_SOL }));
    results.steps.sponsorSol = await T.signAndSend(conn, tx, sponsor.publicKey, async (t) => { t.sign(sponsor); return t.serialize(); });
    results.notes.push("burner SOL came from a sponsor transfer (faucet SOL reserve empty, public airdrop closed)");
    log("sponsor SOL", results.steps.sponsorSol);
  }
  save();

  // 4. A live open market and its creator (our authority PDA).
  const marketStr = await pickMarket(process.argv[2]);
  const market = new PublicKey(marketStr);
  const info = await conn.getAccountInfo(market);
  const pm = decodePmMarket(marketStr, info.data);
  results.market = { pmMarket: marketStr, name: pm.name, endTs: pm.endTs, authority: pm.authority };
  const creator = new PublicKey(pm.authority);
  log("market", marketStr, pm.name);

  const sign = async (t) => { t.sign(kp); return t.serialize(); };

  // 5. Buy YES for 5 mUSDC: simulated quote, minOut = quote x (1 - 1%).
  const amountIn = M.toRaw(5);
  const { outRaw: q, marketAfter } = await T.simulateQuote(conn, { owner: kp.publicKey, market, creator, direction: "usdcToYes", amountIn });
  const buy = M.summarizeQuote("buy", "yes", amountIn, q, M.DEFAULT_SLIPPAGE_BPS);
  const est = M.estimateTrade(pm, Math.floor(Date.now() / 1000), "buy", "yes", amountIn);
  results.buyQuote = { sharesOut: q, minOut: buy.minOutRaw, fee: buy.feeRaw, avgPrice: buy.avgPrice, sdkEstimate: est?.outRaw, priceAfterEstimate: est?.priceAfter, priceAfterSimulated: marketAfter ? M.yesPrice(marketAfter, Math.floor(Date.now() / 1000)) : null };
  results.steps.buy = await T.signAndSend(conn, T.buildSwapTx({ owner: kp.publicKey, market, creator, direction: "usdcToYes", amountIn, minOutput: buy.minOutRaw }), kp.publicKey, sign);
  const h1 = await T.readHoldings(conn, kp.publicKey, market);
  results.afterBuy = h1;
  log("buy", results.steps.buy, `quote ${M.fromRaw(q)} YES, got ${M.fromRaw(h1.yes)} YES, avg ${buy.avgPrice?.toFixed(4)}`);
  save();

  // 6. Sell half the YES back.
  const sellAmt = h1.yes / BigInt(2);
  const { outRaw: qs } = await T.simulateQuote(conn, { owner: kp.publicKey, market, creator, direction: "yesToUsdc", amountIn: sellAmt });
  const sell = M.summarizeQuote("sell", "yes", sellAmt, qs, M.DEFAULT_SLIPPAGE_BPS);
  results.sellQuote = { usdcOut: qs, minOut: sell.minOutRaw, fee: sell.feeRaw };
  results.steps.sell = await T.signAndSend(conn, T.buildSwapTx({ owner: kp.publicKey, market, creator, direction: "yesToUsdc", amountIn: sellAmt, minOutput: sell.minOutRaw }), kp.publicKey, sign);
  const h2 = await T.readHoldings(conn, kp.publicKey, market);
  results.afterSell = h2;
  log("sell", results.steps.sell, `sold ${M.fromRaw(sellAmt)} YES for ~${M.fromRaw(qs)} mUSDC; now ${M.fromRaw(h2.usdc)} mUSDC, ${M.fromRaw(h2.yes)} YES, ${Number(h2.sol) / LAMPORTS_PER_SOL} SOL`);
  save();
}

main().catch((e) => { results.error = String(e?.message || e); save(); console.error(e); process.exit(1); });
