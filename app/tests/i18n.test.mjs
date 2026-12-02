// Translations: every locale has exactly the English keys, the same ICU placeholders, valid ICU syntax for its
// own plural rules, and the brand / product names untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { locales } from "../src/i18n/routing.ts";

// intl-messageformat is a dependency of next-intl (via use-intl); resolve it through that chain under pnpm.
const requireFromNextIntl = createRequire(createRequire(import.meta.url).resolve("next-intl"));
const requireFromUseIntl = createRequire(requireFromNextIntl.resolve("use-intl"));
const { IntlMessageFormat } = requireFromUseIntl("intl-messageformat");
const { parse, TYPE } = requireFromUseIntl(requireFromUseIntl.resolve("@formatjs/icu-messageformat-parser", {
  paths: [dirname(requireFromUseIntl.resolve("intl-messageformat"))],
}));

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "..", "src/content/messages");
const load = (l) => JSON.parse(readFileSync(join(dir, `${l}.json`), "utf8"));
const en = load("en");
const others = locales.filter((l) => l !== "en");

const flatten = (o, pre = "") =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? flatten(v, `${pre}${k}.`) : [[`${pre}${k}`, v]]));
const enFlat = new Map(flatten(en));

/** Every argument name used in a message, including inside plural / select branches. */
function argNames(message, locale) {
  const names = new Set();
  const walk = (els) => {
    for (const el of els) {
      if (el.type === TYPE.literal || el.type === TYPE.pound) continue;
      if ("value" in el && typeof el.value === "string") names.add(el.value);
      if (el.options) for (const opt of Object.values(el.options)) walk(opt.value);
      if (el.children) walk(el.children);
    }
  };
  walk(parse(message, { locale: new Intl.Locale(locale) }));
  return [...names].sort();
}

const BRANDS = [
  "Nearcast", "PREDICT", "pm-AMM", "Solana", "Open-Meteo", "Frankfurter", "Switchboard", "Phantom", "Solflare",
  "Backpack", "mUSDC", "SOL", "USD", "Solscan", "ElevenLabs", "Vercel", "OrbitFlare", "POPIA", "findMarkets", "CC BY 4.0",
];

test("English has the machine-translation notice key", () => {
  assert.ok(en.meta.machineTranslated);
});

for (const locale of others) {
  const flat = new Map(flatten(load(locale)));

  test(`${locale}: exactly the same keys as English`, () => {
    const missing = [...enFlat.keys()].filter((k) => !flat.has(k));
    const extra = [...flat.keys()].filter((k) => !enFlat.has(k));
    assert.deepEqual({ missing, extra }, { missing: [], extra: [] });
    for (const [k, v] of flat) assert.equal(typeof v, "string", `${k} should be a string`);
  });

  test(`${locale}: every string parses as ICU and keeps English's placeholders`, () => {
    for (const [k, enValue] of enFlat) {
      const value = flat.get(k);
      if (typeof value !== "string") continue;
      assert.doesNotThrow(() => new IntlMessageFormat(value, locale), `${locale} ${k} is not valid ICU`);
      assert.deepEqual(argNames(value, locale), argNames(enValue, "en"), `${locale} ${k} placeholders differ`);
    }
  });

  test(`${locale}: plural branches only use categories that exist in the locale`, () => {
    const cats = new Set(new Intl.PluralRules(locale).resolvedOptions().pluralCategories);
    for (const [k, value] of flat) {
      const walk = (els) => {
        for (const el of els) {
          if (el.type !== TYPE.plural || !el.options) continue;
          for (const [sel, opt] of Object.entries(el.options)) {
            if (!sel.startsWith("=")) assert.ok(cats.has(sel), `${locale} ${k}: "${sel}" is not a ${locale} plural category`);
            walk(opt.value);
          }
          assert.ok("other" in el.options, `${locale} ${k}: plural needs an "other" branch`);
        }
      };
      walk(parse(value, { locale: new Intl.Locale(locale) }));
    }
  });

  test(`${locale}: brand and product names are kept as in English`, () => {
    for (const [k, enValue] of enFlat) {
      const value = flat.get(k) ?? "";
      for (const b of BRANDS) {
        if (enValue.includes(b)) assert.ok(value.includes(b), `${locale} ${k} should keep "${b}"`);
      }
    }
  });

  test(`${locale}: [square-bracket] placeholders in legal and privacy are copied unchanged`, () => {
    for (const [k, enValue] of enFlat) {
      if (!k.startsWith("legal.") && !k.startsWith("privacy.")) continue;
      for (const ph of enValue.match(/\[[^\]]+\]/g) ?? []) {
        if (ph === "[square brackets]") continue; // describes the convention; translated
        assert.ok(flat.get(k).includes(ph), `${locale} ${k} should keep "${ph}"`);
      }
    }
  });

  test(`${locale}: the city cycle has the same number of comma-separated names`, () => {
    assert.equal(flat.get("home.cities").split(",").length, enFlat.get("home.cities").split(",").length);
  });
}
