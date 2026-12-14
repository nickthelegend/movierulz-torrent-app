import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, magnetHash, providersFor, runWorker } from './index.mjs';

const hash = '0123456789abcdef0123456789abcdef01234567';
const magnet = `magnet:?xt=urn:btih:${hash}`;
const fixture = { title: 'Big Buck Bunny', provider: 'ThePirateBay', category: '201', seeds: 42, size: '150 MB', magnet };
async function start(t, options) {
  const server = createServer(options);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return async path => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
    return { status: response.status, data: await response.json(), headers: response.headers };
  };
}
test('magnet validation and base32 normalization', () => {
  assert.equal(magnetHash(magnet), hash);
  assert.equal(magnetHash('magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), '0'.repeat(40));
  for (const value of ['https://example.org', 'magnet:?xt=urn:btih:bad', '', null]) assert.equal(magnetHash(value), '');
});
test('only public video categories can be selected', () => {
  assert.deepEqual(providersFor(['ThePirateBay', 'Eztv'], 'TV'), [{ name: 'ThePirateBay', category: 'Video' }, { name: 'Eztv', category: 'All' }]);
  assert.throws(() => providersFor(['IpTorrents'], 'Movies'));
  assert.throws(() => providersFor(['made-up'], 'Movies'));
});
test('search filters, deduplicates, sorts and resolves only cached result IDs', async t => {
  let calls = 0;
  const get = await start(t, { providerNames: ['ThePirateBay'], run: async () => {
    calls++;
    return [{ provider: 'ThePirateBay', results: [fixture, fixture,
      { ...fixture, title: 'Application', category: '301' },
      { ...fixture, title: 'Adult xxx', magnet: `magnet:?xt=urn:btih:${'1'.repeat(40)}` },
      { ...fixture, title: 'Invalid', magnet: 'magnet:?xt=urn:btih:bad' },
      { ...fixture, title: 'Second film', seeds: 80, magnet: `magnet:?xt=urn:btih:${'2'.repeat(40)}` }] }];
  } });
  const first = await get('/api/search?q=bunny');
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.results.map(r => r.title), ['Second film', 'Big Buck Bunny']);
  assert.equal(first.headers.get('access-control-allow-origin'), '*');
  await get('/api/search?q=bunny');
  assert.equal(calls, 1, 'repeat query uses cache');
  const result = await get('/api/magnet?id=' + first.data.results[1].id);
  assert.equal(result.status, 200);
  assert.equal(result.data.hash, hash);
  assert.equal(magnetHash(result.data.magnet), hash);
  assert.equal((await get('/api/magnet?id=http://127.0.0.1/secret')).status, 404);
  assert.equal((await get('/api/search?q=test&category=Porn')).status, 400);
  assert.equal((await get('/api/search?q=')).status, 400);
});
test('partial failures return usable results and warnings; total failures report an error', async t => {
  const get = await start(t, { providerNames: ['ThePirateBay', '1337x'], run: async () => [{ provider: 'ThePirateBay', results: [fixture] }] });
  const response = await get('/api/search?q=bunny');
  assert.equal(response.data.results.length, 1);
  assert.match(response.data.warnings[0], /1337x/);
  const failed = await start(t, { providerNames: ['ThePirateBay'], run: async () => [] });
  assert.equal((await failed('/api/search?q=bunny')).status, 502);
});
test('metadata resolution rejects invalid provider magnet responses', async t => {
  const get = await start(t, { providerNames: ['ThePirateBay'], run: async data => data.action === 'search'
    ? [{ provider: 'ThePirateBay', results: [{ ...fixture, magnet: undefined, desc: 'https://example.org/torrent' }] }]
    : [{ magnet: 'file:///etc/passwd' }] });
  const response = await get('/api/search?q=bunny');
  assert.equal((await get('/api/magnet?id=' + response.data.results[0].id)).status, 502);
});
test('disposable scraper worker respects its hard timeout', async () => {
  const started = Date.now();
  assert.deepEqual(await runWorker({ action: 'search', query: 'bunny', providers: [] }, 10), []);
  assert.ok(Date.now() - started < 2000);
});
test('cancelled searches stop scraper work promptly', async () => {
  const controller = new AbortController();
  const started = Date.now();
  const result = runWorker({ action: 'search', query: 'bunny', providers: [] }, 15000, controller.signal);
  controller.abort();
  assert.deepEqual(await result, []);
  assert.ok(Date.now() - started < 2000);
});
