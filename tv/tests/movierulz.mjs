// Real TV UI with deterministic site HTML and a mocked Android transport. No movie data downloads.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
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
    if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:')) return void request.respond({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="165" height="220"><rect width="165" height="220" fill="#66443b"/></svg>' });
    void request.continue();
  });
  await page.evaluateOnNewDocument(() => {
    const origin = 'https://www.7movierulz.test';
    window.movieCalls = []; window.prepared = [];
    const jobs = new Map(); let sequence = 0;
    const listing = (offset, count = 12) => '<div id="main"><div class="films">' + Array.from({ length: count }, (_, i) => {
      const id = offset + i;
      return `<div class="boxed film"><a title="Fixture Film ${id}: A Rather Long Film Title (2026) HDRip [Telugu]" href="/fixture-film-${id}.html"><img data-src="/uploads/cover-${id}.jpg" onerror="window.siteExecuted=true"></a><p><b>Fixture Film ${id}</b></p></div>`;
    }).join('') + '<div class="boxed film"><a title="Adult XXX" href="/adult-999.html"><img src="/adult.jpg"></a></div><div class="pagination">' + (offset === 100 ? '<a href="/movies/page/2">Next &raquo;</a>' : '') + '</div></div></div><script>window.siteExecuted=true</script>';
    const detail = '<meta property="og:image" content="/uploads/cover-100.jpg"><h2 class="entry-title">Fixture Film 100 (2026) HDRip [Telugu]</h2><div class="entry-content"><div class="synopsis-section"><p>A fixture film used to check TV browsing and version selection.</p></div><a href="/director/test">Fixture Director</a>' + ['1', '2', '1'].map((hash, i) => `<a class="torrent-btn" href="magnet:?xt=urn:btih:${hash.repeat(40)}&amp;dn=fixture&amp;tr=udp%3A%2F%2Ftracker.example%3A80"><small>${i ? '700 MB 720p' : '1.4 GB 1080p'}</small></a>`).join('') + '<a href="magnet:?xt=urn:btih:bad">Bad</a></div>';
    window.MatineeNative = {
      torrents: () => true, version: () => 'test', status: () => '[]', storage: () => '{}',
      startTorrentSearch: () => 'search', pollTorrentSearch: () => '{"phase":"ready","providers":[],"warnings":[]}', cancelTorrentSearch: () => {},
      startMoviePage: input => {
        window.movieCalls.push(input);
        const id = 'job-' + ++sequence, url = new URL(input, origin);
        if (url.pathname === '/search_movies' && window.blockMovieSearch) { jobs.set(id, { phase: 'error', error: 'HTTP 403' }); return id; }
        jobs.set(id, { phase: 'ready', url: url.href, origin, html: url.pathname.endsWith('.html') ? detail : url.pathname === '/movies/page/2' ? listing(200, 2) : url.pathname === '/search_movies' ? listing(100, 1) : listing(100) });
        return id;
      },
      pollMoviePage: id => JSON.stringify(jobs.get(id)), cancelMoviePage: () => {}, clearMovieCache: () => {},
      prepareTorrent: (...args) => { window.prepared.push(args); return true; },
      torrentFiles: () => '{"phase":"ready","files":[{"name":"fixture.mp4","size":1000000},{"name":"setup.exe","size":500}]}',
      open: () => '', keep: () => true, drop: () => {}, keepScreenOn: () => {},
    };
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.__matinee);
  // Home -> Movies via actual remote navigation.
  for (const key of ['ArrowLeft', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
  await page.waitForFunction(() => window.__matinee.state().screen === 'movies' && document.querySelectorAll('.movies-grid .card').length === 12);
  assert.equal(await page.evaluate(() => window.siteExecuted), undefined);
  assert.equal(await page.evaluate(() => window.__matinee.state().focus.includes('Fixture Film 100')), true);
  assert.ok(await page.$eval('.movies-grid img', img => img.src.endsWith('/uploads/cover-100.jpg')));
  assert.ok(await page.$$eval('.movies-grid .card', cards => cards.every(card => card.querySelector('.c-title').getBoundingClientRect().bottom + 6 <= card.querySelector('.c-meta').getBoundingClientRect().top)), 'Two-line titles have clear space above metadata');
  assert.ok(await page.evaluate(() => document.querySelector('.movies-window').getBoundingClientRect().bottom + 6 <= document.querySelector('.movies-note').getBoundingClientRect().top), 'Movie grid does not overlap the footer hint');
  fs.mkdirSync(path.join(here, 'out'), { recursive: true });
  await page.screenshot({ path: path.join(here, 'out/movierulz-movies-1920.png') });
  await page.setViewport({ width: 1280, height: 720 });
  await page.screenshot({ path: path.join(here, 'out/movierulz-movies-1280.png') });
  await page.setViewport({ width: 1920, height: 1080 });
  console.log('PASS Movies tab shows titles and lazy-loaded covers, filters adult titles, and never runs site scripts');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__matinee.state().screen === 'movie' && document.querySelectorAll('.versions .btn').length === 2);
  assert.equal(await page.evaluate(() => window.prepared.length), 0, 'Browsing does not start torrent downloads or metadata fetches');
  assert.match(await page.$eval('.movie-about', e => e.textContent), /fixture film/);
  assert.match(await page.$eval('.movie-copy .meta', e => e.textContent), /Fixture Director/);
  assert.equal(await page.evaluate(() => window.__matinee.state().focus), '1.4 GB 1080p');
  await page.screenshot({ path: path.join(here, 'out/movierulz-versions.png') });
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__matinee.state().screen === 'details' && /Play/.test(window.__matinee.state().focus));
  assert.equal(await page.evaluate(() => window.prepared[0][0]), 'ts-' + '2'.repeat(40));
  assert.ok(await page.evaluate(() => Catalog.thumb('ts-' + '2'.repeat(40)).endsWith('/uploads/cover-100.jpg')));
  assert.match(await page.$eval('.details .d-file', e => e.textContent), /Movierulz/);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.__matinee.state().screen), 'movies');
  console.log('PASS Movie detail shows synopsis and deduplicated version choices, then resolves the selected magnet with its cover');
  // Up from first row -> header; next page, then previous page.
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.movies-head p').textContent.includes('Page 2'));
  assert.equal(await page.$$eval('.movies-grid .card', cards => cards.length), 2);
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.movies-head p').textContent.includes('Page 1'));
  console.log('PASS Pagination follows site Next links across the discovered domain and returns to the previous page');
  await page.evaluate(() => window.__matineeNativeKey('search'));
  await page.keyboard.type('fixture');
  await page.waitForFunction(() => document.querySelector('.movies-search h2').textContent.includes('1 movie'));
  assert.equal(await page.$$eval('.movies-search .card', cards => cards.length), 1);
  assert.ok(await page.evaluate(() => window.movieCalls.some(path => path.startsWith('/search_movies?s=fixture'))));
  assert.deepEqual(errors, []);
  assert.equal(await page.evaluate(() => window.__matinee.state().screen), 'moviesearch');
  console.log('PASS Movies search includes Movierulz movie cards without needing a server');
  const cached = await page.evaluate(async () => { window.blockMovieSearch = true; const items = await Catalog.find('fixture'); return { count: items.length, notice: Catalog.searchNotice }; });
  assert.ok(cached.count >= 12);
  assert.match(cached.notice, /loaded movie pages/);
  const magnets = await page.evaluate(() => ({ invalid: MovieSite.parseMagnet('magnet:?xt=urn:btih:bad'), base32: MovieSite.parseMagnet('magnet:?xt=urn:btih:' + 'B'.repeat(32)) }));
  assert.equal(magnets.invalid, null);
  assert.match(magnets.base32.hash, /^[a-f0-9]{40}$/);
  assert.deepEqual(errors, []);
  console.log('PASS Blocked site search preserves cached movie matches; malformed and base32 magnets handled');
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
