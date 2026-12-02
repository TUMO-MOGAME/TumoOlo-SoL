import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Keypair, PublicKey } from "@solana/web3.js";
import { BN, BorshCoder, type Idl } from "@anchor-lang/core";
import { CITIES, cityById } from "../src/cities.ts";
import {
  COMPUTE_UNITS,
  DEVNET_GENESIS_HASH,
  MIN_LEAD_S,
  MUSDC_MINT,
  RESOLVER_PROGRAM_ID,
  SEED_AMOUNT,
  authorityPda,
  classifyExistingRule,
  configPda,
  createMarketAccounts,
  createMarketIx,
  decodeRule,
  dryRunCreator,
  encodeCreateMarketData,
  isTooSoon,
  marketAuthority,
  noMintPda,
  pmMarketPda,
  ruleMismatches,
  rulePda,
  slotKey,
  vaultPda,
  yesMintPda,
} from "../src/chain.ts";
import { FOCUS_CITY_IDS, focusCities } from "../src/focus.ts";
import { fxMarket, heatMarket, planDay, rainMarket } from "../src/templates.ts";

const idl = JSON.parse(readFileSync(new URL("../../idls/nearcast_resolver.json", import.meta.url), "utf8")) as Idl;
const coder = new BorshCoder(idl);
const nairobi = cityById("nairobi")!;
const creator = Keypair.generate().publicKey;
const toCamel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

// ---------- focus ----------

test("focus list: 10 unique ids, all in CITIES, ~29 markets a day", () => {
  assert.equal(FOCUS_CITY_IDS.length, 10);
  assert.equal(new Set(FOCUS_CITY_IDS).size, 10);
  for (const id of FOCUS_CITY_IDS) assert.ok(cityById(id), `${id} is in CITIES`);
  assert.equal(focusCities().length, 10);
  const f = { precipitationProbabilityMax: 50, temperatureMax: 25 };
  const forecasts = Object.fromEntries(CITIES.map((c) => [c.id, f]));
  const rates = Object.fromEntries(CITIES.map((c) => [c.currency, 2]));
  const plans = planDay(focusCities(), "2026-12-04", forecasts, rates);
  assert.equal(plans.length, 20 + 9, "rain + heat for 10 cities, FX for 9 non-USD currencies");
});

// ---------- addresses ----------

test("PDAs match the program's seeds and the live devnet spike market", () => {
  assert.equal(RESOLVER_PROGRAM_ID.toBase58(), (idl as { address: string }).address);
  assert.equal(authorityPda().toBase58(), "DY4x2ZX26Y1BP7aZ86wVfxw3fu3cGjKVkXvJHHM3Mymj");
  // spikes/pm-amm-quickstart/resolver-results.json + the Market account read back from devnet.
  const m = pmMarketPda(3273782795531005121n);
  assert.equal(m.toBase58(), "4UonzwBhxUCfwmED9kKrvt3XU2JvFrB9964xbt95wcfJ");
  assert.equal(yesMintPda(m).toBase58(), "DbPaPYu2mcUpS72Qb9oEktKJ984dXpTnkCtZgiUTgpWs");
  assert.equal(noMintPda(m).toBase58(), "AQyG9BQWFja4kQ3sfpM4PgL1YQ8psvRN9SLv1JdsANhi");
  assert.equal(vaultPda(m).toBase58(), "7MuVjGLMHvqwM9inqdV6jYx8BwNCnoPLwg6iF4SsTrqp");
  assert.equal(rulePda(m).toBase58(), "GXZAksfKwGCybMpKNVT8em3oTno8ZqwkzRyPr43kmBA8"); // exists on devnet, owned by the program
});

test("create_market accounts follow the IDL order, flags and fixed addresses", () => {
  const ix = idl.instructions.find((i) => i.name === "create_market")!;
  const p = rainMarket(nairobi, "2026-12-04", { precipitationProbabilityMax: 70, temperatureMax: 26 });
  const accts = createMarketAccounts(creator, p.marketId);
  assert.deepEqual(Object.keys(accts), ix.accounts.map((a) => toCamel(a.name)));
  const built = createMarketIx(creator, p);
  assert.ok(built.programId.equals(RESOLVER_PROGRAM_ID));
  ix.accounts.forEach((a, i) => {
    const acc = a as { name: string; writable?: boolean; signer?: boolean; address?: string };
    const k = built.keys[i];
    assert.equal(k.isWritable, !!acc.writable, `${acc.name} writable`);
    assert.equal(k.isSigner, !!acc.signer, `${acc.name} signer`);
    if (acc.address) assert.equal(k.pubkey.toBase58(), acc.address, `${acc.name} address`);
  });
  assert.ok(accts.collateralMint.equals(MUSDC_MINT));
  assert.ok(accts.pmMarket.equals(pmMarketPda(p.marketId)));
  assert.ok(accts.rule.equals(rulePda(accts.pmMarket)));
  // SR-01: the Config PDA sits right after the creator, read-only.
  assert.ok(built.keys[1].pubkey.equals(configPda()));
  assert.ok(configPda().equals(PublicKey.findProgramAddressSync([Buffer.from("config")], RESOLVER_PROGRAM_ID)[0]));
});

// ---------- args encoding ----------

test("args encoding matches the IDL's Borsh layout (threshold i64 ×1e6, fallback, feed hash bytes, seed)", () => {
  const rates = { NGN: 1381.2, GBP: 0.76512 };
  const cases = [
    rainMarket(nairobi, "2026-12-04", { precipitationProbabilityMax: 70, temperatureMax: 26 }),
    heatMarket(cityById("london")!, "2026-12-04", { precipitationProbabilityMax: 10, temperatureMax: -3.4 }), // negative threshold
    fxMarket(cityById("lagos")!, "2026-12-04", rates.NGN)!,
    fxMarket(cityById("london")!, "2026-12-04", rates.GBP)!,
    { ...rainMarket(cityById("sao-paulo")!, "2026-12-04", { precipitationProbabilityMax: 80, temperatureMax: 20 }), fallbackYes: true },
  ];
  for (const p of cases) {
    const data = encodeCreateMarketData(p);
    const dec = coder.instruction.decode(data);
    assert.ok(dec, "decodes");
    assert.equal(dec!.name, "create_market");
    const a = (dec!.data as { args: Record<string, unknown> }).args;
    assert.equal(a.city, p.city);
    assert.equal(a.lat_e2, p.latE2);
    assert.equal(a.lon_e2, p.lonE2);
    assert.deepEqual(Object.keys(a.metric as object), [Object.keys({ RainMm: 0, TempMaxC: 1, TempMinC: 2, FxPerUsd: 3 })[p.metricIndex]]);
    assert.equal(Object.keys(a.comparison as object)[0], p.comparison);
    assert.equal((a.threshold_e6 as BN).toString(), p.thresholdE6.toString());
    assert.equal(a.date, p.dateNum);
    assert.equal((a.end_ts as BN).toNumber(), p.endTs);
    assert.equal((a.settle_after as BN).toNumber(), p.settleAfter);
    assert.deepEqual(Buffer.from(a.feed_hash as number[]), p.feedHash);
    assert.equal(a.fallback_yes, p.fallbackYes);
    assert.equal(a.name, p.name);
    assert.equal(a.initial_price_bps, p.initialPriceBps);
    assert.equal((a.seed_amount as BN).toString(), SEED_AMOUNT.toString());
  }
  assert.equal(SEED_AMOUNT, 10_000_000n, "program minimum: 10 mUSDC");
  assert.equal(COMPUTE_UNITS, 1_400_000);
  assert.throws(() => encodeCreateMarketData({ ...cases[0], feedHash: Buffer.alloc(31) }));
});

// ---------- filters ----------

test("too-soon filter: end_ts must be more than chain now + 330 s", () => {
  const now = 1_800_000_000;
  assert.equal(MIN_LEAD_S, 330);
  assert.equal(isTooSoon({ endTs: now + 330 }, now), true);
  assert.equal(isTooSoon({ endTs: now + 331 }, now), false);
  assert.equal(isTooSoon({ endTs: now - 10 }, now), true);
  assert.equal(isTooSoon({ endTs: now + 86_400 }, now), false);
});

test("slot key ignores the threshold, so a re-run with a new forecast does not open a twin", () => {
  const a = heatMarket(nairobi, "2026-12-04", { precipitationProbabilityMax: 0, temperatureMax: 26 });
  const b = heatMarket(nairobi, "2026-12-04", { precipitationProbabilityMax: 0, temperatureMax: 28 });
  assert.notEqual(a.marketId, b.marketId);
  assert.equal(slotKey(a), slotKey(b));
  assert.notEqual(slotKey(a), slotKey(rainMarket(nairobi, "2026-12-04", { precipitationProbabilityMax: 0, temperatureMax: 26 })));
});

// ---------- reading back ----------

test("decodeRule reads a MarketRule encoded by the IDL coder; mismatches are reported", async () => {
  const p = fxMarket(cityById("london")!, "2026-12-04", 0.76512)!;
  const pm = pmMarketPda(p.marketId);
  const buf = await coder.accounts.encode("MarketRule", {
    pm_market: pm,
    market_id: new BN(p.marketId.toString()),
    creator,
    city: p.city,
    lat_e2: p.latE2,
    lon_e2: p.lonE2,
    metric: { FxPerUsd: {} },
    comparison: { AtLeast: {} },
    threshold_e6: new BN(p.thresholdE6.toString()),
    date: p.dateNum,
    end_ts: new BN(p.endTs),
    settle_after: new BN(p.settleAfter),
    feed_hash: [...p.feedHash],
    fallback_yes: false,
    status: { Open: {} },
    settled_value_e6: new BN(0),
    yes_won: false,
    bump: 254,
  });
  const r = decodeRule(buf);
  assert.ok(r.creator.equals(creator));
  assert.equal(r.thresholdE6, 765_100n);
  assert.deepEqual(ruleMismatches(p, r, pm), []);
  assert.deepEqual(ruleMismatches({ ...p, thresholdE6: 1n }, r, pm).length, 1);
  assert.throws(() => decodeRule(Buffer.alloc(200)), /not a MarketRule/);

  // SR-01: an existing rule is ours only if the keeper created it and it matches the plan.
  assert.deepEqual(classifyExistingRule(p, r, pm, creator), { kind: "ours" });
  const other = Keypair.generate().publicKey;
  const foreign = classifyExistingRule(p, r, pm, other);
  assert.equal(foreign.kind, "foreign");
  const hijack = classifyExistingRule({ ...p, settleAfter: p.settleAfter + 1, fallbackYes: true }, r, pm, creator);
  assert.equal(hijack.kind, "mismatch");
  assert.equal(hijack.kind === "mismatch" && hijack.problems.length, 2);
  // A rule already settled is still ours (status alone is not a mismatch).
  assert.deepEqual(classifyExistingRule(p, { ...r, status: 1 }, pm, creator), { kind: "ours" });
});

test("market authority is read from the first field of pm-AMM's Market", () => {
  const auth = authorityPda();
  const data = Buffer.concat([Buffer.alloc(8), auth.toBuffer(), Buffer.alloc(40)]);
  assert.ok(marketAuthority(data).equals(auth));
  assert.ok(!marketAuthority(data).equals(PublicKey.default));
});

test("devnet guard constants", () => {
  assert.equal(DEVNET_GENESIS_HASH, "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
  assert.equal(MUSDC_MINT.toBase58(), "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
  const src = readFileSync(new URL("../src/chain.ts", import.meta.url), "utf8") + readFileSync(new URL("../src/open.ts", import.meta.url), "utf8");
  assert.ok(!src.includes("EPjFWdd5" + "AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), "no mainnet USDC mint");
});

test("dry run creator is on-curve, so open.ts --dry-run can derive every create_market account", () => {
  const p = rainMarket(nairobi, "2026-12-04", { precipitationProbabilityMax: 70, temperatureMax: 26 });
  // The old stand-in (the authority PDA) is off-curve: deriving its mUSDC ATA throws TokenOwnerOffCurveError.
  assert.throws(() => createMarketAccounts(authorityPda(), p.marketId), /TokenOwnerOffCurve/);
  const c = dryRunCreator();
  assert.ok(PublicKey.isOnCurve(c.toBytes()));
  const a = createMarketAccounts(c, p.marketId);
  assert.ok(a.creator.equals(c));
  assert.doesNotThrow(() => createMarketIx(c, p));
});
