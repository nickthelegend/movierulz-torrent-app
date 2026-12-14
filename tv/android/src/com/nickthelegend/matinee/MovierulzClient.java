package com.nickthelegend.matinee;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONObject;
import java.net.URL;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadPoolExecutor;

/** TV-owned HTML transport. Parsing happens in a detached DOM, never in a live site WebView. */
final class MovierulzClient {
    private static final String START = "https://www.5movierulz.mortgage";
    private final SharedPreferences prefs;
    private final ThreadPoolExecutor workers = (ThreadPoolExecutor) Executors.newFixedThreadPool(2);
    private final Map<String, Job> jobs = new LinkedHashMap<>();
    private final Map<String, Cached> cache = new LinkedHashMap<>();
    private String origin;
    private long sequence;
    private static final class Job {
        volatile boolean cancelled;
        volatile String result = "{\"phase\":\"loading\"}";
        Future<?> task;
    }
    private static final class Cached {
        final long at = System.currentTimeMillis();
        final String data;
        Cached(String data) { this.data = data; }
    }

    MovierulzClient(Context context) {
        prefs = context.getSharedPreferences("movierulz", Context.MODE_PRIVATE);
        origin = prefs.getString("origin", START);
        try { if (!allowed(new URL(origin))) origin = START; } catch (Exception e) { origin = START; }
    }

    static boolean allowed(URL url) {
        return ("https".equals(url.getProtocol()) || "http".equals(url.getProtocol()))
                && url.getUserInfo() == null && (url.getPort() == -1 || url.getPort() == 80 || url.getPort() == 443)
                && url.getHost().toLowerCase(java.util.Locale.ROOT).matches("(?:www\\.)?[0-9]*movierulz\\.[a-z]{2,24}(?:\\.[a-z]{2,10})?");
    }

    synchronized String origin() { return origin; }
    synchronized void clearCache() { cache.clear(); }

    synchronized String start(String path) {
        String id = "movie-" + (++sequence);
        Job job = new Job();
        jobs.put(id, job);
        while (jobs.size() > 8) cancel(jobs.keySet().iterator().next());
        try {
            if (path == null || path.length() > 2048) throw new Exception("Invalid movie URL");
            URL requested = new URL(new URL(origin), path);
            if (!allowed(requested)) throw new Exception("Only Movierulz movie URLs are supported");
            // Rebase cached links onto the most recent domain discovered through real HTTP redirects.
            URL url = new URL(origin + requested.getFile());
            String key = requested.getFile();
            Cached old = cache.get(key);
            if (old != null && System.currentTimeMillis() - old.at < 5 * 60_000) { job.result = old.data; return id; }
            job.task = workers.submit(() -> {
                try {
                    SiteHttp.Page page = SiteHttp.get(url, MovierulzClient::allowed, () -> job.cancelled);
                    String lower = page.html.toLowerCase(java.util.Locale.ROOT);
                    if (!lower.contains("movierulz") || !(lower.contains("boxed film") || lower.contains("entry-content") || lower.contains("id=\"main\"") || lower.contains("no movies")))
                        throw new Exception("Movierulz returned a challenge or an unexpected page");
                    String discovered = page.url.getProtocol() + "://" + page.url.getAuthority();
                    String result = new JSONObject().put("phase", "ready").put("url", page.url.toExternalForm())
                            .put("origin", discovered).put("html", page.html).toString();
                    synchronized (MovierulzClient.this) {
                        if (job.cancelled) return;
                        origin = discovered;
                        prefs.edit().putString("origin", origin).apply();
                        cache.put(key, new Cached(result));
                        while (cache.size() > 8) cache.remove(cache.keySet().iterator().next());
                        job.result = result;
                    }
                } catch (Exception e) {
                    try { job.result = new JSONObject().put("phase", "error").put("error", e.getMessage() == null ? "Could not reach Movierulz" : e.getMessage()).toString(); }
                    catch (Exception ignored) { job.result = "{\"phase\":\"error\"}"; }
                }
            });
        } catch (Exception e) {
            try { job.result = new JSONObject().put("phase", "error").put("error", e.getMessage()).toString(); } catch (Exception ignored) { }
        }
        return id;
    }

    synchronized String poll(String id) { Job job = jobs.get(id); return job == null ? "{\"phase\":\"cancelled\"}" : job.result; }
    synchronized void cancel(String id) {
        Job job = jobs.remove(id);
        if (job != null) { job.cancelled = true; if (job.task != null) job.task.cancel(true); }
        workers.purge();
    }
    synchronized void close() { for (String id : new java.util.ArrayList<>(jobs.keySet())) cancel(id); workers.shutdownNow(); cache.clear(); }
}
