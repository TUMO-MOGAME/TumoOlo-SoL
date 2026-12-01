// Mirror of the program's `market_id` (programs/nearcast_resolver/src/state.rs). Must stay byte-identical.

import { createHash } from "node:crypto";

export const COMPARISON = { AtLeast: 0, Below: 1 } as const;
export type ComparisonName = keyof typeof COMPARISON;

const DOMAIN = "nearcast:market:v2";

export function marketId(city: string, metric: number, comparison: number, thresholdE2: bigint, date: number): bigint {
  const t = Buffer.alloc(8);
  t.writeBigInt64LE(thresholdE2);
  const d = Buffer.alloc(4);
  d.writeUInt32LE(date);
  const h = createHash("sha256")
    .update(DOMAIN)
    .update(Buffer.from(city, "utf8"))
    .update(Buffer.from([0, metric, comparison]))
    .update(t)
    .update(d)
    .digest();
  return h.readBigUInt64LE(0);
}
