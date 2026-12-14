// Deterministic browser integration: real companion HTTP API, fixture provider, mocked Android bridge.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from '../server/index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const hash = '0123456789abcdef0123456789abcdef01234567';
const magnet = `magnet:?xt=urn:btih:${hash}`;
const api = createServer({ providerNames: ['ThePirateBay'], run: async data => [{ provider: 'ThePirateBay', results: data.providers[0].category === 'Video'
  ? [{ title: 'Big Buck Bunny', provider: 'ThePirateBay', category: '201', seeds: 42, size: '150 MB', magnet }] : [] }] });
const web = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname;
  if (name === '/video') { res.writeHead(503); res.end(); return; }
  const file = path.resolve(here, '../www', '.' + (name === '/' ? '/index.html' : name));
  if (!file.startsWith(path.resolve(here, '../www') + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'text/html');
  res.end(fs.readFileSync(file));
});
await Promise.all([new Promise(r => api.listen(0, '127.0.0.1', r)), new Promise(r => web.listen(0, '127.0.0.1', r))]);
const base = `http://127.0.0.1:${web.address().port}`;
const apiBase = `http://127.0.0.1:${api.address().port}`;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080 });
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', request => {
    requests.push(request.url());
    if (request.url().startsWith('https://archive.org/advancedsearch')) return void request.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ response: { docs: [{ identifier: 'bunny', title: 'Archive Bunny', licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/', collection: ['feature_films'] }] } }) });
    if (request.url().startsWith('https://archive.org/')) return void request.respond({ status: 404, body: '' });
    void request.continue();
  });
  await page.evaluateOnNewDocument(({ base }) => {
    window.bridgeCalls = [];
    window.MatineeNative = {
      startMoviePage: input => { window.testMoviePath = input; return 'movie'; },
      pollMoviePage: () => JSON.stringify({ phase: 'ready', url: 'https://www.5movierulz.mortgage/movies/', html: window.testMoviePath?.includes('search_movies') ? '<div id="main"></div>' : '<div class="boxed film"><a href="/home-bunny-2026-999.html" title="Home Bunny (2026) HDRip [Telugu]"><img src="https://www.5movierulz.mortgage/uploads/bunny.jpg"></a></div>' }),
      cancelMoviePage: () => {}, clearMovieCache: () => {},
      torrents: () => true, status: () => '[]', storage: () => '{}', version: () => 'test',
      prepareTorrent: (...args) => { window.bridgeCalls.push(['prepare', ...args]); return true; },
      torrentFiles: () => JSON.stringify({ phase: 'ready', files: [{ name: 'Bunny/Bunny.mp4', size: 150000000 }, { name: 'Bunny/setup.exe', size: 1000 }] }),
      open: (...args) => { window.bridgeCalls.push(['open', ...args]); return base + '/video'; },
      keep: (...args) => { window.bridgeCalls.push(['keep', ...args]); return true; },
      keepScreenOn: () => {}, drop: () => {},
    };
  }, { base });
  await page.goto(base);
  await page.waitForFunction(() => window.__matinee?.state().shelves.some(s => s.state === 'ok'));
  assert.equal(await page.evaluate(() => Catalog.searchApi()), '');
  assert.equal((await page.evaluate(() => Catalog.find('bunny'))).length, 0);
  console.log('PASS No default Archive results when companion is disabled');

  // Configure through the actual D-pad About action and native/browser prompt.
  for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
  await page.waitForFunction(() => window.__matinee.state().screen === 'about');
  assert.equal(await page.evaluate(() => window.__matinee.state().focus), 'Search server');
  page.once('dialog', dialog => void dialog.accept(apiBase));
  await page.keyboard.press('Enter');
  await page.waitForFunction(apiBase => Catalog.searchApi() === apiBase, {}, apiBase);
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('.aboutpg .btn')].every(e => e.getBoundingClientRect().bottom <= innerHeight)));
  fs.mkdirSync(path.join(here, 'out'), { recursive: true });
  await page.screenshot({ path: path.join(here, 'out/torrent-about.png') });
  console.log('PASS About setting works with D-pad and fits TV screen');

  await page.evaluate(() => window.__matineeNativeKey('search'));
  await page.keyboard.type('bunny');
  await page.waitForFunction(() => /1 result for/.test(document.querySelector('.search h2').textContent));
  assert.match(await page.$eval('.search .grid', e => e.textContent), /Big Buck Bunny/);
  await page.screenshot({ path: path.join(here, 'out/torrent-search.png') });
  console.log('PASS Search shows external torrents without Archive results');

  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__matinee.state().screen === 'details' && /Play/.test(window.__matinee.state().focus));
  const details = await page.evaluate(async () => {
    const cards = await Catalog.find('bunny');
    return await Catalog.item(cards.find(c => c.id.startsWith('tsr-')).id);
  });
  assert.equal(details.id, 'ts-' + hash);
  assert.equal(details.videos.length, 1);
  assert.equal(details.videos[0].file, 'Bunny/Bunny.mp4');
  assert.match(await page.$eval('.details', e => e.textContent), /Torrent provider: ThePirateBay/);
  console.log('PASS Selecting a result resolves magnet metadata and excludes non-video files');
  // Save using the details action, then start playback.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.ok(await page.evaluate(() => window.bridgeCalls.some(c => c[0] === 'keep' && c[1].startsWith('ts-'))));
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.bridgeCalls.some(c => c[0] === 'open'));
  const open = await page.evaluate(() => window.bridgeCalls.find(c => c[0] === 'open'));
  assert.equal(open[1], details.id);
  assert.equal(JSON.parse(open[3]).magnet, details.magnet);
  assert.ok(!requests.some(url => /^https:\/\/archive.org\/download\/ts-/.test(url)));
  console.log('PASS Save and Play pass external torrent to Android without Archive fallback');
  await page.reload();
  assert.equal(await page.evaluate(() => Catalog.searchApi()), apiBase);
  await page.evaluate(() => Catalog.setSearchApi('http://127.0.0.1:1'));
  const offline = await page.evaluate(async id => (await Catalog.item(id)).videos.length, details.id);
  assert.equal(offline, 1);
  const fallback = await page.evaluate(async () => ({ count: (await Catalog.find('bunny')).length, notice: Catalog.searchNotice }));
  assert.equal(fallback.count, 0);
  assert.match(fallback.notice, /Torrent search/);
  console.log('PASS Saved metadata survives restart and API failures are reported');
  const invalid = await page.evaluate(() => { try { Catalog.setSearchApi('javascript:alert(1)'); return false; } catch { return true; } });
  assert.ok(invalid);
  assert.deepEqual(errors, []);
  console.log('PASS Invalid server addresses rejected; no JavaScript errors');

  // Updated Android capabilities take precedence over even an unreachable legacy server address.
  await page.evaluateOnNewDocument(({ hash }) => {
    Object.assign(window.MatineeNative, {
      startTorrentSearch: query => { window.bridgeCalls.push(['search', query]); return 'native-job'; },
      pollTorrentSearch: () => JSON.stringify({ phase: 'ready', providers: [{ name: 'The Pirate Bay', data: [{ name: 'Direct Bunny', info_hash: hash, category: '201', seeders: 42, size: 150000000 }] }], warnings: [] }),
      cancelTorrentSearch: () => {},
    });
  }, { hash });
  const before = requests.length;
  await page.reload();
  assert.equal(await page.evaluate(() => Catalog.hasTorrentSearch()), true);
  const direct = await page.evaluate(async () => (await Catalog.find('bunny')).find(c => c.source));
  assert.equal(direct.id, 'ts-' + hash);
  assert.ok(direct.magnet);
  const playable = await page.evaluate(async id => Catalog.item(id), direct.id);
  assert.equal(playable.videos.length, 1);
  assert.ok(!requests.slice(before).some(url => /\/api\/(search|magnet)/.test(url)));
  console.log('PASS Updated TV bridge searches directly with no companion requests or magnet resolver');
  for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
  await page.waitForFunction(() => window.__matinee.state().screen === 'about');
  assert.equal(await page.evaluate(() => window.__matinee.state().focus), 'Torrent search: on');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => Catalog.hasTorrentSearch()), false);
  assert.equal((await page.evaluate(() => Catalog.find('bunny'))).length, 0);
  await page.reload();
  assert.equal(await page.evaluate(() => Catalog.hasTorrentSearch()), false);
  await page.evaluate(() => Catalog.setDirectSearchEnabled(true));
  assert.equal(await page.evaluate(() => Catalog.hasTorrentSearch()), true);
  assert.deepEqual(errors, []);
  assert.ok(!requests.some(url => url.includes('archive.org/advancedsearch')));
  console.log('PASS Search toggle persists and Home/Search make no Archive catalogue requests');
} finally {
  await browser.close();
  await Promise.all([new Promise(r => api.close(r)), new Promise(r => web.close(r))]);
}
