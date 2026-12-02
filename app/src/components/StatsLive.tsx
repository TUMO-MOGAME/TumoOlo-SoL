"use client";

// The /stats numbers and latest-trades table. Fetches /api/stats after first paint (skeletons until then), so the
// page stays static and the RPC stays on the server. Copy comes from the `stats` namespace already in the provider.

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { Stats } from "@/lib/stats/aggregate";
import { statusLine, type ServedStats } from "@/lib/stats/snapshot";

type State = { status: "loading" } | { status: "error" } | { status: "ok"; served: ServedStats & { value: Stats } };

const tx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;

export function StatsLive({ cap }: { cap: number }) {
  const t = useTranslations("stats");
  const locale = useLocale();
  const [state, setState] = useState<State>({ status: "loading" });
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/stats");
      const served = (await res.json()) as ServedStats;
      setState(served.value ? { status: "ok", served: { ...served, value: served.value } } : { status: "error" });
    } catch {
      setState({ status: "error" });
    }
    setNow(Date.now());
  }, []);

  useEffect(() => {
    // Fetch after first paint; the initial state already renders skeletons.
    const first = setTimeout(load, 0);
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(tick);
    };
  }, [load]);

  const n = new Intl.NumberFormat(locale);
  const usdc = (micro: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(micro / 1e6);

  if (state.status === "error")
    return (
      <div role="status" className="flex flex-col items-start gap-3 rounded-card bg-surface p-6 backdrop-blur">
        <p>{t("unavailable")}</p>
        <button
          type="button"
          onClick={() => {
            setState({ status: "loading" });
            void load();
          }}
          className="rounded-pill bg-fg px-5 py-2 font-semibold text-bg"
        >
          {t("retry")}
        </button>
      </div>
    );

  const s = state.status === "ok" ? state.served.value : null;
  const tiles: { label: string; value?: string; note?: string }[] = s
    ? [
        { label: t("externalWallets"), value: n.format(s.wallets.external), note: t("externalWalletsNote", { total: n.format(s.wallets.total), team: n.format(s.wallets.team) }) },
        { label: t("trades"), value: n.format(s.trades.total), note: t("tradesNote", { external: n.format(s.trades.external) }) },
        { label: t("volume"), value: usdc(s.volume.totalMicro), note: t("volumeNote", { external: usdc(s.volume.externalMicro) }) },
        { label: t("fees"), value: s.fees.authorityMicro === null ? "–" : usdc(s.fees.authorityMicro), note: t("feesNote") },
        {
          label: t("markets"),
          value: n.format(s.markets.created),
          note: t("marketsNote", { open: n.format(s.markets.open), awaiting: n.format(s.markets.awaiting), cities: n.format(s.markets.cities), countries: n.format(s.markets.countries) }),
        },
        { label: t("settled"), value: n.format(s.markets.settled), note: t("settledNote") },
        { label: t("fallback"), value: n.format(s.markets.fallback), note: t("fallbackNote") },
      ]
    : [t("externalWallets"), t("trades"), t("volume"), t("fees"), t("markets"), t("settled"), t("fallback")].map((label) => ({ label }));

  const time = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const line = statusLine(state.status === "ok" ? state.served : null, now);
  const status =
    line.key === "loading"
      ? t("loading")
      : line.key === "snapshot"
        ? t("snapshot", { time: time.format(new Date(line.computedAt)) })
        : line.key === "stale"
          ? `${t("stale")} ${t("updated", { minutes: line.minutes })}`
          : t("updated", { minutes: line.minutes });

  return (
    <>
      <section aria-labelledby="numbers-heading" aria-busy={!s} className="flex flex-col gap-4">
        <h2 id="numbers-heading" className="sr-only">
          {t("title")}
        </h2>
        <p role="status" className="text-label text-muted">
          {status}
        </p>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {tiles.map((x, i) => (
            <div key={x.label} className={`flex flex-col gap-1 rounded-card bg-surface p-5 backdrop-blur ${i === 0 ? "col-span-2 md:col-span-1" : ""}`}>
              <dt className="text-label font-semibold text-muted">{x.label}</dt>
              <dd className="order-first min-h-10 wrap-break-word text-[32px] font-bold leading-none tracking-tight sm:text-[40px]">
                {x.value ?? <span aria-hidden="true" className="block h-10 w-20 animate-pulse rounded-pill bg-pill motion-reduce:animate-none" />}
              </dd>
              <dd className="min-h-[2.5em] text-label text-muted">{x.note ?? <span aria-hidden="true" className="block h-4 w-32 animate-pulse rounded-pill bg-pill motion-reduce:animate-none" />}</dd>
            </div>
          ))}
        </dl>
        {s && (
          <div className="flex max-w-3xl flex-col gap-2 text-label text-muted">
            <p>{t("seeding", { deposits: n.format(s.seeding.deposits), amount: usdc(s.seeding.usdcMicro), team: n.format(s.seeding.teamDeposits) })}</p>
            <p>{t("howCapped", { count: s.scan.cappedMarkets, cap })}</p>
          </div>
        )}
      </section>

      <section aria-labelledby="trades-heading" className="flex flex-col gap-3">
        <h2 id="trades-heading" className="text-section font-bold">
          {t("tradesTitle")}
        </h2>
        {!s ? (
          <div aria-hidden="true" className="flex flex-col gap-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-card bg-surface motion-reduce:animate-none" />
            ))}
          </div>
        ) : s.recent.length === 0 ? (
          <p className="rounded-card bg-surface p-6 backdrop-blur">{t("tradesEmpty")}</p>
        ) : (
          <div className="overflow-x-auto rounded-card bg-surface backdrop-blur">
            <table className="w-full text-start text-label">
              <caption className="sr-only">{t("tradesCaption")}</caption>
              <thead>
                <tr className="text-muted">
                  <th scope="col" className="p-3 text-start font-semibold">{t("colMarket")}</th>
                  <th scope="col" className="p-3 text-start font-semibold">{t("colSide")}</th>
                  <th scope="col" className="p-3 text-end font-semibold">{t("colAmount")}</th>
                  <th scope="col" className="p-3 text-start font-semibold">{t("colWallet")}</th>
                  <th scope="col" className="p-3 text-start font-semibold">{t("colTime")}</th>
                </tr>
              </thead>
              <tbody>
                {s.recent.map((r) => (
                  <tr key={r.sig} className="border-t border-pill align-top">
                    <td className="p-3">
                      <a className="underline underline-offset-2" href={tx(r.sig)} rel="noopener" aria-label={`${r.title}: ${t("viewTx")}`}>
                        {r.title}
                      </a>
                    </td>
                    <td className="whitespace-nowrap p-3">{t(`side.${r.direction}`)}</td>
                    <td className="whitespace-nowrap p-3 text-end tabular-nums">{usdc(r.usdcMicro)}</td>
                    <td className="whitespace-nowrap p-3 font-mono">
                      {r.trader}
                      {r.team && <span className="ms-2 rounded-pill bg-pill px-2 py-0.5 font-sans">{t("teamBadge")}</span>}
                    </td>
                    <td className="whitespace-nowrap p-3">{r.blockTime ? time.format(new Date(r.blockTime * 1000)) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
