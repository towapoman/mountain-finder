"""Builds data/info.json and data/photos/: a short text and a free photo for well-known peaks.

Usage: python tools/build_info.py CACHE_DIR     (after build_peaks.py)

Texts come from Wikipedia (CC BY-SA), photos from Wikimedia Commons with author and licence kept.
info.json: "name|lat|lon" as in peaks.json -> {t: text, l: language, u: page, p: photo file, a: author, c: licence, s: photo page}
"""
import html, io, json, re, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).parent.parent / 'data'; cache = Path(sys.argv[1]); keep = cache / 'info'; keep.mkdir(exist_ok=True)
AGENT = {'User-Agent': 'mountain-finder-build/1.0'}
# photos that do not show the mountain, or have words drawn on them
SKIP = {'Caimodorro', 'Cotalvío', 'Obeña', 'Porto de Ancares', 'Cuetu de la Concilla', 'Torre de las Llastrias', 'O Casal', 'O Enxameado', 'Aketegi', 'Cotalvão', 'Monte da Cova da Serpe'}
FREE = re.compile(r'^(cc0|cc[ -]by(-sa)?[ -]|public domain|pd|gfdl|fal|attribution)', re.I)


def get(url, name):
    f = keep / name
    if not f.exists():
        for k in range(8):
            try: f.write_bytes(urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=40).read()); time.sleep(1.2); break
            except urllib.error.HTTPError as e:
                if e.code not in (429, 503) or k == 7: raise
                wait = e.headers.get('Retry-After', ''); time.sleep(int(wait) + 1 if wait.isdigit() else 15 * (k + 1))      # they say how long to wait
    return f.read_bytes()


def api(host, tag, **q): return json.loads(get(f'https://{host}/w/api.php?' + urllib.parse.urlencode({'format': 'json', 'formatversion': 2, **q}), tag + '.json'))


peaks = json.loads((ROOT / 'peaks.json').read_text('utf8'))['peaks']
la, lo = (np.array([p[k] for p in peaks]) for k in (1, 2))
want = {}      # wikidata id -> peak
for n in json.loads((cache / 'peaks_osm2.json').read_text('utf8'))['elements']:
    q = n['tags'].get('wikidata', '')
    if not re.fullmatch(r'Q\d+', q): continue
    d = np.hypot((la - n['lat']) * 111.2, (lo - n['lon']) * 81)
    name = re.sub(r'\s+', ' ', n['tags']['name']).strip()
    near = [i for i in np.nonzero(d < .4)[0] if name == peaks[i][0] or name in (peaks[i] + [''])[6]]
    if not near: continue
    p = peaks[near[0]]; home = -8.2 < p[2] < -3.4 and 42.2 < p[1] < 43.8
    if home or p[4] > 25: want.setdefault(q, p)
# well-separated peaks the map does not link: a Wikipedia page with the same name at the same place
done = {id(p) for p in want.values()}
lone = [p for p in peaks if id(p) not in done and -7.4 < p[2] < -4.2 and 42.7 < p[1] < 43.7 and p[4] > 1.5]
for k in range(0, len(lone), 50):
    part = lone[k:k + 50]
    r = api('es.wikipedia.org', f'lone{k}_{len(lone)}', action='query', prop='coordinates|pageprops', ppprop='wikibase_item|disambiguation', colimit=50, redirects=1, titles='|'.join(p[0] for p in part))
    to = {x['from']: x['to'] for x in r['query'].get('normalized', [])}; to2 = {x['from']: x['to'] for x in r['query'].get('redirects', [])}; got = {x['title']: x for x in r['query']['pages']}
    for p in part:
        t = to.get(p[0], p[0]); x = got.get(to2.get(t, t), {}); c = (x.get('coordinates') or [None])[0]; q = x.get('pageprops', {}).get('wikibase_item')
        if c and q and np.hypot((c['lat'] - p[1]) * 111, (c['lon'] - p[2]) * 81) < 2.5: want.setdefault(q, p); print('found', p[0])
print(len(want), 'peaks to look up')
ids = sorted(want); page, photo = {}, {}
for k in range(0, len(ids), 50):
    r = api('www.wikidata.org', f'wd{k}_{ids[k]}', action='wbgetentities', ids='|'.join(ids[k:k + 50]), props='claims|sitelinks')
    for q, e in r['entities'].items():
        for lang in ('en', 'es', 'ast', 'gl'):
            if f'{lang}wiki' in e.get('sitelinks', {}): page[q] = (lang, e['sitelinks'][f'{lang}wiki']['title']); break
        c = e.get('claims', {}).get('P18')
        if c and 'datavalue' in c[0]['mainsnak']: photo[q] = c[0]['mainsnak']['datavalue']['value']
text = {}
for lang in ('en', 'es', 'ast', 'gl'):
    t = [(q, p[1]) for q, p in page.items() if p[0] == lang]
    for k in range(0, len(t), 20):
        r = api(f'{lang}.wikipedia.org', f'ex_{lang}{k}_{t[k][0]}', action='query', prop='extracts', exintro=1, explaintext=1, exlimit=20, redirects=1, titles='|'.join(x[1] for x in t[k:k + 20]))
        to = {x['from']: x['to'] for x in r['query'].get('redirects', []) + r['query'].get('normalized', [])}; got = {x['title']: x.get('extract', '') for x in r['query']['pages']}
        for q, title in t[k:k + 20]:
            title2 = to.get(title, title); text[q] = got.get(to.get(title2, title2), '')


def short(s):
    s = s.replace('\u200b', '')
    s = re.sub(r'\s*\((?:[^()]|\([^()]*\))*\)', '', re.sub(r'\[[^\]]*\]', '', s)); s = re.sub(r'\s+', ' ', s).strip().replace(' ,', ',').replace(' .', '.').replace('. y ', ' y ')
    out = ''
    for x in re.split(r'(?<=[a-záéíóúñ\d\)»"]\.) (?=[A-ZÁÉÍÓÚÑ])', s):
        if out and len(out) + len(x) > 230: break
        out = (out + ' ' + x).strip()
    return out if 40 < len(out) < 420 else ''


files = {}
names = sorted(set(photo.values()))
for k in range(0, len(names), 40):
    r = api('commons.wikimedia.org', f'im{k}_{len(names)}', action='query', prop='imageinfo', iiprop='url|extmetadata|mime', iiurlwidth=640, iiextmetadatafilter='Artist|LicenseShortName', titles='|'.join('File:' + x for x in names[k:k + 40]))
    norm = {x['to']: x['from'] for x in r['query'].get('normalized', [])}
    for x in r['query']['pages']:
        if x.get('imageinfo'): files[norm.get(x['title'], x['title'])[5:]] = x['imageinfo'][0]
plain = lambda s: re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', '', s))).strip()
(ROOT / 'photos').mkdir(exist_ok=True); out = {}
for f in (ROOT / 'photos').glob('*.webp'): f.unlink()


def one(q):
    p = want[q]; e = {}; t = short(text.get(q, ''))
    if t: e.update(t=t, l=page[q][0], u=f'https://{page[q][0]}.wikipedia.org/wiki/' + urllib.parse.quote(page[q][1].replace(' ', '_')))
    f = files.get(photo.get(q)); m = f and f.get('extmetadata', {})
    lic = m and plain(m.get('LicenseShortName', {}).get('value', ''))
    if p[0] not in SKIP and f and f['mime'] == 'image/jpeg' and lic and FREE.match(lic):
        try:
            im = Image.open(io.BytesIO(get(f['thumburl'], q + '.jpg'))).convert('RGB'); w, h = im.size
            if w / h > .62:
                th = min(h, round(w * .62)); y = round((h - th) * .4); im = im.crop((0, y, w, y + th)).resize((560, round(560 * th / w)), Image.LANCZOS)
                im.save(ROOT / 'photos' / f'{q}.webp', quality=66, method=6)
                e.update(p=q, a=plain(m.get('Artist', {}).get('value', ''))[:60] or 'Unknown author', c=lic, s=f['descriptionurl'])
        except Exception as x: print(q, p[0], x)
    if e: out[f'{p[0]}|{p[1]}|{p[2]}'] = e


for q in ids: one(q)      # one at a time, as Wikimedia asks
(ROOT / 'info.json').write_text(json.dumps(dict(sorted(out.items())), ensure_ascii=False, separators=(',', ':')), 'utf8')
print(len(out), 'with something,', sum('p' in e for e in out.values()), 'photos,', sum('t' in e for e in out.values()), 'texts', {l: sum(e.get('l') == l for e in out.values()) for l in ('en', 'es', 'ast', 'gl')})
print(round(sum(f.stat().st_size for f in (ROOT / 'photos').iterdir()) / 1e6, 1), 'MB of photos,', round((ROOT / 'info.json').stat().st_size / 1e3), 'kB of text')
