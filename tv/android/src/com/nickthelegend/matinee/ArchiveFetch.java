package com.nickthelegend.matinee;

import android.util.Log;

import com.frostwire.jlibtorrent.FileSlice;
import com.frostwire.jlibtorrent.FileStorage;
import com.frostwire.jlibtorrent.TorrentHandle;
import com.frostwire.jlibtorrent.TorrentInfo;

import java.io.EOFException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayDeque;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Fetches single torrent pieces straight from the Internet Archive over HTTP and hands them to libtorrent, which
 * hash-checks them like data from any peer.
 *
 * The Archive's torrents list its own servers as web seeds, but libtorrent can stall on them: a request held by a
 * BitTorrent peer that never delivers blocks the piece until it times out, and a dead data node in the web-seed list
 * is retried only every so often. archive.org/download/<id>/<file> always redirects to a live server, so a piece
 * fetched this way arrives as fast as plain HTTP streaming would. Used for the piece the player waits on
 * (StreamServer) and, by the engine, for any title whose torrent has gone quiet.
 */
final class ArchiveFetch {
    private static final String TAG = "Matinee";
    static volatile boolean DEBUG = false;

    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private final Set<String> inFlight = ConcurrentHashMap.newKeySet();       // "id#piece"
    private final Map<String, Long> failedAt = new ConcurrentHashMap<>();     // "id#piece" -> time of last failure
    private final Map<String, String> resolved = new ConcurrentHashMap<>();   // archive.org URL -> data-node URL
    private final Map<String, ArrayDeque<long[]>> recent = new ConcurrentHashMap<>(); // id -> (time, bytes) of fetches
    /** The piece each title's player last read, so background fetching starts where the viewer is. */
    final Map<String, Integer> readAt = new ConcurrentHashMap<>();

    int running() { return inFlight.size(); }

    /** Bytes per second fetched over HTTP for this title in the last 6 seconds. */
    long rate(String id) {
        ArrayDeque<long[]> q = recent.get(id);
        if (q == null) return 0;
        long now = System.currentTimeMillis(), sum = 0;
        synchronized (q) {
            while (!q.isEmpty() && now - q.peekFirst()[0] > 6000) q.pollFirst();
            for (long[] e : q) sum += e[1];
        }
        return sum / 6;
    }

    /** Queue a fetch of this piece unless we have it, it is already in flight, or it failed in the last 15 s. */
    boolean piece(final String id, final TorrentHandle th, final TorrentInfo ti, final int piece) {
        if (piece < 0 || piece >= ti.numPieces() || !th.isValid() || th.havePiece(piece)) return false;
        final String key = id + "#" + piece;
        Long failed = failedAt.get(key);
        if (failed != null && System.currentTimeMillis() - failed < 15000) return false;
        if (!inFlight.add(key)) return false;
        pool.execute(() -> {
            long t0 = System.currentTimeMillis();
            try {
                if (!th.isValid() || th.havePiece(piece)) return;
                int len = ti.pieceSize(piece);
                byte[] data = new byte[len];
                int at = 0;
                FileStorage fs = ti.files();
                for (FileSlice sl : ti.mapBlock(piece, 0, len)) {
                    int n = (int) sl.size();
                    if (!fs.padFileAt(sl.fileIndex())) {
                        String p = fs.filePath(sl.fileIndex()).replace('\\', '/');
                        int cut = p.indexOf('/');
                        String name = cut >= 0 ? p.substring(cut + 1) : p; // files sit under the torrent's name, the item id
                        rangeGet("https://archive.org/download/" + enc(id) + "/" + encPath(name), sl.offset(), n, data, at);
                    }
                    at += n;
                }
                if (th.isValid() && !th.havePiece(piece)) th.addPiece(piece, data);
                failedAt.remove(key);
                ArrayDeque<long[]> q = recent.computeIfAbsent(id, k -> new ArrayDeque<>());
                synchronized (q) { q.addLast(new long[]{System.currentTimeMillis(), len}); }
                if (DEBUG) Log.d("MatineeStream", "http piece " + id + "#" + piece + " (" + len + " bytes) in " + (System.currentTimeMillis() - t0) + " ms");
            } catch (Exception e) {
                failedAt.put(key, System.currentTimeMillis());
                Log.w(TAG, "http piece " + key + ": " + e);
            } finally {
                inFlight.remove(key);
            }
        });
        return true;
    }

    void forget(String id) {
        recent.remove(id);
        readAt.remove(id);
    }

    private void rangeGet(String url, long off, int n, byte[] dst, int at) throws Exception {
        final String start = url;
        String cached = resolved.get(start);
        if (cached != null) url = cached;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(20000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", "Matinee/1.0 (Android TV)");
            c.setRequestProperty("Range", "bytes=" + off + "-" + (off + n - 1));
            int code;
            try {
                code = c.getResponseCode();
            } catch (Exception e) {
                c.disconnect();
                if (cached != null && url.equals(cached)) { // that data node went away: ask archive.org again
                    resolved.remove(start);
                    cached = null;
                    url = start;
                    continue;
                }
                throw e;
            }
            if (code / 100 == 3) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new Exception("redirect without location");
                url = new URL(new URL(url), loc).toString();
                continue;
            }
            if (code != 206) { // a 200 would be the whole film
                c.disconnect();
                resolved.remove(start);
                throw new Exception("HTTP " + code);
            }
            resolved.put(start, url);
            try (InputStream in = c.getInputStream()) {
                int got = 0;
                while (got < n) {
                    int r = in.read(dst, at + got, n - got);
                    if (r < 0) break;
                    got += r;
                }
                if (got < n) throw new EOFException("short range " + got + "/" + n);
            } finally {
                c.disconnect();
            }
            return;
        }
        throw new Exception("too many redirects");
    }

    private static String enc(String s) throws Exception { return URLEncoder.encode(s, "UTF-8").replace("+", "%20"); }

    private static String encPath(String p) throws Exception {
        StringBuilder b = new StringBuilder();
        for (String seg : p.split("/")) {
            if (b.length() > 0) b.append('/');
            b.append(enc(seg));
        }
        return b.toString();
    }
}
