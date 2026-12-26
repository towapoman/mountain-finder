"""Compares the app's skyline with a separate, slower calculation on the untouched 25 m model.

Usage: python tests/accuracy.py CACHE_DIR [peak name ...]   (cache of tools/build_terrain.py)

The reference uses Vincenty's formula on the ellipsoid, a sample every 12.5 m to 120 km, and no
simplified levels. It shares no code with the app.
"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
from common import app, open_view

Image.MAX_IMAGE_PIXELS = None
CACHE = Path(sys.argv[1]); FAR = 120e3
a_, f_ = 6378137.0, 1 / 298.257222101; b_ = a_ * (1 - f_)


def direct(lat, lon, az, s):
    U1 = np.arctan((1 - f_) * np.tan(np.radians(lat))); s1 = np.arctan2(np.tan(U1), np.cos(az))
    sa = np.cos(U1) * np.sin(az); c2 = 1 - sa ** 2; u2 = c2 * (a_ ** 2 - b_ ** 2) / b_ ** 2
    A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2))); B = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)))
    sg = s / (b_ * A)
    for _ in range(5):
        cm = np.cos(2 * s1 + sg)
        sg = s / (b_ * A) + B * np.sin(sg) * (cm + B / 4 * np.cos(sg) * (-1 + 2 * cm ** 2))
    cm = np.cos(2 * s1 + sg)
    la = np.arctan2(np.sin(U1) * np.cos(sg) + np.cos(U1) * np.sin(sg) * np.cos(az), (1 - f_) * np.hypot(sa, np.sin(U1) * np.sin(sg) - np.cos(U1) * np.cos(sg) * np.cos(az)))
    lam = np.arctan2(np.sin(sg) * np.sin(az), np.cos(U1) * np.cos(sg) - np.sin(U1) * np.sin(sg) * np.cos(az))
    C = f_ / 16 * c2 * (4 + f_ * (4 - 3 * c2))
    L = lam - (1 - C) * f_ * sa * (sg + C * np.sin(sg) * (cm + C * np.cos(sg) * (-1 + 2 * cm ** 2)))
    return np.degrees(la), lon + np.degrees(L)


blocks = {}
def height(lat, lon):
    out = np.zeros(lat.shape, np.float32)
    bi, bj = np.floor((lon + 9.6) / .8).astype(int), np.floor((lat - 40) / .8).astype(int)
    for i, j in {*zip(bi.ravel().tolist(), bj.ravel().tolist())}:
        if (i, j) not in blocks:
            p = CACHE / f'ign_{-9.6 + i * .8:.1f}_{40 + j * .8:.1f}.tif'
            if not p.exists(): blocks[i, j] = None
            else:
                im = Image.open(p); a = np.asarray(im).astype(np.int16); a[(a < 0) | (a > 4000)] = 0
                blocks[i, j] = a, im.tag_v2[33922][3], im.tag_v2[33922][4], im.tag_v2[33550][0], im.tag_v2[33550][1]
        if blocks[i, j] is None: continue
        a, x0, y0, sx, sy = blocks[i, j]; k = (bi == i) & (bj == j)
        x, y = (lon[k] - x0) / sx - .5, (y0 - lat[k]) / sy - .5
        xi, yi = np.clip(x.astype(int), 0, a.shape[1] - 2), np.clip(y.astype(int), 0, a.shape[0] - 2); fx, fy = x - xi, y - yi
        out[k] = (a[yi, xi] * (1 - fx) + a[yi, xi + 1] * fx) * (1 - fy) + (a[yi + 1, xi] * (1 - fx) + a[yi + 1, xi + 1] * fx) * fy
    return out


def skyline(lat, lon, h0, cols):
    d = np.arange(15, FAR, 12.5); top, far = [], []
    e2 = f_ * (2 - f_); w = 1 - e2 * np.sin(np.radians(lat)) ** 2; N = a_ / np.sqrt(w); M = a_ * (1 - e2) / w ** 1.5
    for part in np.array_split(cols, max(1, len(cols) // 60)):
        az = (part / 7200 * 2 * np.pi)[:, None]
        h = height(*direct(lat, lon, az, d[None, :]))
        R = 1 / (np.cos(az) ** 2 / M + np.sin(az) ** 2 / N)
        g = d / R; t = np.arctan2((R + h) * np.cos(g) - R - h0, (R + h) * np.sin(g)) + .13 * g / 2
        k = t.argmax(1); top += t[np.arange(len(part)), k].tolist(); far += d[k].tolist()
    return np.degrees(top), np.array(far)


names = sys.argv[2:] or ['Monte Naranco', 'Peña Ubiña', 'Pico Pienzu']
cols = np.arange(0, 7200, 10); worst = 0
with app() as page:
    for n in names:
        open_view(page, n)
        v = page.evaluate('({lat: mf.view.lat, lon: mf.view.lon, h: mf.view.h0, top: [...mf.view.top], d: [...mf.view.topD]})')
        ref, far = skyline(v['lat'], v['lon'], v['h'], cols)
        ok = (np.array(v['d'])[cols] < FAR)
        e = (np.degrees(np.array(v['top'])[cols]) - ref)[ok]
        q = np.percentile(abs(e), [50, 95, 99]); worst = max(worst, q[1])
        print(f'{n}: {ok.sum()} directions, error in degrees: middle {q[0]:.3f}, 95% under {q[1]:.3f}, 99% under {q[2]:.3f}, bias {e.mean():+.3f}; farthest skyline {max(v["d"]) / 1000:.0f} km')
assert worst < 0.12, 'skyline is off by more than 0.12 degrees'
print('ok')
