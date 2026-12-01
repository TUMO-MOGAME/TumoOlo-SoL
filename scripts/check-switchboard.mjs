// Checks whether Switchboard's off-chain servers (Crossbar + a devnet oracle gateway) are reachable.
// No dependencies; Node 18+. Never connects to a raw IP and never disables TLS verification.
//
//   node scripts/check-switchboard.mjs
//
// Prints one line per check and an overall UP/DOWN. Exits 0 only if Crossbar returns a devnet gateway list.

import { lookup } from "node:dns/promises";

const HOSTS = [
  "crossbar.switchboard.xyz",
  "crossbar.switchboardlabs.xyz",
  // A devnet oracle gateway, as read on-chain from the devnet queue on 1 Dec (status.md).
  "141.95.35.110.xip.switchboard-oracles.xyz",
];
const GATEWAYS_URL = "https://crossbar.switchboardlabs.xyz/gateways?network=devnet";
const TIMEOUT_MS = 10_000;

const line = (ok, name, detail) => console.log(`${ok ? "OK  " : "FAIL"}  ${name}  ${detail}`);

for (const host of HOSTS) {
  try {
    const addrs = await lookup(host, { all: true });
    line(true, `dns ${host}`, addrs.map((a) => a.address).join(", "));
  } catch (e) {
    line(false, `dns ${host}`, e.code || e.message);
  }
}

let up = false;
try {
  const t0 = performance.now();
  const res = await fetch(GATEWAYS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const ms = Math.round(performance.now() - t0);
  const text = await res.text();
  let list = null;
  try {
    const body = JSON.parse(text);
    list = Array.isArray(body) ? body : Array.isArray(body?.gateways) ? body.gateways : null;
  } catch {}
  up = res.ok && Array.isArray(list) && list.length > 0;
  line(up, `GET ${GATEWAYS_URL}`, `HTTP ${res.status}, ${ms}ms, ${list ? `${list.length} gateways` : "no gateway list"}`);
} catch (e) {
  const cause = e.cause?.code || e.cause?.message || e.name;
  line(false, `GET ${GATEWAYS_URL}`, `${e.message}${cause ? ` (${cause})` : ""}`);
}

console.log(`Switchboard: ${up ? "UP" : "DOWN"} (${new Date().toISOString()})`);
process.exit(up ? 0 : 1);
