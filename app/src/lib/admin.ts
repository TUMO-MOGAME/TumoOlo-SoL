// Who may create Nearcast markets. The program only accepts create_market from its Config admin (security review
// SR-01), and the app lists only rules that admin created, as a second guard. Devnet Config admin = the dev/keeper
// wallet (Config 4vn7dMU9…, read on-chain 2 Dec 2026). Change this constant if the program is redeployed with a new admin.

/** The program's Config admin on devnet: the only creator whose markets the app shows. */
export const NEARCAST_ADMIN = "CzQ8h5kPEg7zQAxsd4p18oFh534x5Zx4RZ2JtFzeTSZm";

/** Keeps only rules created by the Config admin; anything else (e.g. made before create was admin-only) is hidden. */
export function onlyAdminRules<T extends { creator: string }>(rules: T[], admin: string = NEARCAST_ADMIN): T[] {
  return rules.filter((r) => r.creator === admin);
}
