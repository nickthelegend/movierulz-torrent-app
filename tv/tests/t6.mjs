import { connect, key, sleep, state, screencap, adb } from "./dev.mjs";
const fwd = () => { const pid = adb("shell", "pidof", "com.nickthelegend.matinee").trim(); adb("forward", "tcp:9333", "localabstract:webview_devtools_remote_" + pid); };
adb("shell", "am", "start", "-S", "-n", "com.nickthelegend.matinee/.MainActivity");
await sleep(9000); fwd();
let { b, page } = await connect();
const errs = []; page.on("pageerror", (e) => errs.push(e.message));
await key("left"); await key("down", 2); await key("ok"); await sleep(1500);
console.log("after restart:", await page.$eval(".dl .row .r-title", (e) => e.textContent), "|", await page.$eval(".dl .row .r-stat", (e) => e.textContent));
// network off
adb("shell", "cmd", "connectivity", "airplane-mode", "enable");
await sleep(3000);
console.log("online?", await page.evaluate(() => navigator.onLine));
console.log("focus:", (await state(page)).focus);
await key("ok");
let s;
for (let i = 0; i < 30; i++) { await sleep(1000); s = await state(page); if (s.player?.started && s.player.t > 3) break; }
console.log("offline play:", JSON.stringify(s.player), "| net:", await page.$eval("#pNet", (e) => e.textContent));
await key("up"); await sleep(600);
screencap("out/device/09-offline-play.png");
await key("back"); await sleep(1200);
adb("shell", "cmd", "connectivity", "airplane-mode", "disable");
// delete
await key("right", 2); console.log("focus:", (await state(page)).focus);
await key("ok"); await sleep(700);
s = await state(page); console.log("dialog:", s.dialog, s.focus);
screencap("out/device/10-delete-dialog.png");
await key("right"); await key("ok"); await sleep(1500);
console.log("after delete:", await page.$eval(".dl .dl-in", (e) => e.textContent.trim().slice(0, 60)));
console.log("engine:", await page.evaluate(() => window.MatineeNative.status()), "files:", adb("shell", "ls", "/storage/emulated/0/Android/data/com.nickthelegend.matinee/files/films/").trim() || "(empty)");
// exit
await key("back"); await sleep(800);
for (let i = 0; i < 3 && !(await state(page)).dialog; i++) { await key("back"); await sleep(600); }
s = await state(page); console.log("exit dialog:", s.dialog, s.focus);
await key("right"); await key("ok"); await sleep(2000);
console.log("errors:", errs);
b.disconnect();
console.log("top activity:", adb("shell", "dumpsys", "activity", "activities").split("\n").find((l) => /topResumedActivity|mResumedActivity/.test(l))?.trim());
