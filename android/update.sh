#!/usr/bin/env bash
# Makes the signed over-the-air update: update.zip, update.sig, update.version.
# Same KEYSTORE and KEYSTORE_PASS as build.sh. Usage: android/update.sh VERSION_NUMBER OUT_DIR
set -euo pipefail
cd "$(dirname "$0")/.."; V=$1; O=$2; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$O" "$T/w/data"
cp -r index.html style.css app.webmanifest icon.svg icon-180.png icon-512.png js fonts opening.webp "$T/w/"; cp data/peaks.json data/info.json "$T/w/data/"; [ -z "${BREAK:-}" ] || echo 'throw 1' > "$T/w/js/app.js"
echo "$V" > "$T/w/version"; echo "$V" > "$O/update.version"
rm -f "$O/update.zip"; (cd "$T/w" && zip -qr "$T/u.zip" .); mv "$T/u.zip" "$O/update.zip"
openssl pkcs12 -in "$KEYSTORE" -passin env:KEYSTORE_PASS -nodes -nocerts -legacy 2>/dev/null > "$T/k.pem" || openssl pkcs12 -in "$KEYSTORE" -passin env:KEYSTORE_PASS -nodes -nocerts > "$T/k.pem"
openssl dgst -sha256 -sign "$T/k.pem" -out "$O/update.sig" "$O/update.zip"
