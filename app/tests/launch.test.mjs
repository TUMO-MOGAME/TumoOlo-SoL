// Launch-standard checks: sitemap, robots, security headers / CSP, legal placeholders. Run with `pnpm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

register("./helpers/ts-hooks.mjs", import.meta.url);

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, "..");
const LOCALES = ["en", "es", "fr", "pt", "ar", "hi", "zh", "sw"];
const SITE = "https://nearcast.example";
process.env.NEXT_PUBLIC_SITE_URL = `${SITE}/`; // trailing slash is trimmed

const { default: sitemap } = await import("../src/app/sitemap.ts");
const { default: robots } = await import("../src/app/robots.ts");
const config = await import("../next.config.ts");

test("routing still has exactly the 8 locales the sitemap test expects", async () => {
  const { locales } = await import("../src/i18n/routing.ts");
  assert.deepEqual([...locales].sort(), [...LOCALES].sort());
});

test("sitemap lists home and privacy in every locale, with hreflang alternates", () => {
  const urls = sitemap().map((e) => e.url);
  for (const l of LOCALES) {
    assert.ok(urls.includes(`${SITE}/${l}`), `missing home for ${l}`);
    assert.ok(urls.includes(`${SITE}/${l}/privacy`), `missing privacy for ${l}`);
  }
  assert.equal(new Set(urls).size, urls.length, "duplicate sitemap URLs");
  for (const e of sitemap()) {
    assert.equal(Object.keys(e.alternates.languages).length, LOCALES.length + 1, "every locale + x-default");
  }
});

test("robots allows / and points at the sitemap", () => {
  const r = robots();
  const rules = [r.rules].flat();
  assert.ok(rules.some((x) => x.userAgent === "*" && [x.allow].flat().includes("/")));
  assert.ok(!rules.some((x) => [x.disallow].flat().includes("/")), "must not disallow the whole site");
  assert.equal(r.sitemap, `${SITE}/sitemap.xml`);
});

test("pageMetadata sets canonical, hreflang and Open Graph URL", async () => {
  const { pageMetadata } = await import("../src/lib/seo.ts");
  const m = pageMetadata({ locale: "fr", path: "/privacy", title: "t", description: "d" });
  assert.equal(m.alternates.canonical, `${SITE}/fr/privacy`);
  assert.equal(m.alternates.languages["x-default"], `${SITE}/en/privacy`);
  assert.equal(m.openGraph.url, `${SITE}/fr/privacy`);
  assert.equal(m.openGraph.locale, "fr_FR");
});

const REQUIRED_CONNECT = [
  "https://api.devnet.solana.com",
  "wss://api.devnet.solana.com",
  "https://devnet.rpc.orbitflare.com",
  "wss://devnet.rpc.orbitflare.com",
  "https://pm-amm-devnet.vercel.app",
  "https://api.elevenlabs.io",
  "wss://api.elevenlabs.io",
];

function directive(csp, name) {
  const d = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith(`${name} `));
  assert.ok(d, `CSP is missing ${name}`);
  return d.split(/\s+/).slice(1);
}

test("production CSP allows the required hosts and no 'unsafe-eval'", () => {
  const csp = config.contentSecurityPolicy({ dev: false });
  const connect = directive(csp, "connect-src");
  for (const h of REQUIRED_CONNECT) assert.ok(connect.includes(h), `connect-src lacks ${h}`);
  assert.ok(!csp.includes("unsafe-eval"), "no 'unsafe-eval' in production");
  assert.deepEqual(directive(csp, "frame-ancestors"), ["'none'"]);
  assert.deepEqual(directive(csp, "object-src"), ["'none'"]);
  assert.ok(!/mainnet/i.test(csp), "devnet only");
});

test("dev CSP adds 'unsafe-eval' only for React's dev tooling", () => {
  assert.ok(directive(config.contentSecurityPolicy({ dev: true }), "script-src").includes("'unsafe-eval'"));
});

test("next.config sends the security headers on every path", async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  const rules = await config.default.headers();
  process.env.NODE_ENV = prevEnv;
  const all = rules.find((r) => r.source === "/:path*");
  assert.ok(all, "no catch-all header rule");
  const h = Object.fromEntries(all.headers.map((x) => [x.key.toLowerCase(), x.value]));
  assert.match(h["strict-transport-security"], /max-age=\d{8,}/);
  assert.equal(h["x-content-type-options"], "nosniff");
  assert.ok(h["referrer-policy"]);
  assert.match(h["permissions-policy"], /geolocation=\(self\)/);
  assert.match(h["permissions-policy"], /microphone=\(self\)/);
  assert.match(h["permissions-policy"], /camera=\(\)/);
  assert.ok(!h["content-security-policy"].includes("unsafe-eval"));
});

test("legal and privacy copy has every ECTA / POPIA field (placeholders until Tumo fills them)", () => {
  const en = JSON.parse(readFileSync(join(app, "src/content/messages/en.json"), "utf8"));
  for (const k of ["legalName", "legalStatus", "registration", "address", "phone", "email", "infoOfficerName", "infoOfficerEmail"]) {
    assert.ok(en.legal?.[k], `legal.${k} missing`);
  }
  assert.ok(en.legal.testMoney && en.legal.privacy && en.legal.openMeteoLicence === "CC BY 4.0");
  assert.match(en.privacy.template, /legal adviser/i);
  const text = JSON.stringify(en.privacy);
  for (const needle of ["{legalName}", "{infoOfficerName}", "Information Regulator", "Vercel", "OrbitFlare", "ElevenLabs", "Open-Meteo", "Frankfurter"]) {
    assert.ok(text.includes(needle), `privacy policy should mention ${needle}`);
  }
  // Switchboard isn't called (keeper route), so it isn't an operator; our own fee sponsor's per-IP limit is disclosed.
  assert.ok(!text.includes("Switchboard"), "privacy policy should not list Switchboard as an operator");
  assert.match(en.privacy.sections.collect.items.faucet, /our own server also uses your IP address/);
  assert.ok(en.notFound?.title && en.notFound?.home);
});
