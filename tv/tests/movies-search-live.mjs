// Live Android TV check: language Home, Movies -> Search movies, real indexers, Downloads storage.
// Reads movie metadata only; does not play or download any movie.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
const here = path.dirname(fileURLToPath(import.meta.url));
const adb = (...args) => execFileSync(path.join(os.homedir(), 'Library/Android/sdk/platform-tools/adb'), ['-s', process.env.ANDROID_SERIAL || 'emulator-5554', ...args], { encoding: 'utf8' }).trim();
let browser;
for (let attempt = 0; attempt < 30 && !browser; attempt++) {
  try {
    const pid = adb('shell', 'pidof', 'com.nickthelegend.matinee');
    if (pid) {
      adb('forward', 'tcp:9333', 'localabstract:webview_devtools_remote_' + pid);
      browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null });
    }
  } catch { /* am start returns before the WebView debugging socket is ready */ }
  if (!browser) await new Promise(resolve => setTimeout(resolve, 250));
}
assert.ok(browser, 'Debug app WebView is available');
try {
  const page = (await browser.pages()).find(p => p.url().includes('android_asset'));
  await page.waitForFunction(() => window.__matinee?.state().shelves.some(s => s.state === 'ok'), { timeout: 45000 });
  const shelves = await page.evaluate(() => window.__matinee.state().shelves);
  assert.equal(shelves[0].id, 'telugu');
  assert.ok(shelves.every(s => ['telugu', 'continue', 'latest', 'tamil', 'hindi', 'malayalam', 'english'].includes(s.id)));
  fs.mkdirSync(path.join(here, 'out'), { recursive: true });
  await page.screenshot({ path: path.join(here, 'out/home-live-1.0.3.png') });
  console.log('PASS Live Home categories:', JSON.stringify(shelves));
  for (const key of ['ArrowLeft', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
  await page.waitForFunction(() => window.__matinee.state().screen === 'movies');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__matinee.state().screen), 'moviesearch');
  await page.keyboard.type('big buck bunny');
  await page.waitForFunction(() => document.querySelectorAll('.movies-search .card').length > 0, { timeout: 45000 });
  const result = await page.evaluate(() => ({
    count: document.querySelectorAll('.movies-search .card').length,
    title: document.querySelector('.movies-search h2').textContent,
    notice: document.querySelector('.movies-search .s-hint').textContent,
    movieOnly: [...document.querySelectorAll('.movies-search .card')].every(card => !card._it.tv),
    rail: document.querySelector('#rail .nav.cur').dataset.go,
  }));
  assert.equal(result.movieOnly, true);
  assert.equal(result.rail, 'movies');
  await page.screenshot({ path: path.join(here, 'out/movies-search-live-1.0.3.png') });
  console.log('PASS Live Movies-only search:', JSON.stringify(result));
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__matinee.state().screen), 'downloads');
  const storage = await page.evaluate(() => ({ data: JSON.parse(MatineeNative.storage()), free: document.querySelector('.storage-summary strong').textContent, total: document.querySelector('.storage-summary > span').textContent }));
  assert.ok(storage.data.total > 0 && storage.data.free >= 0 && storage.data.free <= storage.data.total);
  assert.match(storage.free, /free$/);
  assert.match(storage.total, /total on this TV/);
  await page.screenshot({ path: path.join(here, 'out/downloads-live-1.0.3.png') });
  console.log('PASS Live TV storage:', JSON.stringify(storage));
} finally { browser.disconnect(); }
