/* Keeps the drawing glued to the camera picture while the phone turns.
   The picture arrives later than the motion readings, and browsers do not tell the real field of
   view. Both are measured here: compare how far the picture moved with how far the phone turned. */
import { project, blend } from './pose.js';

const LONG = 128, KEEP = 200;       // long side of the small pictures; frame pairs remembered

// Shift of b against a in pixels [x, y], by least squares from coarse to fine. null when unclear.
export function shift(a, b) {
  let dx = 0, dy = 0;
  for (let L = a.length - 1; L >= 0; L--) {
    const { g: p, w, h } = a[L], q = b[L].g;
    if (L < a.length - 1) { dx *= 2; dy *= 2; }
    for (let it = 0; it < 6; it++) {
      let xx = 0, xy = 0, yy = 0, ex = 0, ey = 0, n = 0;
      const ix = Math.floor(dx), iy = Math.floor(dy), fx = dx - ix, fy = dy - iy;
      for (let y = Math.max(1, -iy); y < Math.min(h - 1, h - 1 - iy); y++) for (let x = Math.max(1, -ix); x < Math.min(w - 1, w - 1 - ix); x++) {
        const i = y * w + x, j = (y + iy) * w + x + ix;
        const v = (q[j] * (1 - fx) + q[j + 1] * fx) * (1 - fy) + (q[j + w] * (1 - fx) + q[j + w + 1] * fx) * fy;
        const gx = (p[i + 1] - p[i - 1]) / 2, gy = (p[i + w] - p[i - w]) / 2, e = v - p[i], k = 1 / (6 + Math.abs(e));
        xx += k * gx * gx; xy += k * gx * gy; yy += k * gy * gy; ex += k * gx * e; ey += k * gy * e; n++;
      }
      const det = xx * yy - xy * xy;
      if (n < w * h / 4 || det < 1e-3 * n * n) return null;
      const sx = (yy * ex - xy * ey) / det, sy = (xx * ey - xy * ex) / det;
      dx -= sx; dy -= sy;
      if (Math.abs(dx) > w / 3 || Math.abs(dy) > h / 3) return null;
      if (Math.abs(sx) + Math.abs(sy) < 0.01) break;
    }
  }
  return [dx, dy];
}

export function pyramid(rgba, w, h) {
  let g = new Float32Array(w * h); for (let i = 0; i < w * h; i++) g[i] = rgba[i * 4] * .3 + rgba[i * 4 + 1] * .5 + rgba[i * 4 + 2] * .2;
  const out = [{ g, w, h }];
  while (Math.min(w, h) > 24) {
    const W = w >> 1, H = h >> 1, s = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * 2 * w + x * 2; s[y * W + x] = (g[i] + g[i + 1] + g[i + w] + g[i + w + 1]) / 4; }
    out.push({ g: s, w: W, h: H }); g = s; w = W; h = H;
  }
  return out;
}

export class Follow {
  constructor(delay) { this.delay = delay ?? null; this.pairs = []; this.motion = []; this.result = null; this.count = 0; }
  // a motion reading: time in ms, camera axes
  feel(t, b) { this.motion.push([t, b]); while (this.motion.length > 700 || (this.motion.length && t - this.motion[0][0] > 9000)) this.motion.shift(); }
  // camera axes at a time, between the two readings around it
  at(t) {
    const m = this.motion; if (!m.length) return null;
    let i = m.length - 1; if (t >= m[i][0]) return m[i][1];
    while (i > 0 && m[i - 1][0] > t) i--;
    if (i === 0) return m[0][1];
    const [t0, a] = m[i - 1], [t1, b] = m[i]; return blend(a, b, (t - t0) / Math.max(1e-3, t1 - t0));
  }
  // a camera picture taken at time t; draw(w, h) returns its pixels at that size
  see(t, vw, vh, draw) {
    const k = LONG / Math.max(vw, vh), w = Math.round(vw * k), h = Math.round(vh * k), p = pyramid(draw(w, h), w, h), old = this.last;
    this.last = { t, p, w }; this.size = [w / LONG, h / LONG];
    if (!old || old.w !== w || t - old.t > 200 || t <= old.t) return false;
    const s = shift(old.p, p); if (!s) return false;
    this.pairs.push([old.t, t, s[0] / LONG, s[1] / LONG]); if (this.pairs.length > KEEP) this.pairs.shift();
    return ++this.count % 15 === 0 && this.pairs.length >= 40 && this.solve();
  }
  // best delay (ms) and focal length (in long sides of the picture)
  solve() {
    const tryDelay = L => {
      let mm = 0, mp = 0, pp = 0, n = 0;
      for (const [t0, t1, x, y] of this.pairs) {
        if (t0 - L < this.motion[0][0] || t1 - L > this.motion[this.motion.length - 1][0]) continue;
        const a = this.at(t0 - L), b = this.at(t1 - L), q = project(b, a.f); if (q[2] < .5) continue;
        mm += q[0] * q[0] + q[1] * q[1]; mp += q[0] * x - q[1] * y; pp += x * x + y * y; n++;
      }
      return n < 30 || mm < 0.0008 ? null : { L, F: mp / mm, fit: mp * mp / (mm * pp + 1e-12), n, sign: mp > 0 };
    };
    let best = null;
    for (let L = -40; L <= 320; L += 10) { const r = tryDelay(L); if (r?.sign && (!best || r.fit > best.fit)) best = r; }
    if (!best || best.fit < 0.93) return false;
    for (const L of [best.L - 6, best.L - 3, best.L + 3, best.L + 6]) { const r = tryDelay(L); if (r?.sign && r.fit > best.fit) best = r; }
    // away from the centre a turn moves the picture more; the shift is the average over the picture
    const at = (F, k) => 1 + (k / 2 / F) ** 2 / 3; let F = best.F;
    for (let i = 0; i < 8; i++) {
      let mm = 0, mp = 0; const cx = at(F, this.size[0]), cy = at(F, this.size[1]);
      for (const [t0, t1, x, y] of this.pairs) {
        if (t0 - best.L < this.motion[0][0] || t1 - best.L > this.motion[this.motion.length - 1][0]) continue;
        const a = this.at(t0 - best.L), b = this.at(t1 - best.L), q = project(b, a.f), X = q[0] * cx, Y = q[1] * cy; if (q[2] < .5) continue;
        mm += X * X + Y * Y; mp += X * x - Y * y;
      }
      F = mp / mm;
    }
    const fov = 2 * Math.atan(.5 / F) * 180 / Math.PI; if (!(fov > 30 && fov < 105)) return false;
    this.delay = this.delay == null || !this.result ? best.L : this.delay * .6 + best.L * .4;
    const f = this.result ? this.result.fov * .6 + fov * .4 : fov;
    this.result = { fov: f, delay: this.delay, fit: best.fit };
    return true;
  }
}
