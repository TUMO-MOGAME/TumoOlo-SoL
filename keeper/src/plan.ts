// Dry run: plans the day's markets for every city and prints them. Writes nothing on-chain (yet).
//
//   node src/plan.ts 2026-12-04            # all cities
//   node src/plan.ts 2026-12-04 nairobi    # one city

import { CITIES } from "./cities.ts";
import { fetchForecast, fetchRates } from "./sources.ts";
import { planDay, type WeatherForecast } from "./templates.ts";

const date = process.argv[2];
if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) {
  console.error("usage: node src/plan.ts YYYY-MM-DD [cityId]");
  process.exit(1);
}
const only = process.argv[3];
const cities = only ? CITIES.filter((c) => c.id === only) : CITIES;

const rates = await fetchRates(cities.map((c) => c.currency));
const forecasts: Record<string, WeatherForecast> = {};
for (const city of cities) {
  try {
    forecasts[city.id] = await fetchForecast(city, date);
  } catch (e) {
    console.error(`skip weather ${city.id}: ${(e as Error).message}`);
  }
}
const plans = planDay(cities, date, forecasts, rates);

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
