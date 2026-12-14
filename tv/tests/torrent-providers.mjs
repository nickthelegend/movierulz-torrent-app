import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ window: {} });
vm.runInContext(fs.readFileSync(new URL('../www/torrent-providers.js', import.meta.url), 'utf8'), context);
const normalize = responses => JSON.parse(JSON.stringify(context.window.TorrentProviders.normalize(responses)));
const h = digit => digit.repeat(40);
const response = normalize([
  { name: 'Knaben', data: { hits: [
    { title: 'Film HD', hash: h('a').toUpperCase(), categoryId: [2000000, 3001000], seeders: 30, bytes: 1500000000 },
    { title: 'TV S01E01', hash: h('b'), categoryId: [2001000], seeders: 10 },
    { title: 'XXX', hash: h('c'), categoryId: [5000000], seeders: 500 },
    { title: 'Unrelated software', hash: h('d'), categoryId: [4001000], seeders: 500 },
  ] } },
  { name: 'The Pirate Bay', data: [
    { name: 'Film duplicate', info_hash: h('a'), category: '207', seeders: '5' },
    { name: 'UHD TV', info_hash: h('e'), category: '212', seeders: '15', size: '1000000000' },
    { name: 'Music', info_hash: h('f'), category: '203', seeders: '50' },
    { name: 'False video category', info_hash: h('9'), category: '301' },
    { name: 'Bad hash', info_hash: 'invalid', category: '201' },
    { name: 'No results', info_hash: h('0'), category: '201' },
    { name: 'Adult porn', info_hash: h('8'), category: '201' },
  ] },
  { name: 'TorrentsCSV', data: { torrents: [null, { name: 'Big Buck Bunny', infohash: h('1'), seeders: 40, size_bytes: 200000000 }, { name: 'Show.S02E03', infohash: h('2'), seeders: -10 }] } },
]);
assert.equal(response.results.length, 5);
assert.equal(response.results[0].provider, 'TorrentsCSV');
assert.equal(response.results.find(r => r.hash === h('a')).category, 'Movies');
assert.equal(response.results.find(r => r.hash === h('e')).category, 'TV');
assert.equal(response.results.find(r => r.hash === h('2')).category, 'TV');
assert.equal(response.results.find(r => r.hash === h('2')).seeds, 0);
assert.equal(response.results.find(r => r.hash === h('a')).size, '1.5 GB');
assert.ok(response.results.every(r => new URL(r.magnet).searchParams.get('xt') === 'urn:btih:' + r.hash));
assert.deepEqual(response.warnings, []);
assert.match(normalize([{ name: 'Knaben', data: { error: 'rate limited' } }]).warnings[0], /unsupported response/);
assert.equal(normalize([{ name: 'The Pirate Bay', data: [] }]).results.length, 0);
console.log('PASS Prowlarr provider response adapters: categories, hashes, adult filtering, deduplication, sorting, magnets, malformed responses');
