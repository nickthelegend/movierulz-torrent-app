#!/bin/sh
# Unit-tests VideoGuard on the build machine. Needs JDK 17 and network access (one Archive range request).
set -e
here="$(cd "$(dirname "$0")" && pwd)"
src="$here/../../android/src/com/nickthelegend/matinee"
out="$(mktemp -d)"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
version="$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' "$here/../../android/AndroidManifest.xml" | head -1)"
curl -s --max-time 60 -L -r 0-31 -o "$out/popeye.bin" "https://archive.org/download/Popeye_forPresident/Popeye_forPresident_512kb.mp4"
"$JAVA_HOME/bin/javac" -d "$out" "$src/VideoGuard.java" "$here/VideoGuardTest.java"
"$JAVA_HOME/bin/java" -cp "$out" com.nickthelegend.matinee.VideoGuardTest \
  "$out/popeye.bin" "$here/../../android/out/matinee-$version.apk" /bin/ls
rm -rf "$out"
