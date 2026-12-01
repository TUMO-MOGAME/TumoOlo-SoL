// Live inputs for the templates: Open-Meteo forecast (free, no key) and Frankfurter v2 rates (free, no key).

import type { City } from "./cities.ts";
import type { WeatherForecast } from "./templates.ts";

export async function fetchForecast(city: City, date: string): Promise<WeatherForecast> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${city.lat.toFixed(2)}&longitude=${city.lon.toFixed(2)}` +
    `&daily=precipitation_probability_max,temperature_2m_max&timezone=${encodeURIComponent(city.tz)}` +
    `&start_date=${date}&end_date=${date}&models=ecmwf_ifs`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo ${res.status} for ${city.id}`);
  const j = (await res.json()) as { daily: { precipitation_probability_max: (number | null)[]; temperature_2m_max: (number | null)[] } };
  const p = j.daily.precipitation_probability_max[0];
  const t = j.daily.temperature_2m_max[0];
  if (p == null || t == null) throw new Error(`Open-Meteo has no forecast for ${city.id} on ${date}`);
  return { precipitationProbabilityMax: p, temperatureMax: t };
}

/** Latest USD rates for many currencies in one call. */
export async function fetchRates(currencies: string[]): Promise<Record<string, number>> {
  const list = [...new Set(currencies)].filter((c) => c !== "USD").join(",");
  const res = await fetch(`https://api.frankfurter.dev/v2/rates?base=USD&quotes=${list}`);
  if (!res.ok) throw new Error(`Frankfurter ${res.status}`);
  const rows = (await res.json()) as { quote: string; rate: number }[];
  return Object.fromEntries(rows.map((r) => [r.quote, r.rate]));
}
