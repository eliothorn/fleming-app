#!/usr/bin/env bash
# Build the signed Android App Bundle (.aab) for Google Play on this Windows PC.
#
#   bash store/android-build.sh <versionCode>
#
# versionCode must be higher than every bundle uploaded to Play before it
# (Play refuses a repeat). The first upload is 1.
#
# Needs, all set up on 2026-12-02:
#   - Java 21 at %LOCALAPPDATA%\Android\jdk21 (Microsoft OpenJDK)
#   - Android SDK at %LOCALAPPDATA%\Android\Sdk (platform 36, build-tools)
#   - fleming-app/upload-keystore.jks, the Play upload key (gitignored)
#   - ANDROID_KEY_ALIAS and ANDROID_KEYSTORE_PASSWORD in .env.local
#
# Writes store/play/out/fleming-<versionCode>.aab (gitignored).
set -euo pipefail

VERSION_CODE="${1:?Usage: bash store/android-build.sh <versionCode>}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

# Read one value from .env.local without echoing it. Pastes into that file have
# arrived with a space after "=", so strip it.
envval() { grep -E "^$1=" .env.local | tail -1 | cut -d= -f2- | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//; s/^"(.*)"$/\1/'; }

KEYSTORE="$APP_DIR/upload-keystore.jks"
[ -f "$KEYSTORE" ] || { echo "No upload key at $KEYSTORE"; exit 1; }
ALIAS="$(envval ANDROID_KEY_ALIAS)"
PASS="$(envval ANDROID_KEYSTORE_PASSWORD)"
[ -n "$ALIAS" ] && [ -n "$PASS" ] || { echo "ANDROID_KEY_ALIAS / ANDROID_KEYSTORE_PASSWORD missing from .env.local"; exit 1; }

export JAVA_HOME="$LOCALAPPDATA/Android/jdk21"
export ANDROID_HOME="$LOCALAPPDATA/Android/Sdk"
export PATH="$JAVA_HOME/bin:$PATH"

# android/app/build.gradle signs with these when present; they are the names
# Codemagic uses, so the same build file serves both. A PKCS12 keystore has a
# single password for the store and the key.
export CM_KEYSTORE_PATH="$KEYSTORE"
export CM_KEYSTORE_PASSWORD="$PASS"
export CM_KEY_ALIAS="$ALIAS"
export CM_KEY_PASSWORD="$PASS"

npx cap sync android

cd android
./gradlew --no-daemon bundleRelease -PversionCode="$VERSION_CODE"
cd ..

mkdir -p store/play/out
OUT="store/play/out/fleming-$VERSION_CODE.aab"
cp android/app/build/outputs/bundle/release/app-release.aab "$OUT"

# Prove it is signed with the upload key, not unsigned or debug-signed.
"$JAVA_HOME/bin/jarsigner" -verify "$OUT" >/dev/null && echo "Signed: $OUT"
