// Reproduce the missing Movies search control and blocked Movierulz endpoint without downloading movies.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url)), www = path.resolve(here, '../www');
const server = http.createServer((req, res) => {
  const file = path.resolve(www, '.' + (req.url === '/' ? '/index.html' : new URL(req.url, 'http://localhost').pathname));
  if (!file.startsWith(www + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'text/html');
  res.end(fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  const page = await browser.newPage(), errors = [];
  await page.setViewport({ width: 1920, height: 1080 });
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.url().startsWith('https://archive.org/advancedsearch')) return void request.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"response":{"docs":[]}}' });
    if (!request.url().startsWith('http://127.0.0.1:') && /^https?:/.test(request.url())) return void request.respond({ status: 404, body: '' });
    void request.continue();
  });
  await page.evaluateOnNewDocument(() => {
    const jobs = new Map(); let next = 0;
    const listing = '<div id="main"><div class="boxed film"><a href="/aaram-2026-100.html" title="Aaram (2026) HDRip [Tamil]"><img src="/uploads/aaram.jpg"></a></div></div>';
    window.holdMovieSite = true; window.siteBlocked = false; window.indexersBroken = false;
    window.searchCalls = []; window.prepared = []; window.moviePageCalls = [];
    window.tvStorage = { free: 64e9, total: 128e9, used: 2e9, available: true };
    localStorage.setItem('matinee.hist', JSON.stringify([
      { id: 'old-archive-title', title: 'Legacy Archive Title', file: 'old.mp4' },
      { id: 'ts-' + '3'.repeat(40), title: 'Watched Movierulz Movie', source: 'Movierulz', poster: 'https://www.5movierulz.mortgage/uploads/watched.jpg', file: 'movie.mp4' },
    ]));
    window.MatineeNative = {
      torrents: () => true, version: () => 'test', status: () => '[]', storage: () => JSON.stringify(window.tvStorage),
      startMoviePage: path => { window.moviePageCalls.push(path); const id = 'site-' + next++; jobs.set(id, { path }); return id; },
      pollMoviePage: id => {
        const path = jobs.get(id)?.path || '';
        if (path.includes('/search_movies')) {
          if (window.holdMovieSite) return '{"phase":"loading"}';
          return '{"phase":"error","error":"Movierulz returned HTTP 403"}';
        }
        if (window.siteCatalogueBlocked) return '{"phase":"error","error":"Movierulz returned HTTP 403"}';
        return JSON.stringify({ phase: 'ready', url: 'https://www.5movierulz.mortgage/movies/', html: listing });
      },
      cancelMoviePage: () => {}, clearMovieCache: () => {},
      startTorrentSearch: query => { const id = 'torrent-' + next++; jobs.set(id, { query }); window.searchCalls.push(query); return id; },
      pollTorrentSearch: id => {
        if (window.indexersBroken) return '{"phase":"error","error":"Provider offline"}';
        const query = jobs.get(id)?.query || '';
        const hits = query === 'zzzz' ? [] : [
          { title: 'Big Buck Bunny movie', hash: '1'.repeat(40), categoryId: [3001000], seeders: 42, bytes: 150000000 },
          { title: 'Bunny TV S01E01', hash: '2'.repeat(40), categoryId: [2001000], seeders: 50, bytes: 200000000 },
        ];
        return JSON.stringify({ phase: 'ready', providers: [{ name: 'Knaben', data: { hits } }], warnings: [] });
      },
      cancelTorrentSearch: () => {},
      prepareTorrent: (...args) => { window.prepared.push(args); return true; },
      torrentFiles: () => '{"phase":"ready","files":[{"name":"bunny.mp4","size":150000000}]}',
      open: () => '', keep: () => true, drop: () => {}, keepScreenOn: () => {},
    };
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.__matinee);
  await page.waitForFunction(() => window.__matinee.state().shelves.every(shelf => shelf.state === 'ok'));
  assert.deepEqual(await page.evaluate(() => window.__matinee.state().shelves.map(shelf => shelf.id)), ['telugu', 'continue', 'latest', 'tamil', 'hindi', 'malayalam', 'english']);
  assert.doesNotMatch(await page.$eval('.browse', e => e.textContent), /Legacy Archive Title|Classic TV|Film noir|Most watched/);
  assert.equal(await page.evaluate(() => window.moviePageCalls[0]), '/category/telugu-featured/');
  fs.mkdirSync(path.join(here, 'out'), { recursive: true });
  await page.screenshot({ path: path.join(here, 'out/home-movierulz.png') });
  console.log('PASS Home is Movierulz-only, Telugu stays first, and legacy Archive/default shelves are absent');
  for (const key of ['ArrowLeft', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
  await page.waitForFunction(() => window.__matinee.state().screen === 'movies' && document.querySelectorAll('.movies-grid .card').length === 1);
  assert.match(await page.$eval('.movies-controls', e => e.textContent), /Search movies/);
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__matinee.state().screen), 'moviesearch');
  assert.equal(await page.$eval('#rail .nav.cur', e => e.dataset.go), 'movies');
  // Remote on-screen keyboard: B is first row, second key.
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  assert.equal(await page.$eval('.movies-search [data-r=q]', e => e.textContent), 'b');
  assert.equal(await page.evaluate(() => window.searchCalls.length), 0, 'Short queries do not start network searches');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('bunny');
  await page.waitForFunction(() => document.querySelector('.movies-search h2').textContent.includes('1 movie'));
  assert.equal(await page.$$eval('.movies-search .card', cards => cards.length), 1);
  assert.match(await page.$eval('.movies-search .grid', e => e.textContent), /Big Buck Bunny movie/);
  assert.doesNotMatch(await page.$eval('.movies-search .grid', e => e.textContent), /Bunny TV/);
  assert.match(await page.$eval('.movies-search .s-hint', e => e.textContent), /Still searching: Movierulz/);
  fs.mkdirSync(path.join(here, 'out'), { recursive: true });
  await page.screenshot({ path: path.join(here, 'out/movies-search-progressive.png') });
  console.log('PASS Movies button opens its own TV keyboard; movie results arrive before Movierulz, with TV excluded');
  // Choose the result while the site is still pending. Returning must preserve the Movies query.
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__matinee.state().screen === 'details' && /Play/.test(window.__matinee.state().focus));
  assert.equal(await page.evaluate(() => window.prepared[0][0]), 'ts-' + '1'.repeat(40));
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.__matinee.state().screen), 'moviesearch');
  assert.equal(await page.$eval('.movies-search [data-r=q]', e => e.textContent), 'bunny');
  await page.evaluate(() => { window.holdMovieSite = false; });
  await page.waitForFunction(() => document.querySelector('.movies-search .s-hint').textContent.includes('loaded movie pages'));
  assert.equal(await page.$$eval('.movies-search .card', cards => cards.length), 1);
  assert.equal(await page.$eval('#rail .nav.cur', e => e.dataset.go), 'movies');
  console.log('PASS Movie can open during partial search; Back restores query and blocked-site fallback retains working movie results');
  // Clear from the physical keyboard, then prove the next query replaces the old results.
  for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
  await page.waitForFunction(() => document.querySelector('.movies-search h2').textContent === 'Latest movies');
  await page.keyboard.type('zzzz');
  await page.waitForFunction(() => document.querySelector('.movies-search .s-msg')?.textContent.includes('No matching movies'));
  assert.equal(await page.$$eval('.movies-search .card', cards => cards.length), 0);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('bunny');
  await page.waitForFunction(() => document.querySelector('.movies-search h2').textContent.includes('1 movie'));
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.__matinee.state().screen), 'movies');
  await page.evaluate(() => window.__matineeNativeKey('search'));
  assert.equal(await page.evaluate(() => window.__matinee.state().screen), 'moviesearch');
  assert.equal(await page.$eval('.movies-search [data-r=q]', e => e.textContent), 'bunny');
  console.log('PASS Clear, empty results, new queries and the remote Search key work within Movies');
  // Global search remains independently accessible from the rail, with its own empty query.
  await page.keyboard.press('Escape'); await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__matinee.state().screen), 'search');
  assert.equal(await page.$eval('.search:not(.movies-search) [data-r=q]', e => e.textContent), '');
  assert.deepEqual(errors, []);
  console.log('PASS Global search remains independent; no JavaScript errors');
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__matinee.state().screen), 'downloads');
  assert.match(await page.$eval('.storage-summary strong', e => e.textContent), /64\.0 GB free/);
  assert.match(await page.$eval('.storage-summary > span', e => e.textContent), /128 GB total/);
  assert.match(await page.$eval('.storage-detail p', e => e.textContent), /64\.0 GB used on TV.*2\.0 GB in Matinee downloads/);
  assert.equal(await page.$eval('.storage-meter', e => e.getAttribute('aria-valuenow')), '50');
  assert.ok(await page.evaluate(() => document.querySelector('.storage-panel').getBoundingClientRect().bottom < document.querySelector('.dl-list').getBoundingClientRect().top));
  await page.screenshot({ path: path.join(here, 'out/downloads-storage.png') });
  await page.evaluate(() => { window.tvStorage.free = 0; });
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter');
  assert.equal(await page.$eval('.storage-summary strong', e => e.textContent), '0 B free');
  assert.equal(await page.$eval('.storage-meter', e => e.getAttribute('aria-valuenow')), '100');
  assert.ok(await page.$eval('.dl', e => e.classList.contains('low-space')));
  await page.evaluate(() => { window.tvStorage.available = false; });
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter');
  assert.equal(await page.$eval('.storage-summary strong', e => e.textContent), 'Storage unavailable');
  console.log('PASS Downloads shows free/total/app storage, updates on reopen, and handles full or unreadable storage accurately');
  const cached = await page.evaluate(async () => { window.siteCatalogueBlocked = true; const items = await MovieSite.shelf(MovieSite.HOME_SHELVES[0], { fresh: true }); return { count: items.length, stale: items.stale }; });
  assert.ok(cached.count > 0 && cached.stale);
  assert.deepEqual(errors, []);
  console.log('PASS Loaded language shelves remain usable when Movierulz later fails');
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
