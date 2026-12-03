// Shared helpers for the browser tests.
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");
const URL_ = "http://127.0.0.1:8123/";
let ok = 0, bad = 0;
const t = (n, c, x = "") => { (c ? ok++ : bad++); console.log(c ? "ok   " : "FAIL ", n, c ? "" : x); };
const done = () => { console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0); };
// Fresh random passwords for the emulator, written by make_fixtures.py into build/dist (never committed).
const PW = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "dist", "fixtures", "test_pw.json"), "utf8"));

async function launch() { return chromium.launch(); }

// A new browser context, optionally signed in as a person. The first visit tour is marked as seen unless tour is true.
async function newPage(browser, who, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 900 }, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"], deviceScaleFactor: 1 });
  if (!opts.tour) await ctx.addInitScript(() => { try { localStorage.setItem("cr_tour_done", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { console.log("PAGEERROR", e.message); bad++; });
  await page.goto(URL_);
  if (who) await signIn(page, who);
  return { ctx, page };
}

async function signIn(page, who, pw) {
  await page.fill("#login-name", who);
  await page.fill("#login-pw", pw || PW[who]);
  await page.click("#login-go");
  await page.waitForSelector("#feed .post", { timeout: 20000 });
}

let axeSrc;
async function axe(page, label, opts = {}) {
  axeSrc = axeSrc || fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
  await page.evaluate(axeSrc);
  const r = await page.evaluate((o) => axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"], ...o }), opts.run || {});
  const v = r.violations.filter((x) => !(opts.skip || []).includes(x.id));
  t(`accessibility scan: ${label}`, v.length === 0, v.map((x) => `${x.id} (${x.nodes.length}): ${x.nodes[0].html.slice(0, 120)} :: ${x.nodes[0].failureSummary.replace(/\n/g, " ").slice(0, 200)}`).join(" | "));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = { launch, newPage, signIn, axe, t, done, sleep, URL_, PW };
