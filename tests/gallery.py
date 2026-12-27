"""Pictures of every screen and state of the app. Usage: python tests/gallery.py OUT_DIR CLIP.y4m [state ...]
CLIP is the made-up camera picture that tests/camera.py leaves in its folder (clip135.y4m)."""
import sys
from pathlib import Path
import base64
import numpy as np
from clip import RENDER, picture, y4m
from common import app, open_view

OUT = Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True); CLIP = sys.argv[2]
PLACE = (43.4370, -5.1950); AZ, PITCH = 135, 2      # where and how the clip was made
PERMS = ['geolocation', 'camera', 'accelerometer', 'gyroscope', 'magnetometer']
WIDE = {'viewport': {'width': 844, 'height': 390}}
NATIVE = "window.Phone = {fov: () => 60, ready() {}, version: () => 9, buzz() {}, share(n, d) { window.shared = [n, d.length]; }, settings() {}, save() { return true; }};"


def phone(page, az=AZ - 3, pitch=PITCH + .5):
    cdp = page.context.new_cdp_session(page)
    wide = page.evaluate('screen.orientation.angle') == 90
    for i in range(30):
        w = .05 * (i % 2); cdp.send('DeviceOrientation.setDeviceOrientationOverride', {'alpha': (270 - az + w) % 360, 'beta': -180, 'gamma': 90 - pitch} if wide else {'alpha': (-az + w) % 360, 'beta': 90 + pitch, 'gamma': 0}); page.wait_for_timeout(25)


def wide_clip():
    f = OUT / 'wide.y4m'
    if not f.exists():
        with app(['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'], init=NATIVE, permissions=PERMS, geolocation={'latitude': PLACE[0], 'longitude': PLACE[1], 'accuracy': 8}) as page:
            camera(page, False); code = page.evaluate(RENDER, dict(w=1280, h=720, az=np.radians(AZ), pitch=np.radians(PITCH), fov=np.radians(36)))
        im = picture(np.frombuffer(base64.b64decode(code), np.uint8).reshape(720, 1280), 1280, 720); y4m(im, f)
    return str(f)


def start(page):
    if page.evaluate("document.body.dataset.mode") == 'home': page.click('#camera')
    elif page.query_selector('#start:visible'): page.click('#start')


def camera(page, locked=True):
    start(page); page.wait_for_function('mf.view && !mf.view.rough', timeout=60000); phone(page)
    if locked: page.wait_for_function("mf.lock.state === 'locked'", timeout=20000); page.wait_for_timeout(3200)


def run(state, name, native=True, clip=CLIP, perms=PERMS, place=PLACE, block=None, **ctx):
    if name.endswith('_wide') and state in (camera, picked): clip = wide_clip()
    flags = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] + ([f'--use-file-for-fake-video-capture={clip}'] if clip else [])
    if 'camera' not in perms: flags[0] = '--deny-permission-prompts'
    with app(flags, init=NATIVE if native else None, block=block, permissions=perms, geolocation={'latitude': place[0], 'longitude': place[1], 'accuracy': 8}, **ctx) as page:
        state(page)
        if page.evaluate("document.body.dataset.mode === 'view'") and not page.evaluate("document.body.classList.contains('flying')"): page.wait_for_function('mf.painted && !mf.view.rough', timeout=30000); page.wait_for_timeout(300)
        page.screenshot(path=OUT / f'{name}.png'); print(name, page.errors[:2])


def picked(page): camera(page); tap_name(page)
def tap_name(page):
    m = page.evaluate("(() => { const l = mf.labels[1] || mf.labels[0]; return [(l.box.l + l.box.r) / 2, l.box.t + 12] })()"); page.mouse.click(*m); page.wait_for_timeout(900)
def diagram(page): camera(page); page.click('#toDiagram'); page.wait_for_timeout(900)
def peak(page): open_view(page, 'Torre Cerredo'); page.wait_for_timeout(2200)
def search(q):
    def go(page): camera(page, False); page.click('#find'); page.fill('#q', q); page.wait_for_timeout(300)
    return go
def chooser(page):
    camera(page); m = page.evaluate("mf.marks.filter(m => m.group.length > 2 && m.x > 60 && m.x < 330).map(m => [m.x, m.y])[0]"); page.mouse.click(*m); page.wait_for_timeout(500)
def sunset(page): peak(page); page.click('#sun'); page.wait_for_timeout(1800)
def shot(page): camera(page); page.click('#shoot'); page.wait_for_timeout(700)
def flight(page): picked(page); page.click('#go'); page.wait_for_function("document.body.classList.contains('flying')", timeout=15000); page.wait_for_timeout(1500)
def zoomed(page): camera(page); page.evaluate('mf.scaleBy(3)'); page.wait_for_timeout(900)


STATES = {
    'first': (lambda p: p.wait_for_timeout(900), {}),
    'web_home': (lambda p: p.wait_for_timeout(900), dict(native=False)),
    'no_camera': (lambda p: (start(p), p.wait_for_timeout(2500)), dict(perms=['geolocation'])),
    'no_location': (lambda p: (start(p), p.wait_for_timeout(2500)), dict(perms=[x for x in PERMS if x != 'geolocation'])),
    'no_terrain': (lambda p: (start(p), p.wait_for_timeout(6000)), dict(block='**/*.bin')),
    'outside': (lambda p: (start(p), p.wait_for_timeout(5000)), dict(place=(37.4, -5.98))),
    'indoors': (lambda p: (camera(p, False), p.wait_for_timeout(14000)), dict(clip=None)),
    'searching': (lambda p: camera(p, False), dict(clip=None)),
    'locked': (camera, {}), 'zoomed': (zoomed, {}), 'card': (picked, {}), 'diagram': (diagram, {}), 'peak': (peak, {}),
    'search': (search('pe'), {}), 'search_none': (search('qwxz'), {}),
    'chooser': (chooser, {}), 'sunset': (sunset, {}), 'shot': (shot, {}), 'flight': (flight, {}),
    'locked_wide': (camera, WIDE), 'card_wide': (picked, WIDE), 'peak_wide': (peak, WIDE), 'first_wide': (lambda p: p.wait_for_timeout(900), WIDE),
}
if __name__ == '__main__':
    for n in sys.argv[3:] or STATES:
        fn, kw = STATES[n]
        try: run(fn, n, **kw)
        except Exception as e: print(n, 'FAILED', str(e)[:200].replace('\n', ' '))
