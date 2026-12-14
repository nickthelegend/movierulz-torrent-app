import { connect, key, sleep, toShelf, state } from "./dev.mjs";
const EP = +(process.argv[2] || 4);
const { b, page } = await connect();
await toShelf(page, "tv");
await key("ok");
for (let i = 0; i < 40 && !/Play|Resume/.test((await state(page)).focus || ""); i++) await sleep(500);
await key("right", 3); await key("down", EP - 1, 200);
console.log("episode:", (await state(page)).focus);
const t0 = Date.now();
await key("ok");
for (let i = 0; i < 24; i++) {
  await sleep(2000);
  const s = await state(page);
  const dbg = s.player ? await page.evaluate(async (src) => { const u = new URL(src); return (await fetch(u.origin + "/debug" + u.pathname.slice(2))).text(); }, s.player.src).catch((e) => "dbg err " + e.message) : "";
  console.log(`--- ${((Date.now() - t0) / 1000).toFixed(0)}s started=${s.player?.started} t=${s.player?.t?.toFixed(1)}\n${dbg.split("\n").map((l) => l.slice(0, 260)).join("\n")}`);
  if (s.player?.started && s.player.t > 3) break;
}
b.disconnect();
