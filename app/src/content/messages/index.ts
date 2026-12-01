import en from "./en.json";

export type Messages = typeof en;

type Tree = { [key: string]: string | Tree };

function merge(base: Tree, over: Tree): Tree {
  const out: Tree = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const b = out[k];
    out[k] = typeof v === "object" && typeof b === "object" ? merge(b, v) : v;
  }
  return out;
}

/** English is the source of truth; other locales override only the keys they have translated. */
export async function loadMessages(locale: string): Promise<Messages> {
  if (locale === "en") return en;
  const translated = ((await import(`./${locale}.json`)).default ?? {}) as Tree;
  return merge(en as Tree, translated) as Messages;
}
