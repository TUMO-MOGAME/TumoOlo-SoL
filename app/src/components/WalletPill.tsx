"use client";

// The header's wallet pill: "Connect wallet", or the short address and test-mUSDC balance. It opens a menu with the
// connect choices, balances, "Get test money", the devnet-SOL help, positions and disconnect.

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { formatRaw, shortAddress } from "@/lib/trade/math";
import { disconnect, forgetBurner, getTestMoney, refreshBalances } from "@/lib/wallet/store";
import { useWallet } from "@/lib/wallet/useWallet";
import { WalletChoices } from "./WalletChoices";

const SOL_FAUCET = "https://faucet.solana.com";

export function WalletPill() {
  const t = useTranslations("wallet");
  const locale = useLocale();
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // Close on Escape (focus back to the pill) and on a click outside.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    panel.current?.querySelector<HTMLElement>("button, a")?.focus();
    void refreshBalances();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const connected = w.status === "ready" && w.address;
  const balance = w.usdc === null ? "…" : formatRaw(w.usdc, locale);

  return (
    <div ref={wrap} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={connected ? t("pillLabel", { address: shortAddress(w.address!), balance }) : undefined}
        onClick={() => setOpen((o) => !o)}
        className="min-h-12 rounded-pill bg-fg px-4 py-3 text-label font-semibold text-bg sm:px-5"
      >
        {connected ? (
          <span className="flex items-center gap-2 tabular-nums">
            {w.kind === "burner" && <span aria-hidden="true">●</span>}
            <span>{shortAddress(w.address!)}</span>
            <span aria-hidden="true">·</span>
            <span>{t("balance", { amount: balance })}</span>
          </span>
        ) : (
          <>
            <span className="sm:hidden">{t("connectShort")}</span>
            <span className="hidden sm:inline">{t("connect")}</span>
          </>
        )}
      </button>

      {open && (
        <div
          ref={panel}
          id={menuId}
          role="region"
          aria-label={t("menuHeading")}
          className="absolute end-0 top-full z-20 mt-2 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-4 rounded-card bg-surface-strong p-5 shadow-xl"
        >
          {connected ? <WalletDetails onNavigate={() => setOpen(false)} /> : <WalletChoices />}
          <button type="button" onClick={() => setOpen(false)} className="min-h-11 self-end rounded-pill px-4 text-label underline">
            {t("close")}
          </button>
        </div>
      )}
    </div>
  );
}

function WalletDetails({ onNavigate }: { onNavigate: () => void }) {
  const t = useTranslations("wallet");
  const locale = useLocale();
  const w = useWallet();
  const [copied, setCopied] = useState(false);
  if (!w.address) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(w.address!);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      // Clipboard blocked: the address is on screen to select by hand.
    }
  };

  const f = w.funding;
  const fundingText =
    f.status === "requesting"
      ? t("funding")
      : f.status === "funded"
        ? f.sol > 0
          ? t("fundedSol", { usdc: f.usdc, sol: f.sol })
          : t("funded", { usdc: f.usdc })
        : f.status === "rateLimited"
          ? t("rateLimited")
          : f.status === "failed"
            ? t("fundFailed")
            : "";

  return (
    <div className="flex flex-col gap-4">
      <p className="text-label font-semibold">
        {w.kind === "burner" ? t("burnerLabel") : t("extensionLabel", { name: w.walletName ?? "" })}
      </p>
      <div className="flex flex-col gap-1">
        <p className="text-label text-muted">{t("addressLabel")}</p>
        <p className="flex flex-wrap items-center gap-2">
          <code className="break-all text-label">{w.address}</code>
        </p>
        <button type="button" onClick={copy} className="min-h-11 self-start rounded-pill bg-pill px-4 text-label">
          {copied ? t("copied") : t("copy")}
        </button>
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-label">
        <dt className="text-muted">{t("balanceLabel")}</dt>
        <dd className="text-end font-semibold tabular-nums">{w.usdc === null ? t("loadingBalance") : t("balance", { amount: formatRaw(w.usdc, locale) })}</dd>
        <dt className="text-muted">{t("solLabel")}</dt>
        <dd className="text-end tabular-nums">{w.sol === null ? "…" : t("sol", { amount: formatRaw(w.sol / BigInt(1000), locale, 4) })}</dd>
      </dl>
      <p className="text-label text-muted">{t("testMoney")}</p>
      <button
        type="button"
        onClick={() => void getTestMoney()}
        disabled={f.status === "requesting"}
        className="min-h-12 rounded-pill bg-fg px-5 py-3 text-label font-semibold text-bg disabled:opacity-60"
      >
        {t("getTestMoney")}
      </button>
      <p role="status" className="text-label empty:hidden">
        {fundingText}
      </p>
      {w.needsSol && (
        <div role="note" className="flex flex-col gap-2 rounded-card border border-current p-4 text-label">
          <p>{t("needsSol")}</p>
          <p>{t("needsSolHow")}</p>
          <a href={SOL_FAUCET} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline">
            {t("solFaucet")} <span className="sr-only">{t("newTab")}</span>
            <span aria-hidden="true">↗</span>
          </a>
        </div>
      )}
      {w.kind === "standard" && <p className="text-label text-muted">{t("devnetNote")}</p>}
      <Link href="/positions" onClick={onNavigate} className="inline-flex min-h-11 items-center text-label underline">
        {t("positions")}
      </Link>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void disconnect()} className="min-h-11 rounded-pill bg-pill px-4 text-label">
          {t("disconnect")}
        </button>
        {w.kind === "burner" && (
          <button
            type="button"
            onClick={() => {
              if (window.confirm(t("forgetConfirm"))) void forgetBurner();
            }}
            className="min-h-11 rounded-pill bg-pill px-4 text-label"
          >
            {t("forget")}
          </button>
        )}
      </div>
    </div>
  );
}
