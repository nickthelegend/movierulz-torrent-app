import { connect, key, sleep, state, screencap } from "./dev.mjs";
const { b, page } = await connect();
await key("left"); await key("down", 2); await key("ok"); await sleep(1200);
console.log("screen", (await state(page)).screen);
const t0 = Date.now();
for (let i = 0; i < 90; i++) {
  const st = await page.evaluate(() => JSON.parse(window.MatineeNative.status()).find((x) => /popeye/i.test(x.info.title)));
  const row = await page.$eval(".dl .row .r-stat", (e) => e.textContent).catch(() => "-");
  if (i % 4 === 0 || st.done >= st.size) console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s ${st.done}/${st.size} bt=${st.rate} http=${st.http} peers=${st.peers} | ${row}`);
  if (i === 8) screencap("out/device/07-saved-progress.png");
  if (st.size && st.done >= st.size) break;
  await sleep(1000);
}
await sleep(1500);
screencap("out/device/08-saved-done.png");
console.log("row:", await page.$eval(".dl .row .r-stat", (e) => e.textContent), "|", await page.$eval(".dl .store", (e) => e.textContent));
b.disconnect();
