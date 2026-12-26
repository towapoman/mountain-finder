// Matches the picture with the skyline away from the screen's thread, so nothing stutters.
import { autoAlign } from './align.js';
let top;
onmessage = ({ data: m }) => {
  if (m.top) top = m.top;
  if (m.rgba) postMessage({ id: m.id, ...autoAlign(m.rgba, m.w, m.h, top, m.b, m.focal, m.near) });
};
