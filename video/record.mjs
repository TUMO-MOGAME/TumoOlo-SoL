// Records the Nearcast demo scenes from the LIVE site with headless Microsoft Edge (Playwright).
//
//   node record.mjs                     all scenes (s10 is a card made by build.py, so it isn't recorded)
//   node record.mjs --scenes s4,s6      only these scenes (s3/s4 still pick a market first)
//   node record.mjs --no-trade          everything except pressing Confirm (no devnet transaction)
//   node record.mjs --base http://localhost:3000
//
// Output: out/run-<ts>/<scene>.webm (+ a poster .png), out/run-<ts>.json (timings, cuts, trade signatures),
// and out/latest.json pointing at the run. Every run uses a fresh, throwaway browser profile.
//
// The trade scene uses the site's own "Use a test wallet" flow: a new burner wallet gets test mUSDC from the
// pm-AMM faucet and 0.01 devnet SOL from Nearcast's sponsor route (once per wallet, 3 per IP per hour). It makes
// REAL devnet trades with test money, capped at MAX_TRADES per run.
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { join } from "node:path";
import { VIDEO_DIR, parseScript } from "./lib/script.mjs";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PROOF_MARKET = "ChHh28qMEfCRczceiMe3SE6BdKEfoSXiHocq5LF131TG"; // Nairobi rain, Sat 28 Nov: settled YES on 3.00 mm
const PROOF_SETTLE_SIG = "5fPx53TjUYebyYWzhpTPkErzsdQ85Hkc4sMLBKsmnQhLnigZQBe3q9V2Q35BmFvpEgjR4ftBUwfWSGL8hYN1n5M7";
const REPO_README = "https://github.com/TUMO-MOGAME/TumoOlo-SoL";
// Solscan answers headless browsers with a Cloudflare bot check, so the recording shows the same accounts and
// transactions on the Solana Explorer (devnet). The site's own links still point at Solscan.
const explorer = (kind, id) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
const MAX_TRADES = 2;
const BUY_AMOUNT = "5"; // mUSDC (test money)
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };

// ---- arguments ----
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const BASE = opt("--base", "https://nearcast-mu.vercel.app").replace(/\/$/, "");
const NO_TRADE = flag("--no-trade");
const HEADED = flag("--headed");
const scriptScenes = parseScript();
const wanted = opt("--scenes", "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const sceneIds = scriptScenes.map((s) => s.id).filter((id) => id !== "s10" && (!wanted.length || wanted.includes(id)));

const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const OUT = join(VIDEO_DIR, "out");
const RUN_DIR = join(OUT, `run-${ts}`);
const RUN_JSON = join(OUT, `run-${ts}.json`);
mkdirSync(RUN_DIR, { recursive: true });

const run = {
  base: BASE,
  startedAt: new Date().toISOString(),
  browser: "Microsoft Edge (headless, fresh profile)",
  noTrade: NO_TRADE,
  market: null,
  wallet: null,
  trades: [],
  scenes: {},
};
const save = () => {
  writeFileSync(RUN_JSON, JSON.stringify(run, null, 2));
  writeFileSync(join(OUT, "latest.json"), JSON.stringify({ run: `run-${ts}.json`, dir: `run-${ts}` }, null, 2));
};
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// A visible cursor: headless recordings show none, so draw a dot that follows the mouse.
// It sets styles through the CSSOM, which the site's Content-Security-Policy allows.
const CURSOR_SCRIPT = () => {
  const make = () => {
    if (document.getElementById("__demo_cursor")) return;
    const c = document.createElement("div");
    c.id = "__demo_cursor";
    Object.assign(c.style, {
      position: "fixed", left: "0", top: "0", width: "22px", height: "22px", margin: "-11px 0 0 -11px",
      borderRadius: "50%", background: "rgba(0,0,0,.35)", border: "2px solid #fff", boxShadow: "0 1px 6px rgba(0,0,0,.4)",
      zIndex: "2147483647", pointerEvents: "none", transition: "transform .12s ease", transform: "translate(-100px,-100px)",
    });
    document.documentElement.appendChild(c);
    const pos = { x: -100, y: -100 };
    addEventListener("mousemove", (e) => { pos.x = e.clientX; pos.y = e.clientY; c.style.transform = `translate(${pos.x}px,${pos.y}px)`; }, true);
    addEventListener("mousedown", () => { c.style.transform = `translate(${pos.x}px,${pos.y}px) scale(.7)`; }, true);
    addEventListener("mouseup", () => { c.style.transform = `translate(${pos.x}px,${pos.y}px)`; }, true);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", make);
  else make();
};

// ---- scene recorder ----
let browser;
let storageState; // carries the test wallet (localStorage) from scene to scene
let mouse = { x: 640, y: 360 };

/**
 * Runs one scene in its own recorded context. The callback gets a `rec` helper:
 * - rec.ready():   marks the start of the useful footage (everything before it is cut)
 * - rec.wait(p):   awaits p; if it took long, the dull middle of the wait is cut in build.py
 * - rec.hold(ms):  a deliberate on-screen pause
 */
async function scene(id, { phone = false, carryState = true } = {}, fn) {
  const viewport = phone ? PHONE : DESKTOP;
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    isMobile: phone,
    hasTouch: phone,
    locale: "en-US",
    timezoneId: "Africa/Nairobi",
    colorScheme: "light",
    reducedMotion: "no-preference",
    storageState: carryState ? storageState : undefined,
    recordVideo: { dir: RUN_DIR, size: viewport },
  });
  await ctx.addInitScript(CURSOR_SCRIPT);
  const page = await ctx.newPage();
  const t0 = Date.now();
  const sec = () => (Date.now() - t0) / 1000;
  const info = { file: null, phone, trimStart: 0, cuts: [], marks: [], ok: false, error: null, length: 0 };
  run.scenes[id] = info;
  const rec = {
    page,
    ready() { info.trimStart = sec(); info.marks.push({ t: info.trimStart, label: "ready" }); },
    mark(label) { info.marks.push({ t: sec(), label }); },
    async hold(ms) { await page.waitForTimeout(ms); },
    async wait(promise, label = "wait", keep = 0.7) {
      const a = sec();
      const v = await promise;
      const b = sec();
      if (b - a > 2 * keep + 0.5) info.cuts.push([+(a + keep).toFixed(2), +(b - keep).toFixed(2), label]);
      return v;
    },
  };
  mouse = { x: viewport.width / 2, y: viewport.height / 2 };
  log(`scene ${id}: recording${phone ? " (phone 390×844)" : ""}`);
  try {
    await fn(rec);
    info.ok = true;
    if (carryState) storageState = await ctx.storageState();
  } catch (e) {
    info.error = String(e?.message ?? e).split("\n")[0];
    log(`scene ${id}: FAILED: ${info.error}`);
    await page.screenshot({ path: join(RUN_DIR, `${id}-failed.png`) }).catch(() => {});
  }
  info.length = +sec().toFixed(2);
  await page.screenshot({ path: join(RUN_DIR, `${id}.png`) }).catch(() => {});
  const video = page.video();
  await ctx.close();
  if (video) {
    const src = await video.path();
    const dst = join(RUN_DIR, `${id}.webm`);
    if (existsSync(src)) renameSync(src, dst);
    info.file = `run-${ts}/${id}.webm`;
  }
  save();
  log(`scene ${id}: ${info.ok ? "ok" : "failed"}, ${info.length}s raw, ${info.cuts.length} cut(s)`);
}

// ---- gestures ----
async function moveTo(page, locator, steps = 18, fx = 0.5) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no box");
  // fx < 0 parks the cursor just left of the element, so the dot never covers the words.
  const x = fx < 0 ? Math.max(8, box.x - 24) : box.x + box.width * fx;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y, { steps });
  mouse = { x, y };
}
async function clickVisibly(page, locator, { phone = false } = {}) {
  await locator.waitFor({ state: "visible", timeout: 30_000 });
  if (phone) {
    await locator.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await locator.tap();
    return;
  }
  await moveTo(page, locator);
  await page.waitForTimeout(250);
  await locator.click();
}
/** Scrolls smoothly so the element sits near the top third of the screen. */
async function scrollToEl(page, locator, ms = 1200) {
  await locator.waitFor({ state: "attached", timeout: 30_000 });
  await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + r.top - window.innerHeight * 0.18, behavior: "smooth" });
  });
  await page.waitForTimeout(ms);
}
async function scrollBy(page, dy, ms = 1200) {
  await page.evaluate((d) => window.scrollBy({ top: d, behavior: "smooth" }), dy);
  await page.waitForTimeout(ms);
}
async function gotoReady(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready);
}

// ---- pick an open Nairobi market to trade (not recorded) ----
async function pickMarket() {
  const ctx = await browser.newContext({ viewport: DESKTOP });
  const page = await ctx.newPage();
  try {
    await gotoReady(page, `${BASE}/en?city=nairobi`);
    const links = await page.$$eval("a[href*='/m/']", (as) =>
      as.map((a) => ({ href: a.getAttribute("href"), text: a.innerText.replace(/\s+/g, " ").trim() })),
    );
    const seen = new Set();
    // Prefer a rain market priced between 15% and 85%: a YES at 100% makes a dull, pointless trade.
    const pct = (t) => Number(t.match(/(\d+)%/)?.[1] ?? 50);
    const score = (l) => (pct(l.text) >= 15 && pct(l.text) <= 85 ? 2 : 0) + (/rain/i.test(l.text) ? 1 : 0);
    const cands = links
      .filter((l) => /nairobi/i.test(l.text) && !l.href.includes(PROOF_MARKET) && !seen.has(l.href) && seen.add(l.href))
      .sort((a, b) => score(b) - score(a));
    for (const c of cands) {
      await gotoReady(page, BASE + c.href);
      await page.getByText("Open for trading").first().waitFor({ timeout: 15_000 }).catch(() => {});
      const body = await page.evaluate(() => document.body.innerText);
      if (!body.includes("Open for trading")) continue;
      const d = body.match(/Trading ends in (\d+) d/);
      const h = body.match(/Trading ends in (\d+) h/);
      if (!(d || (h && Number(h[1]) >= 2))) continue; // leave time to trade and to settle later
      const question = (body.match(/Will [^\n?]+\?/) || [c.text])[0];
      return { id: c.href.split("/m/")[1], href: c.href, question };
    }
    throw new Error("no open Nairobi market with ≥2 h left");
  } finally {
    await ctx.close();
  }
}

// ---- scenes ----
const SCENES = {
  async s1(rec) {
    const { page } = rec;
    await gotoReady(page, `${BASE}/en`);
    rec.ready();
    await page.mouse.move(900, 420, { steps: 20 });
    await rec.hold(6500); // the city word rotates
    await scrollToEl(page, page.getByRole("heading", { name: "Moving today" }), 1600);
    await rec.hold(7000);
  },

  async s2(rec) {
    const { page } = rec;
    await gotoReady(page, `${BASE}/en`);
    rec.ready();
    await rec.hold(800);
    const box = page.getByRole("combobox", { name: "Search your city" });
    await clickVisibly(page, box);
    await box.pressSequentially("Nairobi", { delay: 140 });
    const option = page.getByRole("option", { name: /Nairobi/ }).first();
    await option.waitFor({ timeout: 10_000 });
    await rec.hold(700);
    await clickVisibly(page, option);
    await rec.wait(page.getByRole("heading", { name: "Markets in Nairobi" }).waitFor({ timeout: 30_000 }), "load city");
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    await rec.hold(3500);
    await scrollToEl(page, page.getByRole("heading", { name: "All markets for Nairobi" }), 1500);
    await rec.hold(5000);
  },

  async s3(rec) {
    const { page } = rec;
    await gotoReady(page, `${BASE}/en?city=nairobi`);
    await scrollToEl(page, page.getByRole("heading", { name: "All markets for Nairobi" }), 300);
    rec.ready();
    await rec.hold(1200);
    await clickVisibly(page, page.locator(`a[href="${run.market.href}"]`).last());
    await rec.wait(page.waitForURL(`**/m/${run.market.id}`, { timeout: 30_000 }), "open market");
    await page.getByText("Open for trading").first().waitFor({ timeout: 20_000 });
    await page.mouse.move(400, 420, { steps: 15 });
    await rec.hold(4000);
    await scrollToEl(page, page.getByRole("heading", { name: "The rule" }), 1400);
    await rec.hold(3500);
    await scrollToEl(page, page.getByRole("heading", { name: "Where the answer comes from" }), 1400);
    await moveTo(page, page.getByRole("link", { name: /Open the pinned data source/ }), 18, -1);
    await rec.hold(4000);
  },

  async s4(rec) {
    const { page } = rec;
    await gotoReady(page, BASE + run.market.href);
    const trade = page.locator("#trade");
    await scrollToEl(page, trade, 300);
    rec.ready();
    await rec.hold(1200);
    await clickVisibly(page, page.getByRole("button", { name: "Use a test wallet" }).first());
    // Funding: faucet mUSDC, then the sponsor's 0.01 SOL. The pill shows the balance once it lands.
    await rec.wait(
      page.waitForFunction(
        () => {
          const m = (document.querySelector("header")?.innerText ?? "").match(/([\d,.]+)\s*mUSDC/);
          return m && Number(m[1].replace(/,/g, "")) > 0;
        },
        null,
        { timeout: 90_000 },
      ),
      "test wallet funding",
    );
    await clickVisibly(page, trade.getByRole("button", { name: "Buy", exact: true }));
    await clickVisibly(page, trade.getByRole("button", { name: /^YES/ } /* accessible name is e.g. "YES74.9%" */));
    const amount = trade.locator("#trade-amount");
    await clickVisibly(page, amount);
    await amount.fill("");
    await amount.pressSequentially(BUY_AMOUNT, { delay: 200 });
    const confirm = trade.getByRole("button", { name: /^Confirm:/ });
    await rec.wait(
      page.waitForFunction(
        () => {
          const b = [...document.querySelectorAll("#trade button")].find((x) => x.textContent?.startsWith("Confirm:"));
          return b && !b.disabled && document.querySelector("#trade")?.innerText.includes("Live quote");
        },
        null,
        { timeout: 90_000 },
      ),
      "live quote + fee sponsor",
    );
    await page.waitForTimeout(400);
    const trade_txt = await trade.innerText();
    if (/needs a little devnet SOL/.test(trade_txt)) throw new Error("test wallet has no devnet SOL (sponsor did not fund it)");
    await scrollToEl(page, page.getByRole("heading", { name: "Your quote" }), 900);
    await rec.hold(3500);
    if (NO_TRADE) {
      await moveTo(page, confirm);
      await rec.hold(3000);
      rec.mark("no-trade: stopped before Confirm");
      return;
    }
    if (run.trades.length >= MAX_TRADES) throw new Error(`trade budget (${MAX_TRADES}) used up`);
    run.wallet = await page.evaluate(() => document.querySelector("header button[aria-label^='Wallet ']")?.getAttribute("aria-label") ?? null);
    await clickVisibly(page, confirm);
    rec.mark("confirm pressed");
    const done = page.getByText("Done. Your trade is on devnet.");
    await rec.wait(done.waitFor({ timeout: 90_000 }), "sign + confirm");
    const href = await page.getByRole("link", { name: /View the transaction/ }).first().getAttribute("href");
    const sig = href?.match(/\/tx\/([1-9A-HJ-NP-Za-km-z]{60,90})/)?.[1] ?? null;
    run.trades.push({ scene: "s4", kind: "buy", side: "YES", amount: `${BUY_AMOUNT} mUSDC`, market: run.market.id, question: run.market.question, signature: sig, at: new Date().toISOString() });
    save();
    log(`trade signature: ${sig}`);
    await scrollToEl(page, done, 800);
    await moveTo(page, page.getByRole("link", { name: /View the transaction/ }).first());
    await rec.hold(3500);
    if (sig) {
      await rec.wait(gotoReady(page, explorer("tx", sig)), "explorer load", 0.3);
      await page.getByText(/Success|Finalized|Confirmed/).first().waitFor({ timeout: 30_000 }).catch(() => {});
      await rec.hold(5500);
    }
  },

  async s5(rec) {
    const { page } = rec;
    const opts = { phone: true };
    await gotoReady(page, `${BASE}/en`);
    rec.ready();
    await rec.hold(1500);
    const box = page.getByRole("combobox", { name: "Search your city" });
    await clickVisibly(page, box, opts);
    await box.pressSequentially("Nair", { delay: 150 });
    await clickVisibly(page, page.getByRole("option", { name: /Nairobi/ }).first(), opts);
    await rec.wait(page.getByRole("heading", { name: "Markets in Nairobi" }).waitFor({ timeout: 30_000 }), "load city");
    await rec.hold(1500);
    await scrollToEl(page, page.getByRole("heading", { name: "All markets for Nairobi" }), 1200);
    await rec.hold(1000);
    await clickVisibly(page, page.locator(`a[href="${run.market.href}"]`).last(), opts);
    await rec.wait(page.waitForURL(`**/m/${run.market.id}`, { timeout: 30_000 }), "open market");
    await rec.hold(2500);
    await scrollToEl(page, page.locator("#trade"), 1500);
    await rec.hold(3500);
  },

  async s6(rec) {
    const { page } = rec;
    await gotoReady(page, `${BASE}/en/m/${PROOF_MARKET}`);
    await page.getByText(/Settled: the reading was/).waitFor({ timeout: 30_000 });
    rec.ready();
    await moveTo(page, page.getByText(/Settled: the reading was/), 18, -1);
    await rec.hold(4500);
    await scrollToEl(page, page.getByRole("heading", { name: "The rule" }), 1400);
    await rec.hold(3000);
    await scrollToEl(page, page.getByRole("heading", { name: "Where the answer comes from" }), 1200);
    await rec.hold(3000);
    await rec.wait(gotoReady(page, explorer("address", PROOF_MARKET)), "explorer load", 0.3);
    await rec.wait(page.getByText(/Assigned Program Id/i).first().waitFor({ timeout: 15_000 }).catch(() => {}), "explorer account", 0.3);
    await rec.hold(3000);
    const row = page.getByText(PROOF_SETTLE_SIG.slice(0, 5)).first();
    await rec.wait(row.waitFor({ timeout: 15_000 }).catch(() => {}), "explorer history", 0.3);
    await scrollToEl(page, page.getByText("Transaction History").first(), 1400);
    if (await row.isVisible().catch(() => false)) await moveTo(page, row, 18, -1);
    await rec.hold(4500);
  },

  async s7(rec) {
    const { page } = rec;
    await gotoReady(page, REPO_README);
    const heading = page.locator("#user-content-oracle-route-status, h2:has-text('Oracle route status')").first();
    await heading.waitFor({ state: "attached", timeout: 30_000 });
    await heading.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.evaluate(() => window.scrollBy(0, -60));
    await page.waitForTimeout(400);
    rec.ready();
    await rec.hold(3000);
    const shipped = page.getByText(/Shipped route: Plan B/).first();
    await scrollToEl(page, shipped, 1600);
    await moveTo(page, shipped, 18, -1);
    await rec.hold(9000);
  },

  async s8(rec) {
    const { page } = rec;
    await gotoReady(page, `${BASE}/en?city=nairobi`);
    await scrollToEl(page, page.getByRole("heading", { name: "Moving today" }), 300);
    rec.ready();
    await page.mouse.move(640, 400, { steps: 10 });
    await rec.hold(3000);
    for (let i = 0; i < 5; i++) {
      await scrollBy(page, 260, 1400);
      await rec.hold(1600);
    }
  },

  async s9(rec) {
    const { page } = rec;
    await gotoReady(page, `${BASE}/en?city=nairobi`);
    const configured = await page.evaluate(async () => (await fetch("/api/agent/token", { cache: "no-store" })).status === 200).catch(() => false);
    run.voiceConfigured = configured;
    rec.ready();
    const btn = page.getByRole("button", { name: /Talk to Nearcast/ }).first();
    await rec.hold(1500);
    await moveTo(page, btn, 30, 0.1);
    await rec.hold(2500);
    if (configured) {
      await btn.click();
      await rec.hold(8000);
    } else {
      rec.mark("voice not configured: button shown only");
      await rec.hold(6000);
    }
  },
};

// ---- main ----
browser = await chromium.launch({
  executablePath: EDGE,
  headless: !HEADED,
  args: ["--hide-scrollbars", "--force-color-profile=srgb", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
try {
  log(`recording ${sceneIds.join(", ")} from ${BASE}${NO_TRADE ? " (no trade)" : ""}`);
  if (sceneIds.some((id) => ["s3", "s4", "s5"].includes(id))) {
    run.market = await pickMarket();
    log(`market: ${run.market.question} (${run.market.id})`);
    save();
  }
  for (const id of sceneIds) {
    if (!SCENES[id]) {
      log(`scene ${id}: no recorder (card or unknown), skipped`);
      continue;
    }
    const phone = id === "s5";
    await scene(id, { phone, carryState: !phone }, SCENES[id]);
  }
} finally {
  run.finishedAt = new Date().toISOString();
  save();
  await browser.close();
}
const failed = Object.entries(run.scenes).filter(([, s]) => !s.ok).map(([id]) => id);
log(`done → ${RUN_JSON}`);
log(`trades: ${run.trades.map((t) => t.signature).join(", ") || "none"}`);
if (failed.length) {
  log(`failed scenes: ${failed.join(", ")}`);
  process.exitCode = 1;
}
