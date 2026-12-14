/* Movierulz listings and magnets. Remote HTML stays in a detached document; no site scripts run. */
(function () {
  'use strict';
  const C = window.Catalog, native = window.MatineeNative;
  const available = () => !!native && typeof native.startMoviePage === 'function';
  const blocked = /\b(adult|porn|xxx|erotic|erotica|nude|naked|sex)\b/i;
  const records = new Map();
  const HOME_SHELVES = [
    { id: 'telugu', title: 'Telugu movies', path: '/category/telugu-featured/' },
    { id: 'latest', title: 'Latest movies', path: '/movies/' },
    { id: 'tamil', title: 'Tamil movies', path: '/category/tamil-featured/' },
    { id: 'hindi', title: 'Hindi movies', path: '/category/bollywood-featured/' },
    { id: 'malayalam', title: 'Malayalam movies', path: '/category/malayalam-featured/' },
    { id: 'english', title: 'English movies', path: '/category/hollywood-featured/' },
  ];
  function remember(item) {
    records.set(item.id, item);
    try {
      localStorage.setItem('matinee.movie.' + item.id, JSON.stringify(item));
      const keys = Object.keys(localStorage).filter(k => k.startsWith('matinee.movie.'));
      for (const key of keys.slice(0, Math.max(0, keys.length - 180))) localStorage.removeItem(key);
    } catch { /* current session remains usable when storage is full */ }
    return item;
  }
  function recall(id) {
    if (records.has(id)) return records.get(id);
    try { return JSON.parse(localStorage.getItem('matinee.movie.' + id)); } catch { return null; }
  }
  function siteUrl(value, base) {
    try {
      const url = new URL(value, base);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password && /^(?:www\.)?\d*movierulz\.[a-z]{2,24}(?:\.[a-z]{2,10})?$/i.test(url.hostname) ? url.href : '';
    } catch { return ''; }
  }
  function imageUrl(value, base) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      const url = new URL(value, base);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }
  function identity(url) {
    const path = new URL(url).pathname;
    const id = path.match(/(?:free-|-)(\d+)\.html?$/i)?.[1];
    return 'mr-' + (id || encodeURIComponent(path));
  }
  function titleData(fullTitle) {
    return {
      title: fullTitle.replace(/\s*\((?:19|20)\d{2}\).*$/, '').replace(/Movie Watch Online Free/gi, '').trim() || fullTitle,
      fullTitle,
      year: fullTitle.match(/\b(?:19|20)\d{2}\b/)?.[0] || '',
      quality: fullTitle.match(/\b(?:HDRip|DVDScr|WEB-DL|WEBRip|BluRay|BRRip|PREHD|HDCAM|HDTS|DVDRip)\b/i)?.[0] || '',
      language: fullTitle.match(/\[([^\]]+)\]/)?.[1] || '',
    };
  }
  function parseListing(html, finalUrl) {
    const document = new DOMParser().parseFromString(html, 'text/html');
    const seen = new Set(), items = [];
    for (const box of document.querySelectorAll('.boxed.film, article .post-thumbnail, .movie-card')) {
      const anchor = box.querySelector('a[href]');
      const url = siteUrl(anchor?.getAttribute('href'), finalUrl);
      const image = box.querySelector('img');
      const fullTitle = (anchor?.getAttribute('title') || box.querySelector('p b, .movie-title, h2, h3')?.textContent || image?.getAttribute('alt') || '').trim();
      if (!url || !fullTitle || blocked.test(fullTitle) || !/\.html?(?:\?|$)/i.test(url)) continue;
      const id = identity(url);
      if (seen.has(id)) continue;
      seen.add(id);
      const poster = imageUrl(image?.getAttribute('data-src') || image?.getAttribute('data-lazy-src') || image?.getAttribute('src') || '', finalUrl);
      items.push(remember({ id, ...titleData(fullTitle), poster, source: 'Movierulz', sourceUrl: url, runtime: 0, tv: false, license: '', about: fullTitle }));
    }
    const next = [...document.querySelectorAll('.pagination a[href], .wp-pagenavi a[href], a[rel="next"]')]
      .find(a => /next|»|›/i.test(a.textContent) || a.getAttribute('rel') === 'next');
    return { items, next: next ? siteUrl(next.getAttribute('href'), finalUrl) : '', url: finalUrl };
  }
  function parseMagnet(value) {
    try {
      if (value.length > 16384) return null;
      const url = new URL(value);
      if (url.protocol !== 'magnet:') return null;
      let hash = url.searchParams.getAll('xt').map(xt => /^urn:btih:([a-f0-9]{40}|[a-z2-7]{32})$/i.exec(xt)?.[1]).find(Boolean);
      if (!hash) return null;
      if (hash.length === 32) {
        const bits = [...hash.toUpperCase()].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
        hash = bits.match(/.{8}/g).map(b => parseInt(b, 2).toString(16).padStart(2, '0')).join('');
      }
      hash = hash.toLowerCase();
      if (/^0+$/.test(hash)) return null;
      url.searchParams.delete('xt'); url.searchParams.append('xt', 'urn:btih:' + hash);
      return { hash, magnet: url.href };
    } catch { return null; }
  }
  function parseDetail(html, finalUrl, fallback = {}) {
    const document = new DOMParser().parseFromString(html, 'text/html');
    const content = document.querySelector('.entry-content, article, #main') || document;
    const fullTitle = (document.querySelector('.entry-title')?.textContent || document.querySelector('meta[property="og:title"]')?.content || fallback.fullTitle || fallback.title || '').replace(/\s*\|\s*MovieRulz.*$/i, '').trim();
    if (!fullTitle || blocked.test(fullTitle) || content.querySelector('a[href*="/genre/adult"], a[href*="/genre/erotic"]')) throw new Error('This title is not available in the family catalogue');
    const poster = imageUrl(document.querySelector('meta[property="og:image"]')?.content || content.querySelector('.movie-poster-wrapper img, img.wp-post-image')?.getAttribute('src') || fallback.poster || '', finalUrl);
    const about = content.querySelector('.synopsis-section p')?.textContent.trim()
      || [...content.querySelectorAll('p')].map(p => p.textContent.trim()).find(t => t.length > 100 && !/download|torrent|starring|directed|written|genre/i.test(t)) || '';
    const creator = content.querySelector('a[href*="/director/"]')?.textContent.trim() || '';
    const seen = new Set(), releases = [];
    for (const anchor of content.querySelectorAll('a[href^="magnet:"]')) {
      const parsed = parseMagnet(anchor.getAttribute('href'));
      if (!parsed || seen.has(parsed.hash)) continue;
      seen.add(parsed.hash);
      const label = anchor.querySelector('.btn-size, small')?.textContent.trim() || anchor.textContent.replace(/GET THIS TORRENT|🧲/gi, '').trim() || 'Version ' + (releases.length + 1);
      releases.push({ ...parsed, label: label.replace(/\s+/g, ' ').slice(0, 120) });
    }
    return remember({ ...fallback, id: fallback.id || identity(finalUrl), ...titleData(fullTitle), poster, about, creator, source: 'Movierulz', sourceUrl: finalUrl, releases });
  }
  async function page(path, { signal, fresh = false } = {}) {
    if (!available()) throw new Error('Movierulz browsing needs the updated Android TV app');
    if (fresh && typeof native.clearMovieCache === 'function') native.clearMovieCache();
    const id = native.startMoviePage(path);
    const abort = () => native.cancelMoviePage(id);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const until = Date.now() + 30000;
      while (Date.now() < until) {
        if (signal?.aborted) throw new Error('Movie request cancelled');
        const data = JSON.parse(native.pollMoviePage(id) || '{}');
        if (data.phase === 'ready') return data;
        if (data.phase === 'error' || data.phase === 'cancelled') throw new Error(data.error || 'Movie request cancelled');
        await new Promise(resolve => setTimeout(resolve, 120));
      }
      throw new Error('Movierulz timed out. Try Refresh.');
    } finally { signal?.removeEventListener('abort', abort); native.cancelMoviePage(id); }
  }
  const list = async (path = '/movies/', options) => { const result = await page(path, options); return parseListing(result.html, result.url); };
  async function shelf(def, { fresh = false } = {}) {
    let saved;
    try { saved = JSON.parse(localStorage.getItem('matinee.home.' + def.id)); } catch { /* no saved catalogue */ }
    if (!fresh && saved?.items?.length && Date.now() - saved.at < 5 * 60000) return saved.items.map(remember);
    try {
      const result = await list(def.path, { fresh });
      if (result.items.length) { try { localStorage.setItem('matinee.home.' + def.id, JSON.stringify({ at: Date.now(), items: result.items })); } catch { /* storage full */ } }
      return result.items;
    } catch (error) {
      if (saved?.items?.length) { const items = saved.items.map(remember); items.stale = true; return items; }
      throw error;
    }
  }
  const detail = async (item, options) => { const result = await page(item.sourceUrl, options); return parseDetail(result.html, result.url, item); };
  async function search(text, options = {}) {
    try { return await list('/search_movies?s=' + encodeURIComponent(text.trim()), options); }
    catch (error) {
      if (options.signal?.aborted) throw error;
      // A blocked search must not erase movies already available through ordinary catalogue pages.
      try { await list('/movies/', options); } catch { /* existing records can still supply local matches */ }
      if (options.signal?.aborted) throw error;
      const found = new Map(records);
      for (const key of Object.keys(localStorage).filter(k => k.startsWith('matinee.movie.'))) {
        try { const item = JSON.parse(localStorage.getItem(key)); if (item?.id && !found.has(item.id)) found.set(item.id, item); } catch { /* ignore old cache entries */ }
      }
      const words = text.toLowerCase().trim().split(/\s+/);
      const items = [...found.values()].filter(item => words.every(word => (item.fullTitle || item.title || '').toLowerCase().includes(word)));
      return { items, warning: 'Movierulz search is unavailable; showing matches from loaded movie pages. Browse Movies or try again later.' };
    }
  }
  async function findMovies(text, { signal, onUpdate } = {}) {
    const names = ['Movierulz', 'Movie indexers'];
    const slots = [null, null], warnings = [[], []], done = [false, false];
    function snapshot() {
      const seen = new Set();
      const items = slots.flatMap(slot => slot || []).filter(item => { if (seen.has(item.id)) return false; seen.add(item.id); return true; });
      return { items, warning: [...new Set(warnings.flat())].join('. '), pending: names.filter((_, index) => !done[index]) };
    }
    const tasks = [search(text, { signal }), C.searchMovieTorrents(text, { signal })];
    await Promise.all(tasks.map(async (task, index) => {
      try {
        const result = await task;
        slots[index] = result.items;
        warnings[index] = result.warning ? [result.warning] : result.warnings || [];
      } catch (error) { warnings[index] = [names[index] + ': ' + error.message]; }
      done[index] = true;
      if (!signal?.aborted) onUpdate?.(snapshot());
    }));
    if (signal?.aborted) throw new Error('Movie search cancelled');
    if (slots.every(slot => slot === null)) throw new Error(warnings.flat().join('. '));
    return snapshot();
  }
  function release(item, version) {
    const torrent = { ...item, id: 'ts-' + version.hash, magnet: version.magnet, quality: version.label, videos: undefined };
    delete torrent.releases;
    C.registerTorrent(torrent);
    return torrent;
  }
  window.MovieSite = { available, HOME_SHELVES, shelf, list, detail, search, findMovies, release, recall, parseListing, parseDetail, parseMagnet, siteUrl };
  const thumb = C.thumb;
  C.thumb = id => id.startsWith('mr-') ? recall(id)?.poster || thumb('ts-' + '0'.repeat(40)) : thumb(id);
  const find = C.find, cancel = C.cancelSearch;
  let controller, generation = 0;
  C.cancelSearch = () => { controller?.abort(); generation++; cancel(); };
  C.find = async text => {
    const original = find(text); // synchronously cancels the previous combined search
    if (!available() || !C.hasTorrentSearch() || text.trim().length < 3) return original;
    const version = generation;
    controller = new AbortController();
    const results = await Promise.allSettled([original, search(text, { signal: controller.signal })]);
    if (version !== generation) return [];
    const items = results[0].status === 'fulfilled' ? results[0].value : [];
    const notice = results[0].status === 'rejected' ? results[0].reason.message : C.searchNotice;
    if (results[1].status === 'fulfilled') items.unshift(...results[1].value.items);
    C.searchNotice = [notice, results[1].status === 'rejected' ? 'Movierulz: ' + results[1].reason.message : results[1].value.warning].filter(Boolean).join('. ');
    if (results.every(r => r.status === 'rejected')) throw new Error(C.searchNotice);
    return items;
  };
})();
