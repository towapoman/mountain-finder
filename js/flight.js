// Draws the flight from where you stand to a summit: quick, coarse pictures of the real ground.
import { colour, lit, sky, world } from './land.js';
const D2R = Math.PI / 180, TAU = 2 * Math.PI, NEAR = [9e3, 32e3, 95e3, 1e9];
let sets = [], path = null;
onmessage = ({ data: m }) => {
  if (m.mos) { if (m.first) sets = []; sets.push(m); return; }
  if (m.path) { path = m.path; return; }
  if (m.stop) { sets = []; path = null; return; }
  if (m.t != null && path && sets.length) { const f = shot(m.t, m.w, m.h, m.hover || 0); postMessage(f, [f.px.buffer]); }
};
const ease = t => t * t * t * (t * (6 * t - 15) + 10), ramp = (a, b, t) => ease(Math.max(0, Math.min(1, (t - a) / (b - a)))), wrap = a => a - TAU * Math.round(a / TAU);
function ground(m, x, y) {
  if (x < 1 || y < 1 || x >= m.W - 2 || y >= m.H - 2) return null;
  const i = x | 0, j = y | 0, f = x - i, g = y - j, k = j * m.W + i, a = m.a;
  return (a[k] * (1 - f) + a[k + 1] * f) * (1 - g) + (a[k + m.W] * (1 - f) + a[k + m.W + 1] * f) * g;
}
function shot(t, w, h, hover) {
  const p = path, go = ramp(0, 1, t), lat = p.a[0] + (p.b[0] - p.a[0]) * go, lon = p.a[1] + (p.b[1] - p.a[1]) * go;
  const near = s => Math.hypot(s.lat - lat, s.lon - lon), set = sets.reduce((a, b) => near(b) < near(a) ? b : a), mos = set.mos;
  const kx = 1 / (111320 * Math.cos(lat * D2R)), ky = 1 / 111130, here = L => ground(mos[L], (lon - mos[L].lon0) / mos[L].step, (lat - mos[L].lat0) / mos[L].step);
  // rise over the land between, come down onto the summit
  const low = (here(0) ?? here(1) ?? here(2) ?? 0), arc = Math.sin(Math.PI * go) ** .8 * Math.min(1400, 220 + p.d * .022);
  const eye = Math.max(p.a[2] + (p.b[2] - p.a[2]) * go + arc, low + 2 + 90 * Math.sin(Math.PI * go));
  const az0 = p.az0 + wrap(p.to - p.az0) * ramp(0, .3, t), az = az0 + wrap(p.az1 - p.to) * ramp(.58, 1, t) + Math.sin(hover * .5) * .05, el = p.el0 + (p.el1 - p.el0) * ramp(.5, 1, t) - .1 * Math.sin(Math.PI * go);
  const ppr = (p.ppr0 + (p.ppr1 - p.ppr0) * ramp(0, .35, t)) * w / p.W, px = new Uint32Array(w * h), [X, Y] = world(lat, lon), CURVE = .87 / 2 / 6371000;
  const row = new Uint32Array(h); for (let y = 0; y < h; y++) row[y] = sky(el - (y + .5 - h / 2) / ppr);
  for (let i = 0; i < w; i++) {
    const a = az + (i + .5 - w / 2) / ppr, sa = Math.sin(a), ca = Math.cos(a), y0 = h / 2 + el * ppr; let y = h, max = -9;
    for (let d = 12, L = 0; d < 230e3 && y > 0; d += Math.max(9, d * .010)) {
      while (d > NEAR[L]) L++;
      let m = mos[L], gx = (lon + d * sa * kx - m.lon0) / m.step, gy = (lat + d * ca * ky - m.lat0) / m.step, z = ground(m, gx, gy);
      for (let up = L + 1; z == null && up < 4; up++) { m = mos[up]; gx = (lon + d * sa * kx - m.lon0) / m.step; gy = (lat + d * ca * ky - m.lat0) / m.step; z = ground(m, gx, gy); }
      if (z == null) z = 0;
      const s = (z - eye) / d - d * CURVE; if (s <= max) continue;
      max = s; const to = Math.max(0, Math.round(y0 - Math.atan(s) * ppr)); if (to >= y) continue;
      const c = m.step * 111000, e = Math.max(1, d * .006 / c), dx = z < .5 ? 0 : ((ground(m, gx + e, gy) ?? z) - (ground(m, gx - e, gy) ?? z)) / (2 * e * c * .727), dy = z < .5 ? 0 : ((ground(m, gx, gy + e) ?? z) - (ground(m, gx, gy - e) ?? z)) / (2 * e * c);
      const k = colour(z, lit(dx, dy), Math.hypot(dx, dy), d, X + d * sa, Y + d * ca);
      for (; y > to; y--) px[(y - 1) * w + i] = k;
    }
    for (; y > 0; y--) px[(y - 1) * w + i] = row[y - 1];
  }
  return { px, w, h, t };
}
