import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { use } from "react";
import { pageMetadata } from "@/lib/seo";

type Section = { heading: string; body?: string; items?: Record<string, string>; wallets?: string };

export async function generateMetadata({ params }: PageProps<"/[locale]/privacy">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "privacy" });
  return pageMetadata({ locale, path: "/privacy", title: t("metaTitle"), description: t("metaDescription") });
}

/** POPIA / ECTA privacy policy. A template until a legal adviser has reviewed it (see `privacy.template`). */
export default function PrivacyPage({ params }: PageProps<"/[locale]/privacy">) {
  const { locale } = use(params);
  setRequestLocale(locale);
  const t = useTranslations("privacy");
  const legal = useTranslations("legal");

  // The responsible party's details live once, in `legal`, and are shared with the footer.
  const args = {
    legalName: legal("legalName"),
    legalStatus: legal("legalStatus"),
    registration: legal("registration"),
    address: legal("address"),
    phone: legal("phone"),
    email: legal("email"),
    infoOfficerName: legal("infoOfficerName"),
    infoOfficerEmail: legal("infoOfficerEmail"),
  };

  // Section order and shape come from the content file; every string is still formatted through t().
  const sections = t.raw("sections") as Record<string, Section>;

  return (
    <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">
      <h1 className="text-display font-bold leading-none" style={{ letterSpacing: "var(--tracking-display)" }}>
        {t("title")}
      </h1>
      <p role="note" className="mt-6 rounded-card bg-surface p-6 font-semibold backdrop-blur">
        {t("template")}
      </p>
      <p className="mt-4 text-label text-muted">{t("lastUpdated")}</p>

      {Object.entries(sections).map(([id, s]) => (
        <section key={id} aria-labelledby={`privacy-${id}`} className="mt-10">
          <h2 id={`privacy-${id}`} className="text-section font-bold">
            {t(`sections.${id}.heading`)}
          </h2>
          {s.body !== undefined && <p className="mt-3 break-words">{t(`sections.${id}.body`, args)}</p>}
          {s.items && (
            <ul className="mt-3 list-disc space-y-2 ps-5">
              {Object.keys(s.items).map((k) => (
                <li key={k} className="break-words">
                  {t(`sections.${id}.items.${k}`, args)}
                </li>
              ))}
            </ul>
          )}
          {s.wallets !== undefined && <p className="mt-3">{t(`sections.${id}.wallets`)}</p>}
        </section>
      ))}
    </main>
  );
}
