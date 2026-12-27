/* Decides which peaks get their name written and which get a dot, for one zoom step at a time.
   Everything is laid out on the whole circle in pixels of that zoom step, so turning the phone never
   changes the choice and names cannot jump. */
const TAU = 2 * Math.PI, STEPS = 2.5;
export const ROW = 32, LIFT = 22, TALL = 27;
export class Names {
  constructor() { this.k = null; this.of = new Map(); }
  size(k) { return 200 * 2 ** (k / STEPS); }
  // peaks: [{id, az, el, s: importance, w: width of its name}], most important first
  update(view, peaks, ppr, rows) {
    let k = this.k; const fit = Math.floor(Math.log2(ppr / 200) * STEPS + 1e-9);
    if (k == null || view !== this.view || ppr < this.size(k)) k = fit;
    else if (fit > k && ppr >= this.size(k + 1) * 1.05) k = ppr >= this.size(fit) * 1.05 ? fit : fit - 1;
    if (k === this.k && view === this.view && rows === this.rows && peaks === this.peaks) return false;
    this.k = k; this.view = view; this.rows = rows; this.peaks = peaks; this.lay(peaks, this.size(k), rows);
    return true;
  }
  lay(peaks, P, rows) {
    const C = TAU * P, off = d => { d = (d % C + C) % C; return d > C / 2 ? d - C : d; }, named = [], of = this.of = new Map();
    const bar = .1 - 1.5 * Math.log2(Math.max(.4, P / 700));                     // the closer you zoom, the lower the bar
    const hit = (dx, w, t, b, w2, t2, b2) => Math.abs(dx) < (w + w2) / 2 && t < b2 && b > t2;
    for (const p of peaks) {
      if (p.s < bar) break;
      const x = p.az * P, y = -p.el * P;
      if (named.some(m => Math.abs(off(m.x - x)) < 58)) continue;
      for (let r = 0; r < rows; r++) {
        const b = y - LIFT - r * ROW, t = b - TALL;
        if (named.some(m => { const dx = off(m.x - x); return hit(dx, p.w + 8, t - 4, b + 4, m.w, m.t, m.b) || hit(dx, p.w + 8, t, b + 4, 6, m.b, m.y + 5) || hit(dx, 6, b, y + 5, m.w + 4, m.t, m.b); })) continue;
        named.push({ id: p.id, x, y, w: p.w, t, b }); of.set(p.id, { named: true, row: r, rep: p.id, az: p.az, el: p.el, group: [p.id] }); break;
      }
    }
    // the rest are dots; dots that would pile up share one marker
    const cells = new Map(), key = (i, j) => i * 100003 + j, G = 30, reps = [];
    const add = (id, x, y, r) => { const q = { id, x, y, r }; reps.push(q); const c = key(Math.floor(x / G), Math.floor(y / G)); (cells.get(c) || cells.set(c, []).get(c)).push(q); };
    for (const m of named) add(m.id, m.x, m.y, 18);
    for (const p of peaks) {
      if (of.has(p.id)) continue;
      const x = p.az * P, y = -p.el * P, i = Math.floor(x / G), j = Math.floor(y / G); let best = null, bs = 1;
      for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) for (const q of cells.get(key(i + a, j + c)) || []) { const d = Math.hypot(off(q.x - x), q.y - y) / q.r; if (d < bs) { bs = d; best = q; } }
      if (best) { const o = of.get(best.id); o.group.push(p.id); of.set(p.id, { rep: best.id, az: o.az, el: o.el }); }
      else { add(p.id, x, y, 30); of.set(p.id, { rep: p.id, az: p.az, el: p.el, group: [p.id] }); }
    }
  }
}
