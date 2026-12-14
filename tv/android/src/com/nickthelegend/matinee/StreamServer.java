package com.nickthelegend.matinee;

import android.util.Log;

import com.frostwire.jlibtorrent.TorrentHandle;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Serves a file of a torrent that is still downloading to the page's <video> element, over plain HTTP on
 * 127.0.0.1 only:  GET /s/<archive id>/<file name, URL-encoded>  with Range support.
 *
 * The player asks for byte ranges; for each range this sets piece deadlines just ahead of the read position
 * (libtorrent then fetches those pieces first, from peers or the archive.org web seed) and blocks until each piece
 * is on disk before sending its bytes. Seeking simply becomes a new range request somewhere else.
 */
final class StreamServer implements Runnable {
    private static final String TAG = "Matinee";
    private static final String LOG = "MatineeStream";
    /** Request timing in logcat; MainActivity turns it on for debuggable builds only. */
    static volatile boolean DEBUG = false;
    private static final java.util.concurrent.atomic.AtomicInteger REQS = new java.util.concurrent.atomic.AtomicInteger();
    private static final int AHEAD = 12;               // pieces asked for ahead of the read position
    private static final long PIECE_WAIT_MS = 180_000; // give up on a range after this long without its piece
    private static final long ASSIST_AFTER_MS = 2500;  // then fetch a piece the player waits for straight from archive.org

    private final TorrentEngine engine;
    private final ServerSocket server;
    private final ExecutorService pool = Executors.newCachedThreadPool();

    StreamServer(TorrentEngine engine) throws Exception {
        this.engine = engine;
        this.server = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
        Thread t = new Thread(this, "matinee-stream");
        t.setDaemon(true);
        t.start();
    }

    int port() { return server.getLocalPort(); }

    @Override
    public void run() {
        while (!server.isClosed()) {
            try {
                final Socket s = server.accept();
                pool.execute(() -> serve(s));
            } catch (Exception e) {
                if (!server.isClosed()) Log.w(TAG, "accept", e);
            }
        }
    }

    private void serve(Socket sock) {
        try (Socket s = sock) {
            s.setSoTimeout(30000);
            BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.ISO_8859_1));
            String request = in.readLine();
            if (request == null) return;
            String range = null;
            for (String h; (h = in.readLine()) != null && !h.isEmpty(); ) {
                if (h.regionMatches(true, 0, "Range:", 0, 6)) range = h.substring(6).trim();
            }
            String[] parts = request.split(" ");
            if (parts.length < 2) return;
            boolean head = "HEAD".equals(parts[0]);
            String path = parts[1];
            int q = path.indexOf('?');
            if (q >= 0) path = path.substring(0, q);
            OutputStream out = s.getOutputStream();

            // /s/<id>/<file>
            if (DEBUG && path.startsWith("/debug/")) { debug(path.substring(7), out); return; }
            if (!path.startsWith("/s/")) { status(out, 404, "Not found"); return; }
            String rest = path.substring(3);
            int slash = rest.indexOf('/');
            if (slash <= 0) { status(out, 404, "Not found"); return; }
            String id = URLDecoder.decode(rest.substring(0, slash), "UTF-8");
            String file = URLDecoder.decode(rest.substring(slash + 1), "UTF-8");
            String badName = VideoGuard.rejectName(file);
            if (badName != null) { status(out, 415, "Only video files are streamed (" + badName + ")"); return; }

            TorrentEngine.Source src = null;
            for (int i = 0; i < 100 && src == null; i++) { // the torrent may still be loading: wait up to 20 s
                src = engine.source(id, file);
                if (src == null) Thread.sleep(200);
            }
            if (src == null) { status(out, 503, "Torrent not ready"); return; }
            String badContent = checkHead(src, file);
            if (badContent != null) { status(out, 415, "Not a video (" + badContent + ")"); return; }

            long size = src.size, start = 0, end = size - 1;
            boolean partial = false;
            if (range != null && range.startsWith("bytes=")) {
                String r = range.substring(6).split(",")[0].trim();
                int dash = r.indexOf('-');
                try {
                    if (dash == 0) { // suffix: last N bytes
                        long n = Long.parseLong(r.substring(1));
                        start = Math.max(0, size - n);
                    } else {
                        start = Long.parseLong(r.substring(0, dash));
                        if (dash < r.length() - 1) end = Math.min(size - 1, Long.parseLong(r.substring(dash + 1)));
                    }
                    partial = true;
                } catch (NumberFormatException e) {
                    start = 0;
                    end = size - 1;
                }
                if (start >= size || start > end) {
                    String h = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + size
                            + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    out.write(h.getBytes(StandardCharsets.ISO_8859_1));
                    return;
                }
            }
            long length = end - start + 1;
            StringBuilder h = new StringBuilder();
            h.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
            h.append("Content-Type: ").append(mime(file)).append("\r\n");
            h.append("Accept-Ranges: bytes\r\n");
            h.append("Content-Length: ").append(length).append("\r\n");
            if (partial) h.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(size).append("\r\n");
            h.append("Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n");
            out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1));
            if (head) return;

            final int n = REQS.incrementAndGet();
            final long t0 = System.currentTimeMillis();
            if (DEBUG) Log.d(LOG, "#" + n + " " + file + " " + (range == null ? "(no range)" : range) + " -> " + start + "-" + end);
            long sent = 0;
            try {
                sent = send(src, start, end, out, n, t0);
            } finally {
                if (DEBUG) Log.d(LOG, "#" + n + " done " + sent + " bytes in " + (System.currentTimeMillis() - t0) + " ms");
            }
        } catch (java.net.SocketException | java.net.SocketTimeoutException ignored) {
            // the player closed the connection (seek, next episode, Back): normal
        } catch (Exception e) {
            Log.w(TAG, "stream", e);
        }
    }

    private long send(TorrentEngine.Source src, long start, long end, OutputStream out, int n, long t0) throws Exception {
        TorrentHandle th = src.th;
        byte[] buf = new byte[64 * 1024];
        try (RandomAccessFile raf = waitForFile(src)) {
            long pos = start;
            boolean first = false;
            while (pos <= end) {
                int piece = src.ti.mapFile(src.index, pos, 1).piece();
                if (!th.havePiece(piece)) {
                    ahead(th, piece, src);
                    long w0 = System.currentTimeMillis();
                    while (!th.havePiece(piece)) {
                        long w = System.currentTimeMillis() - w0;
                        if (w > PIECE_WAIT_MS) throw new java.net.SocketTimeoutException("piece " + piece);
                        if (src.archive && w > ASSIST_AFTER_MS) { engine.fetch.piece(src.id, th, src.ti, piece); engine.fetch.piece(src.id, th, src.ti, piece + 1); }
                        Thread.sleep(60);
                    }
                    long waited = System.currentTimeMillis() - w0;
                    if (DEBUG && waited > 1500) Log.d(LOG, "#" + n + " waited " + waited + " ms for piece " + piece);
                }
                ahead(th, piece + 1, src); // keep the window ahead of the reader filled
                engine.fetch.readAt.put(src.id, piece);
                long pieceEndInFile = (long) (piece + 1) * src.pieceLength - src.offset; // first byte after this piece
                long chunkEnd = Math.min(end + 1, Math.min(pieceEndInFile, src.size));
                raf.seek(pos);
                while (pos < chunkEnd) {
                    int r = raf.read(buf, 0, (int) Math.min(buf.length, chunkEnd - pos));
                    if (r <= 0) throw new java.io.EOFException("short read at " + pos);
                    out.write(buf, 0, r);
                    pos += r;
                    if (!first) { first = true; if (DEBUG) Log.d(LOG, "#" + n + " first byte after " + (System.currentTimeMillis() - t0) + " ms"); }
                }
            }
            out.flush();
            return pos - start;
        }
    }

    /** Deadlines for the next AHEAD pieces of this file that are still missing, nearest first. */
    private static void ahead(TorrentHandle th, int from, TorrentEngine.Source src) {
        int last = src.ti.mapFile(src.index, src.size - 1, 1).piece();
        for (int i = 0, p = from; i < AHEAD && p <= last; i++, p++) {
            if (!th.havePiece(p)) th.setPieceDeadline(p, 250 + i * 250);
        }
    }

    /** libtorrent creates the file with its first piece. */
    /**
     * Before the first byte goes to the player: wait for the file's first 32 bytes and check they are the video its
     * name says (VideoGuard). Null when they are; otherwise the engine has deleted the file and this says why.
     */
    private String checkHead(TorrentEngine.Source src, String file) throws Exception {
        if (engine.isVerified(src.id, file)) return null;
        int first = src.ti.mapFile(src.index, 0, 1).piece();
        int last = src.ti.mapFile(src.index, Math.min(31, src.size - 1), 1).piece();
        long t0 = System.currentTimeMillis();
        for (int p = first; p <= last; p++) {
            ahead(src.th, p, src);
            while (!src.th.havePiece(p)) {
                long w = System.currentTimeMillis() - t0;
                if (w > PIECE_WAIT_MS) throw new java.net.SocketTimeoutException("first piece " + p);
                if (src.archive && w > ASSIST_AFTER_MS) engine.fetch.piece(src.id, src.th, src.ti, p);
                Thread.sleep(60);
            }
        }
        byte[] head = new byte[32];
        int n = 0;
        try (RandomAccessFile raf = waitForFile(src)) {
            while (n < head.length && n < src.size) { int r = raf.read(head, n, head.length - n); if (r < 0) break; n += r; }
        }
        String why = VideoGuard.rejectContent(file, head, n);
        if (why == null) engine.markVerified(src.id, file);
        else engine.reject(src.id, file, why);
        return why;
    }

    private RandomAccessFile waitForFile(TorrentEngine.Source src) throws Exception {
        long t0 = System.currentTimeMillis();
        int first = src.ti.mapFile(src.index, 0, 1).piece();
        while (!src.path.isFile()) {
            long w = System.currentTimeMillis() - t0;
            if (w > PIECE_WAIT_MS) throw new java.io.FileNotFoundException(src.path.getPath());
            ahead(src.th, first, src);
            if (src.archive && w > ASSIST_AFTER_MS) engine.fetch.piece(src.id, src.th, src.ti, first);
            Thread.sleep(100);
        }
        return new RandomAccessFile(src.path, "r");
    }

    /** Debug builds only: /debug/<id>/<file> shows which of the file's pieces are here, in flight and from whom. */
    private void debug(String rest, OutputStream out) throws Exception {
        int slash = rest.indexOf('/');
        String id = URLDecoder.decode(rest.substring(0, slash), "UTF-8");
        String file = URLDecoder.decode(rest.substring(slash + 1), "UTF-8");
        TorrentEngine.Source src = engine.source(id, file);
        StringBuilder b = new StringBuilder();
        if (src == null) b.append("no source");
        else {
            int first = src.ti.mapFile(src.index, 0, 1).piece(), last = src.ti.mapFile(src.index, src.size - 1, 1).piece();
            b.append("pieces ").append(first).append("-").append(last).append(" of ").append(src.ti.numPieces()).append('\n');
            StringBuilder have = new StringBuilder();
            int count = 0;
            for (int p = first; p <= last; p++) { boolean h = src.th.havePiece(p); if (h) count++; if (p < first + 80) have.append(h ? '#' : '.'); }
            b.append("have ").append(count).append("/").append(last - first + 1).append(" first80 ").append(have).append('\n');
            b.append("queue");
            for (com.frostwire.jlibtorrent.PartialPieceInfo q : src.th.getDownloadQueue())
                b.append(' ').append(q.pieceIndex()).append(':').append(q.finished()).append('/').append(q.requested()).append('/').append(q.blocksInPiece());
            b.append('\n').append("seeds ").append(src.th.urlSeeds()).append('\n');
            for (com.frostwire.jlibtorrent.PeerInfo pi : src.th.peerInfo())
                b.append("peer ").append(pi.ip()).append(' ').append(pi.client()).append(' ').append(pi.connectionType()).append(" down ").append(pi.downSpeed()).append('\n');
        }
        byte[] body = b.toString().getBytes(StandardCharsets.UTF_8);
        out.write(("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: " + body.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
        out.write(body);
    }

    private static void status(OutputStream out, int code, String text) throws Exception {
        byte[] body = text.getBytes(StandardCharsets.UTF_8);
        String h = "HTTP/1.1 " + code + " " + text + "\r\nContent-Type: text/plain\r\nContent-Length: " + body.length
                + "\r\nConnection: close\r\n\r\n";
        out.write(h.getBytes(StandardCharsets.ISO_8859_1));
        out.write(body);
    }

    private static String mime(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".mp4") || n.endsWith(".m4v")) return "video/mp4";
        if (n.endsWith(".webm")) return "video/webm";
        if (n.endsWith(".ogv")) return "video/ogg";
        if (n.endsWith(".mkv")) return "video/x-matroska";
        return "application/octet-stream";
    }
}
