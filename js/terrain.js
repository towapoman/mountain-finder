// Loads the elevation tiles and samples them.
export const LEVELS = 4;
export const REACH = [15e3, 45e3, 120e3, 420e3];   // each level is used up to this distance (m)
const cache = new Map();
let index;

export async function loadIndex(base) {
  if (index) return index;
  const r = await fetch(base + 'index.json');
  if (!r.ok) throw new Error('Terrain data did not load.');
  const j = await r.json();
  j.base = base; j.seaSet = new Set(j.sea);
  return index = j;
}

async function inflate(buf) {
  const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

function decode(b, n) {
  const m = n * n, a = new Int16Array(m);
  for (let j = 0, i = 0; j < n; j++) {
    let w = 0, nw = 0;
    for (let k = 0; k < n; k++, i++) {
      const z = b[i] << 8 | b[m + i], north = j ? a[i - n] : 0;
      w = a[i] = (z & 1 ? -(z + 1) / 2 : z / 2) + w + north - nw;
      nw = north;
    }
  }
  return a;
}

async function tile(key) {
  if (cache.has(key)) return cache.get(key);
  const p = (async () => {
    const r = await fetch(index.base + key + '.bin');
    if (!r.ok) throw new Error('A piece of terrain did not load.');
    return decode(await inflate(await r.arrayBuffer()), index.n);
  })();
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  return p;
}

// Tile keys a view from this point needs, per level.
export function needed(lat, lon) {
  const out = [];
  for (let L = 0; L < LEVELS; L++) {
    const span = index.n * index.step * 2 ** L, r = REACH[L] + 2000;
    const dy = r / 111000, dx = r / (111320 * Math.cos((Math.abs(lat) + dy) * Math.PI / 180));
    const [w, s, e, n] = index.boxes[3];
    const f = (v, lo, hi) => Math.floor(Math.min(Math.max(v, lo), hi - 1e-6) / span + 1e-7);
    out.push({ L, span, x0: f(lon - dx, w, e), x1: f(lon + dx, w, e), y0: f(lat - dy, s, n), y1: f(lat + dy, s, n) });
  }
  return out;
}

// One flat grid per level around the point. Level 3 first: it fills gaps in the finer ones.
export async function mosaics(lat, lon, progress = () => {}) {
  const win = needed(lat, lon), n = index.n, jobs = [];
  for (const w of win) for (let y = w.y0; y <= w.y1; y++) for (let x = w.x0; x <= w.x1; x++) {
    const key = `${w.L}/${x}_${y}`;
    if (index.bytes[key]) jobs.push([w, x, y, key]);
  }
  const got = new Map(); let next = 0, done = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < jobs.length) {
      const j = jobs[next++];
      got.set(j[3], await tile(j[3]));
      progress(++done / jobs.length);
    }
  }));
  const res = [];
  for (let L = LEVELS - 1; L >= 0; L--) {
    const w = win[L], W = (w.x1 - w.x0 + 1) * n, H = (w.y1 - w.y0 + 1) * n, step = w.span / n;
    const a = new Int16Array(W * H), up = res[L + 1];
    for (let y = w.y0; y <= w.y1; y++) for (let x = w.x0; x <= w.x1; x++) {
      const key = `${L}/${x}_${y}`, t = got.get(key), at = (y - w.y0) * n * W + (x - w.x0) * n;
      if (t) for (let j = 0; j < n; j++) a.set(t.subarray(j * n, j * n + n), at + j * W);
      else if (up && !index.seaSet.has(key)) {
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++)
          a[at + j * W + i] = Math.round(sample(up, y * w.span + (j + .5) * step, x * w.span + (i + .5) * step));
      }
    }
    res[L] = { a, W, H, step, lon0: w.x0 * w.span + step / 2, lat0: w.y0 * w.span + step / 2 };
  }
  // keep the memory of a phone in check
  for (const k of cache.keys()) if (cache.size > 260 && !got.has(k)) cache.delete(k);
  return res;
}

export function sample(m, lat, lon) {
  const x = (lon - m.lon0) / m.step, y = (lat - m.lat0) / m.step;
  const i = Math.floor(x), j = Math.floor(y);
  if (i < 0 || j < 0 || i >= m.W - 1 || j >= m.H - 1) return 0;
  const fx = x - i, fy = y - j, k = j * m.W + i, a = m.a;
  return (a[k] * (1 - fx) + a[k + 1] * fx) * (1 - fy) + (a[k + m.W] * (1 - fx) + a[k + m.W + 1] * fx) * fy;
}

export const covers = (lat, lon, L = 1) => {
  const [w, s, e, n] = index.boxes[L];
  return lon > w && lon < e && lat > s && lat < n;
};
