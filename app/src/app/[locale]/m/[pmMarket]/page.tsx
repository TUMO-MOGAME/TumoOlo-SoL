import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ChanceBar } from "@/components/ChanceBar";
import { Countdown } from "@/components/Countdown";
import { SiteHeader } from "@/components/SiteHeader";
import { SourceNotice, TestMoneyNote } from "@/components/SourceNotice";
import { TradePanel } from "@/components/TradePanel";
import { CITIES } from "@/content/cities";
import { Link } from "@/i18n/navigation";
import { isBase58Address } from "@/lib/base58";
import { getMarkets, solscanAccountUrl } from "@/lib/chain";
import { pageMetadata } from "@/lib/seo";
import { EXAMPLE_PREFIX } from "@/lib/fixtures";
import { cityForRule, describe, formatE6, formatMoment, phase, ruleTimeZone, sourceUrl, splitPercent, yesChance } from "@/lib/markets";

/** Re-render at most every 30 s (chain reads are cached for 30 s too). */
export const revalidate = 30;

const validId = (id: string) => isBase58Address(id) || /^example-[a-z0-9-]+$/.test(id);

async function findMarket(id: string) {
  if (!validId(id)) return null;
  const result = await getMarkets();
  const market = result.markets.find((m) => m.rule.pmMarket === id);
  return market ? { market, ...result } : null;
}

export async function generateMetadata({ params }: PageProps<"/[locale]/m/[pmMarket]">): Promise<Metadata> {
  const { locale, pmMarket } = await params;
  const found = await findMarket(pmMarket);
  if (!found) return {};
  const t = await getTranslations({ locale, namespace: "market" });
  const d = describe(found.market.rule, CITIES, locale);
  return pageMetadata({
    locale,
    path: `/m/${pmMarket}`,
    title: t(d.questionKey, d.values),
    description: t(d.ruleKey, d.values),
  });
}

export default async function MarketPage({ params }: PageProps<"/[locale]/m/[pmMarket]">) {
  const { locale, pmMarket } = await params;
  setRequestLocale(locale);
  const found = await findMarket(pmMarket);
  if (!found) notFound();
  const { market, nowS, source } = found;
  const { rule } = market;

  const t = await getTranslations({ locale, namespace: "market" });
  const tm = await getTranslations({ locale, namespace: "markets" });
  const tOutcome = await getTranslations({ locale, namespace: "outcome" });

  const d = describe(rule, CITIES, locale);
  const city = cityForRule(rule, CITIES);
  const chance = yesChance(market, nowS);
  const split = chance === null ? null : splitPercent(chance);
  const p = phase(market, nowS);
  const zone = ruleTimeZone(rule, CITIES);
  const zoneLabel = rule.metric === "FxPerUsd" || !city ? t("utc") : t("localTime", { city: city.name });
  const src = sourceUrl(rule, CITIES);
  const yesWord = tOutcome("yes").toUpperCase();
  const noWord = tOutcome("no").toUpperCase();
  const settledValue = t(d.valueKey, { value: formatE6(rule.settledValueE6, locale), currency: d.values.currency });
  const isExample = market.example || rule.pmMarket.startsWith(EXAMPLE_PREFIX);

  const statusText =
    p === "open"
      ? t("status.open")
      : p === "closed"
        ? t("status.closed")
        : p === "settled"
          ? t("status.settled", { value: settledValue, outcome: rule.yesWon ? yesWord : noWord })
          : t("status.fallback", { outcome: rule.yesWon ? yesWord : noWord });

  return (
    <>
      <SiteHeader locale={locale} />
      <main id="main" className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        <p>
          <Link href={city ? { pathname: "/", query: { city: city.id } } : "/"} className="inline-flex min-h-11 items-center text-label underline">
            <span aria-hidden="true" className="me-1 rtl:rotate-180">
              ←
            </span>
            {t("back")}
          </Link>
        </p>

        {isExample ? (
          <p role="note" className="rounded-card border border-current px-5 py-3 text-label">
            {t("example")}
          </p>
        ) : (
          <SourceNotice locale={locale} source={source} />
        )}

        <article className="flex flex-col gap-6 rounded-card bg-surface p-6 backdrop-blur sm:p-8">
          <p className="flex flex-wrap gap-2 text-label">
            <span className="rounded-pill bg-pill px-3 py-1">{t(`metric.${rule.metric}`)}</span>
            {isExample && <span className="rounded-pill border border-current px-3 py-1">{tm("exampleBadge")}</span>}
          </p>
          <h1 className="text-section font-bold leading-tight">{t(d.questionKey, d.values)}</h1>

          <section aria-labelledby="chance-heading" className="flex flex-col gap-3">
            <h2 id="chance-heading" className="text-label font-semibold text-muted">
              {t("chanceHeading")}
            </h2>
            {split ? (
              <>
                <p className="text-display font-bold leading-none tabular-nums" style={{ letterSpacing: "var(--tracking-display)" }}>
                  {split.yes}%
                </p>
                <ChanceBar yes={split.yes} no={split.no} yesLabel={t("yes", { percent: split.yes })} noLabel={t("no", { percent: split.no })} size="lg" />
              </>
            ) : (
              <p className="text-muted">{tm("noPrice")}</p>
            )}
          </section>

          <section aria-labelledby="status-heading" className="flex flex-col gap-1">
            <h2 id="status-heading" className="text-label font-semibold text-muted">
              {t("statusHeading")}
            </h2>
            <p className="font-semibold">{statusText}</p>
            {p === "open" && (
              <p className="text-label">
                <Countdown endTs={rule.endTs} nowS={nowS} />
              </p>
            )}
            <p className="text-label text-muted">
              {t("endsAt", { when: formatMoment(rule.endTs, zone, locale), zone: zoneLabel })}
            </p>
          </section>

        </article>

        {!isExample && market.pm && (
          <TradePanel
            pmMarket={rule.pmMarket}
            creator={market.pm.authority}
            initialPool={{
              reserveYes: market.pm.reserveYes,
              reserveNo: market.pm.reserveNo,
              lZero: market.pm.lZero,
              endTs: market.pm.endTs,
              resolved: market.pm.resolved,
              winningSide: market.pm.winningSide,
            }}
          />
        )}

        <article aria-label={t("ruleHeading")} className="flex flex-col gap-6 rounded-card bg-surface p-6 backdrop-blur sm:p-8">
          <section aria-labelledby="rule-heading" className="flex flex-col gap-1">
            <h2 id="rule-heading" className="text-label font-semibold text-muted">
              {t("ruleHeading")}
            </h2>
            <p className="text-section leading-snug">{t(d.ruleKey, d.values)}</p>
            <p>{t("fallback", { side: rule.fallbackYes ? yesWord : noWord })}</p>
          </section>

          <section aria-labelledby="source-heading" className="flex flex-col gap-2">
            <h2 id="source-heading" className="text-label font-semibold text-muted">
              {t("sourceHeading")}
            </h2>
            {src && (
              <p>
                <a href={src} target="_blank" rel="noopener noreferrer" className="break-all underline">
                  {t("sourceLink")} <span className="sr-only">{t("sourceNewTab")}</span>
                  <span aria-hidden="true">↗</span>
                </a>
              </p>
            )}
            <p>{t("settlesAuto", { when: `${formatMoment(rule.settleAfter, zone, locale)} (${zoneLabel})` })}</p>
            {rule.feedHash && <p className="break-all text-label text-muted">{t("feedId", { id: `${rule.feedHash.slice(0, 16)}…` })}</p>}
            <p className="text-label text-muted">{rule.metric === "FxPerUsd" ? t("fxCredit") : t("weatherCredit")}</p>
          </section>

          {!isExample && (
            <section aria-labelledby="details-heading" className="flex flex-col gap-1">
              <h2 id="details-heading" className="text-label font-semibold text-muted">
                {t("detailsHeading")}
              </h2>
              <p className="text-label">{t("addressLabel")}</p>
              <p className="text-label">
                <code className="break-all">{rule.pmMarket}</code>
              </p>
              <p>
                <a href={solscanAccountUrl(rule.pmMarket)} target="_blank" rel="noopener noreferrer" className="underline">
                  {t("solscan")} <span className="sr-only">{t("sourceNewTab")}</span>
                  <span aria-hidden="true">↗</span>
                </a>
              </p>
            </section>
          )}
        </article>

        <TestMoneyNote locale={locale} />
      </main>
    </>
  );
}
