// A market as a card: the featured one (big), a grid card, or a compact list row. Server component.

import { getTranslations } from "next-intl/server";
import { CITIES } from "@/content/cities";
import { Link } from "@/i18n/navigation";
import { cityForRule, describe, formatMoment, moveSinceOpen, ruleTimeZone, splitPercent, yesChance, type Market } from "@/lib/markets";
import { ChanceBar } from "./ChanceBar";

type Variant = "featured" | "card" | "row";

export async function MarketCard({ market, nowS, locale, variant = "card", showMove = false }: { market: Market; nowS: number; locale: string; variant?: Variant; showMove?: boolean }) {
  const t = await getTranslations({ locale, namespace: "market" });
  const tm = await getTranslations({ locale, namespace: "markets" });
  const d = describe(market.rule, CITIES, locale);
  const question = t(d.questionKey, d.values);
  const chance = yesChance(market, nowS);
  const split = chance === null ? null : splitPercent(chance);
  const zone = ruleTimeZone(market.rule, CITIES);
  const home = cityForRule(market.rule, CITIES);
  const zoneLabel = market.rule.metric === "FxPerUsd" || !home ? t("utc") : t("localTime", { city: home.name });
  const ends = t("endsAt", { when: formatMoment(market.rule.endTs, zone, locale), zone: zoneLabel });
  const href = `/m/${market.rule.pmMarket}`;
  const move = showMove ? moveSinceOpen(market, nowS) : null;
  const moveText = move === null ? null : move > 0 ? tm("movedUp", { points: move }) : move < 0 ? tm("movedDown", { points: -move }) : tm("movedFlat");

  const badges = (
    <p className="flex flex-wrap gap-2 text-label">
      <span className="rounded-pill bg-pill px-3 py-1">{t(`metric.${market.rule.metric}`)}</span>
      {market.example && <span className="rounded-pill border border-current px-3 py-1">{tm("exampleBadge")}</span>}
    </p>
  );

  if (variant === "row") {
    return (
      <Link href={href} className="flex items-center justify-between gap-4 rounded-card bg-surface p-4 backdrop-blur hover:bg-surface-strong">
        <span className="min-w-0">
          <span className="block font-semibold">{question}</span>
          <span className="mt-1 block text-label text-muted">{ends}</span>
        </span>
        <span className="shrink-0 text-end">
          {split ? (
            <>
              <span className="block text-section font-bold tabular-nums">{split.yes}%</span>
              <span className="block text-label text-muted">{tm("yesShort")}</span>
            </>
          ) : (
            <span className="text-label text-muted">{tm("noPrice")}</span>
          )}
        </span>
      </Link>
    );
  }

  const big = variant === "featured";
  return (
    <article className={`flex w-full flex-col gap-4 rounded-card bg-surface backdrop-blur ${big ? "p-6 sm:p-8" : "p-5"}`}>
      {badges}
      <h3 className={big ? "text-section font-bold leading-tight" : "font-semibold leading-snug"}>
        <Link href={href} className="hover:underline">
          {question}
        </Link>
      </h3>
      {split ? (
        <>
          <p className="flex items-baseline gap-2">
            <span className={`font-bold tabular-nums ${big ? "text-display leading-none" : "text-section"}`}>{split.yes}%</span>
            <span className="text-label text-muted">{tm("chanceOfYes")}</span>
          </p>
          <ChanceBar yes={split.yes} no={split.no} yesLabel={t("yes", { percent: split.yes })} noLabel={t("no", { percent: split.no })} size={big ? "lg" : "md"} />
        </>
      ) : (
        <p className="text-muted">{tm("noPrice")}</p>
      )}
      {big && <p className="text-muted">{t(d.ruleKey, d.values)}</p>}
      <p className="mt-auto text-label text-muted">
        {ends}
        {moveText && <span className="block">{moveText}</span>}
      </p>
      {big && (
        <p>
          <Link href={href} className="inline-block min-h-12 rounded-pill bg-fg px-5 py-3 text-label font-semibold text-bg">
            {tm("view")}
          </Link>
        </p>
      )}
    </article>
  );
}
