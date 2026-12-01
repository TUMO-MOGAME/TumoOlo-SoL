// The 10 focus cities that get daily markets (Tumo, 1 Dec): ~29 markets a day (rain + heat each, FX per non-USD currency).
// The full 40-city list stays in cities.ts for the app and later expansion.

import { CITIES, type City } from "./cities.ts";

export const FOCUS_CITY_IDS = [
  "lagos",
  "nairobi",
  "accra",
  "johannesburg",
  "cairo",
  "mumbai",
  "manila",
  "sao-paulo",
  "london",
  "new-york",
] as const;

/** Focus cities in CITIES order (CITIES order decides which city labels a shared-currency FX market). */
export const focusCities = (): City[] => CITIES.filter((c) => (FOCUS_CITY_IDS as readonly string[]).includes(c.id));
