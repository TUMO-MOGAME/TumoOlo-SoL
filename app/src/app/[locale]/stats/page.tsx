import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { use } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { StatsLive } from "@/components/StatsLive";
import { pageMetadata } from "@/lib/seo";

const RESOLVER_PROGRAM = "CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX";
const AUTHORITY_PDA = "DY4x2ZX26Y1BP7aZ86wVfxw3fu3cGjKVkXvJHHM3Mymj";
/** The first real devnet trade (keeper/out/e2e-trade-2026-12-02.json). */
const SAMPLE_TRADE = "4GGZKNs4cB3vcdchnoVU1SFXsejJyGVGEd58DyhmqoYVrq4KY8bG8EE8D6zHLrWLpCgMzR6LW3UDNnoc67nczTrN";
/** Mirrors SIGNATURE_CAP in lib/stats/load.ts (kept apart so this static page doesn't import the server loader). */
const SIGNATURE_CAP = 300;

const solscan = (kind: "account" | "tx", id: string) => `https://solscan.io/${kind}/${id}?cluster=devnet`;

export async function generateMetadata({ params }: PageProps<"/[locale]/stats">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "stats" });
  return pageMetadata({ locale, path: "/stats", title: t("metaTitle"), description: t("metaDescription") });
}

/**
 * Traction, counted from devnet. The page itself is static (no RPC at build time); the numbers come from
 * /api/stats in the browser, with skeletons until they arrive.
 */
export default function StatsPage({ params }: PageProps<"/[locale]/stats">) {
  const { locale } = use(params);
  setRequestLocale(locale);
  const t = useTranslations("stats");
  const links = [
    { href: solscan("account", RESOLVER_PROGRAM), label: t("linkProgram") },
    { href: solscan("account", AUTHORITY_PDA), label: t("linkAuthority") },
    { href: solscan("tx", SAMPLE_TRADE), label: t("linkSample") },
  ];

  return (
    <>
      <SiteHeader locale={locale} />
      <main id="main" className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-10 px-4 py-8 sm:px-6">
        <section className="flex flex-col gap-3">
          <h1 className="fade-in text-section font-bold sm:text-[40px]">{t("title")}</h1>
          <p className="max-w-2xl text-muted">{t("intro")}</p>
          <p role="note" className="font-semibold">
            {t("testMoney")}
          </p>
        </section>

        <StatsLive cap={SIGNATURE_CAP} />

        <section aria-labelledby="how-heading" className="flex flex-col gap-3 rounded-card bg-surface p-6 backdrop-blur">
          <h2 id="how-heading" className="text-section font-bold">
            {t("howTitle")}
          </h2>
          <ul className="flex max-w-3xl list-disc flex-col gap-2 ps-5">
            <li>{t("howTrades", { cap: SIGNATURE_CAP })}</li>
            <li>{t("howVolume")}</li>
            <li>{t("howWallets")}</li>
            <li>{t("howFees")}</li>
          </ul>
          <p className="mt-2 font-semibold">{t("linksIntro")}</p>
          <ul className="flex flex-col gap-1">
            {links.map((l) => (
              <li key={l.href}>
                <a className="inline-block py-1 underline underline-offset-2" href={l.href} rel="noopener">
                  {l.label}
                </a>
              </li>
            ))}
            <li>
              {/* A JSON route, not a page: a plain link is right here. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a className="inline-block py-1 underline underline-offset-2" href="/api/stats">
                {t("linkApi")}
              </a>
            </li>
          </ul>
        </section>
      </main>
    </>
  );
}
