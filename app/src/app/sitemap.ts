import type { MetadataRoute } from "next";
import { routing } from "@/i18n/routing";
import { absoluteUrl, languageAlternates, PUBLIC_PATHS } from "@/lib/seo";

/** Every public page in every locale, each with its hreflang alternates. Market pages are added when they exist. */
export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PATHS.flatMap((path) =>
    routing.locales.map((locale) => ({
      url: absoluteUrl(locale, path),
      changeFrequency: path === "" ? ("daily" as const) : ("yearly" as const),
      priority: path === "" ? 1 : 0.3,
      alternates: { languages: languageAlternates(path) },
    })),
  );
}
