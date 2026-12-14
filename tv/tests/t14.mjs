import { connect, sleep, adb } from "./dev.mjs";
const SCR = process.argv[2], PKG = "com.nickthelegend.matinee", ID = "matinee_test_mixed";
const FILMS = `/storage/emulated/0/Android/data/${PKG}/files/films`;
const sh = (...a) => { try { return adb("shell", ...a); } catch (e) { return String(e.stdout || "") + String(e.stderr || "").trim(); } };
const { b, page } = await connect();
const N = (fn, ...a) => page.evaluate((fn, a) => window.MatineeNative[fn](...a), fn, a);
adb("push", `${SCR}/${ID}.torrent`, `/data/local/tmp/${ID}.torrent`);
adb("shell", "run-as", PKG, "cp", `/data/local/tmp/${ID}.torrent`, `files/torrents/${ID}.torrent`);
sh("mkdir", "-p", `${FILMS}/${ID}`);
for (const f of ["film.mp4", "bonus.mp4"]) adb("push", `${SCR}/${ID}/${f}`, `${FILMS}/${ID}/${f}`);
await N("keep", ID, "film.mp4", "{}"); await N("keep", ID, "bonus.mp4", "{}");
const furl = await N("url", ID, "film.mp4");
const D = () => page.evaluate(async (u) => (await (await fetch(u.replace("/s/", "/debug/"))).text()).split("\n").slice(0, 2).join(" / "), furl);
for (let i = 0; i < 12; i++) {
  await sleep(1000);
  const st = JSON.parse(await N("status")).find((x) => x.id === ID);
  console.log(`${i + 1}s state=${st.state} blocked=${Object.keys(st.blocked || {}).join(",") || "-"} film=${st.files[0]?.done}/${st.files[0]?.size} | ${await D()}`);
}
await N("remove", ID); sh("rm", "-f", `/data/local/tmp/${ID}.torrent`);
b.disconnect();
