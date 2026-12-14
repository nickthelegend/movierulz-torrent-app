/* Independent response adapters for public provider interfaces documented by Prowlarr.
   Source references and supported scope are in README.md. No Prowlarr server is required. */
(function () {
  'use strict';
  const BLOCK = /\b(nud(e|es|ist|ists|ity)|naked|sex|sexual|sexy|erotic|erotica|strip(per|pers|tease)|burlesque|porn|porno|xxx|adult|lust|bikini|hookers?|prostitut\w*)\b/i;
  const MOVIES = new Set([201, 202, 204, 207, 209, 210, 211]);
  const TV = new Set([205, 206, 208, 212]);
  const count = value => Math.max(0, Math.floor(Number(value) || 0));
  function size(bytes) {
    bytes = count(bytes);
    return bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : bytes >= 1e6 ? Math.round(bytes / 1e6) + ' MB' : bytes ? Math.round(bytes / 1e3) + ' KB' : '';
  }
  function normalize(responses) {
    const seen = new Set(), results = [], warnings = [];
    for (const { name, data } of responses) {
      let rows;
      if (name === 'The Pirate Bay' && Array.isArray(data)) rows = data;
      else if (name === 'Knaben' && Array.isArray(data?.hits)) rows = data.hits;
      else if (name === 'TorrentsCSV' && Array.isArray(data?.torrents)) rows = data.torrents;
      else { warnings.push(name + ' returned an unsupported response'); continue; }
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const title = typeof (row.title ?? row.name) === 'string' ? (row.title ?? row.name).trim() : '';
        const hash = String(row.info_hash ?? row.hash ?? row.infohash ?? '').toLowerCase();
        if (!title || title.length > 1000 || BLOCK.test(title) || !/^[a-f0-9]{40}$/.test(hash) || /^0+$/.test(hash) || seen.has(hash)) continue;
        let tv = false;
        if (name === 'The Pirate Bay') {
          const category = Number(row.category);
          if (!MOVIES.has(category) && !TV.has(category)) continue;
          tv = TV.has(category);
        } else if (name === 'Knaben') {
          const categories = Array.isArray(row.categoryId) ? row.categoryId.map(Number) : [];
          // Reject adult/software results even if a provider accidentally mixes categories.
          if (categories.some(c => c >= 4000000 && c < 6000000)) continue;
          const movie = categories.some(c => c >= 3000000 && c < 4000000);
          tv = !movie && categories.some(c => c >= 2000000 && c < 3000000);
          if (!movie && !tv) continue;
        } else {
          // TorrentsCSV does not publish categories. Actual video files are checked from torrent metadata.
          tv = /\bs\d{1,2}[ ._-]*e\d{1,3}\b/i.test(title);
        }
        const magnet = 'magnet:?xt=urn:btih:' + hash + '&dn=' + encodeURIComponent(title)
          + '&tr=' + encodeURIComponent('udp://tracker.opentrackr.org:1337/announce')
          + '&tr=' + encodeURIComponent('udp://open.stealth.si:80/announce');
        seen.add(hash);
        results.push({ id: hash, hash, title, provider: name, seeds: count(row.seeders), size: size(row.size ?? row.bytes ?? row.size_bytes), category: tv ? 'TV' : 'Movies', magnet });
      }
    }
    results.sort((a, b) => b.seeds - a.seeds);
    return { results: results.slice(0, 100), warnings };
  }
  window.TorrentProviders = { normalize };
})();
