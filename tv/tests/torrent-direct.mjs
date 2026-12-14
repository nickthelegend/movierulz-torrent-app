// Live on-device provider search. The debug APK must be running; no companion service is used.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const serial = process.env.ANDROID_SERIAL || 'emulator-5554';
const pkg = 'com.nickthelegend.matinee';
const adb = (...args) => execFileSync(path.join(os.homedir(), 'Library/Android/sdk/platform-tools/adb'), ['-s', serial, ...args], { encoding: 'utf8' }).trim();
const pid = adb('shell', 'pidof', pkg);
assert.ok(pid, 'Launch the debug APK first');
adb('forward', 'tcp:9333', 'localabstract:webview_devtools_remote_' + pid);
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null });
try {
  const page = (await browser.pages()).find(p => p.url().includes('android_asset'));
  assert.ok(page);
  const initial = await page.evaluate(() => ({ direct: Catalog.directSearch(), enabled: Catalog.hasTorrentSearch(), description: Catalog.searchDescription() }));
  assert.equal(initial.direct, true);
  assert.equal(initial.enabled, true);
  assert.match(initial.description, /On this TV/);
  const id = await page.evaluate(() => MatineeNative.startTorrentSearch('Big Buck Bunny'));
  let result;
  for (let i = 0; i < 120; i++) {
    result = await page.evaluate(id => JSON.parse(MatineeNative.pollTorrentSearch(id)), id);
    if (result.phase !== 'searching') break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.equal(result.phase, 'ready');
  const normalized = await page.evaluate(responses => TorrentProviders.normalize(responses), result.providers);
  console.log('Live native providers:', JSON.stringify({ providers: result.providers.map(p => p.name), count: normalized.results.length, warnings: [...result.warnings, ...normalized.warnings] }));
  assert.ok(normalized.results.length > 0, 'At least one real public-domain test result is returned');
  assert.ok(normalized.results.every(r => /^[a-f0-9]{40}$/.test(r.hash) && r.magnet.startsWith('magnet:')));
  const cancelled = await page.evaluate(() => {
    const old = MatineeNative.startTorrentSearch('obsolete query');
    const latest = MatineeNative.startTorrentSearch('Big Buck Bunny');
    const phase = JSON.parse(MatineeNative.pollTorrentSearch(old)).phase;
    MatineeNative.cancelTorrentSearch(latest);
    return phase;
  });
  assert.equal(cancelled, 'cancelled');
  console.log('PASS Standalone TV search defaults on, queries real Prowlarr-supported providers, returns valid magnets, and cancels stale searches');
} finally { browser.disconnect(); }
