import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { use } from "react";

export default function Home({ params }: PageProps<"/[locale]">) {
  const { locale } = use(params);
  setRequestLocale(locale);
  const t = useTranslations();
  const cities = t("home.cities").split(",");
  const tabs = ["nearMe", "live", "closingSoon", "new", "weather", "currency"] as const;

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded-pill focus:bg-surface-strong focus:px-4 focus:py-2">
        {t("nav.skip")}
      </a>

      <header className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-3 px-4 pt-4 sm:px-6">
        <span className="text-section font-bold tracking-tight">{t("nav.brand")}</span>
        <label className="order-last w-full sm:order-none sm:w-auto sm:flex-1">
          <span className="sr-only">{t("nav.search")}</span>
          <input
            type="search"
            placeholder={t("nav.search")}
            className="w-full rounded-pill bg-surface px-5 py-3 text-label backdrop-blur placeholder:text-muted"
          />
        </label>
        <button type="button" className="rounded-pill bg-pill px-4 py-3 text-label backdrop-blur">
          {t("nav.nearMe")}
        </button>
        <button type="button" className="rounded-pill bg-fg px-5 py-3 text-label text-bg ms-auto sm:ms-0">
          {t("nav.wallet")}
        </button>
      </header>

      <nav aria-label="Market filters" className="mx-auto w-full max-w-6xl overflow-x-auto px-4 pt-3 sm:px-6">
        <ul className="flex gap-2 text-label">
          {tabs.map((tab) => (
            <li key={tab}>
              <span className="inline-block whitespace-nowrap rounded-pill bg-pill px-4 py-2">{t(`tabs.${tab}`)}</span>
            </li>
          ))}
        </ul>
      </nav>

      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">
        <h1 className="fade-in text-display font-bold leading-none" style={{ letterSpacing: "var(--tracking-display)" }}>
          {t("home.discover")}{" "}
          <span className="city-cycle" aria-hidden="true">
            <span>
              {cities.map((c) => (
                <span key={c}>{c}</span>
              ))}
            </span>
          </span>
          <span className="sr-only">{cities[0]}</span>
        </h1>
        <p className="fade-in mt-6 max-w-2xl text-muted">{t("home.lede")}</p>

        <section className="mt-10 grid gap-4 md:grid-cols-3">
          <div className="rounded-card bg-surface p-6 backdrop-blur md:col-span-2">
            <p className="text-muted">{t("home.comingSoon")}</p>
            <div className="mt-6 flex gap-3">
              <span className="rounded-pill bg-yes px-5 py-3 font-semibold text-black">{t("outcome.yes")}</span>
              <span className="rounded-pill bg-no px-5 py-3 font-semibold text-black">{t("outcome.no")}</span>
            </div>
          </div>
          <div className="rounded-card bg-surface p-6 backdrop-blur" />
        </section>

        <p role="note" className="mt-8 text-label text-muted">{t("notice.testMoney")}</p>
      </main>

      <footer className="mx-auto w-full max-w-6xl px-4 pb-8 text-label text-muted sm:px-6">
        <p>{t("footer.builtOn")}</p>
      </footer>
    </>
  );
}
