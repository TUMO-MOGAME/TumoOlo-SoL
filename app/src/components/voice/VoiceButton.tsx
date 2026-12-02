"use client";

// "Talk to Nearcast": a small pill on every page. It is light on purpose: the ElevenLabs/LiveKit client (heavy) is
// only loaded when the browser is idle or the user reaches for the button, and the microphone only starts after the
// user presses it. The session itself lives in VoiceSession.

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { MicIcon } from "./MicIcon";

const loadSession = () => import("./VoiceSession");
const VoiceSession = dynamic(loadSession, { ssr: false, loading: () => null });

export function VoiceButton() {
  const t = useTranslations("agent");
  const [open, setOpen] = useState(false);
  const [run, setRun] = useState(0);
  const pillRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // Warm the chunk once the page is idle, so pressing the button starts quickly. Never on the first paint.
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    const prefetch = () => void loadSession().catch(() => {});
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(prefetch, { timeout: 8000 });
      return () => (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(prefetch, 4000);
    return () => window.clearTimeout(id);
  }, []);

  // Give focus back to the pill when the panel closes.
  useEffect(() => {
    if (wasOpen.current && !open) pillRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-end p-4">
      {open ? (
        <VoiceSession key={run} onAgain={() => setRun((n) => n + 1)} onClose={() => setOpen(false)} />
      ) : (
        <button
          ref={pillRef}
          type="button"
          onClick={() => setOpen(true)}
          onPointerEnter={() => void loadSession().catch(() => {})}
          onFocus={() => void loadSession().catch(() => {})}
          aria-describedby="voice-hint"
          className="pointer-events-auto flex min-h-12 max-w-full items-center gap-3 rounded-pill bg-fg px-5 py-2 text-start text-bg shadow-lg"
        >
          <MicIcon className="size-5 shrink-0" />
          <span className="flex flex-col leading-tight">
            <span className="font-bold">{t("button")}</span>
            <span className="text-xs opacity-80">{t("note")}</span>
          </span>
          <span id="voice-hint" className="sr-only">
            {t("buttonHint")}
          </span>
        </button>
      )}
    </div>
  );
}
