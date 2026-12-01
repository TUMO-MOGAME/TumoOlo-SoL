// Local calendar days in an IANA timezone, with no date library (same maths as keeper/src/time.ts).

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

/** Unix seconds of 00:00 local time on `date` (YYYY-MM-DD) in `tz`. */
export function localDayStart(date: string, tz: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const naive = Date.UTC(y, m - 1, d) / 1000;
  let ts = naive - tzOffsetSeconds(tz, naive * 1000);
  ts = naive - tzOffsetSeconds(tz, ts * 1000);
  return ts;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Split seconds into whole days, hours, minutes and seconds (negative counts as zero). */
export function splitDuration(totalS: number): { d: number; h: number; m: number; s: number } {
  const t = Math.max(0, Math.floor(totalS));
  return { d: Math.floor(t / 86400), h: Math.floor((t % 86400) / 3600), m: Math.floor((t % 3600) / 60), s: t % 60 };
}
