"use client";

// One voice conversation with the Nearcast agent (ElevenLabs Agents over WebRTC). Mounted only after the user
// presses "Talk to Nearcast". Flow: ask for the microphone → get a short-lived token from /api/agent/token →
// startSession({ conversationToken }). Capped at 3 minutes with a visible countdown.
//
// The client tools run here, in the page, on public market data from /api/agent/markets. prepareTrade only fills in
// the trade ticket (a browser event); the user checks it and confirms in their own wallet. Nothing here can sign.

import { ConversationProvider, useConversation, useConversationClientTool } from "@elevenlabs/react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { CITIES } from "@/content/cities";
import { usePathname, useRouter } from "@/i18n/navigation";
import {
  contextFor, formatClock, LIBSAMPLERATE_PATH, marketIdFromPath, secondsLeft, SESSION_SECONDS, sessionLanguage,
} from "@/lib/agent/session";
import type { AgentMarket } from "@/lib/agent/summaries";
import { explainMarket, findMarkets, prepareTrade, quote, type ToolContext, type Translator } from "@/lib/agent/tools";
import { dispatchPrepareTrade, type PrepareTradeDetail } from "@/lib/tradeTicket";
import { MicIcon } from "./MicIcon";

type Props = { onAgain: () => void; onClose: () => void };
type Problem = "notConfigured" | "rateLimited" | "mic" | "failed";

const CITY_REFS = CITIES.map((c) => ({ id: c.id, name: c.name }));
const DATA_TTL_MS = 30_000;

export default function VoiceSession(props: Props) {
  return (
    <ConversationProvider>
      <Session {...props} />
    </ConversationProvider>
  );
}

function asTranslator(t: (key: never, values?: never) => string): Translator {
  return (key, values) => t(key as never, values as never);
}

function Session({ onAgain, onClose }: Props) {
  const t = useTranslations("agent");
  const tTools = asTranslator(useTranslations("agent.tools"));
  const tContext = asTranslator(useTranslations("agent.context"));
  const locale = useLocale();
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();

  const [problem, setProblem] = useState<Problem | null>(null);
  const [ended, setEnded] = useState<"ended" | "timeUp" | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [left, setLeft] = useState(SESSION_SECONDS);
  const endRef = useRef<HTMLButtonElement>(null);
  const againRef = useRef<HTMLButtonElement>(null);

  const conversation = useConversation({
    onConnect: () => setStartedAt(Date.now()),
    onDisconnect: () => setEnded((e) => e ?? "ended"),
    onError: (message) => {
      console.error("[agent] session error");
      setProblem(/permission|notallowed|microphone|getusermedia/i.test(String(message)) ? "mic" : "failed");
    },
  });
  const { status, isSpeaking, startSession, endSession, sendContextualUpdate } = conversation;

  // ---- market data for the tools (public summaries; refreshed at most every 30 s) ----
  const data = useRef<{ at: number; markets: AgentMarket[] } | null>(null);
  const loadMarkets = useCallback(async (): Promise<AgentMarket[] | null> => {
    if (data.current && Date.now() - data.current.at < DATA_TTL_MS) return data.current.markets;
    try {
      const res = await fetch("/api/agent/markets", { cache: "no-store" });
      if (!res.ok) return data.current?.markets ?? null;
      const body = (await res.json()) as { markets: AgentMarket[] };
      data.current = { at: Date.now(), markets: body.markets };
      return body.markets;
    } catch {
      return data.current?.markets ?? null;
    }
  }, []);

  // ---- start: microphone first (fails fast and clearly), then a token, then the session ----
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        if (!cancelled) setProblem("mic");
        return;
      }
      let token: string;
      try {
        const res = await fetch("/api/agent/token", { cache: "no-store" });
        if (res.status === 503) throw new Error("notConfigured");
        if (res.status === 429) throw new Error("rateLimited");
        const body = (await res.json()) as { token?: string };
        if (!res.ok || !body.token) throw new Error("failed");
        token = body.token;
      } catch (e) {
        if (!cancelled) {
          const kind = e instanceof Error ? e.message : "failed";
          setProblem(kind === "notConfigured" || kind === "rateLimited" ? kind : "failed");
        }
        return;
      }
      if (cancelled) return;
      void loadMarkets();
      const language = sessionLanguage(locale);
      startSession({
        conversationToken: token,
        connectionType: "webrtc",
        libsampleratePath: LIBSAMPLERATE_PATH,
        ...(language ? { overrides: { agent: { language: language as never } } } : {}),
      });
    })();
    return () => {
      cancelled = true;
      endSession();
    };
    // Run once per mounted session ("Talk again" remounts this component).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- the 3-minute cap ----
  useEffect(() => {
    if (startedAt === null || ended || problem) return;
    const tick = () => {
      const s = secondsLeft(startedAt, Date.now());
      setLeft(s);
      if (s <= 0) {
        setEnded("timeUp");
        endSession();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [startedAt, ended, problem, endSession]);

  // ---- contextual updates: what the user is looking at (public data only) ----
  const lastContext = useRef<string | null>(null);
  const cityId = search.get("city");
  useEffect(() => {
    if (status !== "connected") return;
    let stale = false;
    (async () => {
      const markets = (await loadMarkets()) ?? [];
      const cityName = CITY_REFS.find((c) => c.id === cityId)?.name ?? null;
      const text = contextFor({ pathname, cityName }, markets, tContext);
      if (!stale && text && text !== lastContext.current) {
        lastContext.current = text;
        sendContextualUpdate(text);
      }
    })();
    return () => {
      stale = true;
    };
  }, [status, pathname, cityId, loadMarkets, sendContextualUpdate, tContext]);

  // ---- the ticket: fill it in on the market's own page (navigate first if needed) ----
  const pendingTicket = useRef<PrepareTradeDetail | null>(null);
  useEffect(() => {
    const d = pendingTicket.current;
    if (!d || marketIdFromPath(pathname) !== d.pmMarket) return;
    pendingTicket.current = null;
    // Give the market page's trade panel a moment to mount and subscribe.
    const id = window.setTimeout(() => dispatchPrepareTrade(d), 400);
    return () => window.clearTimeout(id);
  }, [pathname]);

  const fillTicket = useCallback(
    (detail: PrepareTradeDetail) => {
      if (marketIdFromPath(pathname) === detail.pmMarket) {
        dispatchPrepareTrade(detail);
      } else {
        pendingTicket.current = detail;
        router.push(`/m/${encodeURIComponent(detail.pmMarket)}`);
      }
      sendContextualUpdate(tContext("ticketFilled"));
    },
    [pathname, router, sendContextualUpdate, tContext],
  );

  // ---- client tools: same names and parameters as scripts/elevenlabs/agent.json ----
  const withData = useCallback(
    async (run: (ctx: ToolContext) => Record<string, unknown>): Promise<string> => {
      const markets = await loadMarkets();
      if (!markets) return JSON.stringify({ error: tTools("errors.data") });
      const ctx: ToolContext = { markets, cities: CITY_REFS, currentCityId: search.get("city"), t: tTools };
      try {
        return JSON.stringify(run(ctx));
      } catch {
        return JSON.stringify({ error: tTools("errors.data") });
      }
    },
    [loadMarkets, search, tTools],
  );

  useConversationClientTool("findMarkets", (params: Record<string, unknown>) =>
    withData((ctx) => {
      const result = findMarkets(params, ctx);
      if (typeof result.cityId === "string" && result.cityId !== search.get("city")) {
        router.push({ pathname: "/", query: { city: result.cityId } });
      }
      return result;
    }),
  );
  useConversationClientTool("explainMarket", (params: Record<string, unknown>) =>
    withData((ctx) => {
      const result = explainMarket(params, ctx);
      if (typeof result.id === "string" && marketIdFromPath(pathname) !== result.id) {
        router.push(`/m/${encodeURIComponent(result.id)}`);
      }
      return result;
    }),
  );
  useConversationClientTool("quote", (params: Record<string, unknown>) => withData((ctx) => quote(params, ctx)));
  useConversationClientTool("prepareTrade", (params: Record<string, unknown>) =>
    withData((ctx) => prepareTrade(params, ctx, fillTicket)),
  );

  // ---- UI ----
  const live = status === "connected" && !ended && !problem;
  const state: "connecting" | "listening" | "speaking" | "ended" | "error" = problem
    ? "error"
    : ended
      ? "ended"
      : live
        ? isSpeaking
          ? "speaking"
          : "listening"
        : "connecting";

  const statusText =
    state === "error"
      ? t(`errors.${problem}`)
      : state === "ended"
        ? t(ended === "timeUp" ? "status.timeUp" : "status.ended")
        : t(`status.${state}`);

  useEffect(() => {
    if (state === "ended" || state === "error") againRef.current?.focus();
    else endRef.current?.focus();
  }, [state]);

  const finish = () => {
    setEnded("ended");
    endSession();
  };

  const minutes = Math.floor(left / 60);
  const seconds = left % 60;

  return (
    <section
      aria-label={t("panelLabel")}
      onKeyDown={(e) => {
        if (e.key === "Escape") (state === "ended" || state === "error" ? onClose : finish)();
      }}
      className="pointer-events-auto flex w-full max-w-sm flex-col gap-3 rounded-card bg-surface-strong p-5 text-fg shadow-xl"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={`flex size-10 shrink-0 items-center justify-center rounded-pill ${
            state === "speaking" || state === "listening" ? "bg-fg text-bg" : "bg-pill"
          }`}
        >
          <MicIcon className={`size-5 ${state === "speaking" ? "motion-safe:animate-pulse" : ""}`} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="font-bold">{t("button")}</h2>
          <p role="status" aria-live="polite" className="text-label text-muted">
            {statusText}
          </p>
        </div>
        {live && (
          <p className="shrink-0 text-label tabular-nums">
            <span aria-hidden="true">{t("timeLeft", { time: formatClock(left) })}</span>
            <span className="sr-only">{t("timeLeftLabel", { minutes, seconds })}</span>
          </p>
        )}
      </div>

      <p className="text-label font-bold">{t("note")}</p>
      <p className="text-label text-muted">{t("privacy")}</p>

      <div className="flex flex-wrap gap-2">
        {state === "ended" || state === "error" ? (
          <>
            {problem !== "notConfigured" && (
              <button ref={againRef} type="button" onClick={onAgain} className="min-h-12 rounded-pill bg-fg px-5 py-2 font-bold text-bg">
                {t("again")}
              </button>
            )}
            <button
              ref={problem === "notConfigured" ? againRef : undefined}
              type="button"
              onClick={onClose}
              className="min-h-12 rounded-pill bg-pill px-5 py-2"
            >
              {t("close")}
            </button>
          </>
        ) : (
          <button
            ref={endRef}
            type="button"
            onClick={finish}
            aria-label={t("endLabel")}
            className="min-h-12 rounded-pill bg-fg px-5 py-2 font-bold text-bg"
          >
            {t("end")}
          </button>
        )}
      </div>
    </section>
  );
}
