# Nearcast (Solana Perps & Prediction Markets hackathon)

At the start of every session, read `status.md` first, then the parts of `plan.md` you need.
At the end of every session (or after any milestone), update `status.md`: Done, Next up, Decisions log, Blockers.

- Our submit target is Sun 6 Dec 2026. The hackathon closes Tue 8 Dec at 4:00pm ET. Keep `submission.md` current as we build.
- Devnet only. Use the mUSDC mint `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`. Never use the mainnet USDC mint,
  because pm-AMM's mainnet uses the same program ID with real money.
- The Solana toolchain (Rust, Agave CLI, Anchor 1.0, Surfpool) runs inside WSL2 Ubuntu; the Next.js app can run on Windows.
- No personal data on-chain. The user's location stays in the browser.
- The ElevenLabs agent explains and prepares trades. Only the user's wallet signs, and only the program settles.
- All UI copy lives in `app/src/content`; use design tokens; write a test for every on-chain check.
- Never read `.env*` files or print keys.
