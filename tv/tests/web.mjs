// Browser walk-through of the Matinee web UI (no torrent engine: films stream from archive.org).
// Serves ../www on a local port, drives it with the keyboard at 1920x1080 and saves screenshots to ./out.
//
//   cd tv/tests && npm i && node web.mjs            (CHROME=/path/to/chrome to override)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WWW = path.resolve(HERE, "../www");
const OUT = path.join(HERE, "out");
fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SCALE = +(process.env.SCALE || 1);

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png" };
const server = http.createServer((req, res) => {
  const p = path.join(WWW, decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/\/$/, "/index.html"));
  if (!p.startsWith(WWW) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--autoplay-policy=no-user-gesture-required", "--window-size=1920,1080"] });
const page = await browser.newPage();
await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: SCALE });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });

const results = [];
const ok = (name, pass, detail = "") => { results.push({ name, pass, detail }); console.log((pass ? "PASS " : "FAIL ") + name + (detail ? "  — " + detail : "")); };
const state = () => page.evaluate(() => window.__matinee.state());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function key(k, n = 1, gap = 140) { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await sleep(gap); } }
async function until(fn, ms = 30000, step = 300) { const t = Date.now(); for (;;) { const s = await state(); if (await fn(s)) return s; if (Date.now() - t > ms) return null; await sleep(step); } }
const shot = async (name) => { await sleep(700); await page.screenshot({ path: path.join(OUT, name + ".png") }); };

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  let s = await until((s) => s.shelves.filter((x) => x.state === "ok").length >= 6, 45000);
  ok("home shelves load", !!s, s ? s.shelves.map((x) => `${x.id}:${x.n}`).join(" ") : JSON.stringify((await state()).shelves));
  await shot("01-home");

  // Film details
  await key("ArrowRight", 2);
  s = await state();
  const filmFocus = s.focus;
  await key("Enter");
  s = await until((s) => s.screen === "details" && /Play|Resume/.test(s.focus || ""), 30000);
  ok("film details open with Play focused", !!s, s ? s.focus : "");
  await shot("02-details-film");
  await key("Escape");
  s = await until((s) => s.screen === "home");
  ok("back returns to Home on the same card", s && s.focus === filmFocus, s && s.focus);

  // Classic TV: the second shelf
  await key("ArrowDown");
  await sleep(400);
  s = await state();
  ok("second shelf is Classic TV", /TV/.test(s.focus || ""), s.focus);
  await key("Enter");
  s = await until((s) => s.screen === "details" && /Play|Resume/.test(s.focus || ""), 30000);
  ok("series details open", !!s, s && s.focus);
  await key("ArrowRight", 3);
  s = await state();
  ok("episode list takes focus", /^\d\d/.test(s.focus || ""), s.focus);
  await key("ArrowDown", 2);
  await shot("03-details-series");
  s = await state();
  const epFocus = s.focus;
  await key("Enter");
  s = await until((s) => s.player && s.player.started && s.player.t > 2, 60000, 500);
  ok("episode plays from archive.org", !!s, s ? `${s.player.mode} t=${s.player.t.toFixed(1)} ${s.player.w}x${s.player.h} ${s.player.file}` : JSON.stringify((await state()).player));
  if (s) {
    const t0 = s.player.t;
    await sleep(3000);
    const s2 = await state();
    ok("playback advances", s2.player.t > t0 + 1.5, `${t0.toFixed(1)} -> ${s2.player.t.toFixed(1)}`);
    await key("ArrowUp");
    await shot("04-player-osd");
    await key("ArrowRight", 3, 120);
    await sleep(1200);
    const s3 = await state();
    ok("seek forward", s3.player.t > s2.player.t + 20, `${s2.player.t.toFixed(1)} -> ${s3.player.t.toFixed(1)}`);
    await key("Enter");
    await sleep(500);
    ok("pause", (await state()).player.paused);
    await shot("05-player-paused");
  }
  await key("Escape");
  s = await until((s) => s.screen === "details" && !s.player);
  ok("back from player to details", !!s, s && s.focus);
  await shot("06-details-after");
  await key("Escape");
  s = await until((s) => s.screen === "home");
  s = await state();
  ok("Continue watching shelf appears", s.shelves[0].id === "continue", s.shelves.map((x) => x.id).join(","));
  await key("ArrowUp", 3);
  await sleep(500);
  await shot("07-home-continue");

  // Search via the rail (Home, Movies, Search)
  await key("ArrowLeft", 12, 90);
  s = await state();
  ok("rail opens", s.rail, s.focus);
  await key("ArrowDown", 2);
  await key("Enter");
  s = await until((s) => s.screen === "search");
  ok("search opens", !!s);
  await sleep(1500);
  // type "chaplin" with the on-screen keyboard: c is row 0 col 2
  await key("ArrowRight", 2);
  await key("Enter");
  for (const ch of "haplin") { await page.keyboard.press(ch); await sleep(60); }
  s = await until(async () => /results? for/.test(await page.$eval(".search h2", (e) => e.textContent)), 30000);
  const head = await page.$eval(".search h2", (e) => e.textContent);
  ok("search finds Chaplin", /results? for/.test(head), head);
  await key("ArrowRight", 6);
  await shot("08-search");

  // Saved and About
  await key("Escape");
  await sleep(400);
  await key("ArrowLeft", 8, 90);
  await key("ArrowDown", 3);
  await key("Enter");
  await sleep(800);
  s = await state();
  ok("Saved screen", s.screen === "downloads");
  await shot("09-saved-web");
  await key("ArrowLeft");
  await key("ArrowDown");
  await key("Enter");
  await sleep(800);
  s = await state();
  ok("About screen", s.screen === "about", s.focus);
  await shot("10-about");

  // Exit dialog from Home
  for (let i = 0; i < 4 && !(await state()).dialog; i++) { await key("Escape"); await sleep(350); }
  s = await state();
  ok("exit dialog at Home root", s.dialog, s.focus);
  await shot("11-exit");
  await key("Enter");

  // Layout: nothing spills past the stage
  const spill = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight);
  ok("no page overflow", spill);
} catch (e) {
  ok("test run", false, e.stack);
} finally {
  ok("no JS errors", errors.length === 0, errors.slice(0, 6).join(" | "));
  await browser.close();
  server.close();
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exitCode = failed ? 1 : 0;
}
