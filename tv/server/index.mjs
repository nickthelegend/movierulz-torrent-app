import http from 'node:http';
import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import api from 'torrent-search-api';

const BLOCK = /\b(nud(e|es|ist|ists|ity)|naked|sex|sexual|sexy|erotic|erotica|strip(per|pers|tease)|burlesque|porn|porno|xxx|adult|lust|bikini|hookers?|prostitut\w*)\b/i;
const TTL = 30 * 60_000;
export function magnetHash(magnet) {
  try {
    const url = new URL(magnet);
    if (url.protocol !== 'magnet:') return '';
    const hash = url.searchParams.getAll('xt').map(x => /^urn:btih:([a-f0-9]{40}|[a-z2-7]{32})$/i.exec(x)?.[1]).find(Boolean);
    if (!hash) return '';
    if (hash.length === 40) return hash.toLowerCase();
    const bits = [...hash.toUpperCase()].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
    return bits.match(/.{8}/g).map(b => parseInt(b, 2).toString(16).padStart(2, '0')).join('');
  } catch { return ''; }
}

export function providersFor(names, category) {
  const available = api.getProviders().filter(p => p.public);
  return names.map(name => {
    const p = available.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (!p) throw new Error(`Unknown public provider: ${name}`);
    // Never use All on a general-purpose provider (it can include adult/software torrents).
    const cat = p.categories.includes(category) ? category
      : p.name === 'ThePirateBay' ? 'Video'
      : p.name === 'Eztv' && category === 'TV' ? 'All' : null;
    return cat ? { name: p.name, category: cat } : null;
  }).filter(Boolean);
}

export function runWorker(data, timeout = 15_000, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
      workerData: data, execArgv: [],
    });
    const messages = [];
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', finish); void worker.terminate(); resolve(messages); };
    const timer = setTimeout(finish, timeout);
    signal?.addEventListener('abort', finish, { once: true });
    if (signal?.aborted) finish();
    worker.on('message', message => {
      messages.push(message);
      if (data.action !== 'search' || messages.length === data.providers.length) finish();
    });
    worker.on('error', error => { clearTimeout(timer); signal?.removeEventListener('abort', finish); reject(error); });
    worker.on('exit', () => { clearTimeout(timer); signal?.removeEventListener('abort', finish); resolve(messages); });
  });
}

export function createServer({ providerNames = ['ThePirateBay', '1337x', 'Eztv'], run = runWorker } = {}) {
  // Validate configuration before listening.
  providersFor(providerNames, 'Movies');
  const torrents = new Map(), queries = new Map();
  let active = 0;
  function trim(map, max) {
    for (const [key, value] of map) if (Date.now() - value.at > TTL) map.delete(key);
    while (map.size > max) map.delete(map.keys().next().value);
  }
  return http.createServer(async (req, res) => {
    // Android's bundled file:// WebView has a null origin. This service is for a trusted LAN.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, data) => { res.writeHead(status); res.end(JSON.stringify(data)); };
    if (req.method === 'OPTIONS') return send(204, {});
    if (req.method !== 'GET') return send(405, { error: 'GET required' });
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/health') return send(200, { ok: true });
    if (url.pathname === '/api/providers') return send(200, { providers: providerNames });
    if (!['/api/search', '/api/magnet'].includes(url.pathname)) return send(404, { error: 'Not found' });
    if (active >= 3) return send(429, { error: 'Search is busy. Try again shortly.' });
    active++;
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      trim(torrents, 1000); trim(queries, 100);
      if (url.pathname === '/api/search') {
        const query = (url.searchParams.get('q') || '').trim();
        const category = url.searchParams.get('category') || 'Movies';
        if (!query || query.length > 100 || !['Movies', 'TV'].includes(category)) return send(400, { error: 'Use a query of 1–100 characters and Movies or TV category' });
        const key = JSON.stringify([query.toLowerCase(), category]);
        if (queries.has(key)) return send(200, queries.get(key).data);
        const providers = providersFor(providerNames, category);
        if (!providers.length) return send(503, { error: 'No providers configured for this category' });
        const messages = await run({ action: 'search', providers, query }, 15000, controller.signal);
        if (controller.signal.aborted) return;
        const warnings = providers.filter(p => !messages.some(m => m.provider === p.name && !m.error)).map(p => `${p.name} unavailable or timed out`);
        if (warnings.length === providers.length) return send(502, { error: 'All torrent providers are unavailable. Try again later.' });
        const seen = new Set(), results = [];
        for (const message of messages) for (const torrent of message.results || []) {
          const title = String(torrent.title || '').trim();
          const videoCategories = category === 'TV' ? ['205', '208'] : ['201', '202', '207', '209'];
          if (!title || BLOCK.test(title) || (torrent.provider === 'ThePirateBay' && !videoCategories.includes(String(torrent.category)))) continue;
          if (torrent.magnet && !magnetHash(torrent.magnet)) continue;
          const identity = magnetHash(torrent.magnet) || `${torrent.provider}:${torrent.desc || torrent.link || title}`;
          if (seen.has(identity)) continue;
          seen.add(identity);
          const id = createHash('sha256').update(identity).digest('hex');
          torrents.set(id, { at: Date.now(), torrent });
          results.push({ id, title, provider: torrent.provider, seeds: Math.max(0, Number(torrent.seeds) || 0), size: String(torrent.size || ''), category });
        }
        results.sort((a, b) => b.seeds - a.seeds);
        const data = { results: results.slice(0, 60), warnings };
        // Do not cache partial failures: a later request can retry the unavailable providers.
        if (!warnings.length) queries.set(key, { at: Date.now(), data });
        trim(torrents, 1000); trim(queries, 100);
        return send(200, data);
      }
      const record = torrents.get(url.searchParams.get('id'));
      if (!record) return send(404, { error: 'Result expired. Search again.' });
      const messages = record.torrent.magnet ? [{ magnet: record.torrent.magnet }]
        : await run({ action: 'magnet', torrent: record.torrent }, 15000, controller.signal);
      if (controller.signal.aborted) return;
      const magnet = messages[0]?.magnet;
      const hash = magnetHash(magnet);
      if (!hash) return send(502, { error: 'This provider did not return a usable magnet link' });
      record.torrent.magnet = magnet;
      const normalized = new URL(magnet);
      normalized.searchParams.delete('xt');
      normalized.searchParams.append('xt', `urn:btih:${hash}`);
      return send(200, { magnet: normalized.href, hash });
    } catch (error) {
      console.error('Search API:', error.message);
      return send(502, { error: 'Torrent provider request failed' });
    } finally { active--; }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const providerNames = (process.env.TORRENT_PROVIDERS || 'ThePirateBay,1337x,Eztv').split(',').map(s => s.trim()).filter(Boolean);
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '127.0.0.1';
  createServer({ providerNames }).listen(port, host, () => console.log(`Matinee search API listening on http://${host}:${port}`));
}
