"""Builds data/terrain/ from IGN's 25 m elevation model (MDT25).

Usage: python tools/build_terrain.py CACHE_DIR     (needs numpy, scipy, pillow)

Four levels of detail. Level L has cells of 0.00025 * 2^L degrees (about 25, 50, 100, 200 m),
cut in tiles of 400 x 400 cells. Each level keeps the HIGHEST of the 2 x 2 cells under it, so
a far summit or ridge never loses height. Portugal and France come from the AWS terrain tiles.
Tile file: int16 metres, row 0 = south, predicted from W + N - NW, zigzag, high bytes then low
bytes, zlib.
"""
import io, json, math, sys, time, urllib.request, zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

Image.MAX_IMAGE_PIXELS = None
CACHE = Path(sys.argv[1]); CACHE.mkdir(parents=True, exist_ok=True)
OUT = Path(__file__).parent.parent / 'data' / 'terrain'
N, STEP, BLOCK = 400, 0.00025, 0.8
# west, south, east, north covered by each level
BOXES = [(-7.4, 42.7, -4.2, 43.7), (-8.2, 42.2, -3.4, 43.8), (-8.8, 41.6, -2.4, 44.0), (-9.6, 40.0, 0.8, 44.0)]
WCS = ('https://servicios.idee.es/wcs-inspire/mdt?service=WCS&version=2.0.1&request=GetCoverage'
       '&CoverageId=Elevacion4258_25&format=image/tiff&subset=Lat({:.4f},{:.4f})&subset=Long({:.4f},{:.4f})')
AWS = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/11/{}/{}.png'


def fetch(url, name):
    f = CACHE / name
    if not f.exists():
        for attempt in range(4):
            try:
                req = urllib.request.Request(url, headers={'User-Agent': 'mountain-finder-build/1.0'})
                data = urllib.request.urlopen(req, timeout=120).read()
                Image.open(io.BytesIO(data)).verify()
                tmp = f.with_suffix('.part'); tmp.write_bytes(data); tmp.replace(f)
                break
            except Exception as e:
                if attempt == 3:
                    raise RuntimeError(f'{url}: {e}')
                time.sleep(2 + 4 * attempt)
    return Image.open(f)


def ign(w, s, lon, lat):
    """MDT25 at the given cell centres of one block."""
    m = 0.003
    lo0, lo1, la0, la1 = max(w - m, -18), w + BLOCK + m, s - m, min(s + BLOCK + m, 43.929)
    im = fetch(WCS.format(la0, la1, lo0, lo1), f'ign_{w:.1f}_{s:.1f}.tif')
    a = np.asarray(im).astype(np.float32)
    sx, sy = im.tag_v2[33550][:2]
    x0, y0 = im.tag_v2[33922][3:5]
    a[(a < 0) | (a > 4000)] = 0
    rows, cols = (y0 - lat) / sy - 0.5, (lon - x0) / sx - 0.5
    g = np.meshgrid(rows, cols, indexing='ij')
    return map_coordinates(a, g, order=1, mode='constant', cval=0)


def aws(lon, lat):
    n = 2 ** 11 * 256
    px = (lon + 180) / 360 * n - 0.5
    py = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n - 0.5
    tx0, tx1 = int(px.min() // 256), int((px.max() + 1) // 256)
    ty0, ty1 = int(py.min() // 256), int((py.max() + 1) // 256)
    keys = [(x, y) for y in range(ty0, ty1 + 1) for x in range(tx0, tx1 + 1)]
    with ThreadPoolExecutor(6) as ex:
        list(ex.map(lambda k: fetch(AWS.format(*k), f'aws_{k[0]}_{k[1]}.png'), keys))
    big = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.float32)
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            t = np.asarray(fetch(AWS.format(tx, ty), f'aws_{tx}_{ty}.png').convert('RGB')).astype(np.float32)
            big[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = \
                t[..., 0] * 256 + t[..., 1] + t[..., 2] / 256 - 32768
    g = np.meshgrid(py - ty0 * 256, px - tx0 * 256, indexing='ij')
    return np.maximum(map_coordinates(big, g, order=1, mode='nearest'), 0)


def encode(a):
    p = np.zeros((N + 1, N + 1), np.int32)
    p[1:, 1:] = a
    d = p[1:, 1:] - p[1:, :-1] - p[:-1, 1:] + p[:-1, :-1]
    z = np.where(d >= 0, 2 * d, -2 * d - 1).astype(np.uint16)
    return zlib.compress((z >> 8).astype(np.uint8).tobytes() + (z & 255).astype(np.uint8).tobytes(), 9)


def block(ws):
    w, s = ws
    n = round(BLOCK / STEP)
    lon, lat = w + (np.arange(n) + 0.5) * STEP, s + (np.arange(n) + 0.5) * STEP
    a = ign(w, s, lon, lat)
    if (s < 42.2 and w < -6) or w >= -2.4:   # may hold Portugal or France
        hole = a <= 0
        if w >= -2.4:
            hole &= lon[None, :] > -1.9
        else:
            hole &= lat[:, None] < 42.2
        if hole.any():
            a = np.where(hole, aws(lon, lat), a)
    a = np.rint(a).astype(np.int32)
    done, sea = {}, []
    for L, (bw, bs, be, bn) in enumerate(BOXES):
        if L:
            a = np.maximum(np.maximum(a[::2, ::2], a[1::2, ::2]), np.maximum(a[::2, 1::2], a[1::2, 1::2]))
        span = N * STEP * 2 ** L
        for j in range(a.shape[0] // N):
            for i in range(a.shape[1] // N):
                tw, ts = w + i * span, s + j * span
                if not (bw - 1e-6 <= tw < be - 1e-6 and bs - 1e-6 <= ts < bn - 1e-6):
                    continue
                key = f'{L}/{round(tw / span)}_{round(ts / span)}'
                t = a[j * N:(j + 1) * N, i * N:(i + 1) * N]
                if not t.any():
                    sea.append(key)
                    continue
                data = encode(t)
                f = OUT / (key + '.bin'); f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(data)
                done[key] = len(data)
    print('block', round(w, 1), round(s, 1), len(done), 'tiles', flush=True)
    return done, sea


if __name__ == '__main__':
    W, S, E, NN = BOXES[3]
    blocks = [(W + i * BLOCK, S + j * BLOCK) for i in range(round((E - W) / BLOCK)) for j in range(round((NN - S) / BLOCK))]
    tiles, sea = {}, []
    with ThreadPoolExecutor(4) as ex:
        for d, z in ex.map(block, blocks):
            tiles.update(d); sea += z
    (OUT / 'index.json').write_text(json.dumps(
        {'n': N, 'step': STEP, 'boxes': BOXES, 'sea': sorted(sea), 'bytes': dict(sorted(tiles.items()))}, separators=(',', ':')))
    for L in range(4):
        v = [b for k, b in tiles.items() if k[0] == str(L)]
        print('level', L, len(v), 'tiles', round(sum(v) / 1e6, 1), 'MB')
