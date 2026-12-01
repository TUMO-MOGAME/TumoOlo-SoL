import { notFound } from "next/navigation";

// Unknown paths under a locale (e.g. /fr/nope) land here so the localised not-found.tsx renders (next-intl pattern).
// More specific routes (/[locale]/privacy, market pages) always win over this catch-all.
export default function CatchAll() {
  notFound();
}
