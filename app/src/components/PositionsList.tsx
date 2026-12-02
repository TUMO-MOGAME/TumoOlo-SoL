"use client";

// Every market the connected wallet holds YES or NO shares in, read live from devnet in the browser
// (one getTokenAccountsByOwner call, matched against each market's YES/NO mints). Resolved markets say whether this
// wallet won (and how much it can claim), lost, or already claimed (lib/positionOutcome.ts).

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { positionOutcome, type PositionOutcome, type Winner } from "@/lib/positionOutcome";
import { formatRaw, positionValue } from "@/lib/trade/math";
import { claimedFor, readClaimed } from "@/lib/wallet/claimed";
import { fetchTokenBalances } from "@/lib/wallet/rpcLite";
import { useWallet } from "@/lib/wallet/useWallet";
import { WalletChoices } from "./WalletChoices";

export type PositionMarket = { pmMarket: string; question: string; chance: number | null; resolved: boolean; winner: Winner | null };
type Row = PositionMarket & { yes: bigint; no: bigint; outcome: PositionOutcome };

export function PositionsList({ markets }: { markets: PositionMarket[] }) {
  const t = useTranslations("positions");
  const locale = useLocale();
  const w = useWallet();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!w.address) return;
    let live = true;
    (async () => {
      try {
        const [{ outcomeMints }, balances] = await Promise.all([import("@/lib/trade/client"), fetchTokenBalances(w.address!)]);
        const mints = outcomeMints(markets.map((m) => m.pmMarket));
        const zero = BigInt(0);
        const claimed = claimedFor(readClaimed(), w.address!);
        const found = markets
          .map((m) => {
            const yes = balances.get(mints[m.pmMarket].yes) ?? zero;
            const no = balances.get(mints[m.pmMarket].no) ?? zero;
            return { ...m, yes, no, outcome: positionOutcome({ winner: m.winner, yes, no, claimed: claimed.has(m.pmMarket) }) };
          })
          .filter((r) => r.outcome.kind !== "none");
        if (live) {
          setRows(found);
          setFailed(false);
        }
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [w.address, markets]);

  if (!w.address)
    return (
      <div className="flex flex-col gap-4 rounded-card bg-surface p-6 backdrop-blur">
        <p className="font-semibold">{t("pageConnect")}</p>
        <WalletChoices headingLevel={2} />
      </div>
    );
  if (failed) return <p role="status">{t("loadFailed")}</p>;
  if (!rows) return <p role="status">{t("loading")}</p>;
  if (rows.length === 0) return <p>{t("pageEmpty")}</p>;

  const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const values = rows.map((r) => (r.chance === null ? null : positionValue(r.yes, r.no, r.chance)));
  const total = values.reduce<number>((a, v) => a + (v ?? 0), 0);

  return (
    <>
      <ul className="flex flex-col gap-4">
        {rows.map((r, i) => (
          <li key={r.pmMarket} className="flex flex-col gap-2 rounded-card bg-surface p-6 backdrop-blur">
            <h2 className="font-semibold">{r.question}</h2>
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-label">
              <dt>{t("yesShares")}</dt>
              <dd className="text-end tabular-nums">{formatRaw(r.yes, locale)}</dd>
              <dt>{t("noShares")}</dt>
              <dd className="text-end tabular-nums">{formatRaw(r.no, locale)}</dd>
            </dl>
            {values[i] !== null && <p className="text-label">{t("value", { value: fmt.format(values[i]!) })}</p>}
            {r.outcome.kind === "won" && <p className="text-label font-semibold">{t("won", { amount: formatRaw(r.outcome.claimRaw, locale) })}</p>}
            {r.outcome.kind === "lost" && <p className="text-label font-semibold">{t("lost")}</p>}
            {r.outcome.kind === "claimed" && <p className="text-label font-semibold">{t("claimedStatus")}</p>}
            <Link href={`/m/${r.pmMarket}`} className="inline-flex min-h-11 items-center underline">
              {t("openMarket")}
            </Link>
          </li>
        ))}
      </ul>
      <p className="font-semibold">{t("total", { value: fmt.format(total) })}</p>
    </>
  );
}
