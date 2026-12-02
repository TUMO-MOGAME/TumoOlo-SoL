import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import "@fontsource-variable/schibsted-grotesk"; // self-hosted, no font CDN
import "../globals.css";
import { routing, rtlLocales, type Locale } from "@/i18n/routing";
import { siteDefaults } from "@/lib/seo";
import { SiteFooter } from "@/components/SiteFooter";
import { VoiceButton } from "@/components/voice/VoiceButton";

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta" });
  return siteDefaults(locale, { title: t("title"), description: t("description") });
}

export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  return (
    <html lang={locale} dir={rtlLocales.includes(locale as Locale) ? "rtl" : "ltr"} className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <NextIntlClientProvider>{children}<SiteFooter /><VoiceButton /></NextIntlClientProvider>
      </body>
    </html>
  );
}
