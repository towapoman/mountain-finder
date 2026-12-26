"""Builds data/peaks.json from OpenStreetMap peaks and the terrain tiles.

Usage: python tools/build_peaks.py CACHE_DIR     (after build_terrain.py)

Each peak: [name, lat, lon, height, isolation km, 1 if well known, other names]. The position is moved to the
highest cell nearby; isolation is the distance to the nearest higher ground.
"""
import json, re, sys, urllib.parse, urllib.request
from pathlib import Path
import numpy as np
import terrain

# summits that everybody calls by another name than the map does: (map name, lat, lon) -> name
COMMON = {('Paisano', 43.385, -5.864): 'Monte Naranco'}

cache = Path(sys.argv[1]) / 'peaks_osm2.json'
if not cache.exists():
    q = '[out:json][timeout:80];node[natural~"^(peak|volcano|hill)$"][name](40.0,-9.6,44,0.8);out;'
    req = urllib.request.Request('https://overpass-api.de/api/interpreter', urllib.parse.urlencode({'data': q}).encode(),
                                 {'User-Agent': 'mountain-finder-build/1.0'})
    cache.write_bytes(urllib.request.urlopen(req, timeout=100).read())
nodes = json.loads(cache.read_text('utf8'))['elements']
levels = [terrain.level(L) for L in range(4)]
# highest ground per 16 x 16 cells of the coarse grid, for the long searches
a3, lon3, lat3, s3 = levels[3]
H, W = a3.shape
coarse = a3[:H // 16 * 16, :W // 16 * 16].reshape(H // 16, 16, W // 16, 16).max((1, 3))


def cell(L, lat, lon):
    a, lon0, lat0, s = levels[L]
    return round((lat - lat0) / s), round((lon - lon0) / s)


def snap(lat, lon):
    for L in range(4):
        w, s, e, n = terrain.INDEX['boxes'][L]
        if w + .01 < lon < e - .01 and s + .01 < lat < n - .01:
            break
    a, lon0, lat0, st = levels[L]
    j, i = cell(L, lat, lon)
    r = [3, 2, 1, 1][L]    # about 75 to 200 m
    if j < r or i < r: return lat, lon, 0, L
    box = a[j - r:j + r + 1, i - r:i + r + 1]
    if box.size == 0: return lat, lon, 0, L
    y, x = np.unravel_index(box.argmax(), box.shape)
    h = int(box[y, x])
    if box[r, r] == h: return lat, lon, h, L
    return lat0 + (j - r + y) * st, lon0 + (i - r + x) * st, h, L


def higher(a, lon0, lat0, s, lat, lon, h, radii):
    j, i = round((lat - lat0) / s), round((lon - lon0) / s)
    for r in radii:
        y0, x0 = max(j - r, 0), max(i - r, 0)
        ys, xs = np.nonzero(a[y0:j + r + 1, x0:i + r + 1] > h)
        if len(ys):
            d = np.hypot((ys + y0 - j) * s * 111.2, (xs + x0 - i) * s * 111.3 * np.cos(np.radians(lat))).min()
            if d <= r * s * 111.3 * np.cos(np.radians(lat)): return float(d)
    return None


out, errors = [], []
for p in nodes:
    t = p['tags']
    m = re.match(r'\s*(\d+(?:[.,]\d+)?)', t.get('ele', ''))
    ele = float(m[1].replace(',', '.')) if m else None
    lat, lon, dem, L = snap(p['lat'], p['lon'])
    if L == 0 and ele: errors.append(ele - dem)
    if not ele or abs(ele - dem) > 80:     # missing or clearly wrong
        ele = dem
    if ele < 30: continue
    use = 2 if L < 3 else 3
    j, i = cell(use, lat, lon)      # the coarser cells keep the highest ground, so compare with those
    above = max(ele, dem, int(levels[use][0][max(j - 1, 0):j + 2, max(i - 1, 0):i + 2].max(initial=0))) + 1
    iso = higher(*levels[use], lat, lon, above, (4, 16, 64))
    if iso is None: iso = higher(coarse, lon3 + 7.5 * s3, lat3 + 7.5 * s3, 16 * s3, lat, lon, above, (8, 32, 128, 700))
    if iso is None: iso = 500
    known = int('wikipedia' in t or 'wikidata' in t)
    if L == 3 and iso < 2 and not known: continue      # far away: only the ones that stand out
    name = re.sub(r'\s+', ' ', t['name']).strip()
    others = [x.strip() for k in ('alt_name', 'name:es', 'name:ast') for x in t.get(k, '').split(';')]
    for (n, la0, lo0), common in COMMON.items():
        if n == name and abs(la0 - lat) < .01 and abs(lo0 - lon) < .01: name, others, known = common, [name] + others, 1
    others = ', '.join(x for x in dict.fromkeys(others) if x and x != name)
    out.append([name, round(lat, 5), round(lon, 5), round(ele), round(iso, 1), known] + ([others] if others else []))
# the grid shaves sharp tops, so also compare surveyed heights; of two equal names on one top the known one wins
la, lo, hh, kn = (np.array([p[k] for p in out], float) for k in (1, 2, 3, 5))
order = hh + kn * .4 - np.arange(len(out)) * 1e-6
for i, p in enumerate(out):
    k = order > order[i]
    if k.any(): p[4] = round(min(p[4], np.hypot((la[k] - la[i]) * 111.2, (lo[k] - lo[i]) * 111.3 * np.cos(np.radians(la[i]))).min()), 1)
out.sort(key=lambda p: -p[4])
(terrain.ROOT.parent / 'peaks.json').write_text(json.dumps({'peaks': out}, ensure_ascii=False, separators=(',', ':')), 'utf8')
e = np.array(errors)
print(len(out), 'peaks. Surveyed height minus grid height, metres: median %.1f, 5%% %.1f, 95%% %.1f, off by more than 60: %d of %d'
      % (np.median(e), *np.percentile(e, [5, 95]), (abs(e) > 60).sum(), len(e)))
