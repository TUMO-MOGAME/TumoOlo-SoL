// YES/NO split as a bar plus text labels: the colours are never the only signal.

export function ChanceBar({ yes, no, yesLabel, noLabel, size = "md" }: { yes: number; no: number; yesLabel: string; noLabel: string; size?: "md" | "lg" }) {
  return (
    <div>
      <div aria-hidden="true" className={`flex w-full gap-1 overflow-hidden rounded-pill ${size === "lg" ? "h-3" : "h-2"}`}>
        {yes > 0 && <span className="rounded-pill bg-yes" style={{ width: `${yes}%` }} />}
        {no > 0 && <span className="rounded-pill bg-no" style={{ width: `${no}%` }} />}
      </div>
      <p className={`mt-2 flex justify-between gap-2 font-semibold ${size === "lg" ? "" : "text-label"}`}>
        <span>{yesLabel}</span>
        <span>{noLabel}</span>
      </p>
    </div>
  );
}
