import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { pageMetadata } from "@/lib/seo";
import { MarketCard } from "@/components/MarketCard";
import { MarketTabs } from "@/components/MarketTabs";
import { SiteHeader } from "@/components/SiteHeader";
import { SourceNotice, TestMoneyNote } from "@/components/SourceNotice";
import { CITIES } from "@/content/cities";
import { getMarkets } from "@/lib/chain";
import { filterTab, isTab, movingToday } from "@/lib/markets";

export async function generateMetadata({ params }: PageProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta" });
  return pageMetadata({ locale, path: "", title: t("title"), description: t("description") });
}

export default async function Home({ params, searchParams }: PageProps<"/[locale]">) {
  const { locale } = await params;
  setRequestLocale(locale);
  const sp = await searchParams;
  const city = CITIES.find((c) => c.id === sp.city);
  const tab = isTab(sp.tab) ? sp.tab : "nearMe";

  const t = await getTranslations({ locale });
  const { markets, source, nowS } = await getMarkets();
  const list = filterTab(markets, tab, nowS, city, CITIES);
  const moving = tab === "nearMe" ? movingToday(markets, nowS, city, CITIES, 8) : [];
  const [featured, ...rest] = list;
  const cycle = t("home.cities").split(",");

  return (
    <>
      <SiteHeader locale={locale} />
      <MarketTabs locale={locale} active={tab} cityId={city?.id} />

      <main id="main" className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-10 px-4 py-8 sm:px-6">
        <section className="flex flex-col gap-4">
          <h1 className="fade-in text-display font-bold leading-none" style={{ letterSpacing: "var(--tracking-display)" }}>
            {t("home.discover")}{" "}
            {city ? (
              <span>{city.name}</span>
            ) : (
              <>
                <span className="city-cycle" aria-hidden="true">
                  <span>
                    {cycle.map((c) => (
                      <span key={c}>{c}</span>
                    ))}
                  </span>
                </span>
                <span className="sr-only">{cycle[0]}</span>
              </>
            )}
          </h1>
          <p className="fade-in max-w-2xl text-muted">{t("home.lede")}</p>
          <SourceNotice locale={locale} source={source} />
        </section>

        {tab === "nearMe" ? (
          <section aria-labelledby="city-heading" className="flex flex-col gap-4">
            <h2 id="city-heading" className="text-section font-bold">
              {city ? t("markets.heading", { city: city.name }) : t("tabs.nearMe")}
            </h2>
            {!city ? (
              <p className="rounded-card bg-surface p-6 backdrop-blur">{t("markets.pickCity")}</p>
            ) : !featured ? (
              <p className="rounded-card bg-surface p-6 backdrop-blur">{t("markets.empty", { city: city.name })}</p>
            ) : (
              <div className="grid gap-4 md:grid-cols-3">
                <div className="md:col-span-2">
                  <h3 className="sr-only">{t("markets.featured", { city: city.name })}</h3>
                  <MarketCard market={featured} nowS={nowS} locale={locale} variant="featured" />
                </div>
                {rest.length > 0 && (
                  <div className="flex flex-col gap-3">
                    <h3 className="text-label font-semibold text-muted">{t("markets.cityList", { city: city.name })}</h3>
                    <ul className="flex flex-col gap-3">
                      {rest.map((m) => (
                        <li key={m.rule.address}>
                          <MarketCard market={m} nowS={nowS} locale={locale} variant="row" />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>
        ) : (
          <section aria-labelledby="tab-heading" className="flex flex-col gap-4">
            <h2 id="tab-heading" className="text-section font-bold">
              {t(`markets.tabHeading.${tab}`)} <span className="text-label font-normal text-muted">({t("markets.count", { count: list.length })})</span>
            </h2>
            {list.length === 0 ? (
              <p className="rounded-card bg-surface p-6 backdrop-blur">{t("markets.emptyTab")}</p>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((m) => (
                  <li key={m.rule.address} className="flex">
                    <MarketCard market={m} nowS={nowS} locale={locale} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {moving.length > 0 && (
          <section aria-labelledby="moving-heading" className="flex flex-col gap-4">
            <div>
              <h2 id="moving-heading" className="text-section font-bold">
                {t("markets.movingToday")}
              </h2>
              <p className="text-label text-muted">{t("markets.movingHint")}</p>
            </div>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {moving.map((m) => (
                <li key={m.rule.address} className="flex">
                  <MarketCard market={m} nowS={nowS} locale={locale} showMove />
                </li>
              ))}
            </ul>
          </section>
        )}

        <TestMoneyNote locale={locale} />
      </main>
    </>
  );
}
