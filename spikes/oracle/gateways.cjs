// Spike 2 diagnostics: find devnet oracle gateways from the queue on-chain (no Crossbar) and ping them.
const { Connection } = require("@solana/web3.js");
const sb = require("@switchboard-xyz/on-demand");
const { Gateway } = require("@switchboard-xyz/common");

(async () => {
  const RPC = "https://api.devnet.solana.com";
  const queue = await sb.getDefaultDevnetQueue(RPC);
  console.log("queue", queue.pubkey.toBase58(), "pid", sb.ON_DEMAND_DEVNET_PID.toBase58());
  const keys = await queue.fetchOracleKeys();
  console.log("oracles on queue:", keys.length);
  const seen = new Set();
  for (const k of keys.slice(0, 20)) {
    try {
      const o = new sb.Oracle(queue.program, k);
      const d = await o.loadData();
      const uri = Buffer.from(d.gatewayUri).toString("utf8").replace(/\0+$/, "");
      if (!uri || seen.has(uri)) continue;
      seen.add(uri);
      let ping;
      try { ping = JSON.stringify(await new Gateway(uri).ping()).slice(0, 120); } catch (e) { ping = "ERR " + String(e?.message || e).slice(0, 100); }
      console.log(k.toBase58().slice(0, 8), uri, "->", ping);
    } catch (e) {
      console.log(k.toBase58().slice(0, 8), "load error", String(e?.message || e).slice(0, 100));
    }
  }
})().catch((e) => { console.error(e); process.exit(1); });
