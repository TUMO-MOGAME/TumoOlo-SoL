// Example markets, shown (and labelled as examples) only when devnet has no markets or can't be reached, so the UI
// always has something to show. They use the keeper's templates (rain ≥ 1 mm, heat ≥ forecast max, FX ≥ today's rate)
// for the day after tomorrow (UTC), so they are open whenever shown. They are never on-chain and have no Solscan link.

import { phiInv } from "@pm-amm/sdk/math";
import { CITIES, type City } from "../content/cities.ts";
import type { Metric, PmMarket, Rule } from "./decode.ts";
import type { Market } from "./markets.ts";
import { addDays, localDayStart } from "./time.ts";

export const EXAMPLE_PREFIX = "example-";

type Seed = { cityId: string; rainChance: number; heatC: number; heatChance: number; fx?: { rate: number; chance: number } };

const SEEDS: Seed[] = [
  { cityId: "lagos", rainChance: 0.69, heatC: 30, heatChance: 0.52, fx: { rate: 1450, chance: 0.47 } },
  { cityId: "nairobi", rainChance: 0.71, heatC: 26, heatChance: 0.55, fx: { rate: 129.2, chance: 0.5 } },
  { cityId: "accra", rainChance: 0.28, heatC: 31, heatChance: 0.49, fx: { rate: 11.2, chance: 0.58 } },
  { cityId: "johannesburg", rainChance: 0.62, heatC: 27, heatChance: 0.44, fx: { rate: 17.9, chance: 0.41 } },
  { cityId: "cairo", rainChance: 0.06, heatC: 24, heatChance: 0.6, fx: { rate: 48.5, chance: 0.53 } },
  { cityId: "mumbai", rainChance: 0.09, heatC: 33, heatChance: 0.5, fx: { rate: 88.5, chance: 0.62 } },
  { cityId: "manila", rainChance: 0.57, heatC: 31, heatChance: 0.47, fx: { rate: 58.3, chance: 0.45 } },
  { cityId: "sao-paulo", rainChance: 0.74, heatC: 28, heatChance: 0.39, fx: { rate: 5.4, chance: 0.51 } },
  { cityId: "london", rainChance: 0.66, heatC: 9, heatChance: 0.57, fx: { rate: 0.7712, chance: 0.48 } },
  { cityId: "new-york", rainChance: 0.31, heatC: 7, heatChance: 0.5 },
];

const L_ZERO = 10;

function pmFor(address: string, startTs: number, endTs: number, nowS: number, opened: number, chance: number): PmMarket {
  const lEff = L_ZERO * Math.sqrt(Math.max(endTs - nowS, 1));
  const x = 100;
  return {
    address,
    authority: "",
    startTs,
    endTs,
    lZero: L_ZERO,
    reserveYes: x,
    reserveNo: x + lEff * phiInv(chance),
    resolved: false,
    winningSide: 0,
    name: "",
    initialPriceBps: Math.round(opened * 10000),
  };
}

function exampleMarket(city: City, metric: Metric, thresholdE6: number, date: string, endTs: number, settleAfter: number, nowS: number, opened: number, chance: number): Market {
  const address = `${EXAMPLE_PREFIX}${city.id}-${metric.toLowerCase()}`;
  const rule: Rule = {
    address,
    pmMarket: address,
    marketId: "0",
    creator: "",
    city: city.name,
    latE2: Math.round(city.lat * 100),
    lonE2: Math.round(city.lon * 100),
    metric,
    comparison: "AtLeast",
    thresholdE6,
    date: Number(date.replaceAll("-", "")),
    endTs,
    settleAfter,
    feedHash: "",
    fallbackYes: false,
    status: "Open",
    settledValueE6: 0,
    yesWon: false,
  };
  return { rule, pm: pmFor(address, nowS - 6 * 3600, endTs, nowS, opened, chance), example: true };
}

/** Example markets for the day after tomorrow (UTC), in the 10 focus cities. */
export function exampleMarkets(nowS: number): Market[] {
  const today = new Date(nowS * 1000).toISOString().slice(0, 10);
  const date = addDays(today, 2);
  const out: Market[] = [];
  for (const s of SEEDS) {
    const city = CITIES.find((c) => c.id === s.cityId);
    if (!city) continue;
    const start = localDayStart(date, city.tz);
    const settle = localDayStart(addDays(date, 1), city.tz) + 8 * 3600;
    // Opening prices: the forecast chance for rain, 50% for heat and FX (keeper/src/templates.ts).
    out.push(exampleMarket(city, "RainMm", 1_000_000, date, start, settle, nowS, s.rainChance - 0.04, s.rainChance));
    out.push(exampleMarket(city, "TempMaxC", s.heatC * 1_000_000, date, start, settle, nowS, 0.5, s.heatChance));
    if (s.fx) {
      const fxStart = Date.parse(`${date}T00:00:00Z`) / 1000; // FX: 00:00 UTC on the day
      out.push(exampleMarket(city, "FxPerUsd", Math.round(s.fx.rate * 1_000_000), date, fxStart, fxStart + 30 * 3600, nowS, 0.5, s.fx.chance));
    }
  }
  return out;
}
