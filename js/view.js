// Works out everything visible from a point: terrain, ridge lines and named peaks.
import { frame, slope, D2R, REFRACTION } from './geo.js';
import { REACH, sample } from './terrain.js';

export const COLS = 7200;                        // one ray every 0.05 degrees
const STEP = [20, 40, 80, 160], TOP = 3420;      // march step per level (m); highest ground in the data
const THIN = 0.02 * D2R, CHUNK = 50;

// distances of the samples along every ray
const DIST = [], LEVEL = [];
for (let d = 15, L = 0; d < REACH[3];) { DIST.push(d); LEVEL.push(L); d += STEP[L]; if (d >= REACH[L]) L++; }

class Grow {
  constructor(T, n) { this.a = new T(n); this.n = 0; }
  push(v) { if (this.n === this.a.length) { const b = new this.a.constructor(this.n * 2); b.set(this.a); this.a = b; } this.a[this.n++] = v; }
  done() { return this.a.slice(0, this.n); }
}

// Height between cells along a smooth surface (Catmull-Rom), for the ground close by
function smooth(m, x, y) {
  const i = x | 0, j = y | 0, f = x - i, g = y - j, a = m.a, W = m.W;
  const w0 = f * (-.5 + f * (1 - .5 * f)), w1 = 1 + f * f * (1.5 * f - 2.5), w2 = f * (.5 + f * (2 - 1.5 * f)), w3 = f * f * (.5 * f - .5);
  const v0 = g * (-.5 + g * (1 - .5 * g)), v1 = 1 + g * g * (1.5 * g - 2.5), v2 = g * (.5 + g * (2 - 1.5 * g)), v3 = g * g * (.5 * g - .5);
  const row = k => a[k - 1] * w0 + a[k] * w1 + a[k + 1] * w2 + a[k + 2] * w3, k = j * W + i;
  return row(k - W) * v0 + row(k) * v1 + row(k + W) * v2 + row(k + 2 * W) * v3;
}

export function computeView(mos, lat, lon, h0, progress = () => {}) {
  const fr = frame(lat, lon), n = DIST.length;
  const start = new Uint32Array(COLS + 1), el = new Grow(Float32Array, 1 << 20), dist = new Grow(Float32Array, 1 << 20), shade = new Grow(Uint8Array, 1 << 20);
  const top = new Float32Array(COLS), topD = new Float32Array(COLS);
  for (let c = 0; c < COLS; c++) {
    start[c] = el.n;
    const az = c / COLS * 2 * Math.PI, R = fr.radius(az), sa = Math.sin(az), ca = Math.cos(az);
    let max = -10, hidden = true, first = el.n, la = 0, lo = 0, dla = 0, dlo = 0;
    for (let i = 0; i < n; i++) {
      const d = DIST[i], L = LEVEL[i];
      // exact position every CHUNK samples, straight line in between
      if (i % CHUNK === 0 || LEVEL[i - 1] !== L) {
        const st = STEP[L], a = fr.along(az, d), b = fr.along(az, d + st * CHUNK);
        la = a[0]; lo = a[1]; dla = (b[0] - la) / CHUNK; dlo = (b[1] - lo) / CHUNK;
        // even the highest ground of all would stay hidden from here on
        if (d > 3000 && slope(TOP, d, h0, R) < max) break;
      } else { la += dla; lo += dlo; }
      const m = mos[L], x = (lo - m.lon0) / m.step, y = (la - m.lat0) / m.step, xi = x | 0, yi = y | 0;
      const inside = x >= 2 && y >= 2 && xi < m.W - 3 && yi < m.H - 3, near = inside && d < 3000, soft = inside && d < 12000;
      let h = 0, a00 = 0, a10 = 0, a01 = 0, a11 = 0, fx = 0, fy = 0;      // past the edge of the data lies sea
      if (inside) {
        const k = yi * m.W + xi, q = m.a;
        fx = x - xi; fy = y - yi;
        if (near) h = smooth(m, x, y);
        else {
          a00 = q[k]; a10 = q[k + 1]; a01 = q[k + m.W]; a11 = q[k + m.W + 1];
          h = (a00 * (1 - fx) + a10 * fx) * (1 - fy) + (a01 * (1 - fx) + a11 * fx) * fy;
        }
      }
      const g = d / R, g2 = g * g;
      // same as slope() in geo.js, with series good to a millimetre here
      const cos1 = g2 / 2 - g2 * g2 / 24, t = (h - h0 - (R + h) * cos1) / ((R + h) * g * (1 - g2 / 6)) + REFRACTION * g / 2;
      if (t <= max) { if (L === 3 && !inside) break; hidden = true; continue; }   // open sea past its horizon
      max = t;
      const e = Math.atan(t);
      let s;
      if (h < 0.5) s = 255;                      // sea
      else {
        const cell = m.step * 111000;
        let gx, gy;
        if (soft) { gx = (smooth(m, x + .5, y) - smooth(m, x - .5, y)) / (cell * Math.cos(la * D2R)); gy = (smooth(m, x, y + .5) - smooth(m, x, y - .5)) / cell; }
        else { gx = ((a10 - a00) * (1 - fy) + (a11 - a01) * fy) / (cell * Math.cos(la * D2R));
          gy = ((a01 - a00) * (1 - fx) + (a11 - a10) * fx) / cell; }
        // light from the north-west, 40 degrees up
        s = Math.max(0, Math.min(253, 253 * (0.643 + 0.542 * gx - 0.542 * gy) / Math.sqrt(1 + gx * gx + gy * gy))) & 254;
      }
      const z = el.n;
      if (!hidden && z - first > 1 && !(shade.a[z - 1] & 1) && e - el.a[z - 2] < THIN) { el.a[z - 1] = e; dist.a[z - 1] = d; shade.a[z - 1] = s; }
      else { el.push(e); dist.push(d); shade.push(s === 255 ? (hidden ? 255 : 254) : hidden ? s | 1 : s); }
      hidden = false;
    }
    top[c] = el.n > first ? el.a[el.n - 1] : -0.1; topD[c] = el.n > first ? dist.a[el.n - 1] : 0;
    if (c % 360 === 0) progress(c / COLS);
  }
  start[COLS] = el.n;
  const v = { lat, lon, h0, start, el: el.done(), dist: dist.done(), shade: shade.done(), top, topD };
  v.ridges = ridgeLines(v);
  v.color = paint(v, fr);
  return v;
}

// Colour of every visible sample: land by height, lit from the north-west, fading into the haze
const LAND = [[0, 118, 156, 92], [600, 138, 163, 98], [1200, 170, 166, 112], [1700, 184, 170, 138], [2200, 201, 193, 178], [2700, 226, 222, 214]];
const HAZE = [178, 204, 222];
function paint(v, fr) {
  const out = new Uint32Array(v.el.length);
  for (let c = 0; c < COLS; c++) {
    const R = fr.radius(c / COLS * 2 * Math.PI);
    for (let i = v.start[c]; i < v.start[c + 1]; i++) {
      const d = v.dist[i], s = v.shade[i], far = 1 - Math.exp(-d / 48000); let r, g, b;
      if (s >= 254) { r = 92; g = 148; b = 178; }
      else {
        const h = v.h0 + d * Math.tan(v.el[i] - REFRACTION * d / R / 2) + d * d / R / 2;
        let k = 1; while (k < LAND.length - 1 && h > LAND[k][0]) k++;
        const A = LAND[k - 1], B = LAND[k], f = Math.max(0, Math.min(1, (h - A[0]) / (B[0] - A[0]))), q = 0.34 + s / 253 * 0.72, blue = Math.max(0, 1 - q) * 0.55;
        r = (A[1] + (B[1] - A[1]) * f) * q; g = (A[2] + (B[2] - A[2]) * f) * q; b = (A[3] + (B[3] - A[3]) * f) * q;
        r += (72 - r) * blue; g += (92 - g) * blue; b += (128 - b) * blue;       // shadows take the colour of the sky
      }
      r += (HAZE[0] - r) * far; g += (HAZE[1] - g) * far; b += (HAZE[2] - b) * far;
      out[i] = 0xff000000 | Math.min(255, b) << 16 | Math.min(255, g) << 8 | Math.min(255, r);
    }
  }
  return out;
}

// Joins the crests of neighbouring rays into lines: [count, (column, elevation, distance) * count, ...]
function ridgeLines(v) {
  let active = []; const lines = [];
  for (let c = 0; c < COLS; c++) {
    const crests = [];
    for (let i = v.start[c]; i < v.start[c + 1]; i++) {
      const last = i + 1 === v.start[c + 1];
      if (last || ((v.shade[i + 1] & 1) && v.dist[i + 1] - v.dist[i] > Math.max(150, 0.03 * v.dist[i]))) crests.push([v.el[i], v.dist[i]]);
    }
    const next = [];
    for (const [e, d] of crests) {
      let best = null, bs = 1;
      for (const l of active) {
        if (l.c === c) continue;
        const s = Math.abs(l.d - d) / (0.05 * d + 120) + Math.abs(l.e - e) / (0.3 * D2R);
        if (s < bs) { bs = s; best = l; }
      }
      if (!best) { best = { p: [] }; lines.push(best); }
      best.p.push(c, e, d); best.c = c; best.e = e; best.d = d; next.push(best);
    }
    active = next;
  }
  const out = [];
  for (const l of lines) if (l.p.length >= 3 * 8) { out.push(l.p.length / 3); for (const x of l.p) out.push(x); }
  return new Float32Array(out);
}

// Highest apparent angle in front of distance d, looking along azimuth az.
function horizonBefore(v, az, d) {
  const x = az / (2 * Math.PI) * COLS, c0 = Math.floor(x), f = x - c0, r = [];
  for (const c of [c0 % COLS, (c0 + 1) % COLS]) {
    let lo = v.start[c], hi = v.start[c + 1];
    while (lo < hi) { const m = (lo + hi) >> 1; if (v.dist[m] < d) lo = m + 1; else hi = m; }
    r.push(lo > v.start[c] ? v.el[lo - 1] : -1.5);
  }
  return r[0] * (1 - f) + r[1] * f;
}

// The summit height to use: the 25 m grid shaves sharp tops, so trust the surveyed height when close.
export const summitHeight = (dem, ele) => ele && ele > dem && ele - dem < 60 ? ele : dem;

export function visiblePeaks(v, mos, peaks) {
  const fr = frame(v.lat, v.lon), out = [];
  peaks.forEach((p, id) => {
    const [az, d] = fr.to(p[1], p[2]);
    if (d < 40 || d > REACH[3]) return;
    const R = fr.radius(az);
    if (Math.sqrt(2 * R * 1.15 * v.h0) + Math.sqrt(2 * R * 1.15 * (p[3] + 60)) < d) return;
    const L = REACH.findIndex(r => d < r), cell = [25, 50, 100, 200][L];
    const h = summitHeight(sample(mos[L], p[1], p[2]), p[3]);
    const e = Math.atan(slope(h, d, v.h0, R));
    if (e < horizonBefore(v, az, d - Math.max(60, 1.5 * cell))) return;
    const c = Math.round(az / (2 * Math.PI) * COLS) % COLS;
    out.push({ id, az, d, el: e, sky: e > v.top[c] - 0.08 * D2R });
  });
  return out;
}
