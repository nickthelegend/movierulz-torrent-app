import { connect, key, sleep, state } from "./dev.mjs";
const { b, page } = await connect();
await page.evaluate(() => {
  Object.keys(localStorage).filter((k) => k.startsWith("matinee.c.")).forEach((k) => localStorage.removeItem(k));
  let n = 0; const of = window.fetch;
  window.fetch = (u, o) => (/feature_films%29/.test(String(u)) && n++ < 2 ? Promise.reject(new TypeError("Failed to fetch")) : of(u, o));
});
await key("left"); await key("down", 3); await key("ok"); await sleep(800);
console.log("about focus:", (await state(page)).focus);
await key("ok"); await sleep(300);
const t0 = Date.now();
for (let i = 0; i < 40; i++) {
  const p = (await state(page)).shelves.find((x) => x.id === "popular");
  if (i % 3 === 0 || p.state === "ok") console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s popular=${p.state}:${p.n}`);
  if (p.state === "ok" && Date.now() - t0 > 1500) break;
  await sleep(1000);
}
b.disconnect();
