// Colours of the ground, shared by the diagram and the flight: evening light from the south-west, blue shade, haze.
export const SUN = [-0.766, -0.279, 0.579];        // where the light comes from: east, north, up
const N = 256;
export const GRAIN = (() => {                      // a tile of soft random spots that repeats without seams
  let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, out = new Float32Array(N * N);
  for (const [cells, k] of [[8, .36], [16, .27], [32, .2], [64, .17]]) {
    const g = Float32Array.from({ length: cells * cells }, rnd), s = cells / N, e = t => t * t * (3 - 2 * t);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = x * s | 0, j = y * s | 0, f = e(x * s - i), h = e(y * s - j), i1 = (i + 1) % cells, j1 = (j + 1) % cells;
      out[y * N + x] += k * ((g[j * cells + i] * (1 - f) + g[j * cells + i1] * f) * (1 - h) + (g[j1 * cells + i] * (1 - f) + g[j1 * cells + i1] * f) * h);
    }
  }
  return out;
})();
export function grain(x, y) {
  const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, a = (j & 255) << 8, b = (j + 1 & 255) << 8, c = i & 255, d = i + 1 & 255;
  return (GRAIN[a | c] * (1 - f) + GRAIN[a | d] * f) * (1 - g) + (GRAIN[b | c] * (1 - f) + GRAIN[b | d] * f) * g;
}
export const world = (lat, lon) => [lon * 81300, lat * 111130];       // metres, good enough to place spots

// The light on a slope: rise per metre to the east and to the north -> 0..1
export const lit = (gx, gy) => Math.max(0, (SUN[2] - gx * SUN[0] - gy * SUN[1]) / Math.sqrt(1 + gx * gx + gy * gy));
export const HAZE = [186, 205, 219];
const mix = (a, b, t) => a + (b - a) * t, ramp = (a, b, v) => { const t = (v - a) / (b - a); return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); };

// height, light 0..1, steepness (rise per metre), distance and place in metres -> packed pixel
export function colour(h, light, steep, d, x, y) {
  let r, g, b;
  if (h < .5) { r = 70; g = 118; b = 146; light = .62; }
  else {
    const fine = 1 / Math.max(14, d * .004), far = Math.exp(-d / 30000);
    const n1 = grain(x / 24, y / 24), n2 = grain(x * fine, y * fine) - .5;
    const up = ramp(700, 1700, h + (n1 - .5) * 500);
    r = mix(116, 156, up); g = mix(134, 144, up); b = mix(78, 98, up);                        // meadow to high grass
    const wood = ramp(.47, .56, n1 + steep * .16 - ramp(1150, 1650, h) * .4) * .8;
    r = mix(r, 60, wood); g = mix(g, 82, wood); b = mix(b, 58, wood);
    const rock = Math.min(1, ramp(.55, 1.05, steep + n2 * .5 + ramp(1550, 2350, h) * 1.05));
    r = mix(r, 176, rock); g = mix(g, 169, rock); b = mix(b, 160, rock);
    const k = 1 + n2 * .5 * (.35 + .65 * far); r *= k; g *= k; b *= k;
  }
  const sun = light * 1.16;
  r *= .33 + sun * 1.02; g *= .40 + sun * .90; b *= .54 + sun * .70;
  const f = 1 - Math.exp(-d / 40000), w = 1 - Math.exp(-d / 210000);
  r = mix(r, mix(HAZE[0] - 34, 214, w), f); g = mix(g, mix(HAZE[1] - 22, 222, w), f); b = mix(b, mix(HAZE[2] - 6, 226, w), f);
  return 0xff000000 | Math.min(255, b) << 16 | Math.min(255, g) << 8 | Math.min(255, r);
}
// Sky by height above the horizon, in radians
const SKY = [[-.2, 222, 226, 226], [0, 222, 226, 226], [.05, 200, 217, 227], [.16, 150, 188, 217], [.45, 88, 142, 192], [1.2, 44, 92, 150]];
export function sky(el) {
  let k = 1; while (k < SKY.length - 1 && el > SKY[k][0]) k++;
  const A = SKY[k - 1], B = SKY[k], f = Math.max(0, Math.min(1, (el - A[0]) / (B[0] - A[0])));
  return 0xff000000 | mix(A[3], B[3], f) << 16 | mix(A[2], B[2], f) << 8 | mix(A[1], B[1], f);
}
