import { connect } from "./dev.mjs";
const { b, page } = await connect();
const out = await page.evaluate(async () => {
  const st = JSON.parse(window.MatineeNative.status());
  const res = [];
  for (const s of st) {
    const u = new URL(window.MatineeNative.url(s.id, s.files[0].name));
    res.push(JSON.stringify({ id: s.id, state: s.state, paused: s.paused, phase: s.phase, files: s.files, playing: s.playing }));
    res.push(await (await fetch(u.origin + "/debug" + u.pathname.slice(2))).text());
  }
  return res.join("\n");
});
console.log(out.split("\n").map((l) => l.slice(0, 400)).join("\n"));
b.disconnect();
