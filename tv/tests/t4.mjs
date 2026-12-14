import { connect, key, sleep, state, toShelf, screencap } from "./dev.mjs";
const { b, page } = await connect();
const errs = []; page.on("pageerror", (e) => errs.push(e.message));
await toShelf(page, "cartoons");
for (let i = 0; i < 12 && !/Popeye/.test((await state(page)).focus || ""); i++) await key("right", 1, 300);
console.log("card:", (await state(page)).focus);
await key("ok");
for (let i = 0; i < 40 && !/Play|Resume/.test((await state(page)).focus || ""); i++) await sleep(500);
await key("right");
console.log("button:", (await state(page)).focus);
await key("ok"); await sleep(1500);
screencap("out/device/06-details-saving.png");
console.log("after save:", (await state(page)).focus);
await key("left", 3); await key("down", 2); await key("ok"); await sleep(1500);
let s = await state(page);
console.log("screen:", s.screen, "focus:", s.focus);
const t0 = Date.now();
let st;
for (let i = 0; i < 120; i++) {
  st = await page.evaluate(() => JSON.parse(window.MatineeNative.status()).find((x) => /popeye/i.test(x.info.title)));
  if (i % 5 === 0 || (st && st.size && st.done >= st.size)) console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s phase=${st?.phase} ${st?.done}/${st?.size} rate=${st?.rate} peers=${st?.peers} row="${await page.$eval(".dl .row .r-stat", (e) => e.textContent).catch(() => "-")}"`);
  if (i === 6) screencap("out/device/07-saved-progress.png");
  if (i === 8) { await key("right"); s = await state(page); console.log("toggle focus:", s.focus); await key("ok"); await sleep(1500); console.log("paused row:", await page.$eval(".dl .row .r-stat", (e) => e.textContent)); await key("ok"); await sleep(800); await key("left"); }
  if (st && st.size && st.done >= st.size) break;
  await sleep(1000);
}
await sleep(1200);
screencap("out/device/08-saved-done.png");
console.log("done row:", await page.$eval(".dl .row .r-stat", (e) => e.textContent), "| store:", await page.$eval(".dl .store", (e) => e.textContent));
console.log("errors:", errs);
b.disconnect();
