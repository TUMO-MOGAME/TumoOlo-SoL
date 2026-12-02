// Tiny JSON-RPC reads for the wallet pill, so the header never has to load @solana/web3.js just to show a balance.
// Browser only; uses the PUBLIC devnet RPC (browserRpcUrl), never the server's private one.

import { browserRpcUrl, MUSDC_MINT } from "../trade/constants.ts";

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(browserRpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC ${method}: HTTP ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: { message?: string; code?: number } };
  if (body.error) throw new Error(`RPC ${method}: ${body.error.message ?? "error"}`);
  return body.result as T;
}

type TokenAccounts = { value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] };

/** SOL (lamports) and mUSDC (raw) for an address. */
export async function fetchWalletBalances(address: string): Promise<{ sol: bigint; usdc: bigint }> {
  const [sol, tokens] = await Promise.all([
    rpc<{ value: number }>("getBalance", [address, { commitment: "confirmed" }]),
    rpc<TokenAccounts>("getTokenAccountsByOwner", [address, { mint: MUSDC_MINT }, { encoding: "jsonParsed", commitment: "confirmed" }]),
  ]);
  let usdc = BigInt(0);
  for (const t of tokens.value) usdc += BigInt(t.account.data.parsed.info.tokenAmount.amount);
  return { sol: BigInt(sol.value), usdc };
}

/** Every SPL token balance an address holds, as mint → raw amount (for the positions list). */
export async function fetchTokenBalances(address: string): Promise<Map<string, bigint>> {
  const res = await rpc<{ value: { account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string } } } } } }[] }>(
    "getTokenAccountsByOwner",
    [address, { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }, { encoding: "jsonParsed", commitment: "confirmed" }],
  );
  const out = new Map<string, bigint>();
  for (const t of res.value) {
    const { mint, tokenAmount } = t.account.data.parsed.info;
    out.set(mint, (out.get(mint) ?? BigInt(0)) + BigInt(tokenAmount.amount));
  }
  return out;
}

/** Devnet airdrop attempt. Public devnet answers 410 ("faucet closed") as of Dec 2026, so this usually fails. */
export async function tryAirdrop(address: string, lamports: number): Promise<string | null> {
  try {
    return await rpc<string>("requestAirdrop", [address, lamports]);
  } catch {
    return null;
  }
}

/** Raw account bytes (base64-decoded) or null. */
export async function fetchAccountData(address: string): Promise<Uint8Array | null> {
  const res = await rpc<{ value: { data: [string, string] } | null }>("getAccountInfo", [address, { encoding: "base64", commitment: "confirmed" }]);
  if (!res.value) return null;
  const bin = atob(res.value.data[0]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
