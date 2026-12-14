package com.nickthelegend.matinee;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;

/** Fetch HTML without executing scripts, following bounded and validated HTTP redirects. */
final class SiteHttp {
    static final class Page {
        final URL url;
        final String html;
        Page(URL url, String html) { this.url = url; this.html = html; }
    }

    static Page get(URL initial, Predicate<URL> allowed, BooleanSupplier cancelled) throws Exception {
        URL url = initial;
        Set<String> visited = new HashSet<>();
        long deadline = System.currentTimeMillis() + 20000;
        for (int hop = 0; hop <= 6; hop++) {
            if (cancelled.getAsBoolean() || Thread.currentThread().isInterrupted()) throw new InterruptedIOException("Cancelled");
            if (System.currentTimeMillis() > deadline) throw new java.net.SocketTimeoutException("Movie page timed out");
            if (!allowed.test(url)) throw new Exception("The site redirected outside the Movierulz domains");
            if (!visited.add(url.toExternalForm())) throw new Exception("The site returned a redirect loop");
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(7000);
            connection.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 10; Android TV) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36");
            connection.setRequestProperty("Accept", "text/html,application/xhtml+xml");
            try {
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = connection.getHeaderField("Location");
                    if (location == null || location.trim().isEmpty()) throw new Exception("Redirect has no destination");
                    url = new URL(url, location);
                    continue;
                }
                if (status == 403) throw new Exception("Movierulz is blocking this request (HTTP 403). Try again later");
                if (status != 200) throw new Exception("Movierulz returned HTTP " + status);
                String type = connection.getContentType();
                if (type != null && !type.contains("text/html") && !type.contains("application/xhtml")) throw new Exception("The site did not return a movie page");
                try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[8192];
                    int length;
                    while ((length = in.read(buffer)) != -1) {
                        if (cancelled.getAsBoolean() || Thread.currentThread().isInterrupted()) throw new InterruptedIOException("Cancelled");
                        if (System.currentTimeMillis() > deadline) throw new java.net.SocketTimeoutException("Movie page timed out");
                        if (out.size() + length > 2 * 1024 * 1024) throw new Exception("Movie page is too large");
                        out.write(buffer, 0, length);
                    }
                    return new Page(url, new String(out.toByteArray(), StandardCharsets.UTF_8));
                }
            } finally { connection.disconnect(); }
        }
        throw new Exception("The site returned too many redirects");
    }
}
