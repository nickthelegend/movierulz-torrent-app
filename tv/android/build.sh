#!/usr/bin/env bash
# Build and sign the Matinee Android TV APK: a WebView shell around ../www plus the jlibtorrent engine.
# No Gradle: aapt2 compile/link -> javac -> d8 (app + jlibtorrent classes) -> add native libs -> zipalign -> apksigner.
#
#   ./tv/android/build.sh              -> tv/android/out/matinee-<versionName>.apk
#   DEBUG=1 ./tv/android/build.sh      -> tv/android/out/matinee-<versionName>-debug.apk (debuggable: the emulator
#                                         tests read the page through the WebView devtools; never give this one out)
#
# jlibtorrent 1.2.19 comes from the repo's existing android/app/libs: the Java classes, and the native library for
# armeabi-v7a (most Android TVs), arm64-v8a and x86_64 (emulators).
# Tools: ANDROID_HOME (default ~/Library/Android/sdk), BUILD_TOOLS (35.0.0), PLATFORM (android-35),
#        JAVA_HOME (default /opt/homebrew/opt/openjdk@17).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WWW_SRC="${WWW_SRC:-$(cd "$HERE/../www" && pwd)}"
LIBS="${LIBS:-$(cd "$HERE/../../android/app/libs" && pwd)}"
JLT_VERSION="1.2.19.0"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
BT="$SDK/build-tools/${BUILD_TOOLS:-35.0.0}"
ANDROID_JAR="$SDK/platforms/${PLATFORM:-android-35}/android.jar"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
export PATH="$JAVA_HOME/bin:$PATH"

MANIFEST="$HERE/AndroidManifest.xml"
VERSION="$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' "$MANIFEST" | head -1)"
DEBUG="${DEBUG:-0}"
if [[ "$DEBUG" == 1 ]]; then APK_OUT="${APK_OUT:-$HERE/out/matinee-$VERSION-debug.apk}"; BUILD="$HERE/build-debug"
else APK_OUT="${APK_OUT:-$HERE/out/matinee-$VERSION.apk}"; BUILD="$HERE/build"; fi
KS="$HERE/keystore/matinee.jks"
KS_README="$HERE/keystore/README.txt"
JLT_JAR="$LIBS/jlibtorrent-$JLT_VERSION.jar"

die() { echo "build.sh: $*" >&2; exit 1; }
for f in "$BT/aapt2" "$BT/d8" "$BT/zipalign" "$BT/apksigner" "$ANDROID_JAR" "$JAVA_HOME/bin/javac" "$JLT_JAR"; do
  [[ -e "$f" ]] || die "missing $f"
done
[[ -f "$WWW_SRC/index.html" ]] || die "no index.html in $WWW_SRC"
[[ -f "$KS" ]] || die "missing $KS (see keystore/README.txt; never regenerate it for an installed app)"
STOREPASS="$(sed -n 's/^Store password: *//p' "$KS_README" | head -1)"
KEYPASS="$(sed -n 's/^Key password: *//p' "$KS_README" | head -1)"
[[ -n "$STOREPASS" && -n "$KEYPASS" ]] || die "could not read the passwords from $KS_README"

echo "==> Matinee $VERSION$([[ "$DEBUG" == 1 ]] && echo ' DEBUG')  (web: $WWW_SRC)"
rm -rf "$BUILD"
mkdir -p "$BUILD/www/www" "$BUILD/gen" "$BUILD/classes" "$BUILD/dex" "$BUILD/native" "$(dirname "$APK_OUT")"
if [[ "$DEBUG" == 1 ]]; then
  sed 's/<application/<application android:debuggable="true"/' "$MANIFEST" > "$BUILD/AndroidManifest.xml"
  MANIFEST="$BUILD/AndroidManifest.xml"
fi

# 1. Web files -> assets/www: index.html, every top-level .js/.css, and assets/.
cp "$WWW_SRC/index.html" "$BUILD/www/www/"
shopt -s nullglob
for f in "$WWW_SRC"/*.js "$WWW_SRC"/*.css; do cp "$f" "$BUILD/www/www/"; done
shopt -u nullglob
[[ -d "$WWW_SRC/assets" ]] && rsync -a --exclude '.DS_Store' --exclude '._*' "$WWW_SRC/assets/" "$BUILD/www/www/assets/"
echo "    web: $(find "$BUILD/www/www" -type f | wc -l | tr -d ' ') files, $(du -sh "$BUILD/www/www" | cut -f1)"

# 2. Resources
"$BT/aapt2" compile --dir "$HERE/res" -o "$BUILD/res.zip"
"$BT/aapt2" link -I "$ANDROID_JAR" --manifest "$MANIFEST" -A "$BUILD/www" \
  --java "$BUILD/gen" -0 woff2 -0 png -0 jpg \
  -o "$BUILD/unsigned.apk" "$BUILD/res.zip"

# 3. Java -> dex (the app + jlibtorrent's classes)
find "$HERE/src" "$BUILD/gen" -name '*.java' | sed 's/.*/"&"/' > "$BUILD/sources.txt"
javac --release 11 -classpath "$ANDROID_JAR:$JLT_JAR" -encoding UTF-8 -Xlint:-options -Xlint:-deprecation -nowarn \
  -d "$BUILD/classes" @"$BUILD/sources.txt"
(cd "$BUILD/classes" && jar cf "$BUILD/classes.jar" .)
"$BT/d8" --release --min-api 24 --lib "$ANDROID_JAR" --output "$BUILD/dex" "$BUILD/classes.jar" "$JLT_JAR"

# 4. Native libraries: lib/<abi>/libjlibtorrent-<version>.so from the per-ABI jars
for abi_jar in arm:armeabi-v7a arm64:arm64-v8a x86_64:x86_64; do
  jar_abi="${abi_jar%%:*}"; abi="${abi_jar##*:}"
  j="$LIBS/jlibtorrent-android-$jar_abi-$JLT_VERSION.jar"
  [[ -f "$j" ]] || die "missing $j"
  (cd "$BUILD/native" && unzip -q -o "$j" "lib/$abi/*.so")
done
echo "    native: $(cd "$BUILD/native" && find lib -name '*.so' | tr '\n' ' ')"

# 5. Package, align, sign
(cd "$BUILD/dex" && zip -q -X "$BUILD/unsigned.apk" classes*.dex)
(cd "$BUILD/native" && zip -q -X -r "$BUILD/unsigned.apk" lib)
"$BT/zipalign" -f -p 4 "$BUILD/unsigned.apk" "$BUILD/aligned.apk"
"$BT/apksigner" sign --ks "$KS" --ks-key-alias matinee \
  --ks-pass "pass:$STOREPASS" --key-pass "pass:$KEYPASS" \
  --out "$APK_OUT" "$BUILD/aligned.apk"
"$BT/apksigner" verify "$APK_OUT"
rm -f "$APK_OUT.idsig"

echo "==> $APK_OUT ($(wc -c < "$APK_OUT" | awk '{printf "%d bytes, %.1f MB", $1, $1/1048576}'))"
