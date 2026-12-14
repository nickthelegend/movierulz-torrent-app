import { connect, key, sleep, state, screencap } from "./dev.mjs";
const { b, page } = await connect();
let s = await state(page);
console.log("before", s.player?.t?.toFixed(1), s.player?.mode);
await key("right", 10, 120);
await sleep(900);
const target = (await state(page)).player.t;
const t0 = Date.now();
console.log("seeked to", target.toFixed(1));
for (let i = 0; i < 60; i++) {
  await sleep(1000);
  s = await state(page);
  if (i === 1) screencap("out/device/04-seek-buffering.png");
  if (s.player.t > target + 2 && !s.player.paused) break;
}
console.log("playing again at", s.player.t.toFixed(1), "after", ((Date.now() - t0) / 1000).toFixed(1), "s");
await key("up"); await sleep(700);
screencap("out/device/05-player-osd.png");
b.disconnect();
