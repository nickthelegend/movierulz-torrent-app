import { connect, key, sleep, state, screencap, toShelf } from "./dev.mjs";
const { b, page } = await connect();
await toShelf(page, "cartoons");
await key("ok");
for (let i = 0; i < 40 && !/Play|Resume/.test((await state(page)).focus || ""); i++) await sleep(500);
console.log("kicker:", await page.$eval(".details [data-r=kick]", (e) => e.textContent).catch(async () => (await page.evaluate(() => [...document.querySelectorAll(".details *")].find((e) => /film|series|parts/i.test(e.textContent) && e.children.length === 0)?.textContent))));
screencap("out/device/14-details-short.png");
await key("ok");
for (let i = 0; i < 6; i++) { await sleep(700); const w = await page.$eval("#stage", (e) => e.innerText.match(/(KB\/s|MB\/s|Connecting)[^\n]*/)?.[0]).catch(() => null); if (w) { console.log("wait:", w); break; } }
let s; for (let i = 0; i < 60; i++) { await sleep(1000); s = await state(page); if (s.player?.started && s.player.t > 1) break; }
console.log("playing:", s.player?.mode, s.player?.file, s.player?.t?.toFixed(1));
await key("back"); await sleep(800);
b.disconnect();
