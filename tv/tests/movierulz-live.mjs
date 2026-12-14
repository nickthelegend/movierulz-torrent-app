// Real on-device HTML transport and parsing. Inspects magnets only; never starts any torrent.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
const here = path.dirname(fileURLToPath(import.meta.url));
const adb = (...args) => execFileSync(path.join(os.homedir(), 'Library/Android/sdk/platform-tools/adb'), ['-s', process.env.ANDROID_SERIAL || 'emulator-5554', ...args], { encoding: 'utf8' }).trim();
const pid = adb('shell', 'pidof', 'com.nickthelegend.matinee');
adb('forward', 'tcp:9333', 'localabstract:webview_devtools_remote_' + pid);
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null });
try {
  const page = (await browser.pages()).find(p => p.url().includes('android_asset'));
  assert.ok(await page.evaluate(() => MovieSite.available()));
  const listing = await page.evaluate(() => MovieSite.list('/movies/'));
  assert.ok(listing.items.length > 0);
  assert.ok(listing.items.every(item => item.title && item.poster.startsWith('https://') && item.sourceUrl));
  assert.ok(listing.next);
  const detail = await page.evaluate(item => MovieSite.detail(item), listing.items[0]);
  assert.ok(detail.releases.length > 0);
  assert.ok(detail.releases.every(r => /^[a-f0-9]{40}$/.test(r.hash) && r.magnet.startsWith('magnet:')));
  const next = await page.evaluate(url => MovieSite.list(url), listing.next);
  assert.ok(next.items.length > 0);
  console.log('PASS Live TV Movierulz:', JSON.stringify({ origin: new URL(listing.url).origin, titles: listing.items.length, covers: listing.items.filter(i => i.poster).length, versions: detail.releases.length, nextPageTitles: next.items.length }));
  // Show the real Movies tab, without selecting a movie or fetching torrent metadata.
  for (const key of ['ArrowLeft', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
  await page.waitForFunction(() => window.__matinee.state().screen === 'movies' && document.querySelectorAll('.movies-grid .card').length > 0, { timeout: 35000 });
  fs.mkdirSync(path.join(here, 'out'), { recursive: true });
  await new Promise(resolve => setTimeout(resolve, 1000));
  await page.screenshot({ path: path.join(here, 'out/movierulz-tv-live.png') });
} finally { browser.disconnect(); }
