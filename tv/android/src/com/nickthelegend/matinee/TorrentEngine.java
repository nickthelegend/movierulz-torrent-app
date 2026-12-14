package com.nickthelegend.matinee;

import android.content.Context;
import android.os.StatFs;
import android.util.Log;

import com.frostwire.jlibtorrent.FileStorage;
import com.frostwire.jlibtorrent.Priority;
import com.frostwire.jlibtorrent.SessionHandle;
import com.frostwire.jlibtorrent.SessionManager;
import com.frostwire.jlibtorrent.SessionParams;
import com.frostwire.jlibtorrent.SettingsPack;
import com.frostwire.jlibtorrent.TorrentFlags;
import com.frostwire.jlibtorrent.TorrentHandle;
import com.frostwire.jlibtorrent.TorrentInfo;
import com.frostwire.jlibtorrent.TorrentStatus;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * One BitTorrent session for the whole app (jlibtorrent / libtorrent 1.2).
 *
 * Every title comes from the Internet Archive, which publishes a .torrent for each item at
 * https://archive.org/download/ID/ID_archive.torrent. Those torrents list archive.org itself as a web seed
 * (BEP 19 url-list), so a download runs at HTTP speed even when no peers are online, and gets faster with peers.
 *
 * One torrent per Archive item (a film, or a TV series with many episode files). Only the files the viewer chose
 * are downloaded ("wanted"); the one being watched is downloaded in order with piece deadlines driven by the
 * player's byte-range requests (see StreamServer).
 *
 * Items survive restarts: the .torrent bytes and a small index are kept in files/torrents/, the data in
 * the app's external files dir (or internal storage when there is none).
 */
final class TorrentEngine {
    static final String TAG = "Matinee";
    private static TorrentEngine instance;

    static synchronized TorrentEngine get(Context c) {
        if (instance == null) instance = new TorrentEngine(c.getApplicationContext());
        return instance;
    }

    static final class Item {
        final String id;                 // Archive identifier
        String info = "{}";              // display data from the page (title, year, thumb, kind…), opaque here
        String magnet = "";              // external search result; empty for Internet Archive items
        final Set<String> wanted = new LinkedHashSet<>(); // file names inside the item the viewer chose
        String playing;                  // file currently streamed (downloaded first, in order)
        long added;
        boolean paused;
        volatile String phase = "fetching"; // fetching -> ready | error
        volatile String error = "";
        volatile TorrentInfo ti;
        volatile TorrentHandle th;
        boolean flagsSet;
        volatile boolean fetchStarted;   // a .torrent fetch is running or has finished
        long slowSince;                  // when the torrent last dropped below FILL_BELOW (0 = it's fine)
        final Map<String, String> blocked = new LinkedHashMap<>(); // file -> why it isn't a real video (never fetched again)

        Item(String id) { this.id = id; }
    }

    private final File dataDir;     // downloaded films
    private final File torrentDir;  // .torrent copies + index.json
    private final SessionManager session = new SessionManager(false);
    private final ExecutorService io = Executors.newCachedThreadPool();
    final ArchiveFetch fetch = new ArchiveFetch();
    /** "id/file" whose first bytes were checked and are the video the name says (VideoGuard). */
    private final Set<String> verified = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final java.util.concurrent.ScheduledExecutorService ticker = Executors.newSingleThreadScheduledExecutor();
    private boolean sessionPaused, tickerOn;
    private static final int FILL_BELOW = 64 * 1024;   // bytes/s: below this for FILL_AFTER, fetch pieces over HTTP
    private static final long FILL_AFTER = 6000;
    private static final int FILL_PARALLEL = 3;
    private final Map<String, Item> items = new LinkedHashMap<>();
    private boolean started;

    private TorrentEngine(Context c) {
        File ext = c.getExternalFilesDir("films");
        dataDir = ext != null ? ext : new File(c.getFilesDir(), "films");
        torrentDir = new File(c.getFilesDir(), "torrents");
        //noinspection ResultOfMethodCallIgnored
        dataDir.mkdirs();
        //noinspection ResultOfMethodCallIgnored
        torrentDir.mkdirs();
    }

    // ---- Session ------------------------------------------------------------------------------------------------

    synchronized void start() {
        if (started) { session.resume(); return; }
        started = true;
        SettingsPack sp = new SettingsPack()
                .connectionsLimit(200)
                .uploadRateLimit(512 * 1024)        // share back, but never starve the TV's own streaming
                .activeDhtLimit(40)
                .enableDht(true)
                // Give up on peers that sit on a request sooner (defaults 20 s and 60 s): when streaming, a piece
                // stuck with a dead peer holds up playback until it is re-requested from someone else.
                .setInteger(com.frostwire.jlibtorrent.swig.settings_pack.int_types.piece_timeout.swigValue(), 8)
                .setInteger(com.frostwire.jlibtorrent.swig.settings_pack.int_types.request_timeout.swigValue(), 12)
                // a fixed port (libtorrent tries the next ones if it's taken); port 0 fails to bind on some builds
                .listenInterfaces("0.0.0.0:6881,[::]:6881");
        session.start(new SessionParams(sp));
        if (!tickerOn) {
            tickerOn = true;
            ticker.scheduleWithFixedDelay(() -> {
                try { fill(); } catch (Throwable t) { Log.w(TAG, "fill", t); }
            }, 2, 1, java.util.concurrent.TimeUnit.SECONDS);
        }
        restore();
        Log.i(TAG, "torrent session started; data in " + dataDir);
    }

    /** The app left the screen: no traffic in the background (TVs kill background apps anyway). */
    synchronized void pauseAll() { if (started) { session.pause(); sessionPaused = true; } }

    synchronized void resumeAll() { if (started) { session.resume(); sessionPaused = false; } }

    synchronized void stop() {
        if (!started) return;
        save();
        session.stop();
        started = false;
    }

    // ---- Page API -------------------------------------------------------------------------------------------------

    /** Resolve only metadata, asynchronously; every file stays IGNORE until Play or Save. */
    synchronized boolean prepare(String id, String magnet, String info) {
        if (id == null || !id.matches("ts-[a-f0-9]{40}") || magnet == null || magnet.length() > 16384) return false;
        if (!magnet.startsWith("magnet:?")) return false;
        android.net.Uri uri = android.net.Uri.parse("https://magnet/?" + magnet.substring(8));
        if (!uri.getQueryParameters("xt").contains("urn:btih:" + id.substring(3))) return false;
        for (Item old : new ArrayList<>(items.values())) {
            if (!old.id.equals(id) && !old.magnet.isEmpty() && old.wanted.isEmpty()) remove(old.id);
        }
        Item it = items.get(id);
        if (it == null) {
            it = new Item(id);
            it.added = System.currentTimeMillis();
            items.put(id, it);
        }
        it.magnet = magnet;
        it.info = info == null ? "{}" : info;
        if (it.ti == null && (!it.fetchStarted || "error".equals(it.phase))) fetchTorrent(it);
        save();
        return true;
    }

    synchronized String torrentFiles(String id) {
        try {
            Item it = items.get(id);
            if (it == null) return "{}";
            JSONArray files = new JSONArray();
            if (it.ti != null) {
                FileStorage fs = it.ti.files();
                for (int i = 0; i < fs.numFiles(); i++) {
                    String path = fs.filePath(i).replace('\\', '/');
                    if (VideoGuard.isVideoName(path) && !it.blocked.containsKey(path))
                        files.put(new JSONObject().put("name", path).put("size", fs.fileSize(i)));
                }
            }
            return new JSONObject().put("phase", it.phase).put("error", it.error).put("files", files).toString();
        } catch (Exception e) { return "{}"; }
    }

    private File dataRoot(Item it) { return it.magnet.isEmpty() ? dataDir : new File(dataDir, it.id); }

    /**
     * Start (or continue) the item and make `file` the one to download first and stream. False, and nothing
     * downloads, when the file isn't a video by name (VideoGuard) or was already found not to be one.
     */
    synchronized boolean open(final String id, final String file, String info) {
        if (!allowed(id, file)) return false;
        Item it = items.get(id);
        if (it == null) {
            it = new Item(id);
            it.added = System.currentTimeMillis();
            items.put(id, it);
        }
        if (info != null && info.length() > 2) it.info = info;
        it.wanted.add(file);
        it.playing = file;
        it.paused = false;
        it.flagsSet = false;
        if (it.ti != null) applyPriorities(it);
        else if (!it.fetchStarted || "error".equals(it.phase)) fetchTorrent(it);
        save();
        return true;
    }

    /** Keep a file for offline viewing without streaming it now. False when it isn't a video (see open). */
    synchronized boolean keep(String id, String file, String info) {
        if (!allowed(id, file)) return false;
        Item it = items.get(id);
        if (it == null) {
            it = new Item(id);
            it.added = System.currentTimeMillis();
            items.put(id, it);
        }
        if (info != null && info.length() > 2) it.info = info;
        it.wanted.add(file);
        if (it.playing == null) it.playing = file;
        it.paused = false;
        if (it.ti != null) applyPriorities(it);
        else if (!it.fetchStarted || "error".equals(it.phase)) fetchTorrent(it);
        save();
        return true;
    }

    private boolean allowed(String id, String file) {
        String why = VideoGuard.rejectName(file);
        Item it = items.get(id);
        if (why == null && it != null) why = it.blocked.get(file);
        if (why != null) Log.w(TAG, "refused " + id + "/" + file + ": " + why);
        return why == null;
    }

    boolean isVerified(String id, String file) { return verified.contains(id + "/" + file); }

    void markVerified(String id, String file) { verified.add(id + "/" + file); }

    /**
     * The file's first bytes aren't the video its name says: stop downloading it, delete it from the TV and never
     * fetch it again. When nothing else of the item is wanted, the item stays as an error (so Saved can say why)
     * with nothing on disk.
     */
    synchronized void reject(String id, String file, String why) {
        Item it = items.get(id);
        if (it == null) return;
        Log.w(TAG, "blocked " + id + "/" + file + ": " + why);
        it.blocked.put(file, why);
        it.wanted.remove(file);
        if (file.equals(it.playing)) it.playing = it.wanted.isEmpty() ? null : it.wanted.iterator().next();
        File onDisk = null;
        if (it.ti != null) {
            int idx = fileIndex(it.ti, file);
            if (idx >= 0) onDisk = new File(dataRoot(it), it.ti.files().filePath(idx));
            applyPriorities(it);
        }
        if (it.wanted.isEmpty()) {
            it.phase = "error";
            it.error = "Not a real video (" + why + "), so Matinee deleted it.";
            TorrentHandle th = handle(it);
            if (th != null) th.pause();
        }
        if (onDisk != null && onDisk.exists() && !onDisk.delete()) Log.w(TAG, "couldn't delete " + onDisk);
        if (!it.wanted.isEmpty()) {
            // Other files of the item stay. libtorrent still counts the deleted file's pieces as here and would fail
            // (pausing the whole torrent) the first time it read one: re-hash so it forgets them. They are IGNORE, so
            // they never download again.
            TorrentHandle th = handle(it);
            if (th != null) th.forceRecheck();
        }
        save();
    }

    synchronized void pause(String id) {
        Item it = items.get(id);
        if (it == null) return;
        it.paused = true;
        TorrentHandle th = handle(it);
        if (th != null) th.pause();
        save();
    }

    synchronized void resume(String id) {
        Item it = items.get(id);
        if (it == null) return;
        it.paused = false;
        TorrentHandle th = handle(it);
        if (th != null) th.resume();
        else if (it.ti == null && (!it.fetchStarted || "error".equals(it.phase))) fetchTorrent(it);
        save();
    }

    /**
     * Stop wanting one file (a film or episode that was streamed but not saved). When nothing of the item is
     * wanted any more, the whole item and its files go; otherwise the file is set to IGNORE so no more of it
     * downloads (libtorrent keeps what it already has until the item is removed).
     */
    synchronized void drop(String id, String file) {
        Item it = items.get(id);
        if (it == null) return;
        it.wanted.remove(file);
        if (it.wanted.isEmpty()) {
            remove(id);
            return;
        }
        if (file.equals(it.playing)) it.playing = it.wanted.iterator().next();
        if (it.ti != null) applyPriorities(it);
        save();
    }

    /** Remove the item and delete its downloaded files. */
    synchronized void remove(String id) {
        Item it = items.remove(id);
        if (it == null) return;
        fetch.forget(id);
        TorrentHandle th = handle(it);
        if (th != null) session.remove(th, SessionHandle.DELETE_FILES);
        else deleteTree(new File(dataDir, id)); // never added (torrent fetch failed): drop any leftovers
        //noinspection ResultOfMethodCallIgnored
        new File(torrentDir, id + ".torrent").delete();
        save();
    }

    /** Status of every item, for the page (polled about once a second). */
    synchronized String status() {
        JSONArray out = new JSONArray();
        for (Item it : items.values()) {
            if (it.wanted.isEmpty()) continue; // inspecting metadata does not create a saved download
            try {
                out.put(itemJson(it));
            } catch (Exception e) {
                Log.w(TAG, "status " + it.id, e);
            }
        }
        return out.toString();
    }

    synchronized String storage() {
        long used = sizeOf(dataDir);
        long free = 0, total = 0;
        try {
            StatFs fs = new StatFs(dataDir.getPath());
            free = fs.getAvailableBytes();
            total = fs.getTotalBytes();
        } catch (Exception ignored) {
        }
        try {
            return new JSONObject().put("used", used).put("free", free).put("total", total).put("available", total > 0).toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    // ---- For StreamServer ---------------------------------------------------------------------------------------

    static final class Source {
        String id;       // the Internet Archive identifier (also the torrent's name)
        TorrentHandle th;
        TorrentInfo ti;
        int index;
        long size;
        long offset;     // file's offset in the torrent's byte stream
        int pieceLength;
        File path;
        boolean archive;
    }

    synchronized Source source(String id, String file) {
        Item it = items.get(id);
        if (it == null || it.ti == null || !VideoGuard.isVideoName(file) || it.blocked.containsKey(file)) return null;
        TorrentHandle th = handle(it);
        if (th == null) return null;
        int idx = fileIndex(it.ti, file);
        if (idx < 0) return null;
        FileStorage fs = it.ti.files();
        Source s = new Source();
        s.id = id;
        s.archive = it.magnet.isEmpty();
        s.th = th;
        s.ti = it.ti;
        s.index = idx;
        s.size = fs.fileSize(idx);
        s.offset = fs.fileOffset(idx);
        s.pieceLength = it.ti.pieceLength();
        s.path = new File(dataRoot(it), fs.filePath(idx));
        if (!file.equals(it.playing) || !it.wanted.contains(file)) { // the player moved to another episode
            it.wanted.add(file);
            it.playing = file;
            applyPriorities(it);
        }
        return s;
    }

    // ---- Internals ------------------------------------------------------------------------------------------------

    private void fetchTorrent(final Item it) {
        it.fetchStarted = true;
        it.phase = "fetching";
        it.error = "";
        io.execute(() -> {
            try {
                File cached = new File(torrentDir, it.id + ".torrent");
                byte[] bytes = cached.isFile() ? readFile(cached) : !it.magnet.isEmpty()
                        ? session.fetchMagnet(it.magnet, 60)
                        : httpGet("https://archive.org/download/" + it.id + "/" + it.id + "_archive.torrent");
                if (bytes == null) throw new Exception("No peers supplied torrent metadata. Try again later.");
                TorrentInfo ti = new TorrentInfo(bytes);
                if (!it.magnet.isEmpty() && !it.id.equals("ts-" + ti.infoHash().toHex())) throw new Exception("Torrent hash mismatch");
                File root = dataRoot(it);
                for (int i = 0; i < ti.numFiles(); i++) {
                    if (!new File(root, ti.files().filePath(i)).getCanonicalPath().startsWith(root.getCanonicalPath() + File.separator))
                        throw new Exception("Unsafe torrent file path");
                }
                synchronized (TorrentEngine.this) {
                    if (items.get(it.id) != it) return; // removed meanwhile
                    if (!cached.isFile()) writeFile(cached, bytes);
                    it.ti = ti;
                    addToSession(it);
                    it.phase = "ready";
                    save();
                }
            } catch (Exception e) {
                Log.w(TAG, "torrent for " + it.id, e);
                it.error = "Couldn't get the torrent " + (it.magnet.isEmpty() ? "from archive.org " : "from peers ") + "(" + e.getClass().getSimpleName()
                        + (e.getMessage() != null ? ": " + e.getMessage() : "") + ")";
                it.phase = "error";
            }
        });
    }

    private void addToSession(Item it) {
        Priority[] pr = priorities(it);
        File root = dataRoot(it);
        root.mkdirs();
        session.download(it.ti, root, null, pr, null);
        it.flagsSet = false;
        handle(it);
    }

    /** The torrent's handle, once libtorrent has added it (adding is asynchronous). */
    private TorrentHandle handle(Item it) {
        if (it.ti == null) return null;
        TorrentHandle th = it.th;
        if (th == null || !th.isValid()) {
            th = session.find(it.ti.infoHash());
            if (th == null || !th.isValid()) return null;
            it.th = th;
            it.flagsSet = false;
        }
        if (!it.flagsSet) {
            it.flagsSet = true;
            th.setFlags(TorrentFlags.SEQUENTIAL_DOWNLOAD);
            th.prioritizeFiles(priorities(it));
            if (it.paused) th.pause(); else th.resume();
            frontAndBack(it, th);
        }
        return th;
    }

    private void applyPriorities(Item it) {
        TorrentHandle th = handle(it);
        if (th != null) {
            th.prioritizeFiles(priorities(it));
            frontAndBack(it, th);
            if (!it.paused) th.resume();
        }
    }

    private Priority[] priorities(Item it) {
        int n = it.ti.numFiles();
        Priority[] p = new Priority[n];
        for (int i = 0; i < n; i++) p[i] = Priority.IGNORE;
        for (String f : it.wanted) {
            if (!VideoGuard.isVideoName(f) || it.blocked.containsKey(f)) continue; // everything else stays IGNORE: never written
            int i = fileIndex(it.ti, f);
            if (i >= 0) p[i] = f.equals(it.playing) ? Priority.SEVEN : Priority.NORMAL;
        }
        return p;
    }

    /** Ask for the first and last pieces of the playing file first: MP4 players read the index (moov) from either end. */
    private void frontAndBack(Item it, TorrentHandle th) {
        if (it.playing == null) return;
        int idx = fileIndex(it.ti, it.playing);
        if (idx < 0) return;
        FileStorage fs = it.ti.files();
        long size = fs.fileSize(idx);
        if (size <= 0) return;
        int first = it.ti.mapFile(idx, 0, 1).piece();
        int last = it.ti.mapFile(idx, size - 1, 1).piece();
        for (int i = 0; i < 4 && first + i <= last; i++) if (!th.havePiece(first + i)) th.setPieceDeadline(first + i, 400 + i * 200);
        for (int i = 0; i < 2 && last - i > first + 3; i++) if (!th.havePiece(last - i)) th.setPieceDeadline(last - i, 600 + i * 200);
    }

    static int fileIndex(TorrentInfo ti, String name) {
        FileStorage fs = ti.files();
        for (int i = 0; i < fs.numFiles(); i++) {
            String p = fs.filePath(i).replace('\\', '/');
            if (p.equals(name) || p.endsWith("/" + name)) return i;
        }
        return -1;
    }

    private JSONObject itemJson(Item it) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", it.id);
        o.put("info", new JSONObject(it.info));
        o.put("added", it.added);
        o.put("paused", it.paused);
        o.put("phase", it.phase);
        o.put("error", it.error);
        o.put("playing", it.playing == null ? "" : it.playing);
        JSONArray files = new JSONArray();
        long wantedSize = 0, wantedDone = 0;
        TorrentHandle th = handle(it);
        if (it.ti != null) {
            FileStorage fs = it.ti.files();
            long[] prog = th != null ? th.fileProgress() : null;
            for (String f : it.wanted) {
                int i = fileIndex(it.ti, f);
                if (i < 0) continue;
                long size = fs.fileSize(i), done = prog != null && i < prog.length ? prog[i] : 0;
                wantedSize += size;
                wantedDone += done;
                files.put(new JSONObject().put("name", f).put("size", size).put("done", done));
            }
        } else {
            for (String f : it.wanted) files.put(new JSONObject().put("name", f).put("size", 0).put("done", 0));
        }
        o.put("files", files);
        o.put("blocked", new JSONObject(it.blocked));
        o.put("size", wantedSize);
        o.put("done", wantedDone);
        if (th != null) {
            TorrentStatus st = th.status();
            o.put("state", st.state().name().toLowerCase());
            o.put("rate", st.downloadRate());
            o.put("up", st.uploadRate());
            o.put("peers", st.numPeers());
            o.put("seeds", st.numSeeds());
            o.put("http", fetch.rate(it.id));
        } else {
            o.put("state", it.ti == null ? it.phase : "adding");
            o.put("rate", 0).put("up", 0).put("peers", 0).put("seeds", 0).put("http", 0);
        }
        return o;
    }

    private void save() {
        try {
            JSONArray a = new JSONArray();
            for (Item it : items.values()) {
                JSONArray w = new JSONArray();
                for (String f : it.wanted) w.put(f);
                a.put(new JSONObject().put("id", it.id).put("magnet", it.magnet).put("info", new JSONObject(it.info)).put("wanted", w)
                        .put("playing", it.playing == null ? "" : it.playing).put("added", it.added)
                        .put("paused", it.paused).put("blocked", new JSONObject(it.blocked)));
            }
            writeFile(new File(torrentDir, "index.json"), a.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            Log.w(TAG, "save index", e);
        }
    }

    private void restore() {
        File f = new File(torrentDir, "index.json");
        if (!f.isFile()) return;
        try {
            JSONArray a = new JSONArray(new String(readFile(f), StandardCharsets.UTF_8));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                Item it = new Item(o.getString("id"));
                it.magnet = o.optString("magnet", "");
                it.info = o.optJSONObject("info") != null ? o.getJSONObject("info").toString() : "{}";
                JSONArray w = o.optJSONArray("wanted");
                JSONObject bl = o.optJSONObject("blocked");
                if (bl != null) for (java.util.Iterator<String> k = bl.keys(); k.hasNext(); ) { String f2 = k.next(); it.blocked.put(f2, bl.getString(f2)); }
                if (w != null) for (int j = 0; j < w.length(); j++) {
                    String f2 = w.getString(j);
                    if (VideoGuard.isVideoName(f2) && !it.blocked.containsKey(f2)) it.wanted.add(f2);
                }
                if (!it.magnet.isEmpty() && it.wanted.isEmpty()) continue;
                String p = o.optString("playing", "");
                it.playing = p.isEmpty() ? null : p;
                it.added = o.optLong("added", System.currentTimeMillis());
                it.paused = o.optBoolean("paused", false);
                items.put(it.id, it);
                fetchTorrent(it); // reads the cached .torrent; libtorrent re-checks the pieces already on disk
            }
            Log.i(TAG, "restored " + a.length() + " item(s)");
        } catch (Exception e) {
            Log.w(TAG, "restore index", e);
        }
    }

    /**
     * Every second: a title that has downloaded slower than FILL_BELOW for FILL_AFTER gets its next missing pieces
     * from archive.org over HTTP (ArchiveFetch), the playing file first, starting where the player is reading.
     * BitTorrent peers and web seeds keep working alongside; whichever delivers a piece first wins.
     */
    private synchronized void fill() {
        if (!started || sessionPaused) return;
        long now = System.currentTimeMillis();
        int budget = FILL_PARALLEL - fetch.running();
        for (Item it : items.values()) {
            if (it.paused || it.ti == null || it.wanted.isEmpty()) { it.slowSince = 0; continue; }
            TorrentHandle th = handle(it);
            if (th == null || !th.isValid()) continue;
            if (checkHeads(it, th)) continue; // a file was rejected: priorities changed
            if (!it.magnet.isEmpty()) continue; // Archive HTTP assistance only applies to Archive items
            TorrentStatus st = th.status();
            TorrentStatus.State state = st.state();
            if (state == TorrentStatus.State.FINISHED || state == TorrentStatus.State.SEEDING
                    || state == TorrentStatus.State.CHECKING_FILES || state == TorrentStatus.State.CHECKING_RESUME_DATA) { it.slowSince = 0; continue; }
            if (st.downloadRate() >= FILL_BELOW) { it.slowSince = 0; continue; } // BitTorrent alone is keeping up
            if (it.slowSince == 0) { it.slowSince = now; continue; }
            if (now - it.slowSince < FILL_AFTER || budget <= 0) continue;
            java.util.List<String> order = new java.util.ArrayList<>();
            if (it.playing != null && it.wanted.contains(it.playing)) order.add(it.playing);
            for (String f : it.wanted) if (!f.equals(it.playing)) order.add(f);
            outer:
            for (String f : order) {
                int idx = fileIndex(it.ti, f);
                if (idx < 0) continue;
                FileStorage fs = it.ti.files();
                if (fs.fileSize(idx) == 0) continue;
                int first = it.ti.mapFile(idx, 0, 1).piece(), last = it.ti.mapFile(idx, fs.fileSize(idx) - 1, 1).piece();
                Integer at = f.equals(it.playing) ? fetch.readAt.get(it.id) : null;
                int from = at != null && at >= first && at <= last ? at : first;
                for (int pass = 0; pass < 2; pass++) { // from the reading position to the end, then the start
                    int a = pass == 0 ? from : first, b = pass == 0 ? last : from - 1;
                    for (int p = a; p <= b; p++) {
                        if (th.havePiece(p)) continue;
                        if (fetch.piece(it.id, th, it.ti, p) && --budget <= 0) break outer;
                    }
                }
            }
        }
    }

    /**
     * As soon as the first bytes of a wanted file are on disk (streamed or only saved), check they are the video the
     * name says. True when a file was rejected.
     */
    private boolean checkHeads(Item it, TorrentHandle th) {
        FileStorage fs = it.ti.files();
        for (String f : new java.util.ArrayList<>(it.wanted)) {
            if (isVerified(it.id, f)) continue;
            int idx = fileIndex(it.ti, f);
            if (idx < 0) continue;
            long size = fs.fileSize(idx);
            if (size <= 0) continue;
            int first = it.ti.mapFile(idx, 0, 1).piece(), last = it.ti.mapFile(idx, Math.min(31, size - 1), 1).piece();
            boolean have = true;
            for (int p = first; p <= last && have; p++) have = th.havePiece(p);
            if (!have) continue;
            File file = new File(dataRoot(it), fs.filePath(idx));
            byte[] head = new byte[32];
            int n = 0;
            try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(file, "r")) {
                while (n < head.length) { int r = raf.read(head, n, head.length - n); if (r < 0) break; n += r; }
            } catch (Exception e) {
                continue; // libtorrent hasn't flushed it yet: next tick
            }
            String why = VideoGuard.rejectContent(f, head, n);
            if (why == null) { markVerified(it.id, f); continue; }
            reject(it.id, f, why);
            return true;
        }
        return false;
    }

    // ---- Small helpers ----------------------------------------------------------------------------------------

    private static byte[] httpGet(String url) throws Exception {
        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", "Matinee/1.0 (Android TV)");
            int code = c.getResponseCode();
            if (code / 100 == 3) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new Exception("redirect without location");
                url = new URL(new URL(url), loc).toString(); // archive.org redirects to a data node, sometimes http<->https
                continue;
            }
            if (code != 200) {
                c.disconnect();
                throw new Exception("HTTP " + code);
            }
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                for (int r; (r = in.read(buf)) > 0; ) {
                    bo.write(buf, 0, r);
                    if (bo.size() > 16 * 1024 * 1024) throw new Exception("torrent file too large");
                }
                return bo.toByteArray();
            } finally {
                c.disconnect();
            }
        }
        throw new Exception("too many redirects");
    }

    private static byte[] readFile(File f) throws Exception {
        try (FileInputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            for (int r; (r = in.read(buf)) > 0; ) bo.write(buf, 0, r);
            return bo.toByteArray();
        }
    }

    private static void writeFile(File f, byte[] b) throws Exception {
        File tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(b);
        }
        if (!tmp.renameTo(f)) throw new Exception("rename " + tmp);
    }

    private static long sizeOf(File f) {
        if (f.isFile()) return f.length();
        long n = 0;
        File[] list = f.listFiles();
        if (list != null) for (File c : list) n += sizeOf(c);
        return n;
    }

    private static void deleteTree(File f) {
        File[] list = f.listFiles();
        if (list != null) for (File c : list) deleteTree(c);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    List<String> ids() {
        synchronized (this) {
            return new ArrayList<>(items.keySet());
        }
    }
}
