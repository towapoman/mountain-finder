"""Names and dots while you zoom and turn: names never overlap, none flickers, and every peak in view has a marker.
Usage: python tests/names.py"""
from common import app, open_view

JS = """async () => {
  const D = Math.PI / 180, frame = () => new Promise(requestAnimationFrame), out = {overlap: 0, lost: 0, flicker: 0, worst: 0, frames: 0, names: 0, slow: []};
  const seen = new Map();
  const check = t => {
    const L = mf.labels, hit = (a, b) => a.l < b.r - .5 && a.r > b.l + .5 && a.t < b.b - .5 && a.b > b.t + .5; out.frames++; out.names += L.length;
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) if (hit(L[i].box, L[j].box)) out.overlap++;
    // a name that comes back within half a second of leaving has flickered
    const now = new Set(L.map(l => l.name)); for (const [n, s] of seen) if (s.on && !now.has(n)) { s.on = false; s.off = t; }
    for (const n of now) { const s = seen.get(n); if (!s) seen.set(n, {on: true}); else if (!s.on) { if (t - s.off < 500) out.flicker++; s.on = true; } }
    const has = new Set(mf.marks.flatMap(m => m.group)); let lost = 0;
    for (const p of mf.view.peaks) { const q = mf.project(p.az, p.el); if (q[0] > 45 && q[0] < innerWidth - 45 && q[1] > 45 && q[1] < innerHeight - 45 && !has.has(p.id)) lost++; }
    out.lost += lost; out.worst = Math.max(out.worst, lost);
  };
  const run = async (ms, step) => { const t0 = performance.now(); let was = t0; for (;;) { const t = performance.now(); if (t - t0 > ms) break; step((t - was) / 1000, (t - t0) / ms); was = t; mf.redraw(); const a = performance.now(); await frame(); check(performance.now()); } };
  const o = innerWidth / 2;
  await run(5000, dt => { mf.look.az = (mf.look.az + 8 * D * dt) % (2 * Math.PI); });                 // turn slowly
  await run(3000, (dt, f) => { mf.look.az += .15 * D * Math.sin(f * 60); });                            // tremble
  await run(5000, dt => mf.scaleBy(Math.exp(dt * .5)));                                                 // zoom in 12 times
  await run(3000, (dt, f) => mf.scaleBy(Math.exp(.02 * Math.sin(f * 40))));                             // tremble at a zoom step
  await run(5000, dt => mf.scaleBy(Math.exp(-dt * .5)));
  out.names = Math.round(out.names / out.frames * 10) / 10; return out;
}"""
with app() as page:
    for name in ('Monte Naranco', 'Peña Ubiña'):
        open_view(page, name); page.wait_for_timeout(1200); r = page.evaluate(JS); print(name, r)
        assert not r['overlap'] and not r['flicker'] and not r['worst'] and r['frames'] > 300 and not page.errors, page.errors
print('ok')
