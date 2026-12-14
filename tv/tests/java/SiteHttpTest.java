package com.nickthelegend.matinee;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public final class SiteHttpTest {
    public static void main(String[] args) throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        int port = server.getAddress().getPort();
        int[] codes = {301, 302, 303, 307, 308};
        for (int i = 0; i < codes.length; i++) {
            final int index = i;
            server.createContext("/hop" + i, exchange -> {
                exchange.getResponseHeaders().add("Location", index == 0 ? "http://localhost:" + port + "/hop1" : index == 4 ? "/final?moved=1" : "/hop" + (index + 1));
                exchange.sendResponseHeaders(codes[index], -1); exchange.close();
            });
        }
        server.createContext("/final", exchange -> {
            byte[] html = "<html>Movierulz movie fixture</html>".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "text/html; charset=utf-8");
            exchange.sendResponseHeaders(200, html.length); exchange.getResponseBody().write(html); exchange.close();
        });
        server.createContext("/loop", exchange -> { exchange.getResponseHeaders().add("Location", "/loop"); exchange.sendResponseHeaders(301, -1); exchange.close(); });
        server.createContext("/ads", exchange -> { exchange.getResponseHeaders().add("Location", "https://advertising.example/landing"); exchange.sendResponseHeaders(302, -1); exchange.close(); });
        server.createContext("/missing", exchange -> { exchange.sendResponseHeaders(301, -1); exchange.close(); });
        server.start();
        try {
            String root = "http://127.0.0.1:" + port;
            java.util.function.Predicate<URL> local = url -> url.getHost().equals("localhost") || url.getHost().equals("127.0.0.1");
            SiteHttp.Page page = SiteHttp.get(new URL(root + "/hop0"), local, () -> false);
            check(page.url.getHost().equals("localhost") && page.url.getQuery().equals("moved=1"), "cross-domain, relative and all five redirect codes");
            check(page.html.contains("movie fixture"), "final HTML is returned");
            fails(() -> SiteHttp.get(new URL(root + "/loop"), local, () -> false), "loop");
            fails(() -> SiteHttp.get(new URL(root + "/ads"), local, () -> false), "outside");
            fails(() -> SiteHttp.get(new URL(root + "/missing"), local, () -> false), "destination");
            fails(() -> SiteHttp.get(new URL(root + "/final"), local, () -> true), "Cancelled");
            System.out.println("PASS HTTP redirects: 301/302/303/307/308, moved domain, relative URLs, loops, rejected ad domains, missing Location, cancellation");
        } finally { server.stop(0); }
    }
    private static void check(boolean pass, String message) { if (!pass) throw new AssertionError(message); }
    private interface Action { void run() throws Exception; }
    private static void fails(Action action, String reason) throws Exception {
        try { action.run(); throw new AssertionError("Expected " + reason); }
        catch (AssertionError e) { throw e; }
        catch (Exception e) { check(e.getMessage().contains(reason), "Expected " + reason + ", got " + e); }
    }
}
