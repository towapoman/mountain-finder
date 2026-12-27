// Where the sun stands, to about 0.01 degrees, and when it goes behind a skyline.
import { D2R } from './geo.js';
const sin = Math.sin, cos = Math.cos, TAU = 2 * Math.PI;
export function sunAt(ms, lat, lon) {
  const n = ms / 864e5 - 10957.5, T = n / 36525;                 // days and centuries since noon, 1 January 2000
  const L = (280.46646 + 36000.76983 * T) * D2R, M = (357.52911 + 35999.05029 * T) * D2R;
  const lam = L + ((1.914602 - .004817 * T) * sin(M) + .019993 * sin(2 * M) + .000289 * sin(3 * M) - .00569) * D2R, eps = (23.439291 - .0130042 * T) * D2R;
  const ra = Math.atan2(cos(eps) * sin(lam), cos(lam)), dec = Math.asin(sin(eps) * sin(lam)), H = (280.46061837 + 360.98564736629 * n + lon) * D2R - ra, la = lat * D2R;
  const el = Math.asin(sin(la) * sin(dec) + cos(la) * cos(dec) * cos(H)), az = Math.atan2(-sin(H) * cos(dec), sin(dec) * cos(la) - cos(dec) * cos(H) * sin(la));
  const deg = el / D2R, bend = deg > -2 ? 1.02 / Math.tan((deg + 10.3 / (deg + 5.11)) * D2R) / 60 : 0;    // the air lifts it near the horizon
  return { az: (az + TAU) % TAU, el: el + bend * D2R };
}
// The next moment the last bit of sun goes behind this skyline, with that day's path
export function sunset(top, lat, lon, from) {
  const seen = t => { const s = sunAt(t, lat, lon), c = Math.round(s.az / TAU * top.length) % top.length; return { ...s, t, up: s.el + .267 * D2R > Math.max(top[c], -.03) }; };
  const MIN = 6e4; let was = seen(from), last = null, until = from + 36 * 60 * MIN;
  for (let t = from + 2 * MIN; t < until; t += 2 * MIN) {
    const s = seen(t);
    // a peak can hide the sun for a while: only the last time before night counts
    if (was.up && !s.up) { let a = was.t, b = t; while (b - a > 2000) { const m = (a + b) / 2; if (seen(m).up) a = m; else b = m; } last = seen(b); }
    if (last && s.el < -.05) break;
    was = s;
  }
  if (!last) return null;
  const path = []; for (let t = last.t - 15 * 60 * MIN; t < last.t + 40 * MIN; t += 5 * MIN) { const s = sunAt(t, lat, lon); if (s.el > -.02) path.push([s.az, s.el]); }
  return { ...last, path };
}
