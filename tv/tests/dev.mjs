// Helpers for driving Matinee on a connected emulator/TV: CDP into the WebView + adb key events.
import puppeteer from "puppeteer-core";
import { execFileSync } from "node:child_process";
import os from "node:os";
export const ADB = os.homedir() + "/Library/Android/sdk/platform-tools/adb";
export const adb = (...a) => execFileSync(ADB, a, { encoding: "utf8" });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CODES = { up: 19, down: 20, left: 21, right: 22, ok: 23, back: 4, playpause: 85, ff: 90, rew: 89, next: 87, prev: 88, search: 84 };
export async function key(k, n = 1, gap = 250) { for (let i = 0; i < n; i++) { adb("shell", "input", "keyevent", String(CODES[k] ?? k)); await sleep(gap); } }
export async function connect() {
  const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9333", defaultViewport: null });
  const pages = await b.pages();
  const page = pages.find((p) => p.url().includes("android_asset")) || pages[0];
  return { b, page };
}
export const screencap = (file) => execFileSync("bash", ["-c", `"${ADB}" exec-out screencap -p > "${file}"`]);
export const state = (page) => page.evaluate(() => window.__matinee.state());
/** From Home, move to the shelf with this id (Up to the top first, then Down). */
export async function toShelf(page, id) {
  await key("back"); await sleep(400);
  let s = await state(page);
  if (s.dialog) { await key("back"); await sleep(300); }
  const i = (await state(page)).shelves.findIndex((x) => x.id === id);
  await key("down", i, 300);
  await sleep(500);
}
