"""Plays a made-up camera picture with a known direction, gives the app a compass that is wrong,
and checks that the lines lock onto the true direction by themselves and stay there.

Usage: python tests/camera.py OUT_DIR
"""
import base64, json, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter
from common import app
from camera_cases import CASES

OUT = Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
W, H = 720, 1080      # Chrome's stand-in camera crops anything taller
RENDER = """async ({w, h, az, pitch, fov}) => {
  const {fromAngles} = mf, b = fromAngles(az, pitch), F = h / 2 / Math.tan(fov / 2), v = mf.view, out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = (x + .5 - w / 2) / F, u = -(y + .5 - h / 2) / F, d = b.f.map((q, i) => q + b.r[i] * a + b.u[i] * u);
    const c = (Math.round(Math.atan2(d[0], d[1]) / 2 / Math.PI * 7200) + 7200) % 7200, el = Math.atan2(d[2], Math.hypot(d[0], d[1]));
    let i = v.start[c]; const e = v.start[c + 1]; while (i < e && v.el[i] < el) i++;
    out[y * w + x] = i === e ? 0 : 1 + Math.min(250, Math.log2(1 + v.dist[i] / 1000) * 30);
  }
  let s = ''; for (let i = 0; i < out.length; i += 30000) s += String.fromCharCode(...out.subarray(i, i + 30000)); return btoa(s);
}"""


def picture(code):
    """Hazy hills under a sky with soft clouds, plus grain."""
    rng = np.random.default_rng(1); y = np.linspace(0, 1, H)[:, None]
    cloud = np.asarray(Image.fromarray(rng.integers(0, 255, (24, 14), np.uint8)).resize((W, H), Image.BICUBIC), float) / 255
    t = np.clip(code / 200, 0, 1)
    tex = np.asarray(Image.fromarray(rng.integers(0, 255, (H // 6, W // 6), np.uint8)).resize((W, H)), float) / 255 - .5
    img = np.zeros((H, W, 3))
    for k, (sky0, sky1, near, far) in enumerate([(120, 205, 60, 165), (165, 215, 80, 182), (215, 225, 55, 200)]):
        img[..., k] = np.where(code == 0, sky0 + (sky1 - sky0) * y + (cloud > .6) * (cloud - .6) * 90, near + (far - near) * t + tex * 50 * (1 - t))
    im = Image.fromarray(np.clip(img + rng.normal(0, 5, img.shape), 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(.8))
    return im


def y4m(im, path):
    yuv = np.asarray(im.convert('YCbCr'))
    planes = yuv[..., 0].tobytes() + yuv[::2, ::2, 1].tobytes() + yuv[::2, ::2, 2].tobytes()
    path.write_bytes(f'YUV4MPEG2 W{W} H{H} F10:1 Ip A1:1 C420jpeg\n'.encode() + (b'FRAME\n' + planes) * 3)


def enter(page, place, az, pitch):
    cdp = page.context.new_cdp_session(page)
    page.context.set_geolocation({'latitude': place[0], 'longitude': place[1], 'accuracy': 8})
    page.click('#camera')
    page.wait_for_function('mf.view', timeout=90000)
    for i in range(40):      # a stream of slightly shaky readings, like a phone in the hand
        cdp.send('DeviceOrientation.setDeviceOrientationOverride', {'alpha': (-az + .05 * (i % 2)) % 360, 'beta': 90 + pitch, 'gamma': 0})
        page.wait_for_timeout(25)
    page.wait_for_function('mf.pose.ready'); page.wait_for_timeout(300)
    return cdp


mf_ok = lambda page: 'You are at' in page.inner_text('#sub')
bad = 0
for n, (place, az, pitch, fov, dyaw, dpitch, unsure) in enumerate(CASES[int(a)] for a in (sys.argv[2:] or range(len(CASES)))):
    perms = dict(permissions=['geolocation', 'camera', 'accelerometer', 'gyroscope', 'magnetometer'], geolocation={'latitude': place[0], 'longitude': place[1]})
    flags = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']
    clip = OUT / f'clip{az}.y4m'
    if not (OUT / f'top{az}.json').exists():      # the made-up picture is kept for the next run
        with app(flags, **perms) as page:
            enter(page, place, az, pitch)
            top = page.evaluate('[...mf.view.top]')
            code = page.evaluate(RENDER, dict(w=W, h=H, az=np.radians(az), pitch=np.radians(pitch), fov=np.radians(fov)))
        im = picture(np.frombuffer(base64.b64decode(code), np.uint8).reshape(H, W)); y4m(im, clip)
        im.save(OUT / f'frame{az}.png'); (OUT / f'top{az}.json').write_text(json.dumps(top))
    with app(flags + [f'--use-file-for-fake-video-capture={clip}'], **perms) as page:
        cdp = enter(page, place, az + dyaw, pitch + dpitch)
        page.wait_for_function("document.querySelector('video').videoWidth > 0")
        page.screenshot(path=OUT / f'camera{az}_before.png')
        aim = '(() => { const f = mf.now().f; return [Math.atan2(f[0], f[1]) * 180 / Math.PI, Math.asin(f[2]) * 180 / Math.PI, mf.fov] })()'
        try: page.wait_for_function("mf.lock.state === 'locked'", timeout=15000)
        except Exception: pass
        note = page.evaluate('mf.lock.state'); page.wait_for_timeout(2500)
        page.screenshot(path=OUT / f'camera{az}_after.png'); got = page.evaluate(aim)
        err = [round((got[0] - az + 180) % 360 - 180, 2), round(got[1] - pitch, 2), round(got[2] - fov, 2)]
        print(f"case {az}: {note}, left over: heading {err[0]}, tilt {err[1]}, field of view {err[2]} degrees; match {page.evaluate('mf.match')}; errors: {page.errors}")
        bad += bool(page.errors)
        if note != 'locked':
            bad += not unsure; continue
        bad += abs(err[0]) > .6 or abs(err[1]) > .4
        # look around: the lines turn exactly as far as the phone, and are still right on return
        def turn(a, b):
            for k in range(1, 21):
                cdp.send('DeviceOrientation.setDeviceOrientationOverride', {'alpha': -(az + dyaw + a + (b - a) * k / 20) % 360, 'beta': 90 + pitch + dpitch, 'gamma': 0}); page.wait_for_timeout(20)
            page.wait_for_timeout(250)
        turn(0, 12); away = page.evaluate(aim); turn(12, 0); page.wait_for_timeout(600); home = page.evaluate(aim)
        moved = [round((away[0] - got[0] + 180) % 360 - 180, 2), round((home[0] - az + 180) % 360 - 180, 2)]; print('turned 12 degrees, lines turned', moved[0], '| off the true direction after coming back', moved[1])
        bad += abs(moved[0] - 12) > .5 or abs(moved[1]) > .4
        # zoom on the still picture: a peak stays on the same spot of the picture
        spot = '(() => { const p = mf.view.peaks.find(p => { const q = mf.project(p.az, p.el); return q && q[0] > 120 && q[0] < 270; }); if (!p) return null; const q = mf.project(p.az, p.el), r = document.querySelector("video").getBoundingClientRect(); return [(q[0] - r.left) / r.width, (q[1] - r.top) / r.height, p.id]; })()'
        same = spot.replace('find(p => {', 'find(p => { if (window.pid != null) return p.id === pid;')
        one = page.evaluate(same)
        if one:
            page.evaluate(f'window.pid = {one[2]}')
            page.mouse.move(195, 420); page.mouse.wheel(0, -700); page.wait_for_timeout(700)
            two = page.evaluate(same); print('zoom', round(page.evaluate('mf.zoom'), 1), 'peak on the picture before and after', [round(v, 4) for v in one[:2] + two[:2]])
            bad += max(abs(one[0] - two[0]), abs(one[1] - two[1])) > .002
            page.screenshot(path=OUT / f'camera{az}_zoom.png')
        # diagram from here, a peak from there, and back to the camera
        page.click('#toDiagram'); page.wait_for_timeout(500); page.screenshot(path=OUT / f'camera{az}_diagram.png')
        turned = page.evaluate('(() => { const f = mf.now().f; return (mf.look.az - Math.atan2(f[0], f[1])) * 180 / Math.PI % 360 })()')
        assert page.evaluate('document.body.dataset.mode') == 'view' and min(abs(turned), 360 - abs(turned)) < .1, turned
        if not page.evaluate('mf.labels.length'): continue
        name = page.evaluate('(() => { const l = mf.labels[0]; return [l.name, (l.box.l + l.box.r) / 2, l.box.t + 12] })()')
        page.mouse.click(name[1], name[2]); page.wait_for_timeout(200); page.screenshot(path=OUT / f'camera{az}_card.png'); page.click('#go'); page.wait_for_function('n => mf.view.peak?.[0] === n', arg=name[0], timeout=60000)
        page.wait_for_timeout(300); page.screenshot(path=OUT / f'camera{az}_there.png')
        page.click('#toCamera'); page.wait_for_timeout(800); assert page.evaluate('document.body.dataset.mode') == 'camera' and mf_ok(page)
        # dragging moves the lines by hand
        a = page.evaluate(aim); page.mouse.move(195, 420); page.mouse.down(); page.mouse.move(255, 420, steps=6); b = page.evaluate(aim); page.mouse.up()
        print('dragged, lines moved', round(b[0] - a[0], 2), 'degrees'); bad += abs(b[0] - a[0]) < 2 or bool(page.errors)
assert not bad, 'alignment is off'
print('ok')
