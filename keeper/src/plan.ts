// Dry run: plans the day's markets and prints them. Writes nothing on-chain (open.ts does that).
//
//   node src/plan.ts 2026-12-04            # all cities
//   node src/plan.ts 2026-12-04 --focus    # the 10 focus cities
//   node src/plan.ts 2026-12-04 nairobi    # one city

import { CITIES } from "./cities.ts";
import { loadDayPlans } from "./day.ts";
import { focusCities } from "./focus.ts";

const args = process.argv.slice(2);
const date = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
if (!date) {
  console.error("usage: node src/plan.ts YYYY-MM-DD [cityId | --focus]");
  process.exit(1);
}
const only = args.find((a) => a !== date && !a.startsWith("--"));
const base = args.includes("--focus") ? focusCities() : CITIES;
const cities = only ? base.filter((c) => c.id === only) : base;

const plans = await loadDayPlans(cities, date);

for (const p of plans) {
  console.log(
    [
      p.name.padEnd(52),
      `${(p.initialPriceBps / 100).toFixed(0)}%`.padStart(4),
      `id=${p.marketId}`,
      `feed=${p.feedHash.toString("hex").slice(0, 8)}…`,
      `ends=${new Date(p.endTs * 1000).toISOString().slice(0, 16)}Z`,
      `settle≥${new Date(p.settleAfter * 1000).toISOString().slice(0, 16)}Z`,
    ].join("  "),
  );
}
console.log(`\n${plans.length} markets for ${date} across ${cities.length} cities.`);
