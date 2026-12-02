import type { Metadata } from "next";
import { routing, type Locale } from "@/i18n/routing";

/** Used when NEXT_PUBLIC_SITE_URL is unset or not an http(s) URL. */
export const DEFAULT_SITE_URL = "https://nearcast.vercel.app";

/** Paths (without locale) that are public and indexable. Add new top-level pages here. */
export const PUBLIC_PATHS = ["", "/privacy", "/stats"] as const;

/** Open Graph wants language_TERRITORY. */
const OG_LOCALE: Record<Locale, string> = {
  en: "en_US",
  es: "es_ES",
  fr: "fr_FR",
  pt: "pt_BR",
  ar: "ar_AR",
  hi: "hi_IN",
  zh: "zh_CN",
  sw: "sw_KE",
};

/** Site origin without a trailing slash, e.g. "https://nearcast.vercel.app". */
export function siteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const base = raw && /^https?:\/\/[^\s]+$/i.test(raw) ? raw : DEFAULT_SITE_URL;
  return base.replace(/\/+$/, "");
}

/** "/en", "/en/privacy". `path` is "" or starts with "/". */
export function localePath(locale: string, path = ""): string {
  return `/${locale}${path === "/" ? "" : path}`;
}

export function absoluteUrl(locale: string, path = ""): string {
  return `${siteUrl()}${localePath(locale, path)}`;
}

/** hreflang map for one page: every locale plus x-default (the default locale). */
export function languageAlternates(path = ""): Record<string, string> {
  const languages: Record<string, string> = {};
  for (const l of routing.locales) languages[l] = absoluteUrl(l, path);
  languages["x-default"] = absoluteUrl(routing.defaultLocale, path);
  return languages;
}

/** Site-wide defaults for the locale layout: base URL, Open Graph and Twitter card. No canonical (pages set their own). */
export function siteDefaults(locale: string, { title, description }: { title: string; description: string }): Metadata {
  return {
    metadataBase: new URL(siteUrl()),
    title,
    description,
    openGraph: {
      type: "website",
      siteName: "Nearcast",
      locale: OG_LOCALE[locale as Locale] ?? OG_LOCALE.en,
      title,
      description,
    },
    twitter: { card: "summary", title, description },
  };
}

/** Per-page metadata: canonical + hreflang alternates + Open Graph URL. Call from each page's generateMetadata. */
export function pageMetadata({
  locale,
  path = "",
  title,
  description,
}: {
  locale: string;
  path?: string;
  title: string;
  description: string;
}): Metadata {
  const url = absoluteUrl(locale, path);
  return {
    ...siteDefaults(locale, { title, description }),
    alternates: { canonical: url, languages: languageAlternates(path) },
    openGraph: {
      type: "website",
      siteName: "Nearcast",
      locale: OG_LOCALE[locale as Locale] ?? OG_LOCALE.en,
      url,
      title,
      description,
    },
  };
}
