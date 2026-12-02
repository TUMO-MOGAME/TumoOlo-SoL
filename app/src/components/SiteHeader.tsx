// Site header: brand, pill city search, "Near me", and the wallet pill (connect, balance, "Get test money").
// It also mounts the voice agent's cross-page trade-ticket router (PrepareTradeRouter), since it is on every page.

import { getTranslations } from "next-intl/server";
import { CITIES } from "@/content/cities";
import { Link } from "@/i18n/navigation";
import { CitySearch, type CityOption } from "./CitySearch";
import { NearMeButton, type CityPoint } from "./NearMeButton";
import { PrepareTradeRouter } from "./PrepareTradeRouter";
import { WalletPill } from "./WalletPill";

export const LOCATION_NOTE_ID = "location-note";

export async function SiteHeader({ locale }: { locale: string }) {
  const t = await getTranslations({ locale, namespace: "nav" });
  const tc = await getTranslations({ locale, namespace: "city" });
  const regions = new Intl.DisplayNames([locale], { type: "region" });
  const options: CityOption[] = CITIES.map((c) => ({ id: c.id, label: `${c.name}, ${regions.of(c.country) ?? c.country}` }));
  const points: CityPoint[] = CITIES.map(({ id, name, lat, lon }) => ({ id, name, lat, lon }));

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:m-2 focus:rounded-pill focus:bg-surface-strong focus:px-4 focus:py-2"
      >
        {t("skip")}
      </a>
      <header className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-3 px-4 pt-4 sm:px-6">
        <Link href="/" className="me-auto text-section font-bold tracking-tight sm:me-0">
          {t("brand")}
        </Link>
        <div className="order-last w-full sm:order-0 sm:w-auto sm:flex-1">
          <CitySearch options={options} />
        </div>
        <NearMeButton cities={points} noteId={LOCATION_NOTE_ID} />
        <WalletPill />
        <PrepareTradeRouter />
      </header>
      <p id={LOCATION_NOTE_ID} className="mx-auto w-full max-w-6xl px-4 pt-2 text-label text-muted sm:px-6">
        {tc("privacy")}
      </p>
    </>
  );
}
