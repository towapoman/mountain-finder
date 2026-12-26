"""Reads data/terrain tiles back into one array per level."""
import json, zlib
from pathlib import Path
import numpy as np

ROOT = Path(__file__).parent.parent / 'data' / 'terrain'
INDEX = json.loads((ROOT / 'index.json').read_text()) if (ROOT / 'index.json').exists() else None
N = 400


def tile(key):
    b = np.frombuffer(zlib.decompress((ROOT / (key + '.bin')).read_bytes()), np.uint8).astype(np.int32)
    z = (b[:N * N] << 8 | b[N * N:]).reshape(N, N)
    d = np.where(z & 1, -(z + 1) // 2, z // 2)
    return d.cumsum(0).cumsum(1).astype(np.int16)


def level(L):
    """(array, lon0, lat0, step): row 0 = south, lon0/lat0 = centre of cell 0."""
    keys = [k for k in INDEX['bytes'] if k[0] == str(L)]
    xy = np.array([[int(v) for v in k[2:].split('_')] for k in keys])
    x0, y0 = xy.min(0); x1, y1 = xy.max(0)
    a = np.zeros(((y1 - y0 + 1) * N, (x1 - x0 + 1) * N), np.int16)
    for k, (x, y) in zip(keys, xy):
        a[(y - y0) * N:(y - y0 + 1) * N, (x - x0) * N:(x - x0 + 1) * N] = tile(k)
    step = INDEX['step'] * 2 ** L
    return a, (x0 * N + .5) * step, (y0 * N + .5) * step, step
