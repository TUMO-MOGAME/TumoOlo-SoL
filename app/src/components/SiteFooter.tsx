import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

/**
 * Site-wide footer: the ECTA s43 details (name, legal status, registration, address, phone, email),
 * the test-money notice, data attribution, the privacy link and, outside English, the machine-translation notice. All copy comes from `legal` in the content files.
 */
export function SiteFooter() {
  const t = useTranslations("legal");
  const ts = useTranslations("stats");
  const tAgent = useTranslations("agent");
  const tMeta = useTranslations("meta");
  const locale = useLocale();
  const phone = t("phone");
  const email = t("email");
  const isPlaceholder = (v: string) => v.startsWith("[");

  const rows: { label: string; value: ReactNode }[] = [
    { label: t("nameLabel"), value: t("legalName") },
    { label: t("statusLabel"), value: t("legalStatus") },
    { label: t("registrationLabel"), value: t("registration") },
    { label: t("addressLabel"), value: t("address") },
    {
      label: t("phoneLabel"),
      value: isPlaceholder(phone) ? phone : <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>,
    },
    { label: t("emailLabel"), value: isPlaceholder(email) ? email : <a href={`mailto:${email}`}>{email}</a> },
  ];

  return (
    <footer className="mx-auto mt-auto w-full max-w-6xl px-4 pb-(--voice-reserve) pt-10 text-label text-muted sm:px-6">
      <div className="rounded-card bg-surface p-6 backdrop-blur">
        <p className="font-semibold text-fg">{t("testMoney")}</p>
        {/* On phones the voice button is a round icon, so its note is shown here instead. */}
        <p className="mt-2 sm:hidden">{tAgent("noteFooter")}</p>
        <p className="mt-2">
          {t("pmAmm")} {t("openMeteoBefore")}{" "}
          <a className="underline underline-offset-2" href="https://open-meteo.com/">
            {t("openMeteo")}
          </a>{" "}
          (
          <a className="underline underline-offset-2" href="https://creativecommons.org/licenses/by/4.0/" rel="license">
            {t("openMeteoLicence")}
          </a>
          ).
        </p>

        <h2 className="mt-6 font-semibold text-fg">{t("footerHeading")}</h2>
        <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
          {rows.map((r) => (
            <div key={r.label} className="contents">
              <dt className="font-medium">{r.label}</dt>
              <dd className="mb-2 break-words sm:mb-0 [&_a]:underline [&_a]:underline-offset-2">{r.value}</dd>
            </div>
          ))}
        </dl>

        <p className="mt-6 flex flex-wrap gap-x-6">
          <Link className="inline-block py-2 underline underline-offset-2" href="/stats">
            {ts("footerLink")}
          </Link>
          <Link className="inline-block py-2 underline underline-offset-2" href="/privacy">
            {t("privacy")}
          </Link>
        </p>
        {locale !== "en" && <p className="mt-2">{tMeta("machineTranslated")}</p>}
      </div>
    </footer>
  );
}
