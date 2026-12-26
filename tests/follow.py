"""Simulated phone movement: a textured scene, a late picture, jittery readings and a picture that is
smaller than expected. Checks that the app finds the delay and the field of view by itself, and how
far the lines are from the scene before and after. Usage: python tests/follow.py"""
from common import app
JS = """async ({late, fov, hold}) => {
  const {Follow} = await import('/js/follow.js'), {fromAngles, project} = await import('/js/pose.js'), D = Math.PI / 180;
  // scene: smooth random brightness by direction
  const N = 512, tex = new Float32Array(N * N); let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const waves = Array.from({length: 40}, () => [Math.floor(rnd() * 30 - 15), Math.floor(rnd() * 30 - 15), rnd() * 6.28, 6 / (1 + rnd() * 3)]);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let s = 128; for (const [a, b, p, k] of waves) s += k * Math.sin((a * x + b * y) / N * 6.283 + p); tex[y * N + x] = s; }
  const w0 = 128, h0 = 72, F = 64 / Math.tan(fov * D / 2);
  const cam = t => { const s = t / 1000; return fromAngles((100 + hold * 14 * Math.sin(s * 1.1) + hold * 3 * Math.sin(s * 3.7)) * D, (2 + hold * 4 * Math.sin(s * .8 + 1)) * D, hold * 2 * Math.sin(s * 1.7) * D); };
  const frame = (t, w, h) => { const b = cam(t), out = new Uint8ClampedArray(w * h * 4), f = F * w / w0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = (x + .5 - w / 2) / f, u = -(y + .5 - h / 2) / f, d = b.f.map((v, i) => v + b.r[i] * a + b.u[i] * u);
      const X = Math.floor(((Math.atan2(d[0], d[1]) / D * 5.1) % N + N) % N), Y = Math.floor(((Math.atan2(d[2], Math.hypot(d[0], d[1])) / D * 5.1) % N + N) % N), v = tex[Y * N + X] + rnd() * 6; const i = (y * w + x) * 4; out[i] = out[i + 1] = out[i + 2] = v; }
    return out; };
  const fo = new Follow(null); let ms = 0, n = 0; const before = [], after = [];
  const off = (b, t, fv) => { const c = cam(t), p = project(b, c.f), q = 64 / Math.tan(fv * D / 2), e = c.f.map((v, i) => v + c.r[i] * .4), a = project(b, e); return Math.hypot(p[0] * q, p[1] * q, (a[0] * q - .4 * F) ) / 128 * 100; };
  for (let t = 0, fr = 0; t < 12000; t += 16.7) { fo.feel(t + rnd() * 3, cam(t));
    if (t - fr >= 33) { fr = t; const taken = t - late, a = performance.now(); fo.see(t, 1280, 720, (w, h) => { const q = performance.now(), r = frame(taken, w, h); ms -= performance.now() - q; return r; }); ms += performance.now() - a; n++;
      if (t > 1000) before.push(off(cam(t), taken, 63)); if (t > 9000) after.push(off(fo.at(t - (fo.delay ?? 70)), taken, fo.result?.fov ?? 63)); } }
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  return {delay: fo.result?.delay, fov: fo.result?.fov, fit: fo.result?.fit, before: avg(before), after: avg(after), ms: ms / n};
}"""
with app() as page:
    for late, fov, hold in [(90, 55, 1), (160, 68, 1), (40, 60, .4)]:
        r = page.evaluate(JS, dict(late=late, fov=fov, hold=hold)); print(f'late {late} ms, view {fov}:', {k: v if v is None else round(v, 3) for k, v in r.items()}, '(before/after: line error, % of picture width)')
        bad = not (r["delay"] is not None and abs(r['delay'] - late) < 15 and abs(r['fov'] - fov) < 2 and r["after"] < r["before"] / 3); failed = bad or globals().get("failed", False)
assert not failed
print('ok')
