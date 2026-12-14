package com.nickthelegend.matinee;

import java.nio.file.Files;
import java.nio.file.Paths;

/** Run with tests/java/run.sh: compiles VideoGuard with this file and checks names and real file headers. */
public class VideoGuardTest {
    static int fails = 0, n = 0;

    static void name(String file, boolean ok) {
        n++;
        String why = VideoGuard.rejectName(file);
        if ((why == null) != ok) { fails++; System.out.println("FAIL name " + show(file) + " -> " + why); }
    }

    static void content(String label, String file, byte[] head, boolean ok) {
        n++;
        String why = VideoGuard.rejectContent(file, head, head.length);
        if ((why == null) != ok) { fails++; System.out.println("FAIL content " + label + " -> " + why); }
        else System.out.println("ok   " + label + " -> " + (why == null ? "video" : why));
    }

    static String show(String s) {
        StringBuilder b = new StringBuilder();
        for (char c : s.toCharArray()) b.append(c < 0x20 || c > 0x7E ? String.format("\\u%04X", (int) c) : String.valueOf(c));
        return b.toString();
    }

    static byte[] b(int... v) { byte[] r = new byte[v.length]; for (int i = 0; i < v.length; i++) r[i] = (byte) v[i]; return r; }

    static byte[] head(String path, int len) throws Exception {
        byte[] all = Files.readAllBytes(Paths.get(path));
        return java.util.Arrays.copyOf(all, Math.min(len, all.length));
    }

    public static void main(String[] a) throws Exception {
        // Names that may be streamed
        for (String f : new String[]{"s01e01_EntertheLoneRanger.mp4", "Popeye_forPresident_512kb.mp4", "Sintel (2010).mp4",
                "ed_1024.mp4", "Bonanza s01e19.mp4", "Film.WEBM", "folder/The.Kid.1921.m4v", "Run.Lola.Run.mp4", "Dot.Com.mkv",
                "lecture.ogv", "clip.mov", "film.mp4 "}) name(f, true);
        // Names that must never download
        for (String f : new String[]{"setup.exe", "movie.mp4.exe", "movie.exe.mp4", "Codec Pack.msi", "film.scr", "play.bat",
                "film.apk", "film.zip", "film.rar", "film.7z", "film.iso", "film.lnk", "film.js", "film.jar", "film.html",
                "film‮exe.mp4".replace("exe.mp4", "4pm.exe"), "film‮4pm.mp4", "film.exe.", "../../evil.mp4",
                "film.mp4\u0000.exe", "notes.txt", "cover.jpg", "film.avi", "film", ".mp4", "film.mp4.lnk", "subs.srt",
                "film.MP4.EXE"}) name(f, false);

        // Real headers
        content("Archive MP4 (Popeye, first 32 bytes)", "a.mp4", head(a[0], 32), true);
        content("Matinee APK renamed .mp4", "a.mp4", head(a[1], 32), false);
        content("macOS program renamed .mp4", "a.mp4", head(a[2], 32), false);
        // Built headers
        content("MP4 ftyp isom", "a.mp4", b(0, 0, 0, 0x20, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0, 0, 2, 0), true);
        content("QuickTime moov first", "a.mov", b(0, 0, 0x10, 0, 'm', 'o', 'o', 'v', 0, 0, 0, 0x6C, 'm', 'v', 'h', 'd'), true);
        content("WebM", "a.webm", b(0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 1, 0x42, 0xF7, 0x81), true);
        content("Ogg video", "a.ogv", b('O', 'g', 'g', 'S', 0, 2, 0, 0, 0, 0, 0, 0, 0, 0), true);
        content("WebM named .mp4", "a.mp4", b(0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 1, 0x42, 0xF7, 0x81), false);
        content("Windows EXE (MZ) named .mp4", "a.mp4", b('M', 'Z', 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xFF, 0xFF), false);
        content("ELF named .mkv", "a.mkv", b(0x7F, 'E', 'L', 'F', 2, 1, 1, 0, 0, 0, 0, 0, 0, 0), false);
        content("Android DEX named .mp4", "a.mp4", b('d', 'e', 'x', '\n', '0', '3', '5', 0, 0, 0, 0, 0), false);
        content("RAR named .mp4", "a.mp4", b('R', 'a', 'r', '!', 0x1A, 7, 0, 0xCF, 0x90, 0x73, 0, 0), false);
        content("shell script named .mp4", "a.mp4", "#!/bin/sh\nrm -rf /\n".getBytes(), false);
        content("HTML page named .mp4", "a.mp4", "<!DOCTYPE html><html>".getBytes(), false);
        content("8 bytes only", "a.mp4", b(0, 0, 0, 8, 'f', 't', 'y', 'p'), false);
        content("zeros", "a.mp4", new byte[64], false);

        System.out.println((n - fails) + "/" + n + " passed");
        if (fails > 0) System.exit(1);
    }
}
