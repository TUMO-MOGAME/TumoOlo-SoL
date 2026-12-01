// Time helpers for local calendar days in an IANA timezone, with no date library.

/** Offset (seconds east of UTC) of `tz` at the given UTC instant. */
export function tzOffsetSeconds(tz: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 1000);
}

/** Unix seconds of 00:00 local time on `date` (YYYY-MM-DD) in `tz`. Handles DST by re-checking the offset. */
export function localDayStart(date: string, tz: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const naive = Date.UTC(y, m - 1, d) / 1000;
  let ts = naive - tzOffsetSeconds(tz, naive * 1000);
  ts = naive - tzOffsetSeconds(tz, ts * 1000);
  return ts;
}

/** Unix seconds of 00:00 local time on the day after `date`. */
export function localDayEnd(date: string, tz: string): number {
  return localDayStart(addDays(date, 1), tz);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** 2026-12-04 → 20261204 (the on-chain `date` field). */
export const yyyymmdd = (date: string): number => Number(date.replaceAll("-", ""));

/** "Fri 4 Dec" in English; UI copy is localised separately in the app. */
export function shortDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = dt.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  const mon = dt.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
  return `${wd} ${d} ${mon}`;
}
