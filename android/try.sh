#!/usr/bin/env bash
# Installs the app on a running emulator, opens the camera view at a known place and checks it.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p out/shots; P=com.towapoman.mountainfinder
trap 'adb logcat -d > out/shots/log.txt || true' EXIT
adb install -r "$1"
for x in CAMERA ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION; do adb shell pm grant $P android.permission.$x; done
adb shell settings put global hide_error_dialogs 1      # a slow launcher must not cover the app
adb shell settings put secure location_mode 3
adb emu geo fix -5.8705 43.3845
adb shell am start -W -n $P/.MainActivity
sleep 8; adb exec-out screencap -p > out/shots/1-home.png
pip install -q websocket-client
adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof $P | tr -d '\r')
python3 try.py
