import { connect, key, sleep, state } from "./dev.mjs";
const { b, page } = await connect();
let s = await state(page);
console.log("now:", s.screen, JSON.stringify(s.player && { mode: s.player.mode, t: s.player.t, paused: s.player.paused, file: s.player.file }));
if (s.player && s.player.paused) { await key("ok"); await sleep(500); }
const t1 = (await state(page)).player.t; await sleep(5000); s = await state(page);
console.log(`after 5 s: ${t1.toFixed(1)} -> ${s.player.t.toFixed(1)} paused=${s.player.paused} mode=${s.player.mode} ${s.player.w}x${s.player.h}`);
await key("back"); await sleep(1000);
b.disconnect();
