// Says plainly when the markets shown are examples (devnet empty or unreachable), plus the test-money line.

import { getTranslations } from "next-intl/server";

export async function SourceNotice({ locale, source }: { locale: string; source: "live" | "examples" | "offline" }) {
  if (source === "live") return null;
  const t = await getTranslations({ locale, namespace: "markets" });
  return (
    <p role="note" className="rounded-card border border-current px-5 py-3 text-label">
      {t(source === "offline" ? "offline" : "examples")}
    </p>
  );
}

export async function TestMoneyNote({ locale }: { locale: string }) {
  const t = await getTranslations({ locale, namespace: "notice" });
  return (
    <p role="note" className="text-label text-muted">
      {t("testMoney")}
    </p>
  );
}
