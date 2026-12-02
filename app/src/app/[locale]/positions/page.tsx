import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PositionsList, type PositionMarket } from "@/components/PositionsList";
import { SiteHeader } from "@/components/SiteHeader";
import { TestMoneyNote } from "@/components/SourceNotice";
import { CITIES } from "@/content/cities";
import { getMarkets } from "@/lib/chain";
import { pageMetadata } from "@/lib/seo";
import { describe, phase, yesChance } from "@/lib/markets";
import { marketWinner } from "@/lib/positionOutcome";

/** Market list re-read at most every 30 s; the wallet's balances are read in the browser. */
export const revalidate = 30;

export async function generateMetadata({ params }: PageProps<"/[locale]/positions">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "positions" });
  // Personal to whoever is looking (read in their browser), so keep it out of search results.
  return { ...pageMetadata({ locale, path: "/positions", title: t("metaTitle"), description: t("metaDescription") }), robots: { index: false, follow: true } };
}

export default async function PositionsPage({ params }: PageProps<"/[locale]/positions">) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "positions" });
  const tm = await getTranslations({ locale, namespace: "market" });
  const { markets, nowS } = await getMarkets();

  const list: PositionMarket[] = markets
    .filter((m) => !m.example && m.pm)
    .map((m) => {
      const d = describe(m.rule, CITIES, locale);
      const p = phase(m, nowS);
      const winner = marketWinner({ pmResolved: m.pm?.resolved, pmWinningSide: m.pm?.winningSide, ruleStatus: m.rule.status, ruleYesWon: m.rule.yesWon });
      return { pmMarket: m.rule.pmMarket, question: tm(d.questionKey, d.values), chance: yesChance(m, nowS), resolved: Boolean(winner) || p === "settled" || p === "fallback", winner };
    });

  return (
    <>
      <SiteHeader locale={locale} />
      <main id="main" className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-section font-bold">{t("pageTitle")}</h1>
        <p className="text-muted">{t("pageIntro")}</p>
        <PositionsList markets={list} />
        <TestMoneyNote locale={locale} />
      </main>
    </>
  );
}
