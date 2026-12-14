import { connect, key, sleep, state, screencap, adb, toShelf } from "./dev.mjs";
const fwd = () => { const pid = adb("shell", "pidof", "com.nickthelegend.matinee").trim(); adb("forward", "tcp:9333", "localabstract:webview_devtools_remote_" + pid); };
adb("shell", "am", "start", "-n", "com.nickthelegend.matinee/.MainActivity");
await sleep(9000); fwd();
const { b, page } = await connect();
const errs = []; page.on("pageerror", (e) => errs.push(e.message)); page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
const until = async (fn, ms) => { const t = Date.now(); for (;;) { const s = await state(page); if (fn(s)) return s; if (Date.now() - t > ms) return s; await sleep(500); } };
// Search with the on-screen keyboard
await key("left"); await key("down"); await key("ok"); await sleep(1200);
const L = "abcdefghijklmnopqrstuvwxyz1234567890"; let r = 0, c = 0;
for (const ch of "detour") {
  const i = L.indexOf(ch), tr = Math.floor(i / 6), tc = i % 6;
  if (tr > r) await key("down", tr - r, 150); else if (tr < r) await key("up", r - tr, 150);
  if (tc > c) await key("right", tc - c, 150); else if (tc < c) await key("left", c - tc, 150);
  r = tr; c = tc; await key("ok", 1, 200);
}
let s = await until(() => false, 1500);
const head = await page.$eval(".search h2", (e) => e.textContent);
for (let i = 0; i < 30 && !/results? for/.test(await page.$eval(".search h2", (e) => e.textContent)); i++) await sleep(500);
console.log("search:", await page.$eval(".search .s-field", (e) => e.textContent.trim()), "|", await page.$eval(".search h2", (e) => e.textContent));
await key("right", 6, 150);
console.log("result focus:", (await state(page)).focus);
screencap("out/device/11-search.png");
await key("ok");
s = await until((s) => /Play|Resume/.test(s.focus || ""), 20000);
console.log("details:", s.focus);
const t0 = Date.now();
await key("ok");
s = await until((s) => s.player && s.player.started && s.player.t > 2, 90000);
console.log(`film: ${((Date.now() - t0) / 1000).toFixed(1)}s mode=${s.player?.mode} ${s.player?.w}x${s.player?.h} file=${s.player?.file} net="${await page.$eval("#pNet", (e) => e.textContent)}"`);
await key("playpause"); await sleep(800);
console.log("after play/pause key: paused =", (await state(page)).player.paused);
await key("playpause"); await sleep(1500);
console.log("again: paused =", (await state(page)).player.paused, "t =", (await state(page)).player.t.toFixed(1));
await key("back"); await sleep(1000);
// Up next on a series
await key("back"); await sleep(600); await key("back"); await sleep(800);
await toShelf(page, "tv");
await key("ok");
s = await until((s) => /Play|Resume/.test(s.focus || ""), 20000);
await key("right", 3); await key("up", 20, 80);
console.log("episode:", (await state(page)).focus);
await key("ok");
s = await until((s) => s.player && s.player.started && s.player.t > 1, 90000);
console.log("ep1 playing", s.player.file, "d=", s.player.d.toFixed(0));
for (let i = 0; i < 40; i++) { await key("right", 1, 90); }
await sleep(1500);
s = await until((s) => s.player && s.player.card, 90000);
console.log("up next card:", s.player.card, "|", await page.$eval("#pCard", (e) => e.textContent.replace(/\s+/g, " ").trim()));
screencap("out/device/12-up-next.png");
s = await until((s) => s.player && !s.player.card && /s01e02/.test(s.player.file) && s.player.started, 60000);
console.log("auto-played:", s.player.file, "started", s.player.started, "t", s.player.t.toFixed(1));
await key("back"); await sleep(800);
console.log("errors:", errs);
b.disconnect();
