/* Matinee catalog: public-domain and Creative Commons films and TV from the Internet Archive.

   Only items whose uploader marked a licence are shown: licenseurl contains "publicdomain" (the Public Domain Mark /
   CC0) or "creativecommons" (CC licences). Collections alone aren't enough: "Classic TV" also holds uploads of
   shows that are still under copyright, and those carry no licence mark.

   APIs (all send CORS headers; the TV app's WebView reads them from file:// anyway):
     search    https://archive.org/advancedsearch.php?q=…&fl[]=…&sort[]=…&rows=…&page=…&output=json
     metadata  https://archive.org/metadata/<id>          (files, sizes, formats, description)
     image     https://archive.org/services/img/<id>       (the item's thumbnail, about 180 px wide)
     torrent   https://archive.org/download/<id>/<id>_archive.torrent   (fetched by the native engine)
     file      https://archive.org/download/<id>/<file>    (direct HTTP, used when torrents aren't available) */
(function () {
  "use strict";

  const LICENSED = "(licenseurl:*publicdomain* OR licenseurl:*creativecommons*)";
  const ALL = "(collection:feature_films OR collection:classic_tv OR collection:Film_Noir OR collection:SciFi_Horror OR collection:silent_films OR collection:animationandcartoons)";
  // A family TV app: keep adult and exploitation titles out of every shelf and search.
  const BLOCK = /\b(nud(e|es|ist|ists|ity)|naked|sex|sexual|sexy|erotic|erotica|strip(per|pers|tease)|burlesque|porn|porno|xxx|adult|lust|bikini|hookers?|prostitut\w*)\b/i;
  const FIELDS = ["identifier", "title", "year", "runtime", "description", "downloads", "collection", "licenseurl", "subject"];

  const SHELVES = [
    { id: "popular", title: "Most watched", q: "collection:feature_films" },
    { id: "tv", title: "Classic TV", q: "collection:classic_tv", tv: true },
    { id: "noir", title: "Film noir", q: "collection:Film_Noir" },
    { id: "comedy", title: "Comedies", q: "collection:feature_films AND subject:comedy" },
    { id: "scifi", title: "Sci-fi and horror", q: "collection:SciFi_Horror" },
    { id: "western", title: "Westerns", q: "collection:feature_films AND subject:western" },
    { id: "silent", title: "The silent era", q: "collection:silent_films" },
    { id: "cartoons", title: "Cartoons and animation", q: "collection:animationandcartoons" },
  ];

  const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
  function plain(s) {
    if (!s) return "";
    if (Array.isArray(s)) s = s.join(" ");
    return String(s)
      .replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, " ")
      .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
        if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return isFinite(n) ? String.fromCodePoint(n) : m; }
        return ENT[e.toLowerCase()] ?? m;
      })
      .replace(/[ \t\r\f]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/\n{2,}/g, "\n").trim();
  }
  const first = (v) => (Array.isArray(v) ? v[0] : v);

  /** Upload noise out of titles: "Detour (iPod)", "Nosferatu DVD quality", "Bonanza public domain episodes". */
  function clean(t) {
    return t
      .replace(/_/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/(^|\s)"\s+/g, '$1"')
      .replace(/\((?:ipod|hq|hd|dvd|720p|1080p|mp4|full movie)\)/gi, " ")
      .replace(/\((?=[^)]*(?:imdb|\b(?:19|20)\d\d\s*,))[^)]*\)/gi, " ") // "(1946, film-noir, imdb score: 7.3)"
      .replace(/\[[^\]]*\]|\(\s*\d+(?:\.\d+)?\s*[gm]b\s*\)|\b(?:720p|1080p|2160p|blu-?ray|bdrip|web-?dl|x26[45]|h\.?26[45])\b/gi, " ") // "[P&M] 1080p Blu-ray (17.5GB)"
      .replace(/\b(?:dvd quality|full (?:length )?(?:movie|film)|public domain|in color|colori[sz]ed version)\b/gi, " ")
      .replace(/\s{2,}/g, " ").replace(/\s+([:,.])/g, "$1").trim() || t;
  }
  /** Same film uploaded several times: one card. */
  const norm = (t) => t.toLowerCase().replace(/\(\d{4}\)|\b(19|20)\d\d$/g, "").replace(/^(the|a|an) /, "").replace(/[^a-z0-9]+/g, "");

  /** "1:31:44", "01:14:43", "95 min", "1h 32m", "Approx 9 Minutes", seconds (number) -> seconds, or 0. */
  function seconds(r) {
    if (r == null) return 0;
    if (typeof r === "number") return r;
    r = String(first(r)).trim().toLowerCase();
    let m = r.match(/^(\d+):(\d{1,2}):(\d{1,2})/);
    if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3];
    m = r.match(/^(\d{1,3}):(\d{2})$/);
    if (m) return +m[1] * 60 + +m[2];
    m = r.match(/(\d+)\s*h(?:ours?|rs?)?\s*(?:(\d+)\s*m)?/);
    if (m) return +m[1] * 3600 + (+m[2] || 0) * 60;
    m = r.match(/(\d+(?:\.\d+)?)\s*(?:min|minutes?|mins?|m\b)/);
    if (m) return Math.round(+m[1] * 60);
    m = r.match(/^(\d+(?:\.\d+)?)$/);
    if (m) return +m[1] > 500 ? Math.round(+m[1]) : Math.round(+m[1] * 60);
    return 0;
  }

  function license(url) {
    url = String(first(url) || "").toLowerCase();
    if (!url) return "";
    if (url.includes("publicdomain")) return "Public domain";
    const m = url.match(/licenses\/([a-z-]+)\/(\d(?:\.\d)?)/);
    if (m) return "CC " + m[1].toUpperCase() + " " + m[2];
    if (url.includes("creativecommons")) return "Creative Commons";
    return "";
  }

  function card(d) {
    const cols = [].concat(d.collection || []);
    return {
      id: d.identifier,
      title: clean(plain(first(d.title)) || d.identifier),
      year: d.year ? String(first(d.year)).slice(0, 4) : "",
      runtime: seconds(d.runtime),
      about: plain(d.description),
      license: license(d.licenseurl),
      tv: cols.includes("classic_tv"),
      downloads: d.downloads || 0,
    };
  }

  const blocked = (d) => BLOCK.test(plain(first(d.title))) || BLOCK.test([].concat(d.subject || []).join(" "));

  async function getJSON(url, ms = 20000) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), ms);
    try {
      const r = await fetch(url, { signal: ac.signal, credentials: "omit" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) {
      throw new Error(e.name === "AbortError" ? "timed out" : e.message || "network error");
    } finally {
      clearTimeout(t);
    }
  }

  async function search(q, { rows = 36, page = 1, sort = "downloads desc" } = {}) {
    const p = new URLSearchParams();
    p.set("q", `(${q}) AND mediatype:movies AND ${LICENSED}`);
    FIELDS.forEach((f) => p.append("fl[]", f));
    if (sort) p.append("sort[]", sort);
    p.set("rows", rows);
    p.set("page", page);
    p.set("output", "json");
    const url = "https://archive.org/advancedsearch.php?" + p.toString();
    const j = await getJSON(url, 25000).catch(() => new Promise((r) => setTimeout(r, 1500)).then(() => getJSON(url, 30000))); // the search API has slow moments
    const docs = (j.response && j.response.docs) || [];
    const seen = new Set();
    return docs.filter((d) => !blocked(d)).map(card).filter((c) => {
      const k = norm(c.title) + "|" + (c.tv ? "tv" : "");
      if (seen.has(k) || seen.has(c.id)) return false;
      seen.add(k); seen.add(c.id);
      return true;
    });
  }

  const CACHE_MS = 12 * 3600e3;
  const CACHE_V = 2; // bump when the shape or cleaning of cached data changes
  function cached(key, stale = false) {
    try {
      const v = JSON.parse(localStorage.getItem("matinee.c." + key));
      return v && v.v === CACHE_V && (stale || Date.now() - v.at < CACHE_MS) ? v.data : null;
    } catch (e) { return null; }
  }
  function cache(key, data) {
    try { localStorage.setItem("matinee.c." + key, JSON.stringify({ at: Date.now(), v: CACHE_V, data })); } catch (e) { /* full */ }
  }

  /** A shelf's titles: from the 12-hour cache when fresh, else the Archive. */
  async function shelf(s, { fresh = false } = {}) {
    if (!fresh) { const c = cached("shelf." + s.id); if (c) return c; }
    let items;
    try {
      items = await search(s.q, { rows: 30 });
    } catch (e) {
      const old = cached("shelf." + s.id, true); // an older programme beats an empty shelf
      if (old) return old;
      throw e;
    }
    if (s.tv) items.forEach((i) => (i.tv = true));
    cache("shelf." + s.id, items);
    return items;
  }

  function find(text) {
    const words = text.trim().replace(/["():\\*?]/g, " ").split(/\s+/).filter(Boolean);
    if (!words.length) return Promise.resolve([]);
    const t = words.map((w) => `title:${w}*`).join(" AND ");
    return search(`${ALL} AND (${t})`, { rows: 36 });
  }

  // ---- One item: its playable videos ----------------------------------------------------------------------

  /** Episode name from a file name: "s01e02_TheLoneRangerFightsOn.mp4" -> {se: "S1 E2", name: "The Lone Ranger Fights On"}. */
  function episodeName(file, showTitle) {
    let base = file.split("/").pop().replace(/\.[a-z0-9]{2,4}$/i, "").replace(/_512kb$/i, "");
    let se = "";
    const m = base.match(/s(\d{1,2})\s*[_.-]?\s*e(\d{1,3})/i);
    if (m) {
      se = `S${+m[1]} E${+m[2]}`;
      base = base.replace(m[0], " ");
    } else {
      const m2 = base.match(/(?:^|[\s_.-])(?:ep|episode)\s*[_.-]?(\d{1,3})(?:$|[\s_.-])/i);
      if (m2) { se = `E${+m2[1]}`; base = base.replace(m2[0], " "); }
    }
    let name = base
      .replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2")
      .replace(/[_.]+/g, " ").replace(/\s*-\s*/g, " – ").replace(/\s+/g, " ").trim()
      // camel-cased file names lose the space before a small word: "Enterthe Lone Ranger", "Legionof Old Timers"
      .replace(/\b([A-Z][a-z]{3,}?)(the|of)(?= [A-Z])/g, "$1 $2");
    if (name) name = name[0].toUpperCase() + name.slice(1);
    if (showTitle && name && String(showTitle).toLowerCase().startsWith(name.toLowerCase())) name = ""; // "Bonanza s01e19"
    return { se, name };
  }

  /** Videos a TV can play, grouped so each film/episode appears once with its best file first. */
  /**
   * Same rule as the app's native VideoGuard: a playable video extension, no program or archive hiding inside the
   * name ("film.exe.mp4"), no invisible characters that disguise the real extension.
   */
  const INNER_BAD = /(^|\.)(exe|msi|scr|pif|cpl|bat|cmd|vbs|vbe|jse|wsf|ps1|hta|lnk|dll|jar|apk|xapk|dex|dmg|iso|zip|rar|7z|cab)\s*\./i;
  function isVideo(name) {
    const n = String(name || "").split(/[\\/]/).pop().replace(/[. ]+$/, "");
    if (/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(name)) return false;
    if (/(^|[\\/])\.\.?([\\/]|$)/.test(name)) return false;
    return /^[^.].*\.(mp4|m4v|mov|webm|mkv|ogv)$/i.test(n) && !INNER_BAD.test(n.toLowerCase());
  }

  function videos(files, showTitle) {
    const vids = files.filter((f) => /\.(mp4|m4v)$/i.test(f.name) && isVideo(f.name) && !/\.thumbs\//i.test(f.name) && +f.size > 0);
    const groups = new Map();
    for (const f of vids) {
      const key = f.source === "derivative" && f.original ? f.original : f.name;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }
    // h.264 derivatives play everywhere; an "MPEG4" original is usually h.264 too; 512Kb derivatives are the
    // small fallback. Within a tier, the larger picture wins.
    const tier = (f) => {
      const fmt = String(f.format || "").toLowerCase();
      if (fmt.includes("h.264")) return 0;
      if (fmt.includes("512kb")) return 2;
      return 1;
    };
    const out = [];
    for (const [key, list] of groups) {
      list.sort((a, b) => tier(a) - tier(b) || (+b.height || 0) - (+a.height || 0) || +b.size - +a.size);
      const best = list[0];
      const ep = episodeName(key, showTitle);
      out.push({
        key,
        file: best.name,
        alts: list.map((f) => f.name),
        se: ep.se,
        name: plain(best.title || (list.find((f) => f.title) || {}).title || "") || ep.name,
        length: Math.round(+best.length || +list.find((f) => +f.length)?.length || 0),
        size: +best.size,
        height: +best.height || 0,
        width: +best.width || 0,
      });
    }
    // One film uploaded at several resolutions ("ed_1024.avi", "ed_hd.avi") is one video, not parts: same name
    // apart from a resolution tag, and lengths within 2%.
    const stem = (k) => k.replace(/\.[^.]+$/, "").toLowerCase()
      .replace(/[_\-. ]?(?:hd|sd|hq|lq|low|high|small|large|\d{3,4}p?|\d{3,4}x\d{3,4})(?=$|[_\-. ])/g, "");
    if (out.length > 1 && out[0].length) {
      const s0 = stem(out[0].key), L = out[0].length;
      if (out.every((v) => stem(v.key) === s0 && Math.abs(v.length - L) / L < 0.02)) {
        out.sort((a, b) => b.height - a.height || b.size - a.size);
        return [{ ...out[0], alts: out.flatMap((v) => v.alts), se: "", name: "" }];
      }
    }
    return out.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: "base" }));
  }

  async function item(id) {
    const c = cached("item." + id);
    if (c) return c;
    const url = "https://archive.org/metadata/" + encodeURIComponent(id);
    const m = await getJSON(url, 30000).catch(() => getJSON(url, 30000)); // the metadata API is sometimes slow
    if (!m || !m.metadata) throw new Error("not found on the Internet Archive");
    const md = m.metadata;
    const title = clean(plain(first(md.title)) || id);
    const v = videos(m.files || [], title);
    const cols = [].concat(md.collection || []);
    // A real poster or still uploaded with the film beats the 180px thumbnail on the details page.
    const pics = (m.files || []).filter((f) => /\.(jpe?g|png)$/i.test(f.name) && f.source === "original" && !/thumbs\/|__ia_thumb/i.test(f.name) && +f.size > 20000 && +f.size < 6e6);
    pics.sort((a, b) => +b.size - +a.size);
    const out = {
      id,
      title,
      year: md.year ? String(first(md.year)).slice(0, 4) : md.date ? String(first(md.date)).slice(0, 4) : "",
      about: plain(md.description),
      license: license(md.licenseurl),
      licenseUrl: String(first(md.licenseurl) || ""),
      runtime: seconds(md.runtime) || (v.length === 1 ? v[0].length : 0),
      tv: cols.includes("classic_tv") || v.length > 2,
      videos: v,
      creator: plain(first(md.creator)),
      poster: pics.length ? fileUrl(id, pics[0].name) : "",
    };
    cache("item." + id, out);
    return out;
  }

  const thumb = (id) => "https://archive.org/services/img/" + encodeURIComponent(id);
  const fileUrl = (id, file) => "https://archive.org/download/" + encodeURIComponent(id) + "/" + file.split("/").map(encodeURIComponent).join("/");
  const pageUrl = (id) => "archive.org/details/" + id;

  window.Catalog = { SHELVES, shelf, find, item, thumb, fileUrl, pageUrl, seconds, plain, clean, episodeName, videos, license, isVideo };
})();
