// Spike 2 (off-chain half): can Switchboard On-Demand devnet oracles sign an Open-Meteo archive value,
// and is the quote's feed id the hash of our pinned job? Writes quote-results.json.
//
//   node quote.cjs            (no wallet needed: fetching a quote ix is read-only)

const fs = require("node:fs");
const { Connection, PublicKey } = require("@solana/web3.js");
const sb = require("@switchboard-xyz/on-demand");
const { CrossbarClient, FeedHash } = require("@switchboard-xyz/common");

const RPC = "https://api.devnet.solana.com";
const CROSSBAR = "https://crossbar.switchboardlabs.xyz";

/** The exact job a Nearcast rain market pins at creation. Everything that decides the value is in it. */
function rainFeed({ lat, lon, date, tz }) {
  const url =
    `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}` +
    `&start_date=${date}&end_date=${date}&daily=precipitation_sum&timezone=${encodeURIComponent(tz)}&models=ecmwf_ifs`;
  return {
    name: "nearcast rain",
    minJobResponses: 1,
    minOracleSamples: 1,
    maxJobRangePct: 0,
    jobs: [{ tasks: [{ httpTask: { url } }, { jsonParseTask: { path: "$.daily.precipitation_sum[0]" } }] }],
  };
}

async function main() {
  const out = { at: new Date().toISOString() };
  const feed = rainFeed({ lat: "-1.29", lon: "36.82", date: "2026-11-28", tz: "Africa/Nairobi" });
  out.url = feed.jobs[0].tasks[0].httpTask.url;
  const feedId = FeedHash.computeOracleFeedId(feed).toString("hex");
  out.feedId = feedId;
  out.feedIdOtherDate = FeedHash.computeOracleFeedId(
    rainFeed({ lat: "-1.29", lon: "36.82", date: "2026-11-29", tz: "Africa/Nairobi" }),
  ).toString("hex");

  const crossbar = new CrossbarClient(CROSSBAR);
  try {
    out.simulate = await crossbar.simulateFeed(feed, true);
  } catch (e) {
    out.simulateError = String(e?.message || e);
  }

  const conn = new Connection(RPC, "confirmed");
  const queue = await sb.getDefaultDevnetQueue(RPC);
  out.queue = queue.pubkey.toBase58();
  out.devnetPid = sb.ON_DEMAND_DEVNET_PID.toBase58();

  for (const n of [1, 2, 3]) {
    try {
      const ix = await queue.fetchQuoteIx(crossbar, [feed], { numSignatures: n });
      const data = Buffer.from(ix.data);
      out[`quote${n}`] = {
        programId: ix.programId.toBase58(),
        dataLen: data.length,
        containsFeedId: data.includes(Buffer.from(feedId, "hex")),
        keys: ix.keys.map((k) => k.pubkey.toBase58()),
      };
      if (n === 1) fs.writeFileSync("quote-ix-1.json", JSON.stringify({ programId: ix.programId.toBase58(), keys: ix.keys, data: data.toString("base64") }));
    } catch (e) {
      out[`quote${n}Error`] = String(e?.message || e).slice(0, 400);
    }
  }
  out.slot = await conn.getSlot();
  fs.writeFileSync("quote-results.json", JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
