#!/bin/sh
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
task_java="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
"$task_java/bin/javac" -d "$out" "$here/../../android/src/com/nickthelegend/matinee/SiteHttp.java" "$here/SiteHttpTest.java"
"$task_java/bin/java" -cp "$out" com.nickthelegend.matinee.SiteHttpTest
