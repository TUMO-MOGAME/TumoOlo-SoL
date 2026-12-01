"use client";

// Pill city search: an ARIA 1.2 combobox (input + listbox) over the 40 launch cities. Picking a city puts it in the
// URL (?city=nairobi); nothing is stored.

import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";

export type CityOption = { id: string; label: string };

const MAX_RESULTS = 8;
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function CitySearch({ options }: { options: CityOption[] }) {
  const t = useTranslations("city");
  const router = useRouter();
  const id = useId();
  const listId = `${id}-list`;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const results = useMemo(() => {
    const q = fold(query.trim());
    if (!q) return options.slice(0, MAX_RESULTS);
    const starts = options.filter((o) => fold(o.label).startsWith(q));
    const contains = options.filter((o) => !starts.includes(o) && fold(o.label).includes(q));
    return [...starts, ...contains].slice(0, MAX_RESULTS);
  }, [options, query]);

  function choose(option: CityOption | undefined) {
    if (!option) return;
    setOpen(false);
    setQuery("");
    router.push({ pathname: "/", query: { city: option.id } });
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      if (open && results.length > 0) {
        e.preventDefault();
        choose(results[active] ?? results[0]);
      }
    } else if (e.key === "Escape") {
      if (open) setOpen(false);
      else setQuery("");
    }
  }

  const expanded = open && results.length > 0;
  const activeId = expanded ? `${id}-opt-${results[active]?.id}` : undefined;

  return (
    <div className="relative">
      <label htmlFor={`${id}-input`} className="sr-only">
        {t("searchLabel")}
      </label>
      <input
        id={`${id}-input`}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={activeId}
        autoComplete="off"
        spellCheck={false}
        placeholder={t("placeholder")}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className="min-h-12 w-full rounded-pill bg-surface px-5 py-3 text-label backdrop-blur placeholder:text-muted"
      />
      <ul
        id={listId}
        role="listbox"
        aria-label={t("listLabel")}
        hidden={!expanded}
        className="absolute inset-x-0 top-full z-20 mt-2 max-h-80 overflow-y-auto rounded-card bg-surface-strong p-2 shadow-lg"
      >
        {results.map((o, i) => (
          <li
            key={o.id}
            id={`${id}-opt-${o.id}`}
            role="option"
            aria-selected={i === active}
            // mousedown, not click: keeps focus in the input so blur doesn't close the list first.
            onMouseDown={(e) => {
              e.preventDefault();
              choose(o);
            }}
            onMouseEnter={() => setActive(i)}
            className={`cursor-pointer rounded-pill px-4 py-3 text-label ${i === active ? "bg-pill font-semibold" : ""}`}
          >
            {o.label}
          </li>
        ))}
      </ul>
      <p className="sr-only" aria-live="polite">
        {open ? (query.trim() && results.length === 0 ? t("noMatch", { query: query.trim() }) : t("results", { count: results.length })) : ""}
      </p>
    </div>
  );
}
