"use client";

// Countdown to the end of trading. The first render uses the server's clock (no hydration mismatch); it then ticks
// once a second. Plain text, not a live region, so screen readers aren't interrupted every second.

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { splitDuration } from "@/lib/time";

export function Countdown({ endTs, nowS }: { endTs: number; nowS: number }) {
  const t = useTranslations("market");
  const [now, setNow] = useState(nowS);

  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const left = endTs - now;
  if (left <= 0) return <span>{t("ended")}</span>;
  const { d, h, m, s } = splitDuration(left);
  const time = d > 0 ? t("countdownDays", { d, h, m }) : t("countdownHours", { h, m, s });
  return <span className="tabular-nums">{t("endsIn", { time })}</span>;
}
