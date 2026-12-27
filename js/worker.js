import { loadIndex, mosaics, sample, covers } from './terrain.js';
import { computeView, viewSteps, visiblePeaks, summitHeight, drawMap } from './view.js';

const base = new URL('../data/', import.meta.url).href;
let peaks, latest = 0, mos = null, spot = null, pilot = null;
const ready = Promise.all([loadIndex(base + 'terrain/'), fetch(base + 'peaks.json').then(r => r.json()).then(j => peaks = j.peaks)]);
ready.catch(() => {});

onmessage = async ({ data: m, ports }) => {
  if (m.pilot) { pilot = ports[0]; return; }
  if (m.map) { if (mos) { const px = drawMap(mos, m.lat, m.lon, m.span, m.w, m.h); postMessage({ map: m.map, px, w: m.w, h: m.h }, [px.buffer]); } return; }
  const id = latest = m.id;
  try {
    await ready;
    if (!covers(m.lat, m.lon)) throw new Error('outside');
    if (m.fly && mos) pilot.postMessage({ mos, ...spot, first: true });
    const next = await mosaics(m.lat, m.lon, p => postMessage({ id, progress: p * 0.5 }));
    if (id !== latest) return;
    mos = next; spot = { lat: m.lat, lon: m.lon };
    if (m.fly) pilot.postMessage({ mos, ...spot });
    const ground = summitHeight(sample(mos[0], m.lat, m.lon), m.ele);
    const send = (v, extra) => { v.ground = ground; v.peaks = visiblePeaks(v, next, peaks); postMessage({ id, ...extra, view: v }, [v.start.buffer, v.el.buffer, v.dist.buffer, v.shade.buffer, v.steep.buffer, v.top.buffer, v.topD.buffer, v.ridges.buffer]); };
    const h0 = ground + (m.eye || 2), draft = computeView(next, m.lat, m.lon, h0, p => postMessage({ id, progress: 0.5 + p * 0.5 }), 4); draft.rough = true; send(draft);
    // now every ray, listening for other work in between
    const steps = viewSteps(next, m.lat, m.lon, h0); let s, rest = performance.now();
    while (!(s = steps.next()).done) if (performance.now() - rest > 40) { await new Promise(r => setTimeout(r)); if (id !== latest) return; rest = performance.now(); }
    send(s.value, { fine: true });
  } catch (e) {
    postMessage({ id, error: e.message });
  }
};
