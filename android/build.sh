#!/usr/bin/env bash
# Builds mountain-finder.apk with the plain Android tools, no Gradle.
# Needs ANDROID_HOME, a JDK, and KEYSTORE (file) + KEYSTORE_PASS (password). Usage: android/build.sh VERSION_NUMBER
set -euo pipefail
cd "$(dirname "$0")"
V=${1:?version number}; BT=$(ls -d "$ANDROID_HOME"/build-tools/35.* | sort -V | tail -1); JAR=$ANDROID_HOME/platforms/android-34/android.jar
rm -rf out; mkdir -p out/assets/www out/classes out/dex
cp -r ../index.html ../style.css ../app.webmanifest ../icon.svg ../icon-180.png ../icon-512.png ../js ../fonts ../opening.webp ../data out/assets/www/
"$BT/aapt2" compile --dir res -o out/res.zip
"$BT/aapt2" link -o out/base.apk -I "$JAR" --manifest AndroidManifest.xml -A out/assets -0 bin -0 png \
  --version-code "$V" --version-name "1.$V" ${DEBUG:+--debug-mode} out/res.zip
javac -nowarn -source 11 -target 11 -classpath "$JAR" -d out/classes $(find src -name '*.java')
"$BT/d8" --release --min-api 26 --lib "$JAR" --output out/dex $(find out/classes -name '*.class')
(cd out/dex && zip -q ../base.apk classes.dex)
"$BT/zipalign" -f 4 out/base.apk out/aligned.apk
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASS --out out/mountain-finder.apk out/aligned.apk
"$BT/apksigner" verify --min-sdk-version 26 out/mountain-finder.apk
ls -la out/mountain-finder.apk
