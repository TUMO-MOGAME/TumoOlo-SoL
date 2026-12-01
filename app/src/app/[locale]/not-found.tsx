import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

/**
 * Localised 404, rendered inside the locale layout (fonts, footer) whenever a page calls notFound(), including
 * unknown paths under a locale via the [...rest] catch-all next to this file. The response is a real 404 with
 * noindex. Note: because the root layout sits under the dynamic [locale] segment, Next 16 serves its minimal
 * error shell and paints this boundary on the client (checked with `next start`); that is fine for a 404.
 */
export default function NotFound() {
  const t = useTranslations("notFound");
  return (
    <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-16 sm:px-6">
      <p className="text-label text-muted">404</p>
      <h1 className="mt-2 text-display font-bold leading-none" style={{ letterSpacing: "var(--tracking-display)" }}>
        {t("title")}
      </h1>
      <p className="mt-6 max-w-xl text-muted">{t("body")}</p>
      <Link href="/" className="mt-8 inline-block rounded-pill bg-fg px-5 py-3 text-label text-bg">
        {t("home")}
      </Link>
    </main>
  );
}
