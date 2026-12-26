import { loadIndex, mosaics, sample, covers, needed } from './terrain.js';
import { computeView, visiblePeaks, summitHeight } from './view.js';

const base = new URL('../data/', import.meta.url).href;
let peaks, latest = 0;
const ready = Promise.all([loadIndex(base + 'terrain/'), fetch(base + 'peaks.json').then(r => r.json()).then(j => peaks = j.peaks)]);
ready.catch(() => {});

onmessage = async ({ data: m }) => {
  const id = latest = m.id;
  try {
    await ready;
    if (!covers(m.lat, m.lon)) throw new Error('outside');
    const mos = await mosaics(m.lat, m.lon, p => postMessage({ id, progress: p * 0.7 }));
    if (id !== latest) return;
    const ground = summitHeight(sample(mos[0], m.lat, m.lon), m.ele);
    const v = computeView(mos, m.lat, m.lon, ground + (m.eye || 2), p => postMessage({ id, progress: 0.7 + p * 0.3 }));
    v.ground = ground;
    v.peaks = visiblePeaks(v, mos, peaks);
    postMessage({ id, view: v }, [v.start.buffer, v.el.buffer, v.dist.buffer, v.shade.buffer, v.top.buffer, v.topD.buffer, v.ridges.buffer, v.color.buffer]);
  } catch (e) {
    postMessage({ id, error: e.message });
  }
};
