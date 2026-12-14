package com.nickthelegend.matinee;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Future;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadPoolExecutor;

/** Independent Android clients for public providers documented by Prowlarr; no Node/.NET server.
 * Provider interfaces: Prowlarr/Prowlarr Definitions/{Knaben,TorrentsCSV}.cs and
 * Prowlarr/Indexers definitions/v11/thepiratebay.yml. See README for source links and scope.
 */
final class DirectTorrentSearch {
    private static final String[] PROVIDERS = { "Knaben", "The Pirate Bay", "TorrentsCSV" };
    private final ThreadPoolExecutor workers = (ThreadPoolExecutor) Executors.newFixedThreadPool(3);
    private final Map<String, Cached> cache = new LinkedHashMap<>();
    private long sequence;
    private Job current;

    private static final class Cached {
        final long at = System.currentTimeMillis();
        final String data;
        Cached(String data) { this.data = data; }
    }

    private static final class Job {
        final String id, query;
        final JSONArray responses = new JSONArray(), warnings = new JSONArray();
        final List<Future<?>> tasks = new ArrayList<>();
        volatile boolean cancelled;
        int completed;
        String cached;
        Job(String id, String query) { this.id = id; this.query = query; }
    }

    synchronized String start(String query) {
        cancelCurrent();
        String text = query == null ? "" : query.trim();
        Job job = new Job(Long.toString(++sequence), text);
        current = job;
        // The providers expect a useful search term, rather than empty/top/adult feeds.
        if (text.length() < 3 || text.length() > 100) {
            job.completed = PROVIDERS.length;
            return job.id;
        }
        String key = text.toLowerCase(java.util.Locale.ROOT);
        Cached old = cache.get(key);
        if (old != null && System.currentTimeMillis() - old.at < 5 * 60_000) {
            job.cached = old.data;
            return job.id;
        }
        for (String provider : PROVIDERS) job.tasks.add(workers.submit(() -> fetch(job, provider)));
        return job.id;
    }

    synchronized String poll(String id) {
        if (current == null || !current.id.equals(id) || current.cancelled) return "{\"phase\":\"cancelled\"}";
        return state(current);
    }

    synchronized void cancel(String id) { if (current != null && current.id.equals(id)) cancelCurrent(); }

    private void cancelCurrent() {
        if (current == null) return;
        current.cancelled = true;
        for (Future<?> task : current.tasks) task.cancel(true);
        workers.purge(); // remove queued stale searches; the fixed pool bounds active network requests
    }

    synchronized void close() { cancelCurrent(); workers.shutdownNow(); cache.clear(); }

    private String state(Job job) {
        if (job.cached != null) return job.cached;
        try {
            return new JSONObject().put("phase", job.completed == PROVIDERS.length ? "ready" : "searching")
                    .put("providers", job.responses).put("warnings", job.warnings).toString();
        } catch (Exception e) { return "{\"phase\":\"error\",\"error\":\"Could not read search results\"}"; }
    }

    private void fetch(Job job, String provider) {
        Object response = null;
        String error = null;
        HttpURLConnection connection = null;
        try {
            if (job.cancelled) return;
            String q = URLEncoder.encode(job.query, "UTF-8");
            String endpoint = "Knaben".equals(provider) ? "https://api.knaben.org/v1"
                    : "TorrentsCSV".equals(provider) ? "https://torrents-csv.com/service/search?size=100&q=" + q
                    : "https://apibay.org/q.php?q=" + q + "&cat=200";
            connection = (HttpURLConnection) new URL(endpoint).openConnection();
            connection.setConnectTimeout(4000);
            connection.setReadTimeout(6000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("User-Agent", "Matinee/1.0.1 (Android TV)");
            if ("Knaben".equals(provider)) {
                JSONObject body = new JSONObject().put("search_type", "100%").put("search_field", "title")
                        .put("query", job.query).put("order_by", "seeders").put("order_direction", "desc")
                        .put("from", 0).put("size", 100).put("hide_unsafe", true)
                        .put("categories", new JSONArray().put(2000000).put(3000000));
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setFixedLengthStreamingMode(bytes.length);
                try (java.io.OutputStream out = connection.getOutputStream()) { out.write(bytes); }
            }
            int status = connection.getResponseCode();
            if (status != 200) throw new Exception("HTTP " + status);
            long deadline = System.currentTimeMillis() + 10_000;
            try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int size;
                while ((size = in.read(buffer)) != -1) {
                    if (job.cancelled || Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
                    if (System.currentTimeMillis() > deadline) throw new java.net.SocketTimeoutException();
                    if (out.size() + size > 2 * 1024 * 1024) throw new Exception("Response too large");
                    out.write(buffer, 0, size);
                }
                response = new JSONTokener(out.toString("UTF-8")).nextValue();
                if (!(response instanceof JSONObject) && !(response instanceof JSONArray)) throw new Exception("Invalid JSON");
            }
        } catch (Exception e) {
            error = provider + (e instanceof java.net.SocketTimeoutException ? " timed out" : " unavailable");
        } finally {
            if (connection != null) connection.disconnect();
            synchronized (this) {
                if (!job.cancelled && current == job) {
                    try {
                        if (error != null) job.warnings.put(error);
                        else if (response != null) job.responses.put(new JSONObject().put("name", provider).put("data", response));
                        job.completed++;
                        if (job.completed == PROVIDERS.length && job.warnings.length() == 0) {
                            cache.put(job.query.toLowerCase(java.util.Locale.ROOT), new Cached(state(job)));
                            while (cache.size() > 16) cache.remove(cache.keySet().iterator().next());
                        }
                    } catch (Exception ignored) { /* poll reports a readable error if JSON serialization fails */ }
                }
            }
        }
    }
}
