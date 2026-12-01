// HISTORICAL (spike 1, 1 Dec): ran against the first deploy, whose creator-gated resolve_market has since been removed.
// The program now resolves only by rule (settle from a reading, or resolve_fallback). Kept as evidence; do not rerun.
// Day-1 spike 1 on devnet: our resolver program creates + seeds a pm-AMM market by CPI with its
// ["authority"] PDA, a trader buys YES, then our program resolves it by CPI (invoke_signed), then claim.
//
//   WALLET=<throwaway devnet keypair> node resolver-flow.cjs
//
// Devnet + mUSDC only. Writes signatures to resolver-results.json.

const fs = require("node:fs");
const {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, ComputeBudgetProgram, SYSVAR_RENT_PUBKEY,
  LAMPORTS_PER_SOL,
} = require("@solana/web3.js");
const { AnchorProvider, Wallet, Program, BN } = require("@anchor-lang/core");
const {
  getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction,
  TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID,
} = require("@solana/spl-token");
const { PmAmmClient, PROTOCOL_DAO, METAPLEX_PROGRAM_ID } = require("@pm-amm/sdk");
const idl = require("../../idls/nearcast_resolver.json");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
if (!/devnet/.test(RPC)) throw new Error("devnet only");
const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { steps: {} };
const save = () => fs.writeFileSync("resolver-results.json", JSON.stringify(out, null, 2));
const cu = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 });

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.WALLET, "utf8"))));
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const program = new Program(idl, provider);
  const pm = PmAmmClient.fromProvider(provider, PM_AMM, MUSDC);
  out.program = program.programId.toBase58();

  const [authority] = PublicKey.findProgramAddressSync([Buffer.from("authority")], program.programId);
  out.authority = authority.toBase58();

  // Fund the data-less PDA with plain SOL (it pays rent for each market, ~0.03 SOL).
  if ((await conn.getBalance(authority)) < 0.15 * LAMPORTS_PER_SOL) {
    out.steps.fundAuthority = await provider.sendAndConfirm(
      new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: authority, lamports: 0.3 * LAMPORTS_PER_SOL })),
    );
  }

  // Question → id: our program recomputes this hash on-chain and checks the pm-AMM market address.
  const chainNow = await conn.getBlockTime(await conn.getSlot());
  const args = {
    city: "Nairobi",
    metric: 1,
    threshold: new BN(chainNow % 100000), // unique per run for the spike
    date: 20261201,
    endTs: new BN(chainNow + 330),
    name: "Spike: rain in Nairobi today?",
    initialPriceBps: 5000,
    seedAmount: new BN(50_000_000),
  };
  const { createHash } = require("node:crypto");
  const h = createHash("sha256")
    .update(Buffer.from("nearcast:market:v1")).update(Buffer.from(args.city)).update(Buffer.from([0, args.metric]))
    .update(args.threshold.toArrayLike(Buffer, "le", 8)).update(new BN(args.date).toArrayLike(Buffer, "le", 4))
    .digest();
  const marketId = new BN(h.subarray(0, 8), "le");
  const pmMarket = pm.marketPda(BigInt(marketId.toString()));
  const yes = pm.yesMint(pmMarket), no = pm.noMint(pmMarket);
  out.marketId = marketId.toString();
  out.pmMarket = pmMarket.toBase58();

  out.steps.create = await program.methods
    .createMarket(args)
    .accountsStrict({
      creator: kp.publicKey,
      authority,
      rule: PublicKey.findProgramAddressSync([Buffer.from("rule"), pmMarket.toBuffer()], program.programId)[0],
      pmMarket,
      collateralMint: MUSDC,
      yesMint: yes,
      noMint: no,
      vault: pm.marketVault(pmMarket),
      yesMetadata: pm.metadataPda(yes),
      noMetadata: pm.metadataPda(no),
      creatorCollateral: getAssociatedTokenAddressSync(MUSDC, kp.publicKey),
      lpPosition: pm.lpPosition(pmMarket, kp.publicKey),
      authorityCollateral: getAssociatedTokenAddressSync(MUSDC, authority, true),
      tokenMetadataProgram: METAPLEX_PROGRAM_ID,
      pmAmmProgram: PM_AMM,
      systemProgram: SystemProgram.programId,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .preInstructions([cu()])
    .rpc();
  let m = await pm.fetchMarket(pmMarket);
  out.marketAuthority = m.authority.toBase58();
  if (!m.authority.equals(authority)) throw new Error("market authority is not our PDA");
  console.log("created", out.pmMarket, "authority", out.marketAuthority);
  save();

  // A trader buys YES through pm-AMM directly (simulated quote, 1% slippage).
  const amountIn = 5_000_000;
  const yesAta = getAssociatedTokenAddressSync(yes, kp.publicKey);
  const swapIx = await pm.ix.swap({ signer: kp.publicKey, market: pmMarket, direction: "usdcToYes", amountIn, minOutput: 0 });
  const simTx = new Transaction().add(
    cu(),
    createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, yesAta, kp.publicKey, yes),
    createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, getAssociatedTokenAddressSync(no, kp.publicKey), kp.publicKey, no),
    createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, getAssociatedTokenAddressSync(MUSDC, PROTOCOL_DAO, true), PROTOCOL_DAO, MUSDC),
    swapIx,
  );
  simTx.feePayer = kp.publicKey;
  simTx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  const sim = await conn.simulateTransaction(simTx, undefined, [yesAta]);
  if (sim.value.err) throw new Error("sim: " + JSON.stringify(sim.value.err) + sim.value.logs.join("\n"));
  const quote = Buffer.from(sim.value.accounts[0].data[0], "base64").readBigUInt64LE(64);
  out.steps.buy = await pm.send.swap(pmMarket, "usdcToYes", amountIn, Number((quote * 99n) / 100n));
  console.log("bought", Number(quote) / 1e6, "YES (quoted)");
  save();

  // Wait for end_ts, then OUR program resolves by CPI, signing with the PDA.
  m = await pm.fetchMarket(pmMarket);
  for (;;) {
    const t = await conn.getBlockTime(await conn.getSlot());
    if (t >= m.endTs.toNumber()) break;
    console.log(`waiting ${m.endTs.toNumber() - t} s (chain clock)…`);
    await sleep(Math.min(60, m.endTs.toNumber() - t + 2) * 1000);
  }
  out.steps.resolve = await program.methods
    .resolveMarket(true)
    .accountsStrict({
      resolver: kp.publicKey,
      authority,
      rule: PublicKey.findProgramAddressSync([Buffer.from("rule"), pmMarket.toBuffer()], program.programId)[0],
      pmMarket,
      pmAmmProgram: PM_AMM,
    })
    .rpc();
  m = await pm.fetchMarket(pmMarket);
  out.resolved = m.resolved;
  console.log("resolved by CPI:", m.resolved);
  save();

  out.steps.claim = await pm.send.claimWinnings(pmMarket);
  console.log(JSON.stringify(out, null, 2));
  save();
}

main().catch((e) => { out.error = String(e?.message || e); out.logs = e?.logs; save(); console.error(e); process.exit(1); });
