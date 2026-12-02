// Wallets that belong to the Nearcast team. /stats counts their trades and liquidity separately, so "external
// wallets" means people who are not us. Add every new team or test wallet here before it trades.
// tests/stats.test.mjs checks that every e2e burner in keeper/out/e2e-trade-*.json is listed.

export type TeamWallet = { address: string; role: "dev" | "e2e" | "sponsor" | "attester" };

export const TEAM_WALLETS: readonly TeamWallet[] = [
  // Dev wallet: the keeper uses it to create and seed every market.
  { address: "CzQ8h5kPEg7zQAxsd4p18oFh534x5Zx4RZ2JtFzeTSZm", role: "dev" },
  // End-to-end test burner (keeper/out/e2e-trade-2026-12-02.json).
  { address: "4TuFTsq7Pc9TVxHZRZTdxXtGvEhrEMUEX1F7LGN4jpMv", role: "e2e" },
  // Demo-video recorder's test wallet (video/record.mjs, 2 Dec): bought YES on Nairobi rain, sig wQCSdZnN….
  { address: "3WeXz3rDye35pedUCTKhw4McyLodq48i1VVWVLG5nQv7", role: "e2e" },
  // Demo-video re-record test wallet (2 Dec 13:16 UTC): bought YES on Nairobi rain Sat 5 Dec, sig 4HjmWkww….
  { address: "FxEDfeNLxg6dbpNwGKzarQMnWmYN5qtZYz4fVZcY4iwL", role: "e2e" },
  // Wallet funded in the sponsor route's live test (2 Dec); never traded.
  { address: "G2YxMCta819yhf39b96RBWkUvBcXuU9gk9Jc6yFQJ44J", role: "e2e" },
  // Fee sponsor for new test wallets (sends SOL, does not trade).
  { address: "ArZQsEiHduwgofbNrBxif1S9dhTWbsggNE8UGVikGHTS", role: "sponsor" },
  // Settlement attester (signs readings, holds no funds).
  { address: "yGeh1t5cybNSSSSZsrX61xRXZW2GDSi2SUJaJL2WjxM", role: "attester" },
];

export const TEAM_ADDRESSES: ReadonlySet<string> = new Set(TEAM_WALLETS.map((w) => w.address));
