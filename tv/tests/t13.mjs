// One torrent, two "videos": film.mp4 (starts like a real MP4) and bonus.mp4 (a program). The program goes, the film stays playable.
import { connect, sleep, adb } from "./dev.mjs";
const SCR = process.argv[2], PKG = "com.nickthelegend.matinee", ID = "matinee_test_mixed";
const FILMS = `/storage/emulated/0/Android/data/${PKG}/files/films`;
const sh = (...a) => { try { return adb("shell", ...a); } catch (e) { return String(e.stdout || "") + String(e.stderr || "").trim(); } };
const { b, page } = await connect();
const N = (fn, ...a) => page.evaluate((fn, a) => window.MatineeNative[fn](...a), fn, a);
await N("remove", ID); await sleep(1000);
adb("push", `${SCR}/${ID}.torrent`, `/data/local/tmp/${ID}.torrent`);
adb("shell", "run-as", PKG, "cp", `/data/local/tmp/${ID}.torrent`, `files/torrents/${ID}.torrent`);
sh("mkdir", "-p", `${FILMS}/${ID}`);
for (const f of ["film.mp4", "bonus.mp4"]) adb("push", `${SCR}/${ID}/${f}`, `${FILMS}/${ID}/${f}`);
console.log("planted:", sh("ls", `${FILMS}/${ID}`).replace(/\s+/g, " ").trim());
console.log("keep film ->", await N("keep", ID, "film.mp4", JSON.stringify({ title: "Mixed test" })), "| keep bonus ->", await N("keep", ID, "bonus.mp4", "{}"));
let st;
for (let i = 0; i < 30; i++) { await sleep(1000); st = JSON.parse(await N("status")).find((x) => x.id === ID); if (st && st.blocked && st.blocked["bonus.mp4"]) break; }
await sleep(4000); // let the recheck finish
st = JSON.parse(await N("status")).find((x) => x.id === ID);
console.log("engine:", JSON.stringify({ phase: st.phase, state: st.state, error: st.error, blocked: st.blocked, files: st.files }));
console.log("on disk:", sh("ls", "-la", `${FILMS}/${ID}`).split("\n").filter((l) => /mp4|parts/.test(l)).map((l) => l.trim().split(/\s+/).slice(4).join(" ")).join(" | "));
const url = await N("url", ID, "film.mp4");
console.log("stream film.mp4 head ->", await page.evaluate(async (u) => { const r = await fetch(u, { headers: { Range: "bytes=0-31" } }); const t = new Uint8Array(await r.arrayBuffer()); return r.status + " " + String.fromCharCode(...t.slice(4, 8)); }, url));
console.log("stream bonus.mp4 ->", await page.evaluate(async (u) => { const r = await fetch(u); return r.status + " " + (await r.text()).slice(0, 80); }, await N("url", ID, "bonus.mp4")));
await N("remove", ID);
sh("rm", "-f", `/data/local/tmp/${ID}.torrent`);
console.log("cleaned:", JSON.parse(await N("status")).map((x) => x.id).join(","), "|", sh("ls", FILMS).trim());
b.disconnect();
