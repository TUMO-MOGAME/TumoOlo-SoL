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

  // Phones (< sm): a round microphone button in the corner, its name and note kept for screen readers and the note
  // repeated in the footer. From sm up: the full pill with the visible note. The footer keeps --voice-reserve free
  // under the page, so the end of every page can scroll clear of it.
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-end px-4 pb-(--voice-offset)">
      {open ? (
        <VoiceSession key={run} onAgain={() => setRun((n) => n + 1)} onClose={() => setOpen(false)} />
      ) : (
        <button
          ref={pillRef}
          type="button"
          data-voice-pill
          onClick={() => setOpen(true)}
          onPointerEnter={() => void loadSession().catch(() => {})}
          onFocus={() => void loadSession().catch(() => {})}
          aria-describedby="voice-hint"
          className="pointer-events-auto flex size-(--voice-pill-size) max-w-full items-center justify-center gap-3 rounded-pill bg-fg text-start text-bg shadow-lg sm:size-auto sm:min-h-(--voice-pill-size) sm:justify-start sm:px-5 sm:py-2"
        >
          <MicIcon className="size-6 shrink-0 sm:size-5" />
          <span className="sr-only sm:not-sr-only sm:flex sm:flex-col sm:leading-tight">
            <span className="font-bold">{t("button")}</span>
            <span className="text-xs opacity-80">
              <span className="sr-only sm:hidden">, </span>
              {t("note")}
            </span>
          </span>
          <span id="voice-hint" className="sr-only">
            {t("buttonHint")}
          </span>
        </button>
      )}
    </div>
  );
}
