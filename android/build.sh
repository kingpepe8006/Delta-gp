#!/usr/bin/env bash
# Builds a signed release APK with the plain Android command-line tools (no Gradle needed).
# Ubuntu: apt-get install aapt apksigner zipalign dalvik-exchange android-sdk-platform-23 openjdk-17-jdk
# Signing: KEYSTORE=path KS_PASS=password (alias "macaugp"). Keep the keystore safe: updates must use the same key.
set -euo pipefail
cd "$(dirname "$0")/.."
ANDROID_JAR="${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}"
DX="${DX:-dalvik-exchange}"
KEYSTORE="${KEYSTORE:-android/release.keystore}"
: "${KS_PASS:?set KS_PASS to the keystore password}"
OUT=android/out
rm -rf "$OUT" && mkdir -p "$OUT/classes" "$OUT/assets/www"
npx vite build
cp -r dist/. "$OUT/assets/www/"
javac -nowarn -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -d "$OUT/classes" android/java/com/macauguia/gp/*.java
"$DX" --dex --min-sdk-version=24 --output="$OUT/classes.dex" "$OUT/classes"
aapt package -f -M android/AndroidManifest.xml -S android/res -A "$OUT/assets" -I "$ANDROID_JAR" -F "$OUT/unsigned.apk"
(cd "$OUT" && aapt add unsigned.apk classes.dex >/dev/null)
zipalign -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
apksigner sign --ks "$KEYSTORE" --ks-key-alias macaugp --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" --out "$OUT/MacauGuiaGP.apk" "$OUT/aligned.apk"
apksigner verify --print-certs "$OUT/MacauGuiaGP.apk" | head -3
ls -lh "$OUT/MacauGuiaGP.apk"
