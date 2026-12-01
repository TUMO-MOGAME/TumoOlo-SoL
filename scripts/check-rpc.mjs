// Checks that $RPC_URL (or app/.env.local's SOLANA_RPC_URL passed in as RPC_URL) is a working DEVNET endpoint.
// Never prints the URL (it contains the API key). Exits 1 unless the genesis hash is devnet's.
//
//   RPC_URL=... node scripts/check-rpc.mjs
//   (WSL, after `source ~/.profile`):  node /mnt/c/Users/tumom/Hackathons/nearcast/scripts/check-rpc.mjs

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

const url = process.env.RPC_URL || process.env.SOLANA_RPC_URL;
if (!url) {
  console.error("RPC_URL is not set");
  process.exit(1);
}

const call = async (method) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.code} ${body.error.message}`);
  return body.result;
};

try {
  const t0 = performance.now();
  const genesis = await call("getGenesisHash");
  const ms = Math.round(performance.now() - t0);
  const cluster = genesis === DEVNET ? "devnet" : genesis === MAINNET ? "MAINNET" : "unknown";
  const slot = await call("getSlot");
  console.log(`cluster=${cluster} slot=${slot} latency=${ms}ms https=${url.startsWith("https://")}`);
  if (cluster !== "devnet") {
    console.error("REFUSING: this RPC is not devnet. Nearcast is devnet-only (pm-AMM mainnet holds real USDC).");
    process.exit(1);
  }
} catch (e) {
  console.error("RPC check failed:", e.message);
  process.exit(1);
}
