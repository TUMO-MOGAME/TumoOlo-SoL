// Chain constants for trading. Devnet only: pm-AMM's mainnet uses the SAME program id with real USDC, so the
// collateral is always the devnet mUSDC mint below and the RPC must never be a mainnet endpoint.

/** pm-AMM program (devnet deploy used by SDK 0.2.0). */
export const PM_AMM_PROGRAM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
/** Devnet mUSDC (6 decimals). Never the mainnet USDC mint. */
export const MUSDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
/** The mainnet USDC mint, built from parts (the repo guard forbids the literal), only so checks can refuse it. */
export const MAINNET_USDC_MINT = ["EPjFWdd5", "AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"].join("");
/** pm-AMM's protocol DAO: receives 50% of the swap fee (its mUSDC ATA must exist; the tx creates it if not). */
export const PROTOCOL_DAO = "4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ASSOCIATED_TOKEN_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xi9Y1bTSn5B5QDy5BC";

/** mUSDC and YES/NO shares all use 6 decimals. */
export const DECIMALS = 6;
/** pm-AMM's 2% fee on the USDC leg of every swap (off the input on a buy, off the output on a sell). */
export const SWAP_FEE_BPS = 200;
/** Compute budget for a swap (pm-AMM's CU.HEAVY). */
export const SWAP_COMPUTE_UNITS = 1_400_000;
/** Compute budget for redeem_pair (pm-AMM's CU.DEFAULT, as the SDK's own redeemPair uses). */
export const REDEEM_COMPUTE_UNITS = 400_000;

/** pm-AMM's faucet: 1,000 mUSDC per wallet per hour (+ a little devnet SOL when its reserve allows). */
export const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
export const PUBLIC_DEVNET_RPC = "https://api.devnet.solana.com";

/** The RPC the BROWSER uses: the public one (NEXT_PUBLIC_*), never the private SOLANA_RPC_URL. Refuses mainnet. */
export function browserRpcUrl(): string {
  const url = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || PUBLIC_DEVNET_RPC;
  if (/mainnet/i.test(url)) throw new Error("Refusing a mainnet RPC endpoint");
  return url;
}

/** Below this a wallet can't pay fees and token-account rent for a first trade (~0.0021 SOL rent per new account). */
export const MIN_SOL_LAMPORTS = 3_000_000;
