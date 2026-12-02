// POST /api/burner/fund { wallet }: sends a new test wallet 0.01 devnet SOL for network fees (see lib/sponsor/fund.ts).
// The sponsor key (SPONSOR_SECRET_KEY) and the RPC URL stay on the server. Not cached.

import type { NextRequest } from "next/server";
import { clientIp, createRateLimiter } from "@/lib/agent/rateLimit";
import { createDailyCap, handleSponsorRequest, parseSponsorKey } from "@/lib/sponsor/fund";
import { PUBLIC_DEVNET_RPC } from "@/lib/trade/constants";

export const dynamic = "force-dynamic";

// 3 sponsored wallets per IP per hour and DAILY_PAYOUT_CAP payouts per UTC day, per server instance (SR-06).
// Per-instance memory only: Turnstile + a shared store (Upstash) is the real fix, once those keys exist.
const limiter = createRateLimiter({ capacity: 3, windowMs: 60 * 60_000 });
const funded = new Set<string>();
const dailyCap = createDailyCap();

export async function POST(request: NextRequest) {
  const secret = parseSponsorKey(process.env.SPONSOR_SECRET_KEY);
  const body = (await request.json().catch(() => ({}))) as { wallet?: unknown };
  const web3 = await import("@solana/web3.js");
  const conn = new web3.Connection(process.env.SOLANA_RPC_URL || PUBLIC_DEVNET_RPC, "confirmed");
  const sponsor = secret ? web3.Keypair.fromSecretKey(secret) : null;

  const result = await handleSponsorRequest({
    configured: sponsor !== null,
    wallet: body.wallet,
    ip: clientIp(request.headers),
    secFetchSite: request.headers.get("sec-fetch-site"),
    limiter,
    funded,
    dailyCap,
    deps: {
      genesisHash: () => conn.getGenesisHash(),
      balance: (address) => conn.getBalance(new web3.PublicKey(address)),
      sponsorAddress: () => sponsor!.publicKey.toBase58(),
      transfer: async (to, lamports) => {
        const tx = new web3.Transaction().add(
          web3.SystemProgram.transfer({ fromPubkey: sponsor!.publicKey, toPubkey: new web3.PublicKey(to), lamports }),
        );
        return web3.sendAndConfirmTransaction(conn, tx, [sponsor!], { commitment: "confirmed" });
      },
    },
  });
  return Response.json(result.body, { status: result.status, headers: result.headers });
}
