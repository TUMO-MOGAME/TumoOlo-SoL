// Fetches the live inputs (forecasts, rates) and plans one day's markets. Network I/O only; the planning is pure (templates.ts).

import type { City } from "./cities.ts";
import { fetchForecast, fetchRates } from "./sources.ts";
import { planDay, type MarketPlan, type WeatherForecast } from "./templates.ts";

export async function loadDayPlans(cities: readonly City[], date: string, log = console.error): Promise<MarketPlan[]> {
  const rates = await fetchRates(cities.map((c) => c.currency));
  const forecasts: Record<string, WeatherForecast> = {};
  for (const city of cities) {
    try {
      forecasts[city.id] = await fetchForecast(city, date);
    } catch (e) {
      log(`skip weather ${city.id}: ${(e as Error).message}`);
    }
  }
  return planDay(cities, date, forecasts, rates);
}
