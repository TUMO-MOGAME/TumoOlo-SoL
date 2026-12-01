// Home filters as plain links (?tab=…), so they work without JavaScript and keep the chosen city.

import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { TABS, type Tab } from "@/lib/markets";

export async function MarketTabs({ locale, active, cityId }: { locale: string; active: Tab; cityId?: string }) {
  const t = await getTranslations({ locale, namespace: "tabs" });
  const tm = await getTranslations({ locale, namespace: "markets" });
  return (
    <nav aria-label={tm("tabsLabel")} className="mx-auto w-full max-w-6xl px-4 pt-3 sm:px-6">
      <ul className="flex gap-2 overflow-x-auto pb-1 text-label">
        {TABS.map((tab) => {
          const query: Record<string, string> = {};
          if (cityId) query.city = cityId;
          if (tab !== "nearMe") query.tab = tab;
          const current = tab === active;
          return (
            <li key={tab} className="shrink-0">
              <Link
                href={{ pathname: "/", query }}
                aria-current={current ? "page" : undefined}
                className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-pill px-4 py-2 ${current ? "bg-fg font-semibold text-bg" : "bg-pill backdrop-blur"}`}
              >
                {tab === "live" && <span aria-hidden="true" className="me-2 inline-block size-2 rounded-pill bg-no" />}
                {t(tab)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
