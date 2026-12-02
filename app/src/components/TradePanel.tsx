"use client";

// The market page's trade panel and "Your position". Buy or sell YES/NO with a live quote (the real swap simulated
// on devnet every few seconds), a slippage setting and Confirm; Claim once the market has resolved; and, when the
// wallet holds both sides, Redeem YES+NO pairs for 1 mUSDC each (simulated first, then signed by the user).
// The voice agent can only PREFILL this form (lib/tradeTicket.ts): it never submits. The user signs in their own
// wallet. @solana/web3.js is loaded after the page has rendered (lib/trade/client.ts).

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { winnerFromPmByte } from "@/lib/positionOutcome";
import { classifyTradeError, type TradeErrorKind } from "@/lib/trade/errors";
import {
  clampSlippageBps,
  DEFAULT_SLIPPAGE_BPS,
  direction,
  estimateTrade,
  feePercentLabel,
  formatChance,
  formatRaw,
  parseAmount,
  positionValue,
  redeemablePairs,
  SLIPPAGE_CHOICES_BPS,
  summarizeQuote,
  yesPrice,
  type Mode,
  type PoolState,
  type Side,
} from "@/lib/trade/math";
import { MIN_SOL_LAMPORTS } from "@/lib/trade/constants";
import { parsePrefillParams, parsePrepareTradeDetail, PREPARE_TRADE_EVENT } from "@/lib/tradeTicketParse";
import { rememberClaim } from "@/lib/wallet/claimed";
import { refreshBalances } from "@/lib/wallet/store";
import { useWallet } from "@/lib/wallet/useWallet";
import { WalletChoices } from "./WalletChoices";

type TradeClient = typeof import("@/lib/trade/client");
type Holdings = { sol: bigint; usdc: bigint; yes: bigint; no: bigint };
export type LivePool = PoolState & { resolved: boolean; winningSide: number };

type Quote =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "live"; outRaw: bigint; priceAfter: number | null }
  | { status: "estimate"; outRaw: bigint; priceAfter: number | null; why: "noWallet" | "noFunds" | "simFailed" };

type TxState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "signing" }
  | { status: "sending"; sig: string }
  | { status: "done"; sig: string; what: "trade" | "claim" | "redeem" }
  | { status: "error"; kind: TradeErrorKind; sig?: string };

const REFRESH_MS = 5_000;
const B0 = BigInt(0);
const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const nowSec = () => Math.floor(Date.now() / 1000);

export function TradePanel({ pmMarket, creator, initialPool }: { pmMarket: string; creator: string; initialPool: LivePool }) {
  const t = useTranslations("trade");
  const tp = useTranslations("positions");
  const locale = useLocale();
  const w = useWallet();

  const [mode, setMode] = useState<Mode>("buy");
  const [side, setSide] = useState<Side>("yes");
  const [amount, setAmount] = useState("5");
  const [slippageBps, setSlippageBps] = useState(DEFAULT_SLIPPAGE_BPS);
  const [pool, setPool] = useState<LivePool>(initialPool);
  const [held, setHeld] = useState<Holdings | null>(null);
  const [quote, setQuote] = useState<Quote>({ status: "idle" });
  const [tx, setTx] = useState<TxState>({ status: "idle" });
  const [txFrom, setTxFrom] = useState<"trade" | "position">("trade");
  const [prepared, setPrepared] = useState(false);
  const [focusNonce, setFocusNonce] = useState(0);
  const [tick, setTick] = useState(0);
  const [nowS, setNowS] = useState(() => nowSec());
  const [client, setClient] = useState<TradeClient | null>(null);

  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const reqId = useRef(0);

  const amountRaw = useMemo(() => parseAmount(amount), [amount]);
  const dir = direction(mode, side);
  const closed = pool.endTs <= nowS;
  const busy = tx.status === "checking" || tx.status === "signing" || tx.status === "sending";

  // Load the chain code once the page is up (keeps it out of the first load).
  useEffect(() => {
    let live = true;
    void import("@/lib/trade/client").then((m) => live && setClient(m));
    return () => {
      live = false;
    };
  }, []);

  // A refresh tick every few seconds while the tab is visible.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setNowS(nowSec());
      setTick((n) => n + 1);
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  // Prefill from ?side=…&amount=… (the voice agent navigating here from another page).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const p = parsePrefillParams({ side: q.get("side"), amount: q.get("amount") });
    if (p.side === undefined && p.amountUsdc === undefined) return;
    // Reading the URL is a one-off sync from an external system on mount.
    /* eslint-disable react-hooks/set-state-in-effect */
    setMode("buy");
    if (p.side) setSide(p.side);
    if (p.amountUsdc !== undefined) setAmount(String(p.amountUsdc));
    setPrepared(true);
    setFocusNonce((n) => n + 1);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  // The voice agent's prepare-trade event for THIS market: prefill, scroll into view, focus Confirm. Never submit.
  useEffect(() => {
    const onPrepare = (e: Event) => {
      const d = parsePrepareTradeDetail((e as CustomEvent).detail);
      if (!d || d.pmMarket !== pmMarket) return;
      setMode("buy");
      setSide(d.side);
      setAmount(String(d.amountUsdc));
      setPrepared(true);
      setTx({ status: "idle" });
      setFocusNonce((n) => n + 1);
    };
    window.addEventListener(PREPARE_TRADE_EVENT, onPrepare);
    return () => window.removeEventListener(PREPARE_TRADE_EVENT, onPrepare);
  }, [pmMarket]);

  useEffect(() => {
    if (focusNonce === 0) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    sectionRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    const target = confirmRef.current && !confirmRef.current.disabled ? confirmRef.current : headingRef.current;
    target?.focus({ preventScroll: true });
  }, [focusNonce]);

  // Live market state, holdings and the quote.
  const refresh = useCallback(async () => {
    if (!client) return;
    const id = ++reqId.current;
    const stale = () => id !== reqId.current;
    try {
      const m = await client.loadMarket(pmMarket);
      if (stale()) return;
      if (m) setPool({ reserveYes: m.reserveYes, reserveNo: m.reserveNo, lZero: m.lZero, endTs: m.endTs, resolved: m.resolved, winningSide: m.winningSide });
      const poolNow: PoolState = m ?? pool;
      const h = w.address ? await client.holdings(w.address, pmMarket) : null;
      if (stale()) return;
      setHeld(h);
      const now = nowSec();
      if (!amountRaw || (m ? m.resolved || m.endTs <= now : closed)) return setQuote({ status: "idle" });
      const estimate = (why: "noWallet" | "noFunds" | "simFailed"): Quote => {
        const est = estimateTrade(poolNow, now, mode, side, amountRaw);
        return est ? { status: "estimate", outRaw: est.outRaw, priceAfter: est.priceAfter, why } : { status: "idle" };
      };
      if (!w.address || !h) return setQuote(estimate("noWallet"));
      const have = mode === "buy" ? h.usdc : side === "yes" ? h.yes : h.no;
      if (have < amountRaw) return setQuote(estimate("noFunds"));
      setQuote((q) => (q.status === "live" ? q : { status: "loading" }));
      try {
        const sim = await client.quote({ owner: w.address, pmMarket, creator, direction: dir, amountIn: amountRaw, ownerHasSol: h.sol >= BigInt(MIN_SOL_LAMPORTS) });
        if (stale()) return;
        setQuote({ status: "live", outRaw: sim.outRaw, priceAfter: sim.marketAfter ? yesPrice(sim.marketAfter, now) : null });
      } catch {
        if (!stale()) setQuote(estimate("simFailed"));
      }
    } catch {
      // RPC hiccup: keep what we have; the next tick retries.
    }
    // `pool` is only a fallback when the market read fails; leaving it out avoids a refresh loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, pmMarket, w.address, amountRaw, mode, side, dir, creator, closed]);

  useEffect(() => {
    // Fetching from devnet is the external system this effect syncs with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh, tick]);

  const summary = useMemo(() => {
    if ((quote.status !== "live" && quote.status !== "estimate") || !amountRaw) return null;
    return summarizeQuote(mode, side, amountRaw, quote.outRaw, slippageBps);
  }, [quote, amountRaw, mode, side, slippageBps]);

  async function onConfirm(e: FormEvent) {
    e.preventDefault();
    if (!client || !w.address || !amountRaw || busy) return;
    setPrepared(false);
    setTxFrom("trade");
    setTx({ status: "signing" });
    let sent: string | undefined;
    try {
      // Always size minOutput from a fresh simulated quote, never from the float estimate (error 6007).
      const fresh = await client.quote({ owner: w.address, pmMarket, creator, direction: dir, amountIn: amountRaw, ownerHasSol: true });
      const s = summarizeQuote(mode, side, amountRaw, fresh.outRaw, slippageBps);
      const sig = await client.swap({
        owner: w.address,
        pmMarket,
        creator,
        direction: dir,
        amountIn: amountRaw,
        minOutput: s.minOutRaw,
        onSent: (sg) => {
          sent = sg;
          setTx({ status: "sending", sig: sg });
        },
      });
      setTx({ status: "done", sig, what: "trade" });
    } catch (err) {
      setTx({ status: "error", kind: classifyTradeError(err), sig: sent });
    }
    void refreshBalances();
    setTick((n) => n + 1);
  }

  async function onClaim() {
    if (!client || !w.address || busy) return;
    setTxFrom("trade");
    setTx({ status: "signing" });
    let sent: string | undefined;
    try {
      const sig = await client.claim({
        owner: w.address,
        pmMarket,
        onSent: (sg) => {
          sent = sg;
          setTx({ status: "sending", sig: sg });
        },
      });
      setTx({ status: "done", sig, what: "claim" });
      rememberClaim(w.address, pmMarket);
    } catch (err) {
      setTx({ status: "error", kind: classifyTradeError(err), sig: sent });
    }
    void refreshBalances();
    setTick((n) => n + 1);
  }

  async function onRedeem(amount: bigint) {
    if (!client || !w.address || busy || amount <= B0) return;
    setTxFrom("position");
    setTx({ status: "checking" });
    let sent: string | undefined;
    try {
      const sig = await client.redeemPairs({
        owner: w.address,
        pmMarket,
        amount,
        onChecked: () => setTx({ status: "signing" }),
        onSent: (sg) => {
          sent = sg;
          setTx({ status: "sending", sig: sg });
        },
      });
      setTx({ status: "done", sig, what: "redeem" });
    } catch (err) {
      setTx({ status: "error", kind: classifyTradeError(err), sig: sent });
    }
    void refreshBalances();
    setTick((n) => n + 1);
  }

  // ---- derived UI state ----
  const connected = w.status === "ready" && Boolean(w.address);
  const have = held ? (mode === "buy" ? held.usdc : side === "yes" ? held.yes : held.no) : null;
  const notEnough = Boolean(connected && have !== null && amountRaw && have < amountRaw);
  const noSol = Boolean(connected && held && held.sol < BigInt(MIN_SOL_LAMPORTS));
  const canConfirm = connected && Boolean(client) && Boolean(amountRaw) && !notEnough && !noSol && !busy && !closed && quote.status === "live";
  const actionLabel = t(`action.${mode}${side}`);
  const yesWord = t("sideYes");
  const noWord = t("sideNo");
  const price = yesPrice(pool, nowS);
  const winner = winnerFromPmByte(pool.resolved, pool.winningSide);
  const outcomeWord = winner === "yes" ? yesWord : noWord;
  const winningShares = held && winner ? (winner === "yes" ? held.yes : held.no) : B0;
  // After resolution Claim pays the same and burns both sides in one step, so Redeem is offered only before it.
  const pairs = held && !pool.resolved ? redeemablePairs(held.yes, held.no) : B0;

  const txText = (() => {
    switch (tx.status) {
      case "checking":
        return t("redeemChecking");
      case "signing":
        return w.kind === "burner" ? t("signingBurner") : t("signingExtension", { name: w.walletName ?? "" });
      case "sending":
        return t("sending");
      case "done":
        return tx.what === "claim" ? t("claimed") : tx.what === "redeem" ? t("redeemed") : t("confirmed");
      case "error":
        return t(`error.${tx.kind}`);
      default:
        return "";
    }
  })();
  const txSig = tx.status === "sending" || tx.status === "done" ? tx.sig : tx.status === "error" ? tx.sig : undefined;

  // One live region per section, so the progress of a redeem shows next to its button and a trade's next to Confirm.
  const txStatus = (where: "trade" | "position") => (
    <div role="status" className="flex flex-col gap-1 text-label empty:hidden">
      {txFrom === where && txText && <p className="font-semibold">{txText}</p>}
      {txFrom === where && txSig && (
        <a href={solscanTx(txSig)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline">
          {t("viewTx")} <span className="sr-only">{t("newTab")}</span>
          <span aria-hidden="true">↗</span>
        </a>
      )}
    </div>
  );

  const pill = (active: boolean, tone: "plain" | "yes" | "no") =>
    `min-h-12 flex-1 rounded-pill px-4 py-3 text-label font-semibold ${
      active ? (tone === "yes" ? "bg-yes text-black" : tone === "no" ? "bg-no text-black" : "bg-fg text-bg") : "bg-pill"
    }`;

  return (
    <>
      <section ref={sectionRef} id="trade" aria-labelledby="trade-heading" className="flex scroll-mt-4 flex-col gap-5 rounded-card bg-surface p-6 backdrop-blur sm:p-8">
        <div className="flex flex-col gap-1">
          <h2 id="trade-heading" ref={headingRef} tabIndex={-1} className="text-section font-bold">
            {t("heading")}
          </h2>
          <p role="note" className="text-label font-semibold">
            {t("testMoney")}
          </p>
        </div>

        {pool.resolved ? (
          <div className="flex flex-col gap-3">
            <p className="font-semibold">{t("resolved", { outcome: outcomeWord })}</p>
            {!connected ? (
              <WalletChoices />
            ) : winningShares > B0 ? (
              <button type="button" onClick={() => void onClaim()} disabled={busy || !client} className="min-h-12 rounded-pill bg-fg px-5 py-3 font-semibold text-bg disabled:opacity-60">
                {t("claim", { amount: formatRaw(winningShares, locale) })}
              </button>
            ) : (
              <p className="text-muted">{t("claimNothing")}</p>
            )}
          </div>
        ) : closed ? (
          <p className="font-semibold">{t("closed")}</p>
        ) : (
          <form onSubmit={onConfirm} className="flex flex-col gap-5" noValidate>
            {prepared && (
              <p role="status" className="rounded-card border border-current px-4 py-3 text-label">
                {t("prepared")}
              </p>
            )}

            <div role="group" aria-label={t("modeLabel")} className="flex gap-2">
              {(["buy", "sell"] as const).map((m) => (
                <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={pill(mode === m, "plain")}>
                  {t(m)}
                </button>
              ))}
            </div>

            <div role="group" aria-label={t("sideLabel")} className="flex gap-2">
              <button type="button" aria-pressed={side === "yes"} onClick={() => setSide("yes")} className={pill(side === "yes", "yes")}>
                {yesWord}
                {price !== null && <span className="ms-2 font-normal tabular-nums">{formatChance(price, locale)}</span>}
              </button>
              <button type="button" aria-pressed={side === "no"} onClick={() => setSide("no")} className={pill(side === "no", "no")}>
                {noWord}
                {price !== null && <span className="ms-2 font-normal tabular-nums">{formatChance(1 - price, locale)}</span>}
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="trade-amount" className="text-label font-semibold">
                {mode === "buy" ? t("amountBuy") : t("amountSell")}
              </label>
              <div className="flex gap-2">
                <input
                  id="trade-amount"
                  inputMode="decimal"
                  autoComplete="off"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  aria-invalid={amount !== "" && !amountRaw}
                  aria-describedby="trade-amount-help"
                  className="min-h-12 w-full min-w-0 rounded-pill border border-current bg-surface-strong px-5 py-3 tabular-nums"
                />
                {mode === "sell" && held && (
                  <button
                    type="button"
                    onClick={() => setAmount(formatRaw(side === "yes" ? held.yes : held.no, "en", 6).replace(/,/g, ""))}
                    className="min-h-12 rounded-pill bg-pill px-4 text-label font-semibold"
                  >
                    {t("max")}
                  </button>
                )}
              </div>
              <p id="trade-amount-help" className="text-label text-muted">
                {amount !== "" && !amountRaw
                  ? t("invalidAmount")
                  : mode === "sell" && held
                    ? t("holding", { amount: formatRaw(side === "yes" ? held.yes : held.no, locale), side: side === "yes" ? yesWord : noWord })
                    : ""}
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="trade-slippage" className="text-label font-semibold">
                {t("slippage")}
              </label>
              <select
                id="trade-slippage"
                value={slippageBps}
                onChange={(e) => setSlippageBps(clampSlippageBps(Number(e.target.value)))}
                aria-describedby="trade-slippage-help"
                className="min-h-12 rounded-pill border border-current bg-surface-strong px-5 py-3"
              >
                {SLIPPAGE_CHOICES_BPS.map((b) => (
                  <option key={b} value={b}>
                    {formatChance(b / 10_000, locale)}
                  </option>
                ))}
              </select>
              <p id="trade-slippage-help" className="text-label text-muted">
                {t("slippageHint")}
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <h3 className="text-label font-semibold text-muted">{t("quoteHeading")}</h3>
              <p role="status" className="text-label">
                {quote.status === "loading"
                  ? t("quoteLoading")
                  : quote.status === "live"
                    ? t("quoteLive")
                    : quote.status === "estimate"
                      ? quote.why === "noFunds"
                        ? t("estimateNoFunds")
                        : t("estimateNote")
                      : ""}
              </p>
              {summary && (
                <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 text-label">
                  <dt>{mode === "buy" ? t("sharesOut") : t("usdcOut")}</dt>
                  <dd className="text-end font-semibold tabular-nums">{formatRaw(summary.outRaw, locale)}</dd>
                  {summary.avgPrice !== null && (
                    <>
                      <dt>{t("avgPrice")}</dt>
                      <dd className="text-end tabular-nums">{t("avgPriceValue", { price: new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(summary.avgPrice) })}</dd>
                    </>
                  )}
                  {(quote.status === "live" || quote.status === "estimate") && quote.priceAfter !== null && (
                    <>
                      <dt>{t("priceAfter")}</dt>
                      <dd className="text-end tabular-nums">{formatChance(quote.priceAfter, locale)}</dd>
                    </>
                  )}
                  <dt>{t("fee", { percent: feePercentLabel() })}</dt>
                  <dd className="text-end tabular-nums">{formatRaw(summary.feeRaw, locale, 4)} mUSDC</dd>
                  {summary.payoutIfWinRaw !== null && (
                    <>
                      <dt>{t("payout", { side: side === "yes" ? yesWord : noWord })}</dt>
                      <dd className="text-end tabular-nums">{formatRaw(summary.payoutIfWinRaw, locale)} mUSDC</dd>
                    </>
                  )}
                  {quote.status === "live" && (
                    <>
                      <dt>{t("minOut", { slippage: formatChance(slippageBps / 10_000, locale) })}</dt>
                      <dd className="text-end tabular-nums">{formatRaw(summary.minOutRaw, locale)}</dd>
                    </>
                  )}
                </dl>
              )}
            </div>

            {!connected ? (
              <div className="flex flex-col gap-3">
                <p className="font-semibold">{t("connectFirst")}</p>
                <WalletChoices />
              </div>
            ) : (
              <>
                {notEnough && <p className="text-label font-semibold">{mode === "buy" ? t("notEnoughUsdc") : t("notEnoughShares")}</p>}
                {noSol && <p className="text-label font-semibold">{t("needsSol")}</p>}
                <button ref={confirmRef} type="submit" disabled={!canConfirm} className="min-h-12 rounded-pill bg-fg px-5 py-3 font-semibold text-bg disabled:opacity-60">
                  {t("confirm", { action: actionLabel })}
                </button>
              </>
            )}
            <p className="text-label text-muted">{t("aiNote")}</p>
          </form>
        )}

        {txStatus("trade")}
      </section>

      <section aria-labelledby="position-heading" className="flex flex-col gap-3 rounded-card bg-surface p-6 backdrop-blur sm:p-8">
        <h2 id="position-heading" className="text-section font-bold">
          {tp("heading")}
        </h2>
        {!connected ? (
          <p className="text-muted">{tp("connect")}</p>
        ) : !held ? (
          <p className="text-muted">{tp("loading")}</p>
        ) : held.yes === B0 && held.no === B0 ? (
          <p className="text-muted">{tp("none")}</p>
        ) : (
          <>
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2">
              <dt>{tp("yesShares")}</dt>
              <dd className="text-end font-semibold tabular-nums">{formatRaw(held.yes, locale)}</dd>
              <dt>{tp("noShares")}</dt>
              <dd className="text-end font-semibold tabular-nums">{formatRaw(held.no, locale)}</dd>
            </dl>
            {price !== null && <p>{tp("value", { value: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(positionValue(held.yes, held.no, price)) })}</p>}
            {pairs > B0 && (
              <div className="flex flex-col gap-3">
                <p id="redeem-explain" className="text-label">
                  {t("redeemExplain")}
                </p>
                {noSol && <p className="text-label font-semibold">{t("needsSol")}</p>}
                <button
                  type="button"
                  onClick={() => void onRedeem(pairs)}
                  disabled={busy || !client || noSol}
                  aria-describedby="redeem-explain"
                  className="min-h-12 rounded-pill bg-fg px-5 py-3 font-semibold text-bg disabled:opacity-60"
                >
                  {t("redeem", { amount: formatRaw(pairs, locale, 6) })}
                </button>
              </div>
            )}
          </>
        )}
        {txStatus("position")}
        <p className="text-label text-muted">{t("testMoney")}</p>
      </section>
    </>
  );
}
