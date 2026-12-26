// Finds the small turn that makes the computed skyline sit on the skyline in the camera picture.
import { D2R } from './geo.js';
import { adjust, direction, project } from './pose.js';

// How much each pixel looks like the foot of the sky, 0..1: brighter and calmer above than below.
export function edgeMap(rgba, w, h) {
  const g = new Float32Array(w * h), out = new Float32Array(w * h), UP = 7, DOWN = 4;
  // blue counts most: it separates sky and haze from ground
  for (let i = 0; i < w * h; i++) g[i] = rgba[i * 4] * 0.2 + rgba[i * 4 + 1] * 0.3 + rgba[i * 4 + 2] * 0.5;
  const sum = new Float64Array(h + 1), sq = new Float64Array(h + 1);
  for (let x = 1; x < w - 1; x++) {
    for (let y = 0; y < h; y++) {
      let s = 0, q = 0;
      for (let dx = -1; dx <= 1; dx++) { const v = g[y * w + x + dx]; s += v; q += v * v; }
      sum[y + 1] = sum[y] + s / 3; sq[y + 1] = sq[y] + q / 3;
    }
    for (let y = UP; y < h - DOWN; y++) {
      const mu = (sum[y] - sum[y - UP]) / UP, md = (sum[y + DOWN] - sum[y]) / DOWN;
      const su = Math.sqrt(Math.max(0, (sq[y] - sq[y - UP]) / UP - mu * mu)), sd = Math.sqrt(Math.max(0, (sq[y + DOWN] - sq[y]) / DOWN - md * md));
      out[y * w + x] = Math.max(0, Math.min(1, (mu - md) / (8 + 2.5 * su + sd) / 2));
    }
  }
  return out;
}

// Keeps only the crest of each response, so a line that is a little off scores clearly less.
function thin(a, w, h) {
  const o = new Float32Array(w * h);
  for (let y = 3; y < h - 3; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, v = a[i]; if (v < 0.1) continue;
    let top = true; for (let k = -3; k <= 3 && top; k++) if (a[i + k * w] > v) top = false;
    if (top) for (const [k, f] of [[0, 1], [-1, .75], [1, .75], [-2, .3], [2, .3]]) o[i + k * w] = Math.max(o[i + k * w], v * f);
  }
  return o;
}

function blur(a, w, h, r) {
  const t = new Float32Array(w * h), o = new Float32Array(w * h), k = 2 * r + 1;
  for (let y = 0; y < h; y++) for (let x = r; x < w - r; x++) { let s = 0; for (let d = -r; d <= r; d++) s += a[y * w + x + d]; t[y * w + x] = s / k; }
  for (let y = r; y < h - r; y++) for (let x = 0; x < w; x++) { let s = 0; for (let d = -r; d <= r; d++) s += t[(y + d) * w + x]; o[y * w + x] = s / k; }
  return o;
}

/* view.top: skyline elevation per column. b: camera basis now. focal: focal length in pixels of
   the small picture. Returns {yaw, pitch, roll, scale} to add, or null when unsure. */
export function autoAlign(rgba, w, h, top, b, focal, near = false) {
  // near: only a small correction, once the lines already sit on the mountains
  const YAW = near ? 2.5 : 16, PITCH = near ? 2 : 5, STEP = near ? 0.25 : 0.5, ZOOM = near ? 0.05 : 0.16, ROLL = near ? 2.5 : 4;
  const edges = edgeMap(rgba, w, h), fine = thin(edges, w, h), wide = blur(edges, w, h, 2), cols = top.length;
  const mid = Math.atan2(b.f[0], b.f[1]), half = Math.atan(Math.hypot(w, h) / 2 / focal) + 18 * D2R;
  const dirs = [], stepC = 6;
  for (let a = -half; a <= half; a += stepC / cols * 2 * Math.PI) {
    const c = (Math.round((mid + a) / (2 * Math.PI) * cols) % cols + cols) % cols;
    if (top[c] === top[c]) dirs.push(direction(c / cols * 2 * Math.PI, top[c]));
  }
  const score = (map, yaw, pitch, roll, scale) => {
    const q = adjust(b, yaw, pitch, roll), F = focal * scale;
    let s = 0, n = 0, inX = 0;
    for (const d of dirs) {
      const p = project(q, d); if (p[2] < 0.2) continue;
      const x = Math.round(w / 2 + p[0] * F), y = Math.round(h / 2 - p[1] * F);
      if (x < 2 || x >= w - 2) continue;
      inX++;
      if (y < 4 || y >= h - 4) continue;
      s += map[y * w + x]; n++;
    }
    return n < 12 || n < inX * 0.6 ? 0 : s / inX;
  };
  const all = [];
  for (let y = -YAW; y <= YAW + .01; y += STEP) for (let p = -PITCH; p <= PITCH + .01; p += STEP) all.push([score(wide, y * D2R, p * D2R, 0, 1), y, p]);
  all.sort((m, n) => n[0] - m[0]);
  const polish = ([, y, p]) => {
    let best = [score(fine, y * D2R, p * D2R, 0, 1), y * D2R, p * D2R, 0, 1];
    for (let size = 1; size > 0.06; size *= 0.6) for (let round = 0; round < 3; round++) {
      const from = best;
      for (const dy of [-1, 0, 1]) for (const dp of [-1, 0, 1]) for (const dr of [-1, 0, 1]) for (const ds of [-1, 0, 1]) {
        const t = [0, from[1] + dy * size * 0.4 * D2R, from[2] + dp * size * 0.3 * D2R, from[3] + dr * size * 0.6 * D2R, from[4] * (1 + ds * size * 0.02)];
        if (Math.abs(t[3]) > ROLL * D2R || Math.abs(t[4] - 1) > ZOOM) continue;
        t[0] = score(fine, t[1], t[2], t[3], t[4]);
        if (t[0] > best[0]) best = t;
      }
      if (best === from) break;
    }
    return best;
  };
  const tops = [];
  for (const c of all) { if (tops.every(t => Math.hypot(t[1] - c[1], t[2] - c[2]) > 1.6)) tops.push(c); if (tops.length === 6) break; }
  const res = tops.map(polish).sort((m, n) => n[0] - m[0]), win = res[0];
  const rival = res.find(r => Math.abs(r[1] - win[1]) > 1.2 * D2R || Math.abs(r[2] - win[2]) > 1.2 * D2R);
  const quality = { score: win[0], rival: rival ? rival[0] : 0, yaw: win[1], pitch: win[2], roll: win[3], scale: win[4] };
  if (win[0] < 0.42 || (rival && win[0] < rival[0] * 1.07)) return { ok: false, ...quality };
  return { ok: true, ...quality };
}
