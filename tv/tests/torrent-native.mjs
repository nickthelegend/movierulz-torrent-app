// Native integration on an emulator with the debug APK installed. Uses a tiny local fixture; no peers needed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const serial = process.env.ANDROID_SERIAL || 'emulator-5554';
const pkg = 'com.nickthelegend.matinee';
const adb = (...args) => execFileSync(path.join(os.homedir(), 'Library/Android/sdk/platform-tools/adb'), ['-s', serial, ...args], { encoding: 'utf8' }).trim();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function be(value) {
  if (typeof value === 'number') return Buffer.from(`i${value}e`);
  if (typeof value === 'string') value = Buffer.from(value);
  if (Buffer.isBuffer(value)) return Buffer.concat([Buffer.from(value.length + ':'), value]);
  if (Array.isArray(value)) return Buffer.concat([Buffer.from('l'), ...value.map(be), Buffer.from('e')]);
  return Buffer.concat([Buffer.from('d'), ...Object.keys(value).sort().flatMap(key => [be(key), be(value[key])]), Buffer.from('e')]);
}
const video = Buffer.alloc(32768);
Buffer.from([0, 0, 0, 24]).copy(video);
video.write('ftypisom', 4); video.write('isommp42', 16);
const exe = Buffer.alloc(32768); exe.write('MZ');
const blob = Buffer.concat([video, exe]);
const pieces = [];
for (let offset = 0; offset < blob.length; offset += 16384) pieces.push(createHash('sha1').update(blob.subarray(offset, offset + 16384)).digest());
const info = { name: 'matinee-native-fixture', 'piece length': 16384, pieces: Buffer.concat(pieces), files: [{ length: video.length, path: ['movie.mp4'] }, { length: exe.length, path: ['setup.exe'] }] };
const hash = createHash('sha1').update(be(info)).digest('hex');
const id = 'ts-' + hash, magnet = 'magnet:?xt=urn:btih:' + hash;
const root = `/storage/emulated/0/Android/data/${pkg}/files/films/${id}`;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'matinee-native-'));
fs.writeFileSync(path.join(temp, 'fixture.torrent'), be({ info }));
fs.writeFileSync(path.join(temp, 'movie.mp4'), video);
const pid = adb('shell', 'pidof', pkg);
assert.ok(pid, 'Launch the debug APK before running this test');
adb('forward', 'tcp:9333', 'localabstract:webview_devtools_remote_' + pid);
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null });
const page = (await browser.pages()).find(page => page.url().includes('android_asset'));
assert.ok(page, 'App WebView is available');
const native = (name, ...args) => page.evaluate((name, args) => window.MatineeNative[name](...args), name, args);
try {
  await native('remove', id);
  adb('push', path.join(temp, 'fixture.torrent'), '/data/local/tmp/matinee-native-fixture.torrent');
  adb('shell', 'run-as', pkg, 'cp', '/data/local/tmp/matinee-native-fixture.torrent', `files/torrents/${id}.torrent`);
  adb('shell', 'mkdir', '-p', root + '/matinee-native-fixture');
  adb('push', path.join(temp, 'movie.mp4'), root + '/matinee-native-fixture/movie.mp4');
  assert.equal(await native('prepareTorrent', id, magnet, JSON.stringify({ title: 'Native fixture', magnet })), true);
  let metadata;
  for (let attempt = 0; attempt < 60; attempt++) {
    metadata = JSON.parse(await native('torrentFiles', id));
    if (metadata.phase !== 'fetching') break;
    await wait(250);
  }
  assert.equal(metadata.phase, 'ready', metadata.error);
  assert.deepEqual(metadata.files.map(file => file.name), ['matinee-native-fixture/movie.mp4']);
  assert.ok(!JSON.parse(await native('status')).some(item => item.id === id), 'Metadata inspection is not a saved download');
  console.log('PASS Real Android bridge resolves external torrent metadata and lists video files only');
  assert.equal(await native('prepareTorrent', id, 'magnet:?xt=urn:btih:' + '0'.repeat(40), '{}'), false);
  assert.equal(await native('keep', id, 'matinee-native-fixture/setup.exe', '{}'), false);
  assert.equal(await native('keep', id, 'matinee-native-fixture/movie.mp4', JSON.stringify({ title: 'Native fixture', magnet })), true);
  const url = await native('open', id, 'matinee-native-fixture/movie.mp4', JSON.stringify({ title: 'Native fixture', magnet }));
  const response = await page.evaluate(async url => {
    const response = await fetch(url, { headers: { Range: 'bytes=0-31' } });
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { status: response.status, type: String.fromCharCode(...bytes.slice(4, 8)) };
  }, url);
  assert.deepEqual(response, { status: 206, type: 'ftyp' });
  assert.equal(adb('shell', 'test', '!', '-e', root + '/matinee-native-fixture/setup.exe'), '');
  console.log('PASS Native save and range streaming use isolated torrent storage; executables and mismatched magnets refused');
} finally {
  await native('remove', id);
  adb('shell', 'rm', '-f', '/data/local/tmp/matinee-native-fixture.torrent');
  adb('shell', 'rm', '-rf', root);
  fs.rmSync(temp, { recursive: true, force: true });
  browser.disconnect();
}
