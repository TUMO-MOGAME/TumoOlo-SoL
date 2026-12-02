"use client";

// The ways to connect: wallet extensions found in this browser (wallet-standard), and the test wallet on this device.
// Used in the header's wallet menu and in the trade panel.

import { useTranslations } from "next-intl";
import { connectStandard, startBurner } from "@/lib/wallet/store";
import { useWallet } from "@/lib/wallet/useWallet";

export function WalletChoices({ headingLevel = 3 }: { headingLevel?: 2 | 3 }) {
  const t = useTranslations("wallet");
  const w = useWallet();
  const busy = w.status === "connecting";
  const H = headingLevel === 2 ? "h2" : "h3";

  return (
    <div className="flex flex-col gap-3">
      <H className="text-label font-semibold text-muted">{t("detectedHeading")}</H>
      {w.detected.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {w.detected.map((d) => (
            <li key={d.name}>
              <button
                type="button"
                disabled={busy}
                onClick={() => void connectStandard(d.name)}
                className="flex min-h-12 w-full items-center gap-3 rounded-pill bg-fg px-5 py-3 text-start text-label font-semibold text-bg disabled:opacity-60"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- wallet icons are data: URIs from the extension */}
                <img src={d.icon} alt="" width={24} height={24} className="size-6 rounded" />
                {t("connectNamed", { name: d.name })}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-label text-muted">{t("noneDetected")}</p>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => void startBurner()}
        className="min-h-12 w-full rounded-pill bg-pill px-5 py-3 text-label font-semibold backdrop-blur disabled:opacity-60"
      >
        {t("burnerButton")}
      </button>
      <p className="text-label text-muted">{t("burnerNote")}</p>
      <p role="status" className="text-label empty:hidden">
        {busy ? t("connecting") : w.error ? t("rejected") : ""}
      </p>
    </div>
  );
}
