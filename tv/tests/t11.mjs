// Video-only guard on the device: refused names, a planted fake "video" (MZ / PK header) caught, deleted and never streamed.
// Needs the debug APK (run-as) and the fake torrents from the scratch dir given as argv[2].
import { connect, sleep, adb, screencap, key, state } from "./dev.mjs";
const SCR = process.argv[2], PKG = "com.nickthelegend.matinee";
const FILMS = `/storage/emulated/0/Android/data/${PKG}/files/films`;
const sh = (...a) => { try { return adb("shell", ...a); } catch (e) { return String(e.stdout || "") + String(e.stderr || "").trim(); } };
const runas = (...a) => { try { return adb("shell", "run-as", PKG, ...a); } catch (e) { return String(e.stdout || "") + String(e.stderr || "").trim(); } };
const { b, page } = await connect();
await page.evaluate(() => { MatineeNative.remove("matinee_test_fake"); MatineeNative.remove("matinee_test_fake2"); });
await sleep(1500);
for (const id of ["matinee_test_fake", "matinee_test_fake2"]) {
  adb("push", `${SCR}/${id}.torrent`, `/data/local/tmp/${id}.torrent`);
  runas("cp", `/data/local/tmp/${id}.torrent`, `files/torrents/${id}.torrent`);
  adb("shell", "mkdir", "-p", `${FILMS}/${id}`);
  adb("push", `${SCR}/${id}/fake.mp4`, `${FILMS}/${id}/fake.mp4`);
}
console.log("planted:", sh("ls", "-l", `${FILMS}/matinee_test_fake`, `${FILMS}/matinee_test_fake2`).replace(/\s+/g, " ").trim());
const N = (fn, ...a) => page.evaluate((fn, a) => window.MatineeNative[fn](...a), fn, a);
const get = (url, range) => page.evaluate(async (u, r) => { const res = await fetch(u, { headers: r ? { Range: r } : {} }); return res.status + " " + (await res.text()).slice(0, 90); }, url, range);

// 1. names
console.log("open _meta.xml ->", JSON.stringify(await N("open", "theloneranger_201705", "theloneranger_201705_meta.xml", "{}")));
console.log("keep __ia_thumb.jpg ->", await N("keep", "theloneranger_201705", "__ia_thumb.jpg", "{}"));
console.log("keep setup.exe ->", await N("keep", "matinee_test_fake", "setup.exe", "{}"));
console.log("stream x.exe ->", await get(await N("url", "matinee_test_fake", "setup.exe")));
console.log("stream disguised film\\u202E4pm.mp4 ->", await get(await N("url", "matinee_test_fake", "film‮4pm.mp4")));

// 2. saved fake (MZ header) caught by the engine
console.log("keep fake.mp4 (MZ inside) ->", await N("keep", "matinee_test_fake", "fake.mp4", JSON.stringify({ title: "Fake test (MZ inside)", year: "2026" })));
let st;
for (let i = 0; i < 30; i++) { await sleep(1000); st = JSON.parse(await N("status")).find((x) => x.id === "matinee_test_fake"); if (st && Object.keys(st.blocked || {}).length) break; }
console.log("engine:", JSON.stringify({ phase: st?.phase, error: st?.error, blocked: st?.blocked, files: st?.files }));
console.log("on disk:", sh("ls", "-la", `${FILMS}/matinee_test_fake`).replace(/\s+/g, " ").trim() || "(nothing)");
console.log("keep again ->", await N("keep", "matinee_test_fake", "fake.mp4", "{}"), "| open again ->", JSON.stringify(await N("open", "matinee_test_fake", "fake.mp4", "{}")));

// 3. streamed fake (PK header) refused by the stream server
const u = await N("open", "matinee_test_fake2", "fake.mp4", JSON.stringify({ title: "Fake test (zip inside)" }));
console.log("open fake2 ->", u ? "url" : "refused");
const t0 = Date.now();
console.log("stream fake2 ->", await get(u, "bytes=0-"), `(${Date.now() - t0} ms)`);
const st2 = JSON.parse(await N("status")).find((x) => x.id === "matinee_test_fake2");
console.log("engine2:", JSON.stringify({ phase: st2?.phase, blocked: st2?.blocked }), "| on disk:", sh("ls", `${FILMS}/matinee_test_fake2`).trim() || "(nothing)");

// Saved screen shows why
let s = await state(page);
for (let i = 0; i < 4 && s.screen !== "home"; i++) { await key("back"); await sleep(600); s = await state(page); }
await key("left"); await key("down", 2); await key("ok"); await sleep(1500);
console.log("Saved rows:", await page.$$eval(".dl .row", (rs) => rs.map((r) => r.querySelector(".r-title").textContent + " — " + r.querySelector(".r-stat").textContent)));
screencap("out/device/16-blocked-fake.png");
await key("back"); await sleep(500);
await N("remove", "matinee_test_fake"); await N("remove", "matinee_test_fake2");
adb("shell", "rm", "-f", "/data/local/tmp/matinee_test_fake.torrent", "/data/local/tmp/matinee_test_fake2.torrent");
console.log("cleaned:", JSON.parse(await N("status")).map((x) => x.id), sh("ls", FILMS).trim() || "(films dir empty)");
b.disconnect();
