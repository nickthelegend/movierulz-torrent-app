# Matinee

[Download Android TV APK 1.0.3](https://github.com/nickthelegend/movierulz-torrent-app/raw/refs/heads/master/tv/android/out/matinee-1.0.3.apk)

An Android TV movie app built around Movierulz. Browse language categories with Telugu first, search inside Movies,
choose a torrent version, stream over BitTorrent, and save titles for offline viewing. Everything works with the
remote's D-pad and runs on the TV without a computer or companion server.

## What's in it

- **Home:** Telugu movies first, then Continue watching when available, Latest movies, Tamil, Hindi, Malayalam,
  and English movies. No Archive shelves or default sample torrents.
- **Details:** Play or Resume, Start over, Save for offline, and the episode list for a series.
- **Movies:** Movierulz titles and covers, page navigation, movie information, and torrent version selection.
- **Search:** an on-screen keyboard; a physical keyboard also works. Includes Movierulz and the other indexers.
- **Downloads:** free space, total TV storage, space used by Matinee downloads, download progress, pause/resume, and delete.
  Storage updates while downloading; a full disk correctly shows 0 B free.
- **Player:** seeking that speeds up while you hold the button, next and previous episode, an Up next card,
  remembered positions, and an automatic switch to another copy of the film if one fails.

The catalogue filters adult titles. Movie and torrent metadata comes from external providers and has no verified
licence information. Home and Search no longer request Internet Archive catalogue results.

## Movierulz movies

The **Movies** tab browses `https://www.5movierulz.mortgage/` directly on the TV. It scrapes titles, years, language,
quality and poster URLs from the movie catalogue, follows the site's Next links, and remembers your position when
you return from a detail page. Select a movie to see its synopsis, director, cover, and deduplicated torrent
versions. Choose a size/quality to open that magnet in the existing video-only player and saving flow.

Use **Movies → Search movies**, or the remote's Search key while in Movies, to open a dedicated TV keyboard.
That search retains its own query and focus independently from global Search, filters out TV episodes, and queries
Movierulz plus the enabled movie indexers. Results appear as each source responds, so a slow or blocked Movierulz
request does not delay working movie-indexer results. Back returns to the same query; Clear returns to the latest
movies. Enter at least three characters. Play/Pause on the keyboard retries the current query.

Home uses Movierulz category pages, not generic torrent feeds. The structured language shelves are cached locally
for five minutes and remain available as an explicitly marked saved catalogue when the site later fails. Telugu
stays first even when Continue watching exists. Previously watched Archive titles are not shown on Home; existing
saved files are not deleted.

The Android HTML client follows HTTP **301, 302, 303, 307 and 308**, including relative Location headers and moves
to another numbered Movierulz domain. It validates each destination, limits redirect chains, detects loops, and
remembers the last successful origin in Android preferences. Old movie links are rebased onto that origin.
Redirects to unrelated advertising hosts are rejected. Only real HTTP redirects are followed; scripts, pop-ups,
iframe players and JavaScript redirects are not executed. An expired domain that stops responding without a
redirect cannot reveal its replacement automatically.

The app parses HTML in a detached document and renders its own controls. It decodes HTML entities in magnet links,
validates BitTorrent v1 hashes (including base32), retains the site's tracker parameters, filters adult titles,
and keeps covers with selected torrents, saved items and watch history. Browsing catalogue or detail pages does
not start a torrent. Metadata is requested only after you choose a version.

Global Search also queries the site's search form. That endpoint can return a Cloudflare/HTTP 403 challenge even
when ordinary catalogue pages work. In that case the app explicitly labels matches from already loaded movie
pages and keeps the other indexers' results. Browse Movies or retry later for more site titles. Challenges are not
bypassed. The catalogue uses a five-minute cache; **Refresh** clears the native page cache.

Verification:

```bash
sh tv/tests/java/site-http.sh
cd tv/tests && node movierulz.mjs
cd tv/tests && node movies-search.mjs
# Debug APK running on an emulator; reads HTML and magnets only, without starting movie torrents:
cd tv/tests && node movierulz-live.mjs
cd tv/tests && node movies-search-live.mjs
```

## Standalone TV torrent search

Install the updated APK and search normally. **No computer, Node service, Prowlarr server, API key, or server address
is needed.** Android contacts the providers over HTTPS itself, with background requests, timeouts, cancellation,
and a small in-memory cache. It combines their results with Movierulz matches. Enter at least three
characters for torrent search. **About → Torrent search: on/off** controls external search; it defaults to on.
Existing companion-server addresses are ignored on the updated Android app.

This build implements independent Android adapters for three public indexers documented by Prowlarr:

- **Knaben:** movie and TV category search using the [Prowlarr provider interface](https://github.com/Prowlarr/Prowlarr/blob/develop/src/NzbDrone.Core/Indexers/Definitions/Knaben.cs).
- **The Pirate Bay:** movie and TV category search following the [Prowlarr indexer definition](https://github.com/Prowlarr/Indexers/blob/master/definitions/v11/thepiratebay.yml).
- **TorrentsCSV:** public hash search using the [Prowlarr provider interface](https://github.com/Prowlarr/Prowlarr/blob/develop/src/NzbDrone.Core/Indexers/Definitions/TorrentsCSV.cs).
  This provider has no categories; video files are identified from torrent metadata before Play or Save.

These are direct provider integrations, not an embedded copy of the Prowlarr .NET application or its full Cardigann
engine. Private trackers, arbitrary Prowlarr YAML definitions, Usenet, and Prowlarr management features are not
included. Provider interfaces were checked on 2026-12-14. No third-party executable code is downloaded at runtime.

The app validates torrent hashes, filters adult titles, merges duplicate hashes, and sorts results by seeders.
Selecting a result retrieves its file list from peers. Only supported video files can be played or saved, and the
existing name and content checks still apply. External results have no verified licence information. Availability
and seed counts are supplied by the providers; codecs still need to be supported by Android WebView. External
torrents rely on peers and have no Archive HTTP fallback.

A blocked or unavailable provider is shown in Search while other results remain usable. The TV still needs internet
access for searches and unsaved videos. Previously saved titles remain available offline.

### Optional browser companion

The original `server/` integration with
[JimmyLaurent/torrent-search-api](https://github.com/JimmyLaurent/torrent-search-api) remains available for browser
preview/development. The Android app does not use it. With Node 20 or newer:

```bash
cd tv/server
npm ci
HOST=0.0.0.0 npm start
```

In a plain browser preview, use **About → Search server** to enter the service URL. The default service is
`127.0.0.1:8787`; `HOST`, `PORT`, and `TORRENT_PROVIDERS` configure it. Its endpoints are `GET /health`,
`GET /api/providers`, `GET /api/search?q=...&category=Movies` (or `TV`), and `GET /api/magnet?id=...`.
Results expire after 30 minutes. Playback of external torrents requires Android.

The legacy Node package has npm audit findings, including high and critical severity dependencies. That optional
service has no authentication and should stay on a trusted LAN. Those Node dependencies are not bundled in the APK.

Validation:

```bash
cd tv/tests && node torrent-providers.mjs
cd tv/tests && node torrent-search.mjs
cd tv/server && npm test
```

With the debug APK running on an emulator, `cd tv/tests && node torrent-direct.mjs` checks live standalone search
and default settings. `node torrent-native.mjs` checks the real Android metadata bridge, video-only selection,
isolated storage, saving, and HTTP range streaming with a tiny local fixture. Set `ANDROID_SERIAL` if the emulator
is not `emulator-5554`. The native fixture files are removed afterward.

## How streaming works

The app runs [jlibtorrent](https://github.com/frostwire/frostwire-jlibtorrent) 1.2.19 and a small HTTP server on
`127.0.0.1`. The `<video>` element reads from that server, and the server asks libtorrent for the pieces under the
read position first.

Movierulz versions and external indexer results stream from reachable BitTorrent peers. Playback starts after
metadata and enough video pieces arrive; startup time depends on peer availability and the chosen video's codec.
The Archive HTTP assistance code remains only for compatibility with old saved titles. It is not used for new
Movierulz torrents, Home shelves, or catalogue searches.

## Video files only

Matinee downloads, saves and streams video files and nothing else. The rules are in
`android/src/com/nickthelegend/matinee/VideoGuard.java`, with the same name rule mirrored in `Catalog.isVideo` for the
page.

- **By name, before anything downloads.** A file must end in `.mp4`, `.m4v`, `.mov`, `.webm`, `.mkv` or `.ogv`. The
  app refuses a program or archive hiding inside the name (`film.exe.mp4`), invisible characters that disguise the
  real extension (`film\u202E4pm.mp4`), and path tricks.
- **Everything else is never written.** Every other file in a torrent (programs, scripts, archives, images, text) is
  set to "don't download". The few bytes of such a file that share a piece with a video go into libtorrent's hidden
  part file, never into a file of their own.
- **By content, as soon as the first bytes arrive.** The file must start like the container its name claims: MP4/MOV
  boxes, Matroska/WebM, or Ogg. A Windows program (`MZ`), a Linux or Android program (`ELF`, `dex`), a zip or APK
  (`PK`), a RAR or 7z archive, or a script gets rejected, whatever it is called. This runs for saved titles in the
  engine and for streams in the local server, before the player gets a byte.
- **What happens to a rejected file.** It is deleted, never fetched again, and the reason is shown (in Saved, or as
  a message in the player). If other files of the same torrent are fine, they stay: libtorrent re-checks the torrent
  so it forgets the deleted file's pieces.

Tests: `tests/java/run.sh` runs 56 name and content checks against real file headers (an Archive MP4, an APK, a macOS
program). `tests/make_fakes.py` makes harmless fake torrents, and `tests/t11.mjs` and `tests/t13.mjs` plant them on an emulator (debug APK) and check that the app
catches, deletes and refuses them.

## Build

There is no Gradle: `android/build.sh` builds the APK directly with aapt2, javac, d8, zipalign and apksigner. You need:

- JDK 17 at `/opt/homebrew/opt/openjdk@17`
- Android SDK build-tools 35.0.0 and platform android-35
- the jlibtorrent jars in `../android/app/libs`

```bash
cd android && ./build.sh
```

```bash
cd android && DEBUG=1 ./build.sh
```

| Build | Output | Notes |
|---|---|---|
| Release | `android/out/matinee-1.0.3.apk` | |
| Debug (`DEBUG=1`) | `android/out/matinee-1.0.3-debug.apk` | WebView DevTools on, stream logging on, `/debug/<id>/<file>` route |

The signing key is in `android/keystore/`, which is gitignored. Keep it private: an update must be signed with the
same key.

Install on a TV with ADB over the network:

```bash
adb connect <tv-ip>:5555 && adb install -r android/out/matinee-1.0.3.apk
```

## Tests

`tests/` uses puppeteer-core:

- `movies-search.mjs`: Telugu-first Home, isolated Movies search, partial/blocked sources, clear/back behavior,
  Downloads free/total storage, full/unreadable disks, and cached catalogue recovery.
- `movierulz.mjs`: covers, pagination, movie information and version selection.
- `torrent-search.mjs`: indexer/API integration, saved metadata and search settings; asserts no Archive catalogue requests.
- `movies-search-live.mjs`: real Android TV language categories, Movies search and storage readings.
- `torrent-native.mjs`: real Android torrent metadata, file guards and range streaming with a local fixture.
- `web.mjs` and the older `t*.mjs` scripts are retained for the earlier Archive-focused builds. Use the current
  scripts above for this Movierulz UI. Emulator scripts need the debug APK and WebView DevTools.

## Known limits

- The TV accepts no incoming BitTorrent connections. On Android, libtorrent can't list network routes, so it can't
  listen; outgoing peers and web seeds work fine.
- Saved downloads only progress while the app is open.
