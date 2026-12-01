import { defineRouting } from "next-intl/routing";

/** UI languages (plan §7). Only `en` is written so far; the rest fall back to English until drafted and reviewed. */
export const locales = ["en", "es", "fr", "pt", "ar", "hi", "zh", "sw"] as const;
export type Locale = (typeof locales)[number];

/** Right-to-left locales get `<html dir="rtl">`. */
export const rtlLocales: readonly Locale[] = ["ar"];

export const routing = defineRouting({
  locales,
  defaultLocale: "en",
  // Launch standard: no cookies at all. The locale lives in the URL; first visits use Accept-Language.
  localeCookie: false,
});
