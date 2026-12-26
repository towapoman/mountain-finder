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
sleep 50      # Google services restart just after boot and take running apps down with them
adb shell am start -W -n $P/.MainActivity
sleep 8; mkdir -p out/shots; adb exec-out screencap -p > out/shots/1-home.png
pip install -q websocket-client
connect() { sleep "$1"; adb forward --remove-all; adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof $P | tr -d '\r'); }
restart() { adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity > /dev/null; sleep 7; }
offer() { adb push -q out/offer/update.zip out/offer/update.sig /data/local/tmp/; for x in zip sig; do adb shell "run-as $P sh -c 'cat > files/incoming.$x' < /data/local/tmp/update.$x"; done; }
[ -n "$(adb shell pidof $P)" ] || { echo "app not running, starting it again"; adb logcat -d | grep -a "Killing.*$P\|FATAL EXCEPTION" || true; restart; }
connect 0; python3 try.py walk
V=$2
echo "== a good update"; bash update.sh $((V + 1)) "$PWD/out/offer"; offer; restart; restart; connect 0; python3 try.py version $((V + 1))
echo "== an update with a wrong signature"; bash update.sh $((V + 2)) "$PWD/out/offer"; echo x >> out/offer/update.zip; offer; restart; restart; connect 0; python3 try.py version $((V + 1))
echo "== an update that does not start"; BREAK=1 bash update.sh $((V + 3)) "$PWD/out/offer"; offer; restart; restart; restart; restart; connect 0; python3 try.py version "$V"
