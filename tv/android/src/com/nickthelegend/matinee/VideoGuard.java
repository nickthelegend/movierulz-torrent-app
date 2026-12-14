package com.nickthelegend.matinee;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * The only files Matinee will download, save or stream are videos.
 *
 * Two checks, both needed:
 *  - by name (before anything downloads): a playable video extension, no executable or archive hiding as an
 *    inner extension ("film.exe.mp4"), no control or bidirectional characters that disguise the real extension
 *    ("film‮exe.mp4" shows as "film4pm.exe"), no path tricks;
 *  - by content (once the first bytes are on disk): the file must start like the container its name claims.
 *    A program renamed to .mp4 starts with "MZ" or "\x7FELF", a zip with "PK", and is rejected and deleted.
 *
 * Every other file in a torrent (programs, scripts, installers, archives, images, text) is set to IGNORE, so
 * libtorrent never writes it to disk; the few bytes of it that share a piece with a video go to libtorrent's
 * hidden part file, never into a file of their own.
 *
 * Plain Java with no Android imports, so it is unit-tested on the build machine (tests/VideoGuardTest.java).
 */
final class VideoGuard {
    private VideoGuard() {}

    /** Containers the TV's player (Chromium in the WebView) can play. */
    private static final Set<String> PLAYABLE = new HashSet<>(Arrays.asList("mp4", "m4v", "mov", "webm", "mkv", "ogv"));

    /** Never downloaded, even as part of a name: programs, scripts, installers, disk images, archives. */
    private static final Set<String> DANGEROUS = new HashSet<>(Arrays.asList(
            "exe", "msi", "msp", "com", "scr", "pif", "cpl", "bat", "cmd", "vbs", "vbe", "js", "jse", "wsf", "wsh",
            "ps1", "psm1", "hta", "lnk", "url", "reg", "dll", "sys", "jar", "apk", "xapk", "apks", "dex", "so",
            "sh", "run", "bin", "elf", "app", "pkg", "dmg", "iso", "img", "deb", "rpm", "appimage",
            "zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "cab", "arj", "ace",
            "docm", "xlsm", "pptm", "html", "htm", "svg", "torrent"));

    /**
     * Inside a name ("film.exe.mp4") only unambiguous program and archive extensions count: words such as "run",
     * "app", "com" or "so" are ordinary title words ("Run.Lola.Run.mp4").
     */
    private static final Set<String> DANGEROUS_INNER = new HashSet<>(Arrays.asList(
            "exe", "msi", "scr", "pif", "cpl", "bat", "cmd", "vbs", "vbe", "jse", "wsf", "ps1", "hta", "lnk", "dll",
            "jar", "apk", "xapk", "dex", "dmg", "iso", "zip", "rar", "7z", "cab"));

    /** Why this file may not be downloaded or streamed, or null if it is a video by name. */
    static String rejectName(String path) {
        if (path == null || path.isEmpty()) return "no file name";
        for (int i = 0; i < path.length(); i++) {
            char c = path.charAt(i);
            if (c < 0x20 || c == 0x7F || (c >= 0x200E && c <= 0x200F) || (c >= 0x202A && c <= 0x202E)
                    || (c >= 0x2066 && c <= 0x2069) || c == 0xFEFF) return "hidden characters in the file name";
        }
        String p = path.replace('\\', '/');
        for (String seg : p.split("/")) if (seg.equals("..") || seg.equals(".")) return "unsafe path";
        String name = p.substring(p.lastIndexOf('/') + 1).trim();
        while (name.endsWith(".") || name.endsWith(" ")) name = name.substring(0, name.length() - 1); // Windows drops these
        int dot = name.lastIndexOf('.');
        if (dot <= 0) return "not a video file";
        String ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
        if (!PLAYABLE.contains(ext)) return DANGEROUS.contains(ext) ? "a program or archive, not a video" : "not a video file";
        for (String part : name.substring(0, dot).toLowerCase(Locale.ROOT).split("\\.")) {
            if (DANGEROUS_INNER.contains(part.trim())) return "a program or archive disguised as a video";
        }
        return null;
    }

    static boolean isVideoName(String path) { return rejectName(path) == null; }

    /**
     * Why these first bytes are not the video the name says, or null if they are. Needs at least 12 bytes;
     * fewer (a tiny file) is a rejection.
     */
    static String rejectContent(String name, byte[] head, int n) {
        if (n < 12) return "too small to be a video";
        if (startsWith(head, n, 'M', 'Z')) return "a Windows program, not a video";
        if (startsWith(head, n, 0x7F, 'E', 'L', 'F')) return "a Linux or Android program, not a video";
        if (startsWith(head, n, 'P', 'K', 3, 4)) return "a zip or APK archive, not a video";
        if (startsWith(head, n, 'R', 'a', 'r', '!') || startsWith(head, n, '7', 'z', 0xBC, 0xAF)) return "an archive, not a video";
        if (startsWith(head, n, 0xCA, 0xFE, 0xBA, 0xBE) || startsWith(head, n, 0xCF, 0xFA, 0xED, 0xFE)
                || startsWith(head, n, 0xFE, 0xED, 0xFA, 0xCF)) return "a program, not a video";
        if (startsWith(head, n, 'd', 'e', 'x', '\n')) return "an Android program, not a video";
        if (startsWith(head, n, '#', '!')) return "a script, not a video";

        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String found = container(head, n);
        if (found == null) return "not a video (unknown contents)";
        String want;
        switch (ext) {
            case "mp4": case "m4v": case "mov": want = "isobmff"; break;
            case "webm": case "mkv": want = "matroska"; break;
            case "ogv": want = "ogg"; break;
            default: return "not a video file";
        }
        return want.equals(found) ? null : "not the video its name says";
    }

    /** "isobmff" (MP4, MOV), "matroska" (MKV, WebM), "ogg", or null. */
    static String container(byte[] b, int n) {
        if (n >= 8) {
            String box = new String(b, 4, 4, java.nio.charset.StandardCharsets.ISO_8859_1);
            long size = ((b[0] & 0xFFL) << 24) | ((b[1] & 0xFF) << 16) | ((b[2] & 0xFF) << 8) | (b[3] & 0xFF);
            boolean known = box.equals("ftyp") || box.equals("moov") || box.equals("mdat") || box.equals("free")
                    || box.equals("wide") || box.equals("skip") || box.equals("pnot");
            if (known && (size == 0 || size == 1 || size >= 8)) return "isobmff";
        }
        if (startsWith(b, n, 0x1A, 0x45, 0xDF, 0xA3)) return "matroska";
        if (startsWith(b, n, 'O', 'g', 'g', 'S')) return "ogg";
        return null;
    }

    private static boolean startsWith(byte[] b, int n, int... sig) {
        if (n < sig.length) return false;
        for (int i = 0; i < sig.length; i++) if ((b[i] & 0xFF) != sig[i]) return false;
        return true;
    }
}
