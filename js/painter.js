// Paints the ground of the diagram, away from the screen's thread.
import { GRAIN, sky, world } from './land.js';
import { COLS, tint } from './view.js';
const TAU = 2 * Math.PI; let v = null, buf = null;
onmessage = async ({ data: m }) => {
  if (m.load) { v = m; return; }
  if (!v || m.view !== v.load) return;
  const { w, h } = m; if (!buf || buf.width !== w || buf.height !== h) buf = new ImageData(w, h);
  paint(m, w, h); const bitmap = await createImageBitmap(buf); postMessage({ ...m, bitmap }, [bitmap]);
};
/* Every column belongs to one ray. Between two samples on the same slope the colour runs over smoothly, and
   close to you fine grain stands in for what the 25 m grid cannot show. */
function paint(m, w, h) {
  const px = new Uint32Array(buf.data.buffer), ppr = m.ppr * h / m.ch, step = m.cw / m.ppr / w, y0 = h / 2 + m.el * ppr, [X, Y] = world(v.lat, v.lon);
  const row = new Uint32Array(h); for (let y = 0; y < h; y++) row[y] = sky(m.el - (y + .5 - h / 2) / ppr);
  for (let x = 0; x < w; x++) {
    const az = m.az + (x + .5 - w / 2) * step, col = ((Math.round(az / TAU * COLS) % COLS) + COLS) % COLS, sa = Math.sin(az), ca = Math.cos(az), end = v.start[col + 1]; tint(v, col);
    let y = h, was = -1;                                    // paint upwards from the bottom
    for (let i = v.start[col]; i < end && y > 0; i++) {
      const at = y0 - v.el[i] * ppr, to = Math.max(0, Math.round(at)), k = v.color[i], run = y - to;
      if (run > 0) {
        const d = v.dist[i], join = was >= 0 && (!(v.shade[i] & 1) || d < 400);      // small dips at your feet are not edges
        if (run < 3 || (!join && d > 400)) for (; y > to; y--) px[(y - 1) * w + x] = k;
        else {
          const k0 = join ? v.color[was] : k, d0 = join ? v.dist[was] : Math.min(d, v.h0 > v.ground ? Math.max(1.6, (v.h0 - v.ground) / Math.max(.02, Math.tan((h - y0) / ppr))) : d), top = y - to, r0 = k0 & 255, g0 = k0 >> 8 & 255, b0 = k0 >> 16 & 255, dr = (k & 255) - r0, dg = (k >> 8 & 255) - g0, db = (k >> 16 & 255) - b0;
          const near = d < 2600, depth = near ? (1 - d / 2600) : 0;
          for (let n = 0; y > to; y--, n++) {
            const f = (n + .5) / top; let r = r0 + dr * f, g = g0 + dg * f, b = b0 + db * f;
            if (near) {
              const D = 1 / ((1 - f) / d0 + f / d), z = Math.log2(Math.max(.012, D * .006)), l = Math.floor(z), t = z - l, s1 = 2 ** -l, s2 = s1 / 2, gx = X + D * sa, gy = Y + D * ca;
              const a = GRAIN[(gy * s1 & 255) << 8 | (gx * s1 & 255)], c = GRAIN[(gy * s2 & 255) << 8 | (gx * s2 & 255)], dim = (1 + ((a + (c - a) * t) - .5) * 1.1 * depth) * (D < 60 ? .62 + .38 * Math.sqrt(D / 60) : 1);
              r *= dim; g *= dim; b *= dim;
            }
            px[(y - 1) * w + x] = 0xff000000 | (b > 255 ? 255 : b) << 16 | (g > 255 ? 255 : g) << 8 | (r > 255 ? 255 : r);
          }
        }
      }
      was = i;
    }
    for (; y > 0; y--) px[(y - 1) * w + x] = row[y - 1];
  }
}
