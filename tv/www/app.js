/* Matinee: Movierulz language shelves, movie search, and BitTorrent playback on Android TV.
   Every screen is driven by the remote's D-pad; the rail opens with Left from the first column.
   Saved videos play offline. Legacy saved titles retain their original playback compatibility. */
(function () {
  "use strict";

  const C = window.Catalog;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function h(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; }
  function refs(root) { const o = {}; root.querySelectorAll("[data-r]").forEach((e) => (o[e.dataset.r] = e)); return o; }
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  const N = window.MatineeNative || null;
  function call(fn, ...a) {
    try { return N && typeof N[fn] === "function" ? N[fn](...a) : undefined; } catch (e) { console.warn("MatineeNative." + fn, e); return undefined; }
  }
  const TORRENTS = !!call("torrents");

  const store = {
    get(k, d) { try { const v = localStorage.getItem("matinee." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("matinee." + k, JSON.stringify(v)); } catch (e) { /* storage full */ } },
    del(k) { try { localStorage.removeItem("matinee." + k); } catch (e) { /* ignore */ } },
  };

  // ---- Formatting ------------------------------------------------------------------------------------------
  function clock(s) {
    s = Math.max(0, Math.floor(s || 0));
    const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    return (hh ? hh + ":" + String(m).padStart(2, "0") : m) + ":" + String(ss).padStart(2, "0");
  }
  function mins(s) {
    if (!s) return "";
    const m = Math.max(1, Math.round(s / 60));
    return m >= 60 ? Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : "") : m + " min";
  }
  function bytes(b) {
    b = +b || 0;
    if (b >= 1e9) return (b / 1e9).toFixed(b >= 1e11 ? 0 : 1) + " GB";
    if (b >= 1e6) return Math.round(b / 1e6) + " MB";
    if (b >= 1e3) return Math.round(b / 1e3) + " KB";
    return b + " B";
  }
  const rate = (b) => (b >= 1e6 ? (b / 1e6).toFixed(1) + " MB/s" : Math.round((b || 0) / 1e3) + " KB/s");
  const two = (n) => String(n).padStart(2, "0");
  /** Where a torrent's data is coming from: "3 peers", "archive.org", "3 peers and archive.org". */
  function sources(s) {
    const peers = s.peers || 0, http = (s.http || 0) > 0;
    if (!peers) return http ? "archive.org" : "waiting for peers";
    return (peers === 1 ? "1 peer" : peers + " peers") + (http ? " and archive.org" : "");
  }
  const plural = (n, one, many) => n + " " + (n === 1 ? one : many);

  const I = {
    play: '<svg class="i fill" viewBox="0 0 24 24"><path d="M7 4.5v15l12.5-7.5z"/></svg>',
    pause: '<svg class="i fill" viewBox="0 0 24 24"><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/></svg>',
    restart: '<svg class="i" viewBox="0 0 24 24"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4.5H9"/></svg>',
    save: '<svg class="i" viewBox="0 0 24 24"><path d="M12 3.5v11m-4.5-4.5 4.5 4.5 4.5-4.5M4.5 19.5h15"/></svg>',
    saved: '<svg class="i" viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    trash: '<svg class="i" viewBox="0 0 24 24"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/></svg>',
    back: '<svg class="i" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    refresh: '<svg class="i" viewBox="0 0 24 24"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v4.5H15"/></svg>',
    search: '<svg class="i" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>',
    del: '<svg class="i" viewBox="0 0 24 24"><path d="M9 5.5h11v13H9L3.5 12z"/><path d="m12.5 9.5 5 5m0-5-5 5"/></svg>',
    space: '<svg class="i" viewBox="0 0 24 24"><path d="M4 10v4h16v-4"/></svg>',
    resume: '<svg class="i" viewBox="0 0 24 24"><path d="M12 12V2.5m0 0L8 6m4-3.5L16 6"/></svg>',
  };

  // ---- Stage: a fixed 1920x1080 canvas scaled to the screen ------------------------------------------------
  const stage = $("#stage");
  function fit() {
    // clientWidth, not innerWidth: on Android WebView the 1920px stage widens the layout viewport (innerWidth reads
    // 1920 on a 960x540 CSS-pixel TV), which left the stage drawn at 2x.
    const de = document.documentElement;
    const w = de.clientWidth || window.innerWidth, hh = de.clientHeight || window.innerHeight;
    const s = Math.min(w / 1920, hh / 1080);
    const x = (w - 1920 * s) / 2, y = (hh - 1080 * s) / 2;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
  }
  window.addEventListener("resize", fit);
  fit();

  // ---- Focus -----------------------------------------------------------------------------------------------
  let onEl = null;
  function setOn(el) {
    if (onEl === el) return;
    if (onEl) onEl.classList.remove("on");
    onEl = el || null;
    if (onEl) onEl.classList.add("on");
  }

  // ---- Backdrop: the focused title's still, blurred, cross-faded --------------------------------------------
  const Backdrop = (() => {
    const a = $("#bd1"), b = $("#bd2");
    let front = a, url = null, t = 0;
    function set(u, delay = 260) {
      clearTimeout(t);
      t = setTimeout(() => {
        if (u === url) return;
        url = u;
        if (!u) { a.classList.remove("on"); b.classList.remove("on"); return; }
        const img = new Image();
        img.onload = () => {
          if (url !== u) return;
          const next = front === a ? b : a;
          next.style.backgroundImage = `url("${u}")`;
          next.classList.add("on");
          front.classList.remove("on");
          front = next;
        };
        img.src = u;
      }, delay);
    }
    return { set };
  })();

  // ---- Toast and dialog ------------------------------------------------------------------------------------
  const toastEl = $("#toast");
  let toastT = 0;
  function toast(msg, ms = 3400) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastT);
    toastT = setTimeout(() => toastEl.classList.remove("show"), ms);
  }

  const Dialog = {
    active: false, btns: [], idx: 0, prevOn: null,
    /** buttons: [{label, icon, cls, fn}]; the first one is the safe choice and has focus. */
    open({ title, text, buttons }) {
      this.prevOn = onEl;
      this.active = true;
      $("#dTitle").textContent = title;
      $("#dText").textContent = text || "";
      $("#dText").classList.toggle("hidden", !text);
      const acts = $("#dActs");
      acts.innerHTML = "";
      this.btns = buttons.map((b) => {
        const e = h(`<div class="btn ${b.cls || ""}">${b.icon || ""}<span>${esc(b.label)}</span></div>`);
        e._fn = b.fn;
        acts.appendChild(e);
        return e;
      });
      this.idx = 0;
      $("#dialog").classList.remove("hidden");
      setOn(this.btns[0]);
    },
    close() {
      this.active = false;
      $("#dialog").classList.add("hidden");
      setOn(this.prevOn);
    },
    key(k) {
      if (k === "left" && this.idx > 0) setOn(this.btns[--this.idx]);
      else if (k === "right" && this.idx < this.btns.length - 1) setOn(this.btns[++this.idx]);
      else if (k === "ok") { const fn = this.btns[this.idx]._fn; this.close(); if (fn) fn(); }
      else if (k === "back") this.close();
    },
  };

  function exitDialog() {
    Dialog.open({
      title: "Leave Matinee?",
      text: TORRENTS ? "Saving pauses until you come back." : "",
      buttons: [{ label: "Stay" }, { label: "Leave", fn: () => (N ? call("exit") : toast("Close this tab to leave.")) }],
    });
  }

  // ---- What you've watched ---------------------------------------------------------------------------------
  /** Playback positions per file: {t, d, at} in seconds. */
  const Pos = {
    all: store.get("pos", {}),
    key: (id, file) => id + "|" + file,
    get(id, file) { return this.all[this.key(id, file)] || null; },
    set(id, file, t, d) {
      if (!(d > 0)) return;
      this.all[this.key(id, file)] = { t: Math.round(t), d: Math.round(d), at: Date.now() };
      const keys = Object.keys(this.all);
      if (keys.length > 600) keys.sort((a, b) => this.all[a].at - this.all[b].at).slice(0, keys.length - 600).forEach((k) => delete this.all[k]);
      store.set("pos", this.all);
    },
    clear() { this.all = {}; store.set("pos", this.all); },
    resumable: (p) => !!p && p.t > 30 && p.t < p.d - 60,
    done: (p) => !!p && p.d > 0 && p.t >= p.d - 60,
    frac: (p) => (p && p.d ? Math.min(1, p.t / p.d) : 0),
  };

  /** Continue watching: one entry per title, most recent first; for a series, the episode to watch next. */
  const Hist = {
    list: store.get("hist", []),
    save() { this.list = this.list.slice(0, 24); store.set("hist", this.list); },
    entry: (item, file) => ({ id: item.id, title: item.title, year: item.year, tv: item.tv, multi: item.videos.length > 1, license: item.license, poster: item.poster, source: item.source, about: (item.about || "").slice(0, 420), file, at: Date.now() }),
    touch(item, file) {
      this.list = this.list.filter((x) => x.id !== item.id);
      this.list.unshift(this.entry(item, file));
      this.save();
    },
    finish(item, file) {
      const i = item.videos.findIndex((v) => v.file === file);
      const next = i >= 0 ? item.videos[i + 1] : null;
      this.list = this.list.filter((x) => x.id !== item.id);
      if (next) this.list.unshift(this.entry(item, next.file));
      this.save();
    },
    clear() { this.list = []; this.save(); },
  };

  /** Titles saved for offline: {id: [file, ...]}, plus a copy of each title's details so it opens offline. */
  const Kept = {
    map: store.get("kept", {}),
    has(id, file) { return !!(this.map[id] && this.map[id].includes(file)); },
    add(id, file) { const l = (this.map[id] = this.map[id] || []); if (!l.includes(file)) l.push(file); store.set("kept", this.map); },
    drop(id) { delete this.map[id]; store.set("kept", this.map); },
  };

  async function loadItem(id) {
    try {
      const it = await C.item(id);
      if (Kept.map[id]) store.set("item." + id, it);
      return it;
    } catch (e) {
      const saved = store.get("item." + id, null);
      if (saved) return saved;
      throw e;
    }
  }

  // ---- The torrent engine (Android app only) ---------------------------------------------------------------
  const Engine = {
    status() {
      if (!TORRENTS) return [];
      try { return JSON.parse(call("status") || "[]"); } catch (e) { return []; }
    },
    find(id) { return this.status().find((s) => s.id === id) || null; },
    storage() { try { return JSON.parse(call("storage") || "{}"); } catch (e) { return {}; } },
    info: (item) => JSON.stringify({ title: item.title, year: item.year, tv: item.tv, multi: item.videos.length > 1, license: item.license, source: item.source, poster: item.poster, magnet: item.magnet }),
    open(item, file) { return call("open", item.id, file, this.info(item)) || ""; },
    /** False when the engine refuses: only video files are ever downloaded. */
    keep(item, file) {
      if (!C.isVideo(file) || call("keep", item.id, file, this.info(item)) === false) return false;
      store.set("item." + item.id, item);
      Kept.add(item.id, file);
      return true;
    },
    blocked(id, file) { const s = this.status().find((x) => x.id === id); return (s && s.blocked && s.blocked[file]) || ""; },
    /** A streamed file that wasn't saved: stop downloading it (and delete the item once nothing of it is kept). */
    release(id, file) { if (TORRENTS && !Kept.has(id, file)) call("drop", id, file); },
    remove(id) { Kept.drop(id); store.del("item." + id); call("remove", id); },
    pause(id) { call("pause", id); },
    resume(id) { call("resume", id); },
    /** Streams left over from a session that ended mid-film are cleaned up at start. */
    reconcile() {
      for (const s of this.status()) for (const f of s.files || []) this.release(s.id, f.name);
    },
  };

  /** The video to offer for a title: where you left off, the next unwatched episode, or the first. */
  function nextUp(item) {
    const vids = item.videos || [];
    if (!vids.length) return { v: null, p: null };
    const hist = Hist.list.find((x) => x.id === item.id);
    let v = hist && vids.find((x) => x.file === hist.file);
    if (!v) v = vids.find((x) => !Pos.done(Pos.get(item.id, x.file))) || vids[0];
    const p = Pos.get(item.id, v.file);
    return { v, p: Pos.resumable(p) ? p : null };
  }
  const epLabel = (item, v) => {
    if (!v || item.videos.length < 2) return "";
    return v.se || (item.tv ? "Episode " : "Part ") + (item.videos.indexOf(v) + 1);
  };

  // ---- Cards -----------------------------------------------------------------------------------------------
  function contMeta(it) {
    const p = Pos.get(it.id, it.file);
    const ep = it.tv || it.multi ? C.episodeName(it.file, it.title) : null;
    const left = Pos.resumable(p) ? mins(p.d - p.t) + " left" : ep ? "Up next" : "";
    if (!ep && !left) return [it.year, p && p.d ? mins(p.d) : ""].filter(Boolean).join(" · "); // barely started
    return [ep && ep.se, left].filter(Boolean).join(" · ");
  }
  function card(it) {
    const p = it.cont ? Pos.get(it.id, it.file) : null;
    const meta = it.cont ? contMeta(it) : [it.year, it.language || (it.tv ? "TV series" : mins(it.runtime)), it.quality].filter(Boolean).join(" · ");
    const c = h(`<div class="card">
      <div class="still"><img alt="" loading="lazy" src="${esc(it.poster || C.thumb(it.id))}"></div>
      ${it.tv ? '<span class="c-tag">TV</span>' : ""}
      <div class="c-title">${esc(it.cont ? C.clean(it.title) : it.title)}</div>
      <div class="c-meta">${esc(meta)}</div>
      ${Pos.resumable(p) ? `<div class="c-prog"><i style="width:${(Pos.frac(p) * 100).toFixed(1)}%"></i></div>` : ""}
    </div>`);
    const img = c.querySelector("img");
    img.onerror = () => img.remove();
    c._it = it;
    return c;
  }
  const CARD_STEP = 264 + 28;

  // ---- Rail ------------------------------------------------------------------------------------------------
  const Rail = {
    el: $("#rail"),
    navs: Array.from(document.querySelectorAll("#rail .nav")),
    open: false, idx: 0,
    mark(name) { this.navs.forEach((n) => n.classList.toggle("cur", n.dataset.go === name)); },
    enter() {
      this.open = true;
      this.el.classList.add("open");
      this.idx = Math.max(0, this.navs.findIndex((n) => n.classList.contains("cur")));
      setOn(this.navs[this.idx]);
    },
    close() { this.open = false; this.el.classList.remove("open"); },
    key(k) {
      if (k === "up" && this.idx > 0) setOn(this.navs[--this.idx]);
      else if (k === "down" && this.idx < this.navs.length - 1) setOn(this.navs[++this.idx]);
      else if (k === "right") { this.close(); cur.refocus(); }
      else if (k === "back") { if (curName === "home" && stack.length === 1) exitDialog(); else { this.close(); top("home"); } }
      else if (k === "ok") { const name = this.navs[this.idx].dataset.go; this.close(); top(name); }
    },
  };

  // ---- Home ------------------------------------------------------------------------------------------------
  const Home = {
    el: h(`<section class="screen browse hidden">
      <div class="m-arch" data-r="arch"><img alt="" data-r="still"></div><div class="m-stage"></div>
      <div class="marquee"><div class="kicker" data-r="kick"></div><h1 class="title-xl" data-r="title"></h1><div class="meta" data-r="meta"></div><p class="about" data-r="about"></p></div>
      <div class="shelves"><div class="shelves-in" data-r="in"></div></div>
    </section>`),
    shelves: [], si: 0, built: false, offlineShown: false,
    build() {
      this.r = refs(this.el);
      this.shelves = window.MovieSite.HOME_SHELVES.map((def) => this.makeShelf(def));
      this.built = true;
      this.syncContinue();
      this.loadAll(false);
    },
    /** Three shelves at a time, top first: the search API slows down when asked for everything at once. */
    loadAll(fresh) {
      const queue = this.shelves.filter((s) => s.def.id !== "continue");
      queue.forEach((s) => { s.state = "loading"; this.renderShelf(s); });
      const worker = async () => { while (queue.length) await this.load(queue.shift(), fresh); };
      for (let i = 0; i < 3; i++) worker();
    },
    makeShelf(def) {
      const el = h(`<div class="shelf"><h2><span class="num"></span><span>${esc(def.title)}</span><span class="count"></span></h2><div class="track"><div class="track-in"></div></div></div>`);
      return { def, el, track: el.querySelector(".track-in"), count: el.querySelector(".count"), items: [], cards: [], idx: 0, state: "loading" };
    },
    layout() {
      const frag = document.createDocumentFragment();
      this.shelves.forEach((s, i) => { s.el.querySelector(".num").textContent = two(i + 1); frag.appendChild(s.el); });
      this.r.in.innerHTML = "";
      this.r.in.appendChild(frag);
    },
    syncContinue() {
      const items = Hist.list.filter(x => x.source === "Movierulz" || x.id.startsWith("mr-")).map((x) => ({ ...x, cont: true }));
      let s = this.shelves.find((x) => x.def.id === "continue");
      if (items.length && !s) {
        s = this.makeShelf({ id: "continue", title: "Continue watching" });
        this.shelves.splice(1, 0, s);
        if (this.focused && this.si >= 1) this.si++;
      } else if (!items.length && s) {
        const i = this.shelves.indexOf(s);
        this.shelves.splice(i, 1);
        if (this.si > i || this.si >= this.shelves.length) this.si = Math.max(0, this.si - 1);
        s = null;
      }
      if (s) {
        const was = s.items[s.idx] && s.items[s.idx].id;
        s.items = items;
        s.state = "ok";
        s.idx = Math.max(0, items.findIndex((x) => x.id === was));
        this.renderShelf(s);
      }
      this.layout();
    },
    async load(s, fresh) {
      s.state = "loading";
      this.renderShelf(s);
      try {
        s.items = await window.MovieSite.shelf(s.def, { fresh });
        s.stale = !!s.items.stale;
        s.state = s.items.length ? "ok" : "empty";
        s.tries = 0;
      } catch (e) {
        s.items = [];
        s.state = "error";
        s.error = e.message;
        // The search API has bad minutes: try again by itself, backing off.
        s.tries = (s.tries || 0) + 1;
        clearTimeout(s.retryT);
        if (s.tries <= 4) s.retryT = setTimeout(() => { if (s.state === "error") this.load(s, true); }, [8, 20, 45, 90][s.tries - 1] * 1000);
      }
      s.idx = clamp(s.idx, 0, Math.max(0, s.items.length - 1));
      this.renderShelf(s);
      if (this.isFront()) this.refocus();
      const real = this.shelves.filter((x) => x.def.id !== "continue");
      if (!this.offlineShown && real.every((x) => x.state === "error")) {
        this.offlineShown = true;
        toast("Can't reach Movierulz. Try Movies search or play a saved title.", 6000);
      }
    },
    reload() { this.offlineShown = false; this.loadAll(true); },
    renderShelf(s) {
      const t = s.track;
      t.innerHTML = "";
      s.cards = [];
      s.count.textContent = "";
      if (s.state === "loading") {
        for (let i = 0; i < 6; i++) t.appendChild(h(`<div class="card skel"><div class="still"></div><div class="c-title">&nbsp;</div></div>`));
      } else if (s.state === "error" || s.state === "empty") {
        const msg = s.state === "error" ? "Couldn't load this Movierulz category." : "No movies in this category right now.";
        const box = h(`<div class="state"><span>${esc(msg)}</span><div class="btn small">${I.refresh}<span>Try again</span></div></div>`);
        t.appendChild(box);
        s.cards = [box.querySelector(".btn")];
      } else {
        const frag = document.createDocumentFragment();
        for (const it of s.items) { const c = card(it); frag.appendChild(c); s.cards.push(c); }
        t.appendChild(frag);
        if (s.def.id !== "continue") s.count.textContent = plural(s.items.length, "title", "titles") + (s.stale ? " · saved catalogue" : "");
      }
      this.scrollTrack(s);
    },
    isFront() { return curName === "home" && !Rail.open && !Dialog.active && !Player.active; },
    scrollTrack(s) { s.track.style.transform = `translateX(${-clamp(s.idx, 0, Math.max(0, s.cards.length - 1)) * CARD_STEP}px)`; },
    enter() {
      if (!this.built) this.build();
      else this.syncContinue();
      this.refocus();
      this.focused = true;
    },
    playerClosed() { this.syncContinue(); this.refocus(); },
    refocus() {
      const s = this.shelves[this.si];
      if (!s) return;
      this.shelves.forEach((x, i) => x.el.classList.toggle("past", i < this.si));
      this.r.in.style.transform = `translateY(${-s.el.offsetTop}px)`;
      this.scrollTrack(s);
      setOn(s.cards[s.idx] || s.cards[0] || null);
      this.marquee();
    },
    marquee() {
      clearTimeout(this.mt);
      this.mt = setTimeout(() => {
        const s = this.shelves[this.si];
        if (!s) return;
        const it = s.state === "ok" ? s.items[s.idx] : null;
        const kind = it?.cont ? "Continue watching" : s.def.title;
        this.r.kick.innerHTML = `<span class="n">${two(this.si + 1)}</span>&nbsp;&nbsp;${esc(kind)}`;
        this.still(it ? it.poster || C.thumb(it.id) : "");
        if (!it) {
          this.r.title.textContent = "Matinee";
          this.r.meta.innerHTML = "";
          this.r.about.textContent = s.state === "loading" ? "Loading " + s.def.title + " from Movierulz…"
            : "Telugu first, then the latest movies and language categories from Movierulz. Open Movies to search.";
          Backdrop.set("");
          return;
        }
        this.r.title.textContent = it.cont ? C.clean(it.title) : it.title;
        const ep = it.cont && (it.tv || it.multi) ? C.episodeName(it.file, it.title) : null;
        const bits = [it.year, it.language || (it.tv ? "TV series" : mins(it.runtime)), it.quality, ep && [ep.se, ep.name].filter(Boolean).join(" "), it.cont ? contMeta(it).split(" · ").pop() : ""];
        this.r.meta.innerHTML = bits.filter(Boolean).map((b) => `<span>${esc(b)}</span>`).join("") + (it.license ? `<span class="lic">${esc(it.license)}</span>` : "");
        this.r.about.textContent = it.about || "";
        Backdrop.set(it.poster || C.thumb(it.id));
      }, 80);
    },
    /** The focused title's still in the marquee arch; fades in once loaded. */
    still(u) {
      const img = this.r.still;
      if (img._u === u) return;
      img._u = u;
      this.r.arch.classList.toggle("empty", !u);
      img.classList.remove("in");
      if (!u) return;
      const pre = new Image();
      pre.onload = () => { if (img._u !== u) return; img.src = u; img.classList.add("in"); };
      pre.onerror = () => { if (img._u === u) this.r.arch.classList.add("empty"); };
      pre.src = u;
    },
    key(k) {
      const s = this.shelves[this.si];
      if (!s) return;
      if (k === "left") { if (s.idx > 0) s.idx--; else return Rail.enter(); }
      else if (k === "right") { if (s.idx < s.cards.length - 1) s.idx++; else return; }
      else if (k === "up") { if (this.si > 0) this.si--; else return; }
      else if (k === "down") { if (this.si < this.shelves.length - 1) this.si++; else return; }
      else if (k === "ok") return this.activate(s);
      else if (k === "play" || k === "playpause") { if (s.state === "ok" && s.items[s.idx]) quickPlay(s.items[s.idx]); return; }
      else return;
      this.refocus();
    },
    activate(s) {
      if (s.state !== "ok") return this.load(s, true);
      const it = s.items[s.idx];
      if (!it) return;
      if (it.cont) return quickPlay(it);
      openCard(it);
    },
    back() {
      const first = this.shelves[0];
      if (this.si > 0 || (first && first.idx > 0)) { this.si = 0; if (first) first.idx = 0; this.refocus(); }
      else exitDialog();
    },
  };

  // ---- Details ---------------------------------------------------------------------------------------------
  const Details = {
    el: h(`<section class="screen details hidden">
      <div class="d-left">
        <div class="kicker" data-r="kick"></div>
        <h1 class="title-xl" data-r="title"></h1>
        <div class="meta" data-r="meta"></div>
        <p class="about" data-r="about"></p>
        <div class="d-actions" data-r="acts"></div>
        <div class="d-file" data-r="file"></div>
      </div>
      <div class="d-source" data-r="source"></div>
      <div class="d-right" data-r="right"></div>
    </section>`),
    enter(params, returning) {
      this.r = this.r || refs(this.el);
      clearInterval(this.timer);
      if (TORRENTS) this.timer = setInterval(() => this.savedState(), 1500);
      if (returning && this.item && this.id === params.id) { this.render(); return; }
      this.id = params.id;
      this.item = null;
      this.zone = "acts";
      this.ai = 0;
      const c = params.card || {};
      const r = this.r;
      r.kick.textContent = c.tv ? "TV series" : "";
      r.title.textContent = c.title || "";
      r.meta.innerHTML = [c.year, c.tv ? "" : mins(c.runtime)].filter(Boolean).map((b) => `<span>${esc(b)}</span>`).join("");
      r.about.textContent = c.about || "";
      r.acts.innerHTML = `<div class="spinner"></div>`;
      r.file.textContent = "";
      r.source.textContent = "";
      r.right.innerHTML = "";
      this.btns = [];
      setOn(null);
      Backdrop.set(C.thumb(this.id), 0);
      const id = this.id;
      loadItem(id).then((item) => {
        if (this.id !== id) return;
        this.item = item;
        this.ei = Math.max(0, item.videos.indexOf(nextUp(item).v));
        if (curName === "details") this.render();
      }).catch((e) => {
        if (this.id !== id || curName !== "details") return;
        r.acts.innerHTML = "";
        r.file.textContent = "Couldn't open this title: " + e.message + ".";
        this.btns = [this.button(I.refresh, "Try again", "", () => this.enter({ id, card: c })), this.button(I.back, "Back", "", back)];
        this.btns.forEach((b) => r.acts.appendChild(b));
        this.refocus();
      });
    },
    leave() { clearInterval(this.timer); },
    playerClosed() { if (this.item) this.render(); else this.refocus(); },
    button(icon, label, cls, fn) {
      const b = h(`<div class="btn ${cls}">${icon}<span>${esc(label)}</span></div>`);
      b._fn = fn;
      return b;
    },
    render() {
      const it = this.item, r = this.r;
      const n = it.videos.length, multi = n > 1;
      const len = it.runtime || (it.videos[0] && it.videos[0].length) || 0;
      r.kick.textContent = it.tv ? "TV series" : multi ? "Feature in " + n + " parts" : len && len < 2400 ? "Short film" : "Feature film";
      r.title.textContent = it.title;
      const meta = [it.year, it.tv ? plural(n, "episode", "episodes") : mins(it.runtime), it.creator && it.creator.length < 40 ? it.creator : ""];
      r.meta.innerHTML = meta.filter(Boolean).map((b) => `<span>${esc(b)}</span>`).join("") + (it.license ? `<span class="lic">${esc(it.license)}</span>` : "");
      r.about.textContent = it.about || (it.source ? "No description supplied by this provider." : "The Internet Archive has no description for this title.");
      r.source.innerHTML = it.source ? `Torrent provider: ${esc(it.source)}` : `From the Internet Archive, a non-profit library &nbsp;·&nbsp; ${esc(C.pageUrl(it.id))}` + (it.license ? ` &nbsp;·&nbsp; <b>${esc(it.license)}</b>` : "");

      const { v, p } = nextUp(it);
      this.next = v;
      r.acts.innerHTML = "";
      this.btns = [];
      if (!v) {
        r.file.textContent = "This item has no video that a TV can play.";
        this.btns.push(this.button(I.back, "Back", "", back));
      } else {
        const ep = epLabel(it, v);
        const label = p ? ("Resume " + (ep ? ep + " " : "from ") + clock(p.t)) : ep ? "Play " + ep : "Play";
        this.btns.push(this.button(I.play, label, "primary", () => Player.play(it, v)));
        if (p) this.btns.push(this.button(I.restart, "Start over", "", () => Player.play(it, v, { from: 0 })));
        if (TORRENTS) { this.saveBtn = this.button(I.save, "", "", () => this.save(v)); this.btns.push(this.saveBtn); }
        else this.saveBtn = null;
        const res = v.height ? v.width + "×" + v.height : "";
        r.file.textContent = [res, bytes(v.size), it.quality, it.magnet ? "BitTorrent · " + it.source : TORRENTS ? "BitTorrent from the Internet Archive" : "Streams from archive.org"].filter(Boolean).join("  ·  ");
      }
      this.btns.forEach((b) => r.acts.appendChild(b));

      if (multi) {
        r.right.innerHTML = `<div class="eps-head"><h2>${it.tv ? "Episodes" : "Parts"}</h2><span>${plural(n, it.tv ? "episode" : "part", it.tv ? "episodes" : "parts")}</span></div><div class="eps"><div class="eps-in"></div></div>`;
        const box = r.right.querySelector(".eps-in");
        this.epsBox = box;
        this.eps = it.videos.map((ev, i) => {
          const pp = Pos.get(it.id, ev.file);
          const title = ev.name || ev.se || (it.tv ? "Episode " : "Part ") + (i + 1);
          const bits = [ev.name ? ev.se : "", mins(ev.length), bytes(ev.size), Pos.done(pp) ? "Watched" : ""].filter(Boolean);
          const e = h(`<div class="ep"><span class="num">${two(i + 1)}</span><div class="e-title">${esc(title)}</div><div class="e-meta">${bits.map((b) => `<span>${esc(b)}</span>`).join("")}<span class="sv ok"></span></div>${pp && !Pos.done(pp) ? `<div class="e-prog"><i style="width:${(Pos.frac(pp) * 100).toFixed(1)}%"></i></div>` : ""}</div>`);
          e._v = ev;
          box.appendChild(e);
          return e;
        });
        this.ei = clamp(this.ei || 0, 0, n - 1);
      } else {
        this.eps = null;
        r.right.innerHTML = `<div class="arch"><img alt=""></div><div class="arch-stage"></div>`;
        const img = r.right.querySelector("img");
        img.onerror = () => { if (img.src !== C.thumb(it.id)) img.src = C.thumb(it.id); else img.remove(); };
        img.src = it.poster || C.thumb(it.id);
      }
      Backdrop.set(it.poster || C.thumb(it.id), 0);
      if (this.zone === "eps" && !this.eps) this.zone = "acts";
      this.ai = clamp(this.ai, 0, this.btns.length - 1);
      this.savedState();
      this.refocus();
    },
    savedState() {
      if (!this.item || !TORRENTS) return;
      const st = Engine.find(this.item.id);
      const files = new Map(((st && st.files) || []).map((f) => [f.name, f]));
      const label = (file) => {
        if (!Kept.has(this.item.id, file)) return null;
        const f = files.get(file);
        if (f && f.size && f.done >= f.size) return "Saved";
        if (st && st.phase === "error") return "Save failed";
        return f && f.size ? "Saving " + Math.floor((f.done / f.size) * 100) + "%" : "Saving";
      };
      if (this.saveBtn && this.next) {
        const l = label(this.next.file);
        const ep = epLabel(this.item, this.next);
        const text = l || (ep ? "Save " + ep : "Save for offline");
        if (this.saveBtn._l !== text) { this.saveBtn._l = text; this.saveBtn.innerHTML = (l === "Saved" ? I.saved : I.save) + `<span>${esc(text)}</span>`; }
      }
      if (this.eps) for (const e of this.eps) { const l = label(e._v.file) || ""; const sv = e.querySelector(".sv"); if (sv.textContent !== l) sv.textContent = l; }
    },
    save(v) {
      const it = this.item;
      const ep = epLabel(it, v);
      if (Kept.has(it.id, v.file)) { toast((ep || it.title) + " is on this TV. Manage it in Saved."); return; }
      if (!Engine.keep(it, v.file)) { toast("Matinee only saves video files, and this one isn't."); return; }
      toast("Saving " + (ep ? it.title + " " + ep : it.title) + ". It downloads while Matinee is open.");
      this.savedState();
    },
    refocus() {
      if (this.zone === "eps" && this.eps) {
        const e = this.eps[this.ei];
        setOn(e);
        const view = 820, top = e.offsetTop, max = Math.max(0, this.epsBox.scrollHeight - view);
        this.epsBox.style.transform = `translateY(${-clamp(top - 260, 0, max)}px)`;
      } else {
        setOn(this.btns[this.ai] || null);
      }
    },
    key(k) {
      if (this.zone === "acts") {
        if (k === "left") { if (this.ai > 0) this.ai--; else return Rail.enter(); }
        else if (k === "right") { if (this.ai < this.btns.length - 1) this.ai++; else if (this.eps) this.zone = "eps"; else return; }
        else if (k === "down" || k === "up") { if (this.eps && k === "down") this.zone = "eps"; else return; }
        else if (k === "ok") { const b = this.btns[this.ai]; if (b && b._fn) b._fn(); return; }
        else if ((k === "play" || k === "playpause") && this.item && this.next) return Player.play(this.item, this.next);
        else return;
      } else {
        if (k === "up") { if (this.ei > 0) this.ei--; else this.zone = "acts"; }
        else if (k === "down") { if (this.ei < this.eps.length - 1) this.ei++; else return; }
        else if (k === "left") this.zone = "acts";
        else if (k === "ok" || k === "play" || k === "playpause") return Player.play(this.item, this.eps[this.ei]._v);
        else return;
      }
      this.refocus();
    },
  };

  // ---- Search ----------------------------------------------------------------------------------------------
  const LETTERS = "abcdefghijklmnopqrstuvwxyz1234567890".split("");
  function makeSearch(moviesOnly = false) { return {
    moviesOnly, screen: moviesOnly ? "moviesearch" : "search", notice: "", pending: [], requestVersion: 0,
    el: h(`<section class="screen search ${moviesOnly ? "movies-search" : ""} hidden">
      <div class="s-left">
        <div class="s-field">${I.search}<span data-r="q"></span><span class="caret"></span><span class="ph" data-r="ph">${moviesOnly ? "Search movies" : "Search movies and TV"}</span></div>
        <div class="keys" data-r="keys"></div>
        <div class="s-hint" data-r="notice">Search Movierulz and the enabled indexers.</div>
      </div>
      <div class="s-right"><h2 data-r="head"></h2><div class="grid-wrap"><div class="grid" data-r="grid"></div></div></div>
    </section>`),
    q: "", zone: "keys", kr: 0, kc: 0, ri: 0, results: [], state: "idle", built: false,
    build() {
      this.r = refs(this.el);
      this.keys = LETTERS.map((ch) => h(`<div class="key">${ch}</div>`));
      this.keys.push(h(`<div class="key wide">${I.space}<span>Space</span></div>`));
      this.keys.push(h(`<div class="key wide">${I.del}<span>Delete</span></div>`));
      this.keys.push(h(`<div class="key wide"><span>Clear</span></div>`));
      this.keys.forEach((k) => this.r.keys.appendChild(k));
      this.built = true;
      this.showPopular();
    },
    enter() {
      if (!this.built) this.build();
      Backdrop.set("");
      if (this.needsRetry && this.q.trim()) { this.needsRetry = false; this.run(); }
      this.refocus();
    },
    leave() {
      clearTimeout(this.t); this.controller?.abort(); this.requestVersion++;
      if (!this.moviesOnly) C.cancelSearch();
      if (this.state === "loading" || this.pending.length) this.needsRetry = true;
    },
    playerClosed() { this.refocus(); },
    keyAt() { return this.kr < 6 ? this.kr * 6 + this.kc : 36 + Math.floor(this.kc / 2); },
    async showPopular() {
      this.state = "loading";
      this.renderResults();
      try {
        const r = (await window.MovieSite.list()).items;
        if (this.q) return;
        this.results = r;
        this.state = "popular";
      } catch (e) {
        if (this.q) return;
        this.results = [];
        this.state = this.moviesOnly ? "error" : "idle";
        this.err = e.message;
      }
      this.renderResults();
    },
    type(ch) {
      if (this.q.length >= (this.moviesOnly ? 80 : 40)) return;
      if (ch === " " && (!this.q || this.q.endsWith(" "))) return;
      this.q += ch;
      this.changed();
    },
    changed() {
      this.controller?.abort(); this.requestVersion++; this.ri = 0; this.notice = ""; this.pending = [];
      if (!this.moviesOnly) C.cancelSearch();
      this.r.q.textContent = this.q;
      this.r.ph.classList.toggle("hidden", !!this.q);
      clearTimeout(this.t);
      if (!this.q.trim()) { this.showPopular(); return; }
      if (this.moviesOnly && this.q.trim().length < 3) { this.results = []; this.state = "short"; this.renderResults(); return; }
      this.state = "loading";
      this.renderResults();
      this.t = setTimeout(() => this.run(), 650);
    },
    async run() {
      const q = this.q, version = ++this.requestVersion;
      this.controller?.abort();
      const controller = this.controller = new AbortController();
      const update = result => {
        if (q !== this.q || version !== this.requestVersion || controller.signal.aborted) return;
        this.results = result.items;
        this.notice = result.warning || ""; this.pending = result.pending || [];
        this.state = this.results.length ? "ok" : this.pending.length ? "loading" : "empty";
        this.renderResults();
      };
      try {
        if (this.moviesOnly) {
          const result = await window.MovieSite.findMovies(q, { signal: controller.signal, onUpdate: update });
          update(result);
          return;
        }
        const r = await C.find(q);
        if (q !== this.q || version !== this.requestVersion || controller.signal.aborted) return;
        this.results = r;
        this.state = r.length ? "ok" : "empty";
      } catch (e) {
        if (q !== this.q || version !== this.requestVersion || controller.signal.aborted) return;
        this.results = [];
        this.state = "error";
        this.err = e.message;
      }
      this.renderResults();
    },
    renderResults() {
      const r = this.r, g = r.grid;
      const focusedId = this.cards?.[this.ri]?._it?.id;
      g.innerHTML = "";
      this.cards = [];
      g.style.transform = "";
      const st = this.state;
      if (this.moviesOnly) {
        r.head.textContent = st === "popular" ? "Latest movies" : st === "ok" ? plural(this.results.length, "movie", "movies") + " for “" + this.q.trim() + "”" : st === "loading" ? "Searching movies…" : "Search movies";
        r.notice.textContent = [this.pending.length ? "Still searching: " + this.pending.join(", ") : "", this.notice].filter(Boolean).join(". ")
          || "Movies only · Movierulz and the public movie indexers. Enter at least 3 characters.";
      } else {
        r.head.textContent = st === "popular" ? "Latest movies" : st === "ok" ? plural(this.results.length, "result", "results") + " for “" + this.q.trim() + "”" : st === "loading" ? "Searching movie and torrent sources…" : "";
        r.notice.textContent = C.searchNotice && st !== "loading" && st !== "popular" ? C.searchNotice
          : "Search Movierulz and the enabled indexers. Enter at least 3 characters for torrent results.";
      }
      if (st === "loading") g.appendChild(h(`<div class="spinner"></div>`));
      else if (st === "short") g.appendChild(h(`<p class="s-msg">Enter at least 3 characters to search movies. Use Clear to return to the latest movies.</p>`));
      else if (st === "empty") g.appendChild(h(`<p class="s-msg">${this.moviesOnly ? "No matching movies from the sources that responded. Try another title or clear the search to browse." : 'No matching titles from the sources that responded. Try another title.'}</p>`));
      else if (st === "error") g.appendChild(h(`<p class="s-msg">Search failed (${esc(this.err)}). ${this.moviesOnly ? (this.q ? "Press Play/Pause to retry, or clear the search to browse." : "Type a title to search the other movie indexers.") : "Try again in a moment."}</p>`));
      else for (const it of this.results) { const c = card(it); g.appendChild(c); this.cards.push(c); }
      const restored = this.cards.findIndex(c => c._it.id === focusedId);
      this.ri = restored >= 0 ? restored : clamp(this.ri, 0, Math.max(0, this.cards.length - 1));
      if (this.zone === "grid" && !this.cards.length) this.zone = "keys";
      if (curName === this.screen && !Rail.open && !Dialog.active && !Player.active) this.refocus();
    },
    refocus() {
      if (this.zone === "grid" && this.cards.length) {
        this.ri = clamp(this.ri, 0, this.cards.length - 1);
        setOn(this.cards[this.ri]);
        const row = Math.floor(this.ri / 3);
        this.r.grid.style.transform = `translateY(${-Math.max(0, row - 1) * 386}px)`;
      } else {
        this.zone = "keys";
        setOn(this.keys[this.keyAt()]);
      }
    },
    press() {
      const i = this.keyAt();
      if (i < 36) this.type(LETTERS[i]);
      else if (i === 36) this.type(" ");
      else if (i === 37) { this.q = this.q.slice(0, -1); this.changed(); }
      else if (this.q) { this.q = ""; this.changed(); }
    },
    key(k, e) {
      if (this.moviesOnly && this.zone === "keys" && this.q.trim().length >= 3 && (k === "play" || k === "playpause")) { this.state = "loading"; this.renderResults(); return this.run(); }
      if (k === "char") return this.type(e.key.toLowerCase());
      if (k === "backspace") { if (this.q) { this.q = this.q.slice(0, -1); this.changed(); } return; }
      if (this.zone === "keys") {
        if (k === "up") { if (this.kr > 0) this.kr--; else return; }
        else if (k === "down") { if (this.kr < 6) { this.kr++; if (this.kr === 6) this.kc -= this.kc % 2; } else return; }
        else if (k === "left") { if (this.kc > 0) this.kc -= this.kr === 6 ? 2 : 1; else return Rail.enter(); }
        else if (k === "right") {
          if (this.kc < (this.kr === 6 ? 4 : 5)) this.kc += this.kr === 6 ? 2 : 1;
          else if (this.cards.length) { this.zone = "grid"; this.ri = Math.min(Math.floor(this.kr / 2) * 3, this.cards.length - 1); }
          else return;
        }
        else if (k === "ok") return this.press();
        else return;
      } else {
        const col = this.ri % 3;
        if (k === "left") { if (col > 0) this.ri--; else this.zone = "keys"; }
        else if (k === "right") { if (col < 2 && this.ri < this.cards.length - 1) this.ri++; else return; }
        else if (k === "up") { if (this.ri >= 3) this.ri -= 3; else return; }
        else if (k === "down") { if (this.ri + 3 < this.cards.length) this.ri += 3; else if (Math.floor(this.ri / 3) < Math.floor((this.cards.length - 1) / 3)) this.ri = this.cards.length - 1; else return; }
        else if (k === "ok") return openCard(this.cards[this.ri]._it);
        else if (k === "play" || k === "playpause") return quickPlay(this.cards[this.ri]._it);
        else return;
      }
      this.refocus();
    },
   }; }
  const Search = makeSearch();
  const MovieSearch = makeSearch(true);

  // ---- Movierulz movies: poster catalogue and explicit torrent version selection --------------------------
  const Movies = {
    el: h(`<section class="screen moviespg hidden"><div class="movies-head"><div><h1>Movies</h1><p data-r="status">Movierulz</p></div><div class="movies-controls" data-r="controls"></div></div><div class="movies-window"><div class="movies-grid" data-r="grid"></div></div><p class="movies-note" data-r="note"></p></section>`),
    items: [], cards: [], history: [], path: "/movies/", next: "", index: 0, ci: 0, zone: "grid", state: "idle",
    enter() {
      this.r = this.r || refs(this.el);
      Backdrop.set("");
      if (this.state === "idle" || this.state === "loading") this.load(this.path);
      else this.refocus();
    },
    leave() { this.controller?.abort(); },
    playerClosed() { this.refocus(); },
    async load(path, direction = "refresh") {
      this.controller?.abort();
      const controller = this.controller = new AbortController();
      this.state = "loading";
      this.r.status.textContent = "Loading movies from Movierulz…";
      this.r.note.textContent = "";
      this.r.grid.innerHTML = '<div class="spinner"></div>';
      this.r.grid.style.transform = "";
      this.cards = [];
      this.controls(); this.zone = "controls"; this.refocus();
      try {
        const result = await window.MovieSite.list(path, { signal: controller.signal, fresh: direction === "refresh" });
        if (controller.signal.aborted) return;
        if (direction === "next") this.history.push(this.path);
        if (direction === "previous") this.history.pop();
        this.path = result.url; this.next = result.next; this.items = result.items;
        this.index = 0; this.state = "ok";
        this.r.grid.innerHTML = "";
        this.cards = this.items.map(item => { const element = card(item); this.r.grid.appendChild(element); return element; });
        this.r.status.textContent = "Movierulz · Page " + (this.history.length + 1) + " · " + plural(this.items.length, "movie", "movies");
        this.r.note.textContent = this.items.length ? "Choose a movie to see its available torrent versions." : "No movies were found on this page. Try Refresh or Search.";
        this.zone = this.cards.length ? "grid" : "controls";
      } catch (error) {
        if (controller.signal.aborted) return;
        this.state = "error";
        this.r.status.textContent = "Couldn't load Movierulz";
        this.r.grid.innerHTML = "";
        this.r.note.textContent = error.message + ". Choose Refresh to try again.";
        this.zone = "controls";
      }
      this.controls();
      if (curName === "movies" && !Rail.open) this.refocus();
    },
    controls() {
      this.r.controls.innerHTML = "";
      this.btns = [Details.button(I.search, "Search movies", "small primary", () => go("moviesearch")), Details.button(I.refresh, "Refresh", "small", () => this.load(this.path))];
      if (this.state !== "loading" && this.history.length) this.btns.push(Details.button(I.back, "Previous", "small", () => this.load(this.history[this.history.length - 1], "previous")));
      if (this.state !== "loading" && this.next) this.btns.push(Details.button(I.play, "Next page", "small", () => this.load(this.next, "next")));
      this.btns.forEach(button => this.r.controls.appendChild(button));
      this.ci = clamp(this.ci, 0, this.btns.length - 1);
    },
    refocus() {
      if (this.zone === "grid" && this.cards.length) {
        this.index = clamp(this.index, 0, this.cards.length - 1);
        setOn(this.cards[this.index]);
        this.r.grid.style.transform = `translateY(${-Math.max(0, Math.floor(this.index / 6) - 1) * 410}px)`;
      } else { this.zone = "controls"; setOn(this.btns[this.ci]); }
    },
    key(k) {
      if (this.zone === "controls") {
        if (k === "left") { if (this.ci) this.ci--; else return Rail.enter(); }
        else if (k === "right") this.ci = Math.min(this.ci + 1, this.btns.length - 1);
        else if (k === "down" && this.cards.length) this.zone = "grid";
        else if (k === "ok") return this.btns[this.ci]._fn();
      } else {
        const column = this.index % 6;
        if (k === "left") { if (column) this.index--; else return Rail.enter(); }
        else if (k === "right" && column < 5 && this.index + 1 < this.cards.length) this.index++;
        else if (k === "up") { if (this.index >= 6) this.index -= 6; else this.zone = "controls"; }
        else if (k === "down") {
          if (this.index + 6 < this.cards.length) this.index += 6;
          else if (this.index < Math.floor((this.cards.length - 1) / 6) * 6) this.index = this.cards.length - 1;
          else if (this.next) return this.load(this.next, "next");
        } else if (k === "ok" || k === "playpause" || k === "play") return openCard(this.items[this.index]);
      }
      this.refocus();
    },
  };

  const MoviePage = {
    el: h(`<section class="screen moviepage hidden"><div class="movie-copy"><h1 data-r="title"></h1><p class="meta" data-r="meta"></p><p class="movie-about" data-r="about"></p><h2>Choose a version</h2><p class="movie-status" data-r="status"></p><div class="versions-window"><div class="versions" data-r="versions"></div></div><div data-r="back"></div></div><div class="movie-poster"><img alt="" data-r="poster"></div></section>`),
    index: 0, zone: "versions", buttons: [],
    async enter(params, returning) {
      this.r = this.r || refs(this.el);
      if (returning && this.item?.id === params.card.id && this.item.releases) { this.refocus(); return; }
      this.controller?.abort();
      const controller = this.controller = new AbortController();
      this.item = params.card;
      this.index = 0; this.buttons = []; this.zone = "back";
      this.r.versions.innerHTML = "";
      this.backButton = Details.button(I.back, "Back", "small", back);
      this.r.back.innerHTML = ""; this.r.back.appendChild(this.backButton);
      this.renderInfo();
      this.r.status.textContent = "Finding the movie’s torrent versions…";
      this.refocus();
      try {
        const item = await window.MovieSite.detail(this.item, { signal: controller.signal });
        if (controller.signal.aborted) return;
        this.item = item; this.renderInfo();
        this.r.status.textContent = item.releases.length ? "" : "No usable magnet links are listed for this movie.";
        this.buttons = item.releases.map(version => {
          const button = Details.button(I.play, version.label, "", () => {
            const torrent = window.MovieSite.release(item, version);
            go("details", { id: torrent.id, card: torrent });
          });
          this.r.versions.appendChild(button);
          return button;
        });
        this.zone = this.buttons.length ? "versions" : "back";
      } catch (error) { if (controller.signal.aborted) return; this.r.status.textContent = error.message + ". Go back and try this movie again."; }
      if (curName === "movie" && !Rail.open) this.refocus();
    },
    renderInfo() {
      const item = this.item;
      this.r.title.textContent = item.title;
      this.r.meta.textContent = [item.year, item.language, item.quality, item.creator].filter(Boolean).join(" · ");
      this.r.about.textContent = item.about || "";
      this.r.poster.src = item.poster || C.thumb(item.id);
      this.r.poster.onerror = () => this.r.poster.classList.add("hidden");
      this.r.poster.classList.remove("hidden");
      Backdrop.set(item.poster, 0);
    },
    leave() { this.controller?.abort(); },
    refocus() {
      setOn(this.zone === "versions" && this.buttons.length ? this.buttons[this.index] : this.backButton);
      this.r.versions.style.transform = `translateY(${-Math.max(0, this.index - 3) * 72}px)`;
    },
    key(k) {
      if (k === "left") return Rail.enter();
      if (k === "up") { if (this.zone === "back" && this.buttons.length) this.zone = "versions"; else if (this.index > 0) this.index--; }
      else if (k === "down") { if (this.zone === "versions" && this.index + 1 < this.buttons.length) this.index++; else this.zone = "back"; }
      else if (k === "ok") return (this.zone === "versions" ? this.buttons[this.index] : this.backButton)._fn();
      this.refocus();
    },
  };

  // ---- Saved (downloads) -----------------------------------------------------------------------------------
  const Downloads = {
    el: h(`<section class="screen dl hidden">
      <div class="dl-head"><h1>Downloads</h1></div>
      <section class="storage-panel" aria-label="TV storage"><div class="storage-summary"><strong data-r="free">TV storage</strong><span data-r="total"></span></div><div class="storage-detail"><div class="storage-meter" data-r="meter" role="meter" aria-label="TV storage used" aria-valuemin="0" aria-valuemax="100"><i data-r="fill"></i></div><p data-r="store"></p></div></section>
      <div class="dl-list"><div class="dl-in" data-r="in"></div></div>
    </section>`),
    rows: new Map(), order: [], r: 0, c: 1,
    enter() {
      this.refs = this.refs || refs(this.el);
      Backdrop.set("");
      this.render(true);
      clearInterval(this.timer);
      if (TORRENTS) this.timer = setInterval(() => this.render(false), 1000);
    },
    leave() { clearInterval(this.timer); },
    playerClosed() { this.render(true); },
    list() { return Engine.status().filter((s) => Kept.map[s.id]).sort((a, b) => b.added - a.added); },
    row(s) {
      let e = this.rows.get(s.id);
      if (!e) {
        e = h(`<div class="row">
          <div class="r-open"><div class="r-still"><img alt="" src="${esc(C.thumb(s.id))}"></div>
            <div class="r-main"><div class="r-title"></div><div class="r-sub"></div><div class="r-bar"><i></i></div><div class="r-stat"></div></div></div>
          <div class="r-acts"><div class="btn small" data-a="play">${I.play}<span>Play</span></div><div class="btn small" data-a="toggle"></div><div class="btn small danger" data-a="del">${I.trash}<span>Delete</span></div></div>
        </div>`);
        const img = e.querySelector("img");
        img.onerror = () => img.remove();
        e._f = [e.querySelector(".r-open"), ...e.querySelectorAll(".r-acts .btn")];
        this.rows.set(s.id, e);
      }
      const info = s.info || {};
      const files = s.files || [];
      const series = info.tv || info.multi || files.length > 1;
      const set = (sel, text, cls) => { const x = e.querySelector(sel); if (x.textContent !== text) x.textContent = text; if (cls !== undefined) x.classList.toggle("err", cls); };
      set(".r-title", info.title || s.id);
      set(".r-sub", series ? plural(files.length, info.tv ? "episode" : "part", info.tv ? "episodes" : "parts") + " · " + files.map((f) => C.episodeName(f.name, info.title).se).filter(Boolean).join(", ")
        : [info.year, info.license].filter(Boolean).join(" · "));
      const all = s.size > 0 && s.done >= s.size;
      let stat;
      if (s.phase === "error") stat = Object.keys(s.blocked || {}).length ? s.error : "Couldn't get the torrent: " + (s.error || "unknown error");
      else if (!s.size) stat = s.paused ? "Paused" : s.id.startsWith("ts-") ? "Getting torrent metadata from peers…" : "Getting the torrent from the Internet Archive…";
      else if (all) stat = "Saved · " + bytes(s.size);
      else if (s.paused) stat = "Paused · " + bytes(s.done) + " of " + bytes(s.size);
      else stat = Math.floor((s.done / s.size) * 100) + "%  ·  " + rate((s.rate || 0) + (s.http || 0)) + "  ·  " + sources(s) + "  ·  " + bytes(s.done) + " of " + bytes(s.size);
      set(".r-stat", stat, s.phase === "error");
      const bar = e.querySelector(".r-bar");
      bar.classList.toggle("done", all);
      bar.firstElementChild.style.width = (s.size ? (s.done / s.size) * 100 : 0).toFixed(1) + "%";
      const tb = e._f[2], tl = s.paused ? "Resume" : "Pause";
      if (tb._l !== tl) { tb._l = tl; tb.innerHTML = (s.paused ? I.resume : I.pause) + `<span>${tl}</span>`; }
      e._s = s;
      return e;
    },
    render(force) {
      const list = this.list();
      const ids = list.map((s) => s.id).join(",");
      const changed = force || ids !== this._ids;
      this._ids = ids;
      const st = this.refs.store;
      if (TORRENTS) {
        const sg = !force && this.storeAt && Date.now() - this.storeAt < 5000 ? this.storeCache : (this.storeCache = Engine.storage(), this.storeAt = Date.now(), this.storeCache);
        const known = typeof sg.free === "number" && sg.available !== false;
        const percent = sg.total > 0 ? clamp((sg.total - sg.free) / sg.total * 100, 0, 100) : 0;
        const low = known && sg.free < 1e9;
        this.refs.free.textContent = known ? bytes(sg.free) + " free" : "Storage unavailable";
        this.refs.total.textContent = sg.total > 0 ? bytes(sg.total) + " total on this TV" : "";
        this.refs.fill.style.width = percent + "%";
        this.refs.meter.setAttribute("aria-valuenow", String(Math.round(percent)));
        this.refs.meter.classList.toggle("hidden", !known || !sg.total);
        this.el.classList.toggle("low-space", low);
        st.textContent = known ? (sg.total > 0 ? bytes(Math.max(0, sg.total - sg.free)) + " used on TV · " : "") + bytes(sg.used || 0) + " in Matinee downloads" + (low ? " · Low space: delete saved titles to free storage." : "") : "Couldn't read storage. Reopen Downloads to try again.";
      } else {
        this.refs.free.textContent = "TV storage";
        this.refs.total.textContent = "Available in the Android TV app";
        this.refs.meter.classList.add("hidden");
        st.textContent = "Download and storage information is available on your TV.";
      }
      const rows = list.map((s) => this.row(s));
      for (const [id, e] of this.rows) if (!list.some((s) => s.id === id)) this.rows.delete(id);
      if (changed) {
        const box = this.refs.in;
        box.innerHTML = "";
        if (!rows.length) {
          box.appendChild(h(`<div class="center-msg" style="left:0;top:180px"><h2>Nothing saved yet</h2><p>${TORRENTS
            ? "Open a film or an episode and choose Save for offline. Saved titles play without the internet. They download while Matinee is open."
            : "Saving for offline needs the Matinee app on Android TV."}</p></div>`));
        }
        rows.forEach((e) => box.appendChild(e));
        this.order = rows;
        this.r = clamp(this.r, 0, Math.max(0, rows.length - 1));
        if (curName === "downloads" && !Rail.open && !Dialog.active && !Player.active) this.refocus();
      }
    },
    refocus() {
      this.order.forEach((e, i) => e.classList.toggle("on-row", i === this.r));
      const row = this.order[this.r];
      if (!row) { setOn(null); return; }
      this.c = clamp(this.c, 0, row._f.length - 1);
      setOn(row._f[this.c]);
      this.refs.in.style.transform = `translateY(${-Math.max(0, this.r - 3) * 174}px)`;
    },
    key(k) {
      const row = this.order[this.r];
      if (!row) { if (k === "left") Rail.enter(); return; }
      if (k === "left") { if (this.c > 0) this.c--; else return Rail.enter(); }
      else if (k === "right") { if (this.c < row._f.length - 1) this.c++; else return; }
      else if (k === "up") { if (this.r > 0) this.r--; else return; }
      else if (k === "down") { if (this.r < this.order.length - 1) this.r++; else return; }
      else if (k === "ok") return this.act(row._s, this.c);
      else if (k === "play" || k === "playpause") return this.act(row._s, 1);
      else return;
      this.refocus();
    },
    act(s, c) {
      const info = s.info || {};
      if (c === 0) go("details", { id: s.id, card: { title: info.title, year: info.year, tv: info.tv } });
      else if (c === 1) playSaved(s);
      else if (c === 2) { if (s.paused) Engine.resume(s.id); else Engine.pause(s.id); this.render(false); }
      else if (c === 3) {
        Dialog.open({
          title: "Delete " + (info.title || "this title") + "?",
          text: "This removes " + (s.done ? bytes(s.done) : "the files") + " from this TV. You can stream or save it again later.",
          buttons: [{ label: "Keep", icon: I.back }, { label: "Delete", icon: I.trash, cls: "danger", fn: () => { Engine.remove(s.id); this.render(true); toast("Deleted " + (info.title || "")); } }],
        });
      }
    },
  };

  async function playSaved(s) {
    const info = s.info || {};
    const file = s.playing || (s.files[0] && s.files[0].name);
    let item;
    try { item = await loadItem(s.id); } catch (e) {
      item = { id: s.id, title: info.title || s.id, year: info.year, tv: info.tv, license: info.license, source: info.source, magnet: info.magnet, about: "",
        videos: s.files.map((f) => { const ep = C.episodeName(f.name, info.title); return { key: f.name, file: f.name, alts: [f.name], se: ep.se, name: ep.name, length: 0, size: f.size }; }) };
    }
    const v = item.videos.find((x) => x.file === file) || item.videos[0];
    if (v) Player.play(item, v);
  }

  // ---- About -----------------------------------------------------------------------------------------------
  const About = {
    el: h(`<section class="screen aboutpg hidden"><div class="a-body">
      <h1>About Matinee</h1>
      <p>Matinee browses Movierulz with Telugu movies first, followed by the latest releases and language categories. Search movies and choose a torrent version to play or save on your TV.</p>
      <p data-r="how"></p>
      <dl class="facts" data-r="facts"></dl>
      <div class="a-acts" data-r="acts"></div>
    </div></section>`),
    ai: 0,
    enter() {
      this.r = this.r || refs(this.el);
      Backdrop.set("");
      this.r.how.textContent = TORRENTS
        ? "Movies stream over BitTorrent from the version you select. Only supported video files are downloaded. Saved titles play without the internet; downloads run while Matinee is open."
        : "This is the browser preview. Direct movie browsing, BitTorrent playback, downloads and TV storage information need the Android TV app.";
      const sg = TORRENTS ? Engine.storage() : {};
      const facts = [
        ["Version", call("version") || "web"],
        ["Catalogue", "Movierulz · Telugu, Tamil, Hindi, Malayalam and English"],
        ["Torrent search", C.searchDescription()],
        ["Playback", TORRENTS ? "BitTorrent from the selected movie version" : "Available in the Android TV app"],
        ["Files", "Videos only: other files are never downloaded, and fake videos are deleted"],
        TORRENTS ? ["Sharing", "Up to 512 KB/s while a title downloads"] : null,
        TORRENTS ? ["Storage", bytes(sg.used || 0) + " used · " + bytes(sg.free || 0) + " free"] : null,
        ["Watch history", plural(Hist.list.length, "title", "titles") + " in Continue watching"],
      ].filter(Boolean);
      this.r.facts.innerHTML = facts.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("");
      this.btns = [
        Details.button(I.search, C.directSearch() ? "Torrent search: " + (C.hasTorrentSearch() ? "on" : "off") : "Search server", "", () => {
          if (C.directSearch()) {
            C.setDirectSearchEnabled(!C.hasTorrentSearch());
            if (Search.built && Search.q) Search.changed();
            this.enter();
            toast(C.hasTorrentSearch() ? "Torrent search enabled on this TV." : "Torrent search disabled.");
            return;
          }
          const value = window.prompt("Torrent search server URL (blank disables it)", C.searchApi());
          if (value === null) return;
          try {
            C.setSearchApi(value);
            if (Search.built && Search.q) Search.changed();
            this.enter();
            toast(C.searchApi() ? "Torrent search server saved." : "Torrent search disabled.");
          } catch (error) { toast(error.message || "Enter a valid server address."); }
        }),
        Details.button(I.refresh, "Refresh movies", "", () => {
          Object.keys(localStorage).filter((k) => k.startsWith("matinee.c.")).forEach((k) => localStorage.removeItem(k));
          if (Home.built) Home.reload();
          toast("Refreshing the Movierulz movie categories.");
        }),
        Details.button(I.trash, "Clear watch history", "", () => Dialog.open({
          title: "Clear watch history?",
          text: "Continue watching and every resume point are removed. Saved titles stay.",
          buttons: [{ label: "Keep history", icon: I.back }, { label: "Clear", icon: I.trash, cls: "danger", fn: () => { Hist.clear(); Pos.clear(); this.enter(); toast("Watch history cleared."); } }],
        })),
      ];
      this.r.acts.innerHTML = "";
      this.btns.forEach((b) => this.r.acts.appendChild(b));
      this.ai = clamp(this.ai, 0, this.btns.length - 1);
      this.refocus();
    },
    refocus() { setOn(this.btns[this.ai]); },
    key(k) {
      if (k === "left") { if (this.ai > 0) this.ai--; else return Rail.enter(); }
      else if (k === "right") { if (this.ai < this.btns.length - 1) this.ai++; else return; }
      else if (k === "ok") return this.btns[this.ai]._fn();
      else return;
      this.refocus();
    },
  };

  // ---- Player ----------------------------------------------------------------------------------------------
  const Player = {
    el: $("#player"), v: $("#video"), active: false,
    item: null, vid: null, sources: [], si: 0, mode: "", started: false,
    init() {
      this.r = {
        kick: $("#pKicker"), clock: $("#pClock"), wait: $("#pWait"), waitTitle: $("#pWaitTitle"), waitText: $("#pWaitText"), seek: $("#pSeek"),
        title: $("#pTitle"), sub: $("#pSub"), have: $("#pHave"), buf: $("#pBuf"), pos: $("#pPos"), knob: $("#pKnob"),
        icon: $("#pIcon"), time: $("#pTime"), net: $("#pNet"), left: $("#pLeft"), card: $("#pCard"),
      };
      const v = this.v;
      v.addEventListener("playing", () => { if (!this.active) return; this.started = true; this.wait(false); this.icon(); this.osd(true); });
      v.addEventListener("waiting", () => { if (this.active && !this.card) this.wait(true); });
      v.addEventListener("pause", () => { this.icon(); if (this.active) this.osd(true); });
      v.addEventListener("play", () => this.icon());
      v.addEventListener("timeupdate", () => this.timeupdate());
      v.addEventListener("progress", () => this.bar());
      v.addEventListener("ended", () => this.onEnded());
      v.addEventListener("error", () => this.onError());
    },
    play(item, vid, opts = {}) {
      const prev = this.active ? { id: this.item.id, file: this.vid.file } : null;
      if (this.active) this.savePos();
      this.closeCard();
      this.stopMedia();
      this.active = true;
      this.item = item;
      this.vid = vid;
      this.finished = false;
      this.el.classList.remove("hidden");
      if (Rail.open) Rail.close();
      setOn(null);
      const ep = epLabel(item, vid);
      this.r.kick.textContent = ["Matinee", item.license].filter(Boolean).join("  ·  ");
      this.r.title.textContent = item.title;
      this.r.sub.textContent = ep ? [ep, vid.name].filter(Boolean).join("  ·  ") : [item.year, mins(item.runtime || vid.length)].filter(Boolean).join("  ·  ");
      this.sources = (TORRENTS ? [{ mode: "torrent", file: vid.file }] : []).concat(item.magnet ? [] : (vid.alts || [vid.file]).map((f) => ({ mode: "http", file: f })))
        .filter((s) => C.isVideo(s.file)); // only video files are ever streamed
      const p = Pos.get(item.id, vid.file);
      const from = opts.from != null ? opts.from : Pos.resumable(p) ? p.t : 0;
      Hist.touch(item, vid.file);
      this.load(0, from);
      if (prev && (prev.id !== item.id || prev.file !== vid.file)) Engine.release(prev.id, prev.file);
      clearInterval(this.statT);
      this.statT = setInterval(() => this.tick(), 1000);
      this.tick();
      call("keepScreenOn", true);
    },
    load(i, at) {
      this.si = i;
      const s = this.sources[i];
      if (!s) return this.fail();
      this.mode = s.mode;
      const url = s.mode === "torrent" ? Engine.open(this.item, s.file) : C.fileUrl(this.item.id, s.file);
      if (!url) return this.load(i + 1, at);
      this.startAt = at || 0;
      this.started = false;
      this.loadAt = Date.now();
      this.wait(true);
      const v = this.v;
      v.src = url;
      const go = () => {
        if (this.startAt > 1 && isFinite(v.duration) && this.startAt < v.duration - 5) v.currentTime = this.startAt;
        v.play().catch(() => { /* autoplay or a later error event handles it */ });
      };
      v.addEventListener("loadedmetadata", go, { once: true });
      v.load();
    },
    onError() {
      if (!this.active || !this.v.getAttribute("src")) return;
      const err = this.v.error;
      console.warn("video error", this.mode, err && err.code, err && err.message);
      this.next("error");
    },
    /** Try the next source: the torrent first, then archive.org's own copy, then other copies of the same film. */
    next(why) {
      const at = this.started ? this.v.currentTime : this.startAt;
      const cur = this.sources[this.si];
      const bad = cur && cur.mode === "torrent" ? Engine.blocked(this.item.id, cur.file) : "";
      if (bad) { // the engine found it isn't a real video and deleted it: skip every copy of that file
        this.sources = this.sources.filter((s, i) => i <= this.si || s.file !== cur.file);
        toast("That file isn't a real video (" + bad + "), so Matinee deleted it.", 6000);
      }
      if (this.si + 1 < this.sources.length) {
        const from = this.sources[this.si].mode;
        if (!bad && from === "torrent") toast(why === "slow" ? "Few people are sharing this one. Streaming from archive.org instead." : "Switching to archive.org's own stream.");
        this.load(this.si + 1, at);
      } else this.fail();
    },
    fail() {
      this.wait(false);
      this.stopMedia();
      this.showCard({
        err: true, kick: "Can't play this reel", title: this.item.title,
        text: this.item.magnet ? "This torrent could not play. It may have no reachable peers, or its video codec may not be supported by this TV. Try again later or choose another result." : "Neither the torrent nor archive.org's own copy would play on this TV. The Archive may be busy; try again later.",
        buttons: [{ label: "Back", icon: I.back, fn: () => this.stop() }, { label: "Try again", icon: I.refresh, fn: () => this.play(this.item, this.vid) }],
      });
    },
    stopMedia() {
      const v = this.v;
      try { v.pause(); } catch (e) { /* ignore */ }
      v.removeAttribute("src");
      v.load();
    },
    stop() {
      this.savePos();
      const item = this.item, vid = this.vid;
      this.closeCard();
      this.stopMedia();
      this.active = false;
      clearInterval(this.statT);
      clearTimeout(this.osdT);
      clearTimeout(this.seekT);
      this.seekTarget = null;
      this.el.classList.add("hidden");
      this.el.classList.remove("osd");
      call("keepScreenOn", false);
      if (item && vid) Engine.release(item.id, vid.file);
      if (cur.playerClosed) cur.playerClosed(); else cur.refocus();
    },
    duration() { const d = this.v.duration; return isFinite(d) && d > 0 ? d : (this.vid && this.vid.length) || 0; },
    savePos() {
      if (!this.item || !this.vid || !this.started) return;
      const d = this.duration();
      const t = this.seekTarget != null ? this.seekTarget : this.v.currentTime;
      if (d) Pos.set(this.item.id, this.vid.file, t, d);
    },
    timeupdate() {
      if (!this.active) return;
      this.bar();
      const now = Date.now();
      if (this.started && now - (this.savedAt || 0) > 5000) { this.savedAt = now; this.savePos(); }
      const d = this.duration();
      if (this.started && !this.finished && d > 120 && this.v.currentTime > d - 60) { this.finished = true; this.savePos(); Hist.finish(this.item, this.vid.file); }
    },
    bar() {
      const d = this.duration(), v = this.v;
      const t = this.seekTarget != null ? this.seekTarget : v.currentTime;
      const pct = d ? clamp(t / d, 0, 1) * 100 : 0;
      this.r.pos.style.width = pct + "%";
      this.r.knob.style.left = pct + "%";
      let buf = 0;
      for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 1) buf = Math.max(buf, v.buffered.end(i));
      this.r.buf.style.width = (d ? clamp(buf / d, 0, 1) * 100 : 0) + "%";
      this.r.time.textContent = clock(t);
      this.r.left.textContent = d ? "−" + clock(d - t) : "";
    },
    icon() { this.r.icon.innerHTML = this.v.paused ? I.pause : I.play; },
    wait(on) {
      this.r.wait.classList.toggle("hidden", !on);
      if (on) this.tick(true);
    },
    tick(textOnly) {
      if (!this.active) return;
      this.r.clock.textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      let net = "Streaming from archive.org", wt = "Finding the reel", wx = "Connecting to archive.org";
      if (this.mode === "torrent") {
        const st = Engine.find(this.item.id);
        const f = st && (st.files || []).find((x) => x.name === this.vid.file);
        const pct = f && f.size ? f.done / f.size : 0;
        this.r.have.style.width = pct * 100 + "%";
        if (st && st.phase === "error") { if (!textOnly && !this.started) return this.next("error"); net = "BitTorrent · " + (st.error || "error"); }
        else if (!st || st.phase === "fetching" || !f || !f.size) { wx = this.item.magnet ? "Getting torrent metadata from peers" : "Getting the torrent from the Internet Archive"; net = "BitTorrent · getting the torrent"; }
        else {
          const done = f.done >= f.size;
          net = done ? "Playing from this TV" : "BitTorrent  ·  " + rate((st.rate || 0) + (st.http || 0)) + "  ·  " + sources(st) + "  ·  " + Math.floor(pct * 100) + "% on this TV";
          wt = this.started ? "Buffering" : "Finding the reel";
          wx = st.state === "checking_files" ? "Checking what's already on this TV" : done ? "Reading from this TV" : st.peers || st.http ? rate((st.rate || 0) + (st.http || 0)) + " from " + sources(st) : this.item.magnet ? "Connecting to peers" : "Connecting to peers and archive.org";
        }
        if (!textOnly && !this.started && Date.now() - this.loadAt > 90000) return this.next("slow");
      } else {
        this.r.have.style.width = "0%";
        wt = this.started ? "Buffering" : "Finding the reel";
        if (!textOnly && !this.started && Date.now() - this.loadAt > 60000) return this.next("slow");
      }
      this.r.net.textContent = net;
      this.r.waitTitle.textContent = wt;
      this.r.waitText.textContent = wx;
    },
    osd(show) {
      clearTimeout(this.osdT);
      this.el.classList.toggle("osd", show);
      if (show && !this.v.paused && !this.card) this.osdT = setTimeout(() => this.el.classList.remove("osd"), 4500);
    },
    toggle() {
      const v = this.v;
      if (!v.getAttribute("src")) return;
      if (v.paused) { v.play().catch(() => {}); call("keepScreenOn", true); }
      else { v.pause(); this.savePos(); call("keepScreenOn", false); }
      this.osd(true);
    },
    seekBy(delta) {
      const d = this.duration();
      if (!d || !this.started) return;
      const now = Date.now();
      this.repeat = now - (this.lastSeek || 0) < 700 ? (this.repeat || 0) + 1 : 0;
      this.lastSeek = now;
      const step = [10, 10, 20, 30, 30, 60][Math.min(5, this.repeat)] * Math.sign(delta) * (Math.abs(delta) > 10 ? 3 : 1);
      this.seekTarget = clamp((this.seekTarget != null ? this.seekTarget : this.v.currentTime) + step, 0, Math.max(0, d - 3));
      this.r.seek.textContent = (step > 0 ? "»  " : "«  ") + clock(this.seekTarget);
      this.r.seek.classList.add("show");
      this.osd(true);
      this.bar();
      clearTimeout(this.seekT);
      this.seekT = setTimeout(() => {
        if (this.seekTarget != null) this.v.currentTime = this.seekTarget;
        this.seekTarget = null;
        this.r.seek.classList.remove("show");
        this.savePos();
      }, 600);
    },
    episode(dir) {
      const vids = this.item.videos, i = vids.indexOf(this.vid), nv = vids[i + dir];
      if (!nv) { toast(dir > 0 ? "That's the last one." : "That's the first one."); return; }
      this.savePos();
      this.play(this.item, nv);
    },
    onEnded() {
      if (!this.active) return;
      if (!this.finished) { this.finished = true; Hist.finish(this.item, this.vid.file); }
      const d = this.duration();
      if (d) Pos.set(this.item.id, this.vid.file, d, d);
      const vids = this.item.videos, nv = vids[vids.indexOf(this.vid) + 1];
      if (!nv) return this.stop();
      let n = 10;
      const label = epLabel(this.item, nv);
      this.showCard({
        kick: "Up next", title: [label, nv.name].filter(Boolean).join("  ·  ") || this.item.title, text: "Starts in " + n + " seconds",
        buttons: [{ label: "Play now", icon: I.play, cls: "primary", fn: () => this.play(this.item, nv) }, { label: "Back", icon: I.back, fn: () => this.stop() }],
      });
      this.countT = setInterval(() => {
        n--;
        if (n <= 0) { this.play(this.item, nv); return; }
        const p = this.r.card.querySelector("p");
        if (p) p.textContent = "Starts in " + plural(n, "second", "seconds");
      }, 1000);
    },
    showCard({ err, kick, title, text, buttons }) {
      const c = this.r.card;
      c.className = "p-card" + (err ? " err" : "");
      c.innerHTML = `<div class="kicker">${esc(kick)}</div><h3>${esc(title)}</h3><p>${esc(text)}</p><div class="acts"></div>`;
      const acts = c.querySelector(".acts");
      this.card = buttons.map((b) => { const e = h(`<div class="btn small ${b.cls || ""}">${b.icon || ""}<span>${esc(b.label)}</span></div>`); e._fn = b.fn; acts.appendChild(e); return e; });
      this.ci = 0;
      setOn(this.card[0]);
      this.el.classList.add("osd");
      clearTimeout(this.osdT);
    },
    closeCard() {
      clearInterval(this.countT);
      if (!this.card) return;
      this.card = null;
      this.r.card.className = "p-card hidden";
      setOn(null);
    },
    key(k) {
      if (this.card) {
        if (k === "left" && this.ci > 0) setOn(this.card[--this.ci]);
        else if (k === "right" && this.ci < this.card.length - 1) setOn(this.card[++this.ci]);
        else if (k === "ok") { const fn = this.card[this.ci]._fn; fn(); }
        else if (k === "back") this.stop();
        return;
      }
      if (k === "back") return this.stop();
      if (k === "ok" || k === "playpause") return this.toggle();
      if (k === "play") { if (this.v.paused) this.toggle(); return; }
      if (k === "pause") { if (!this.v.paused) this.toggle(); return; }
      if (k === "left") return this.seekBy(-10);
      if (k === "right") return this.seekBy(10);
      if (k === "rew") return this.seekBy(-30);
      if (k === "ff") return this.seekBy(30);
      if (k === "next") return this.episode(1);
      if (k === "prev") return this.episode(-1);
      this.osd(!this.el.classList.contains("osd") || k !== "info");
    },
  };
  Player.init();

  /** Play a card straight away: a Continue watching entry resumes; anything else starts where Details would. */
  function openCard(it) { return go(it.id.startsWith("mr-") ? "movie" : "details", { id: it.id, card: it }); }
  async function quickPlay(it) {
    if (it.id.startsWith("mr-")) return openCard(it);
    let item;
    try { item = await loadItem(it.id); } catch (e) { toast("Couldn't open " + it.title + ": " + e.message); return; }
    const v = (it.file && item.videos.find((x) => x.file === it.file)) || nextUp(item).v;
    if (!v) { toast(item.title + " has no video a TV can play."); return; }
    Player.play(item, v);
  }

  // ---- Router ----------------------------------------------------------------------------------------------
  const S = { home: Home, movies: Movies, movie: MoviePage, details: Details, search: Search, moviesearch: MovieSearch, downloads: Downloads, about: About };
  const TOP = ["home", "movies", "search", "downloads", "about"];
  const screensEl = $("#screens");
  Object.values(S).forEach((s) => screensEl.appendChild(s.el));
  let cur = null, curName = "", stack = [];
  function show(name, params, returning) {
    if (cur && cur.leave) cur.leave();
    for (const k in S) S[k].el.classList.toggle("hidden", k !== name);
    cur = S[name];
    curName = name;
    const topName = [...stack].reverse().map((x) => x.name).find((n) => TOP.includes(n)) || "home";
    Rail.mark(topName);
    cur.enter(params || {}, returning);
  }
  function go(name, params) { stack.push({ name, params }); show(name, params, false); }
  function top(name) {
    stack = [{ name: "home", params: {} }];
    if (name !== "home") stack.push({ name, params: {} });
    show(name, {}, true);
  }
  function back() {
    if (stack.length > 1) { stack.pop(); const t = stack[stack.length - 1]; show(t.name, t.params, true); }
    else if (cur.back) cur.back();
  }

  // ---- Keys ------------------------------------------------------------------------------------------------
  const KEYMAP = {
    ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Up: "up", Down: "down", Left: "left", Right: "right",
    Enter: "ok", " ": "ok", Select: "ok", Accept: "ok",
    Escape: "back", GoBack: "back", BrowserBack: "back", Back: "back",
    MediaPlayPause: "playpause", MediaPlay: "play", MediaPause: "pause", MediaStop: "pause",
    MediaRewind: "rew", MediaFastForward: "ff", MediaTrackNext: "next", MediaTrackPrevious: "prev",
    ContextMenu: "menu", Info: "info",
  };
  const CODEMAP = { 4: "back", 461: "back", 10009: "back", 179: "playpause", 415: "play", 19: "pause", 413: "pause", 412: "rew", 417: "ff", 176: "next", 177: "prev", 93: "menu", 457: "info" };
  function handle(k, e) {
    if (Dialog.active) return Dialog.key(k);
    if (Player.active) return Player.key(k, e);
    if (k === "search") {
      if (curName === "movies" || curName === "movie") go("moviesearch");
      else if (curName !== "search" && curName !== "moviesearch") top("search");
      return;
    }
    if (Rail.open) return Rail.key(k);
    if (k === "back") return back();
    if (!cur) return;
    cur.key(k, e);
  }
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = (curName === "search" || curName === "moviesearch") && !Dialog.active && !Player.active && !Rail.open;
    let k = null;
    if (typing && e.key.length === 1) k = "char";
    else if (typing && e.key === "Backspace") k = "backspace";
    else k = KEYMAP[e.key] || CODEMAP[e.keyCode] || (e.key === "Backspace" ? "back" : null);
    if (!k) return;
    e.preventDefault();
    handle(k, e);
  });
  // keys the Android shell forwards: Back, Menu, Info, media keys, Search
  window.__matineeNativeKey = (name) => { handle(name, { key: name }); return "ok"; };
  window.__matineeLifecycle = (what) => {
    if (what === "pause" && Player.active && !Player.v.paused) { Player.v.pause(); Player.savePos(); Player.osd(true); }
    return "ok";
  };

  // A read-only view of the app's state for the emulator tests.
  window.__matinee = {
    state: () => ({
      screen: curName, rail: Rail.open, dialog: Dialog.active, torrents: TORRENTS,
      focus: onEl ? onEl.textContent.replace(/\s+/g, " ").trim().slice(0, 90) : null,
      shelves: Home.shelves.map((s) => ({ id: s.def.id, state: s.state, n: s.items.length })),
      player: Player.active ? { mode: Player.mode, t: Player.v.currentTime, d: Player.duration(), paused: Player.v.paused, started: Player.started, file: Player.vid.file, src: Player.v.currentSrc, w: Player.v.videoWidth, h: Player.v.videoHeight, card: !!Player.card } : null,
    }),
  };

  if (TORRENTS) Engine.reconcile();
  top("home");
})();
