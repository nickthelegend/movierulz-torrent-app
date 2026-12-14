/* Standalone Android search; the optional companion API is retained for browser previews. */
(function () {
  'use strict';
  const C = window.Catalog;
  const archiveItem = C.item, archiveThumb = C.thumb, archivePage = C.pageUrl;
  const external = id => /^ts-[a-f0-9]{40}$|^tsr-[a-f0-9]{64}$/.test(id);
  const read = key => { try { return JSON.parse(localStorage.getItem('matinee.torrent.' + key)); } catch { return null; } };
  const write = (key, value) => localStorage.setItem('matinee.torrent.' + key, JSON.stringify(value));
  const remember = (id, value) => {
    // Storage may be full on a TV. The in-memory copy still makes the current search usable.
    records.set(id, value);
    try {
      write(id, value);
      const keys = Object.keys(localStorage).filter(k => /^matinee\.torrent\.ts/.test(k));
      for (const key of keys.slice(0, Math.max(0, keys.length - 240))) localStorage.removeItem(key);
    } catch { /* full */ }
  };
  const records = new Map();
  C.registerTorrent = item => remember(item.id, item);
  const native = window.MatineeNative;
  C.directSearch = () => !!native && typeof native.startTorrentSearch === 'function' && typeof native.pollTorrentSearch === 'function';
  C.searchApi = () => read('api') || '';
  C.hasTorrentSearch = () => C.directSearch() ? read('enabled') !== false : !!C.searchApi();
  C.searchDescription = () => C.directSearch() ? (C.hasTorrentSearch() ? 'On this TV · Knaben, The Pirate Bay, TorrentsCSV' : 'Off · enable below') : C.searchApi() || 'Not connected · set the server address below';
  C.setDirectSearchEnabled = enabled => { write('enabled', !!enabled); C.cancelSearch(); };
  C.setSearchApi = value => {
    if (!value.trim()) { write('api', ''); return; }
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      throw new Error('Enter an HTTP or HTTPS server address');
    write('api', url.href.replace(/\/$/, ''));
  };
  async function request(path, signal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(C.searchApi() + path, { signal: controller.signal, credentials: 'omit' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Search server unavailable');
      return data;
    } catch (error) {
      throw new Error(error.name === 'AbortError' ? 'Search server timed out' : error.message);
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  async function directRequest(text, signal) {
    const id = native.startTorrentSearch(text);
    const abort = () => native.cancelTorrentSearch(id);
    signal.addEventListener('abort', abort, { once: true });
    try {
      const until = Date.now() + 25000;
      while (Date.now() < until) {
        if (signal.aborted) throw new Error('Search cancelled');
        const state = JSON.parse(native.pollTorrentSearch(id) || '{}');
        if (state.phase === 'ready') {
          const data = window.TorrentProviders.normalize(state.providers || []);
          data.warnings.push(...(state.warnings || []));
          if (!(state.providers || []).length && data.warnings.length) throw new Error(data.warnings.join('. '));
          return data;
        }
        if (state.phase === 'cancelled' || state.phase === 'error') throw new Error(state.error || 'Search cancelled');
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      throw new Error('Torrent providers timed out');
    } finally {
      signal.removeEventListener('abort', abort);
      native.cancelTorrentSearch(id);
    }
  }
  C.searchNotice = '';
  let searchController, searchVersion = 0;
  C.cancelSearch = () => { searchController?.abort(); searchVersion++; };
  function torrentCard(item) {
    const direct = item.magnet && /^[a-f0-9]{40}$/.test(item.hash);
    const id = direct ? 'ts-' + item.hash : 'tsr-' + item.id;
    const card = { id, title: C.plain(item.title), year: '', runtime: 0, license: '', tv: item.category === 'TV',
      source: item.provider, about: [item.provider, item.size, item.seeds + ' seeders'].filter(Boolean).join(' · '), resultId: item.id,
      ...(direct ? { magnet: item.magnet } : {}) };
    const previous = records.get(id) || read(id);
    if (previous?.poster) card.poster = previous.poster;
    if (previous?.videos?.length && previous.magnet === card.magnet) card.videos = previous.videos;
    remember(id, card);
    return card;
  }
  C.searchMovieTorrents = async (text, { signal = new AbortController().signal } = {}) => {
    if (!C.hasTorrentSearch()) return { items: [], warnings: ['Enable torrent search in About to include the other movie indexers.'] };
    const data = C.directSearch() ? await directRequest(text, signal)
      : await request('/api/search?' + new URLSearchParams({ q: text, category: 'Movies' }), signal);
    return { items: (data.results || []).filter(item => item.category === 'Movies').map(torrentCard), warnings: data.warnings || [] };
  };
  C.find = async text => {
    C.cancelSearch();
    const version = searchVersion;
    searchController = new AbortController();
    if (!C.hasTorrentSearch()) { C.searchNotice = ''; return []; }
    const results = await Promise.allSettled([
      ...(C.directSearch() ? [directRequest(text, searchController.signal)] : [
        request('/api/search?' + new URLSearchParams({ q: text, category: 'Movies' }), searchController.signal),
        request('/api/search?' + new URLSearchParams({ q: text, category: 'TV' }), searchController.signal),
      ]),
    ]);
    if (version !== searchVersion) return [];
    const warnings = [], seen = new Set(), out = [];
    results.forEach(result => {
      if (result.status === 'rejected') { warnings.push('Torrent search: ' + result.reason.message); return; }
      warnings.push(...(result.value.warnings || []));
      for (const item of result.value.results || []) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(torrentCard(item));
      }
    });
    C.searchNotice = [...new Set(warnings)].join('. ');
    if (!out.length && results.every(r => r.status === 'rejected')) throw new Error(C.searchNotice);
    return out;
  };
  C.item = async id => {
    if (!external(id)) return archiveItem(id);
    let item = records.get(id) || read(id);
    if (!item) {
      try { item = JSON.parse(localStorage.getItem('matinee.item.' + id)); } catch { /* no saved copy */ }
    }
    if (!item) throw new Error('Search for this torrent again');
    const native = window.MatineeNative;
    if (!native || typeof native.prepareTorrent !== 'function' || !native.torrents())
      throw new Error('Torrent playback needs the updated Android TV app');
    if (!item.magnet) {
      const data = await request('/api/magnet?' + new URLSearchParams({ id: item.resultId }));
      item = { ...item, id: 'ts-' + data.hash, magnet: data.magnet };
      remember(id, item); remember(item.id, item);
    }
    if (!native.prepareTorrent(item.id, item.magnet, JSON.stringify({ title: item.title, tv: item.tv, source: item.source, magnet: item.magnet })))
      throw new Error('Could not prepare this torrent');
    if (item.videos?.length) return item;
    const until = Date.now() + 65000;
    while (Date.now() < until) {
      const state = JSON.parse(native.torrentFiles(item.id) || '{}');
      if (state.phase === 'error') throw new Error(state.error || 'Could not get torrent metadata');
      if (state.phase === 'ready') {
        const videos = (state.files || []).filter(f => C.isVideo(f.name) && f.size > 0).map(f => {
          const episode = C.episodeName(f.name, item.title);
          return { key: f.name, file: f.name, alts: [f.name], se: episode.se, name: episode.name, length: 0, size: f.size };
        }).sort((a, b) => a.file.localeCompare(b.file, undefined, { numeric: true }));
        if (!videos.length) throw new Error('This torrent contains no supported video files');
        item = { ...item, videos };
        remember(id, item); remember(item.id, item);
        return item;
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error('No peers supplied torrent metadata. Try again later');
  };
  const placeholder = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#30212a"/><path d="m205 85 85 50-85 50z" fill="#d9c8a8"/><text x="240" y="230" text-anchor="middle" fill="#d9c8a8" font-family="sans-serif" font-size="20">BitTorrent</text></svg>');
  C.thumb = id => {
    if (!external(id)) return archiveThumb(id);
    let item = records.get(id) || read(id);
    if (!item?.poster) { try { item = JSON.parse(localStorage.getItem('matinee.item.' + id)) || item; } catch { /* no saved copy */ } }
    return /^https?:\/\//i.test(item?.poster || '') ? item.poster : placeholder;
  };
  C.pageUrl = id => external(id) ? 'Torrent search' : archivePage(id);
})();
