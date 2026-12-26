"""Drives the app inside the emulator through the WebView's debug port."""
import itertools, json, subprocess, time, urllib.request
import websocket
tab = [t for t in json.load(urllib.request.urlopen('http://localhost:9222/json')) if t['type'] == 'page'][0]
ws = websocket.create_connection(tab['webSocketDebuggerUrl'], suppress_origin=True, timeout=60); ids = itertools.count(1)


def js(code):
    n = next(ids); ws.send(json.dumps({'id': n, 'method': 'Runtime.evaluate', 'params': {'expression': code, 'returnByValue': True, 'awaitPromise': True, 'userGesture': True}}))
    while True:
        m = json.loads(ws.recv())
        if m.get('id') == n:
            r = m['result']; assert 'exceptionDetails' not in r, r; return r['result'].get('value')


def wait(code, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if js(code): return True
        subprocess.run('adb emu geo fix -5.8705 43.3845', shell=True, stdout=subprocess.DEVNULL); time.sleep(2)
    return False


def shot(name): open(f'out/shots/{name}.png', 'wb').write(subprocess.check_output(['adb', 'exec-out', 'screencap', '-p']))


print('browser', js('navigator.userAgent'), '| camera field of view', js('Phone.fov()'))
js("document.getElementById('camera').click()")
checks = {'mountains worked out from GPS': wait('!!mf.view', 150), 'motion sensor': wait('mf.pose.ready', 20), 'camera picture': wait("document.querySelector('video').videoWidth > 0", 20)}
time.sleep(3); shot('2-camera'); checks['no stale message'] = 'No location' not in js("document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent")
print('title', js("document.getElementById('title').textContent + ' / ' + document.getElementById('sub').textContent"), '| message', js("document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent"), '| compass known', js('mf.pose.offset !== null'))
js("mf.openView(mf.peaks.find(p => p[0] === 'Peña Ubiña'))"); checks['view from a peak'] = wait("mf.view?.peak?.[0] === 'Peña Ubiña'", 150)
time.sleep(3); shot('3-view')
subprocess.run('adb shell input keyevent 4', shell=True); checks['back button'] = wait("document.body.dataset.mode === 'camera'", 12)
print(json.dumps(checks, indent=1)); assert all(checks.values())
