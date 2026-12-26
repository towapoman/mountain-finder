import { D2R, R2D, frame } from './geo.js';
import { Pose, direction, project, fromAngles, heading, elevation, wrap } from './pose.js';
import { Follow } from './follow.js';

const $ = id => document.getElementById(id), TAU = 2 * Math.PI, COLS = 7200;
const over = $('over'), land = $('land'), video = $('video');
const store = { get: k => { try { return JSON.parse(localStorage.getItem('mf.' + k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem('mf.' + k, JSON.stringify(v)); } catch { } } };

let mode = 'home', view = null, peaks = [], picked = null, dirty = true, W = 0, H = 0, dpr = 1;
const NATIVE = window.Phone;                             // set inside the Android app
const realFov = NATIVE?.fov() || 0, BASE = realFov > 40 && realFov < 100 ? realFov : 63;
let zoom = 1, fov = store.get('fov') || BASE;             // degrees across the long side of the picture
let look = { az: 0, el: 0, ppr: 700 };                  // panorama: centre and pixels per radian
let here = null, camView = null, history = [], labels = [], shown = new Map();
const pose = new Pose(() => { dirty = true; });

// ---------- picture and motion in step ----------
const follow = new Follow(store.get('delay')), small = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
let inStep = false;
pose.onMotion = (t, b) => follow.feel(t, b);
function onFrame(now, meta) {
  if (!stream) { inStep = false; return; }
  video.requestVideoFrameCallback(onFrame);
  if (mode !== 'camera' || !pose.ready) return;
  const t = meta.captureTime ?? now;
  // measure often at first, then once in a while
  if (lens > 1.02 || lensBusy) follow.last = null;
  else if (!follow.result || follow.count % 400 < 200) {
    if (follow.see(t, video.videoWidth, video.videoHeight, (w, h) => { if (small.canvas.width !== w || small.canvas.height !== h) { small.canvas.width = w; small.canvas.height = h; } small.drawImage(video, 0, 0, w, h); return small.getImageData(0, 0, w, h).data; })) {
      store.set('delay', follow.delay);
      if (lock.state !== 'locked') { fov = follow.result.fov; store.set('fov', fov); }
    }
  } else follow.count++;
  // draw where the phone pointed when this very picture was taken
  const b = follow.at(t - (follow.delay ?? (meta.captureTime ? 10 : 70)));
  if (b) { pose.smooth = b; inStep = true; dirty = true; tryLock(b); }
}

// ---------- locking the lines onto the mountains ----------
/* The compass only gives a rough start. While the phone is held still, the computed skyline is
   matched with the one in the picture. Two matches that agree lock it. From then on the gyroscope
   carries the lines, and small matches keep correcting them. */
const locker = new Worker(new URL('./locker.js', import.meta.url), { type: 'module' });
const lock = { state: 'search', busy: 0, id: 0, next: 0, last: null, miss: 0, goal: null, since: 0 };
let lockTop = null;
const now = () => pose.current();      // camera axes of the picture on screen
function tryLock(seen) {
  const time = performance.now();
  if (lock.busy && time - lock.busy > 6000) lock.busy = 0;
  if (lock.busy || time < lock.next || drag || !view || view !== camView || pose.offset == null || pose.speed > .1 || lensBusy || lens > 4) return;
  const { vw, vh } = cover(), k = 360 / Math.max(vw, vh), w = Math.round(vw * k), h = Math.round(vh * k);
  if (big.canvas.width !== w || big.canvas.height !== h) { big.canvas.width = w; big.canvas.height = h; }
  big.drawImage(video, 0, 0, w, h);
  if (lockTop !== view) { lockTop = view; locker.postMessage({ top: view.top.slice() }); }
  lock.busy = time; lock.id++;
  lock.sent = { yaw: pose.user.yaw + pose.offset, pitch: pose.user.pitch, roll: pose.user.roll };
  locker.postMessage({ id: lock.id, rgba: big.getImageData(0, 0, w, h).data, w, h, b: pose.current(pose.user, seen), focal: 180 / Math.tan(fov * D2R / 2) * lens, near: lock.state === 'locked' && lock.miss < 8 });
}
const big = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
locker.onmessage = ({ data: r }) => {
  if (r.id !== lock.id) return;
  if (!lock.since) lock.since = performance.now();
  lock.busy = 0; mf.match = r; const time = performance.now(), wide = lock.state !== 'locked' || lock.miss >= 8;
  if (!r.ok || r.score < (wide ? .52 : .45)) { lock.miss++; lock.last = null; lock.next = time + (wide ? 500 : 1200); return showLock(); }
  const to = { yaw: lock.sent.yaw + r.yaw, pitch: lock.sent.pitch + r.pitch, roll: lock.sent.roll + r.roll }, l = lock.last;
  if (wide && !(l && Math.abs(wrap(to.yaw - l.yaw)) < .8 * D2R && Math.abs(to.pitch - l.pitch) < .8 * D2R)) { lock.last = to; lock.next = time + 200; return; }
  const zoomed = f => 2 * R2D * Math.atan(Math.tan(fov * D2R / 2) / r.scale ** f);
  pose.locked = true; to.yaw -= pose.offset; lock.goal = to; lock.miss = 0; lock.last = null; lock.next = time + 1200;
  fov = Math.max(35, Math.min(100, zoomed(wide ? 1 : .25))); store.set('fov', fov);
  if (lock.state !== 'locked') setLock('locked'); dirty = true;
};
function setLock(state) { lock.state = state; lock.since = performance.now(); lock.miss = 0; lock.last = null; lock.next = 0; showLock(); }
function showLock() {
  const e = $('lock'), age = lock.since ? performance.now() - lock.since : 0; e.dataset.state = lock.state;
  $('lockText').textContent = lock.state === 'locked' ? 'Locked on' : age > 12000 ? 'Aim at the skyline, or drag the line' : 'Finding the mountains';
  e.classList.toggle('small', lock.state === 'locked' && age > 2500);
}
function glideLock() {
  const g = lock.goal, u = pose.user; if (!g || drag) return false;
  const k = .14, dy = wrap(g.yaw - u.yaw), dp = g.pitch - u.pitch, dr = g.roll - u.roll;
  if (Math.abs(dy) + Math.abs(dp) + Math.abs(dr) < 1e-5) { pose.user = { ...g }; lock.goal = null; return true; }
  pose.user = { yaw: u.yaw + dy * k, pitch: u.pitch + dp * k, roll: u.roll + dr * k }; return true;
}

// ---------- worker ----------
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let job = 0, waiting = null;
worker.onmessage = ({ data: m }) => {
  if (m.id !== job) return;
  if (m.progress != null) { $('progress').hidden = false; $('progress').firstElementChild.style.transform = `scaleX(${m.progress})`; return; }
  $('progress').hidden = true;
  if (m.error) waiting?.no(m.error); else waiting?.ok(m.view);
};
worker.onerror = () => { $('progress').hidden = true; waiting?.no('This browser is too old for the app. Update it and try again.'); };
const compute = req => new Promise((ok, no) => { waiting = { ok, no }; worker.postMessage({ ...req, id: ++job }); });
const explain = e => e === 'outside' ? 'This place is outside the area covered so far (Asturias and its surroundings).'
  : typeof e === 'string' && !/fetch|network|load/i.test(e) ? e : 'The terrain did not load. Check your connection and try again.';

const peaksReady = fetch('data/peaks.json').then(r => r.json()).then(j => { peaks = j.peaks; });
peaksReady.catch(() => toast('The peak names did not load. Check your connection.'));

let toastT;
function toast(t, ms = 5000) { clearTimeout(toastT); $('toast').textContent = t || ''; $('toast').hidden = !t; if (t && ms) toastT = setTimeout(() => $('toast').hidden = true, ms); }
const km = d => d < 950 ? Math.round(d / 10) * 10 + ' m' : d < 9950 ? (d / 1000).toFixed(1) + ' km' : Math.round(d / 1000) + ' km';
const metres = h => h.toLocaleString('en-US') + ' m';
const WIND = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

function setMode(m) {
  mode = m; document.body.dataset.mode = m; $('toCamera').setAttribute('aria-pressed', m === 'camera'); $('toDiagram').setAttribute('aria-pressed', m === 'view'); picked = null; shown.clear(); showCard(); dirty = true;
}
function setTitle(a, b = '') { $('title').textContent = a; $('sub').textContent = b; }

// ---------- camera ----------
let stream, watch, awake, noPlace = false;
async function openCamera() {
  // the motion prompt must come straight from the tap on iPhone
  const motion = Pose.allow().catch(() => false);
  setMode('camera'); setTitle('Finding you…'); zoom = 1; showZoom(); showLock();
  view = camView; if (camView) cameraTitle();
  if (here && camView && frame(here.lat, here.lon).to(camView.lat, camView.lon)[1] > 60) locate();     // walked on meanwhile
  const cam = startVideo();
  startLocation();
  const allowed = await motion; if (allowed || NATIVE) pose.start(); if (!allowed && !NATIVE) toast('Allow motion access so the app knows where you point the phone.', 0);
  await cam;
  try { awake = await navigator.wakeLock?.request('screen'); } catch { }
  setTimeout(() => { if (mode === 'camera' && !pose.ready) toast('This device has no motion sensor. Search for a peak instead.', 0); }, 4000);
}
async function startVideo() {
  if (stream?.active) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (mode !== 'camera') return stopCamera();
    lens = 1; showZoom(); useLens(600); video.srcObject = stream; await video.play().catch(() => { });
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame);
  } catch { toast('The camera is blocked. Allow it in your browser settings and open it again.', 0); }
}
function stopCamera() {
  stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null;
  if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; awake?.release?.(); awake = null;
}
function startLocation() {
  if (watch != null) return;
  watch = navigator.geolocation?.watchPosition(p => {
    const c = p.coords, was = here;
    if (noPlace) { noPlace = false; toast(''); }
    const moved = was ? frame(was.lat, was.lon).to(c.latitude, c.longitude)[1] : Infinity;
    // recompute after a real move, or once a rough first fix gets much better
    if (was && moved < Math.max(60, c.accuracy) && !(c.accuracy < was.acc / 2 && moved > 25)) return;
    here = { lat: c.latitude, lon: c.longitude, acc: c.accuracy }; pose.place = [here.lat, here.lon];
    locate();
  }, e => {
    if (here) return;
    noPlace = true; setTitle('Location off'); toast(e.code === 1 ? 'Allow location so the app knows where you stand.' : 'No location yet. Step outside, with a clear view of the sky.', 0);
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
}
async function locate() {
  if (mode !== 'camera') return;
  if (!camView) setTitle('Working out the mountains…');
  try {
    const v = await compute({ lat: here.lat, lon: here.lon });
    camView = v; if (mode === 'camera') { view = v; shown.clear(); dirty = true; cameraTitle(); }
    if (here.acc > 150) toast(`Your location is only good to ${Math.round(here.acc)} m, so close mountains may be off.`);
  } catch (e) { setTitle('Mountain Finder'); toast(explain(e), 0); }
}
function cameraTitle() {
  if (!view || mode !== 'camera' || !pose.ready) return;
  const a = Math.round((heading(now()) * R2D + 360) % 360) % 360;
  setTitle(`${a}° ${POINTS[Math.round(a / 45) % 8]}`, `You are at ${metres(Math.round(view.ground))}`);
}
const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

// focal length in screen pixels
const cover = () => { const vw = video.videoWidth || 1080, vh = video.videoHeight || 1920; return { vw, vh, s: Math.max(W / vw, H / vh) }; };
function focal() { const { vw, vh, s } = cover(); return Math.max(vw, vh) / 2 / Math.tan(fov * D2R / 2) * s * zoom; }

// ---------- panorama from a peak ----------
async function openView(p, from) {
  const old = { mode, view, look: { ...look }, title: $('title').textContent, sub: $('sub').textContent };
  toast('');
  setTitle(p[0], 'Working out the view…');
  $('go').disabled = true;
  try {
    const v = await compute({ lat: p[1], lon: p[2], ele: p[3] });
    history.push(old); if (history.length > 20) history.splice(1, 1);
    v.peak = p; setMode('view'); view = v; setTitle(p[0], `View from ${metres(p[3])}`);
    const back = from && frame(p[1], p[2]).to(from.lat, from.lon);
    // face the place we came from, else the highest skyline
    look.az = back ? back[0] : [...v.peaks].sort((a, b) => rank(b) - rank(a))[0]?.az || 0;
    v.from = back && { az: back[0], d: back[1], name: from.name };
    look.ppr = W / (Math.min(75, 60 * Math.max(1, W / H)) * D2R); look.el = -3 * D2R; limitLook();
    dirty = true;
  } catch (e) { setTitle(old.title, old.sub); toast(explain(e)); }
  $('go').disabled = false;
}
// The same mountains from where you stand, drawn without the camera, facing the same way
function openHere() {
  if (!camView || !pose.ready) return toast('Wait until the mountains are drawn.');
  const b = now(), F = focal();
  history.push({ mode, view, look: { ...look }, title: $('title').textContent, sub: $('sub').textContent });
  setMode('view'); view = camView; view.from = null; setTitle('View from here', `You are at ${metres(Math.round(view.ground))}`);
  look = { az: (heading(b) + TAU) % TAU, el: elevation(b), ppr: F }; limitLook(); toast(''); dirty = true;
}
$('toDiagram').onclick = () => { if (mode === 'camera') openHere(); };
$('toCamera').onclick = () => { if (mode === 'camera') return; job++; $('progress').hidden = true; history = []; openCamera(); };
$('lock').onclick = () => { pose.locked = lock.state === 'locked'; setLock('search'); };

function goBack() {
  if (picked) { picked = null; showCard(); dirty = true; return; }
  if (mode === 'view' && history.length) {
    const h = history.pop();
    job++; $('progress').hidden = true;
    setMode(h.mode); view = h.view; look = h.look; setTitle(h.title, h.sub);
    if (h.mode === 'home') history = [];
    return;
  }
  job++; $('progress').hidden = true; stopCamera(); toast(''); history = []; setMode('home');
}

// ---------- drawing ----------
function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2.5); W = innerWidth; H = innerHeight;
  over.width = W * dpr; over.height = H * dpr; land.width = Math.round(W * Math.min(dpr, 2)); land.height = Math.round(H * Math.min(dpr, 2)); dirty = true;
}
addEventListener('resize', resize); resize();

let proj;     // (az, el) -> [x, y] on screen, or null
function setProjection() {
  if (mode === 'camera') {
    const b = now(), F = focal();
    proj = (az, el) => { const p = project(b, direction(az, el)); return p[2] > 0.1 ? [W / 2 + p[0] * F, H / 2 - p[1] * F] : null; };
    proj.mid = heading(b); proj.half = Math.min(Math.PI, Math.atan(Math.hypot(W, H) / 2 / F) / Math.max(0.3, Math.cos(elevation(b)))) + 0.05; proj.F = F;
  } else {
    proj = (az, el) => [W / 2 + wrap(az - look.az) * look.ppr, H / 2 - (el - look.el) * look.ppr];
    proj.mid = look.az; proj.half = W / 2 / look.ppr + 0.02; proj.F = look.ppr;
  }
}

function drawLand() {
  const c = land.getContext('2d'), w = land.width, h = land.height, im = c.createImageData(w, h), px = new Uint32Array(im.data.buffer);
  const v = view, ppr = look.ppr * w / W, y0 = h / 2 + look.el * ppr;
  for (let x = 0; x < w; x++) {
    const az = look.az + (x + .5 - w / 2) / ppr, col = ((Math.round(az / TAU * COLS) % COLS) + COLS) % COLS;
    let y = h;                                    // paint upwards from the bottom
    for (let i = v.start[col]; i < v.start[col + 1] && y > 0; i++) {
      const to = Math.max(0, Math.round(y0 - v.el[i] * ppr)), k = v.color[i];
      for (; y > to; y--) px[(y - 1) * w + x] = k;
    }
  }
  c.putImageData(im, 0, 0);
}

function drawLines(c) {
  const v = view, R = v.ridges, inside = az => Math.abs(wrap(az - proj.mid)) < proj.half, cam = mode === 'camera';
  const path = (n, at) => { let pen = false; for (let i = 0; i < n; i++) { const [az, el, ok] = at(i); const p = ok !== false && inside(az) && proj(az, el); if (!p) { pen = false; continue; } pen ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]); pen = true; } };
  c.lineJoin = c.lineCap = 'round';
  // inner ridges: only the long ones, or they turn into scribble
  const least = 70 / (proj.F * TAU / COLS);
  c.beginPath();
  for (let i = 0; i < R.length;) { const n = R[i], o = i + 1; if (n > least) path(n, j => [R[o + j * 3] / COLS * TAU, R[o + j * 3 + 1], R[o + j * 3 + 2] > 600]); i += 1 + n * 3; }
  c.strokeStyle = cam ? 'rgba(255,255,255,.38)' : 'rgba(38,58,76,.32)'; c.lineWidth = 1; c.stroke();
  // skyline
  const c0 = Math.floor((proj.mid - proj.half) / TAU * COLS), n = Math.ceil(2 * proj.half / TAU * COLS);
  const sky = i => { const k = ((c0 + i) % COLS + COLS) % COLS; return [k / COLS * TAU, v.top[k]]; };
  c.beginPath(); path(n, sky);
  if (cam) {
    c.globalAlpha = lock.state === 'locked' ? 1 : .55;      // faint until it is sure
    c.strokeStyle = 'rgba(8,16,22,.35)'; c.lineWidth = 5; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke(); c.globalAlpha = 1;
  } else { c.strokeStyle = 'rgba(38,58,76,.75)'; c.lineWidth = 1.2; c.stroke(); }
  // outline of the chosen mountain: the crest around it at about its own distance
  if (picked) {
    const pc = picked.az / TAU * COLS; let best = null, bs = 1e9;
    for (let i = 0; i < R.length;) {
      const m = R[i], o = i + 1;
      for (let j = 0; j < m; j++) { const s = Math.abs(R[o + j * 3] - pc) * TAU / COLS + Math.abs(R[o + j * 3 + 1] - picked.el) + Math.abs(R[o + j * 3 + 2] / picked.d - 1) * .05; if (s < bs) { bs = s; best = [o, m, j]; } }
      i += 1 + m * 3;
    }
    if (best && bs < 0.02) {
      const [o, m, j] = best, near = i => Math.abs(R[o + i * 3 + 2] - picked.d) < Math.max(900, picked.d * .06) && Math.abs(R[o + i * 3] - pc) / COLS * TAU * picked.d < 4000;
      let a = j, b = j; while (a > 0 && near(a - 1)) a--; while (b < m - 1 && near(b + 1)) b++;
      c.beginPath(); path(b - a + 1, i => [R[o + (a + i) * 3] / COLS * TAU, R[o + (a + i) * 3 + 1]]); c.strokeStyle = '#ffb52e'; c.lineWidth = 3.5; c.stroke();
    }
  }
}

// how much a peak deserves a label
const rank = p => { const q = peaks[p.id]; return Math.log2(1 + q[4]) + q[5] * 1.6 + (p.sky ? 1.6 : 0) - 1.1 * Math.log2(1 + p.d / 9000) + Math.min(2, Math.max(0, p.el * 25)); };

function drawLabels(c) {
  const list = [], top = 4, cam = mode === 'camera', big = 15, small = 12;
  for (const p of view.peaks) {
    if (Math.abs(wrap(p.az - proj.mid)) > proj.half) continue;
    const q = proj(p.az, p.el); if (!q || q[0] < 4 || q[0] > W - 4 || q[1] < 0 || q[1] > H - 30) continue;
    list.push({ p, x: q[0], y: q[1], s: rank(p) + (shown.has(p.id) ? .6 : 0) + (picked?.id === p.id ? 100 : 0) });
  }
  list.sort((a, b) => b.s - a.s);
  // fewer small names when zoomed out: the closer you zoom, the lower the bar
  const bar = 0.6 - 1.5 * Math.log2(Math.max(.5, proj.F / 700));
  labels = []; const now = new Map(), max = Math.ceil(W / 50), hit = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
  const taken = [...document.querySelectorAll('#bar > *, #tools > *, #toast')].map(e => e.getBoundingClientRect()).filter(r => r.width).map(r => ({ l: r.left - 4, r: r.right + 4, t: r.top - 4, b: r.bottom + 4 }));
  if (mode === 'view') taken.push({ l: 0, r: W, t: H - (view.from ? 66 : 30), b: H });
  for (const o of list) {
    if (labels.length >= max || (labels.length > 2 && o.s < bar)) break;
    const q = peaks[o.p.id]; c.font = `600 ${big}px system-ui, sans-serif`;
    const info = `${metres(q[3])} · ${km(o.p.d)}`, w1 = c.measureText(q[0]).width; c.font = `500 ${small}px system-ui, sans-serif`;
    const w = Math.max(w1, c.measureText(info).width) + 12, h = 35, l = Math.max(4, Math.min(W - w - 4, o.x - w / 2));
    if (labels.some(m => Math.abs(m.x - o.x) < 7 && Math.abs(m.y - o.y) < 60)) continue;
    const rows = [...Array(9).keys(), -1, -2, -3, -4], was = shown.get(o.p.id); if (was != null) rows.unshift(was);
    for (const row of rows) {
      const b = row < 0 ? o.y + 20 + h - (row + 1) * 20 : o.y - 20 - row * 20, box = { l, r: l + w, t: b - h, b }; if (box.t < top || box.b > H - 4) continue;
      const stem = row < 0 ? { l: o.x - 2, r: o.x + 2, t: o.y + 3, b: box.t } : { l: o.x - 2, r: o.x + 2, t: b, b: o.y - 3 };
      if (taken.some(m => hit(box, m) || (o.y > m.t && o.y < m.b && o.x > m.l && o.x < m.r))) continue;
      if (labels.some(m => hit(box, m.box) || hit(stem, m.box) || hit(box, m.stem))) continue;
      labels.push({ ...o, box, stem, name: q[0], info }); now.set(o.p.id, row); break;
    }
  }
  shown = now;
  c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.lineJoin = 'round';
  const ink = cam ? '#fff' : '#1d2f3d', halo = cam ? 'rgba(8,16,22,.62)' : 'rgba(255,255,255,.8)';
  for (const m of labels) {
    const on = picked?.id === m.p.id, mx = (m.box.l + m.box.r) / 2, up = m.box.b < m.y;
    c.beginPath(); c.moveTo(m.x, m.stem.t); c.lineTo(m.x, m.stem.b);
    c.strokeStyle = halo; c.lineWidth = 3; c.stroke(); c.strokeStyle = on ? '#ffb52e' : ink; c.lineWidth = 1; c.stroke();
    c.beginPath(); c.arc(m.x, m.y, 2.5, 0, 7); c.fillStyle = on ? '#ffb52e' : ink; c.fill();
    const text = (t, y, font, fade) => { c.font = font; c.strokeStyle = halo; c.lineWidth = 3.5; c.strokeText(t, mx, y); c.globalAlpha = fade; c.fillStyle = on && cam ? '#ffc65c' : ink; c.fillText(t, mx, y); c.globalAlpha = 1; };
    text(m.name, m.box.t + 15, `650 ${big}px system-ui, sans-serif`, 1); text(m.info, m.box.t + 30, `500 ${small}px system-ui, sans-serif`, .88);
  }
}

function drawCompass(c) {
  const y = H - 9; c.textAlign = 'center'; c.font = '600 13px system-ui, sans-serif';
  const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  c.fillStyle = 'rgba(20,32,42,.55)'; c.fillRect(0, H - 28, W, 28); c.fillStyle = '#fff';
  for (let a = 0; a < 360; a += 5) { const x = W / 2 + wrap(a * D2R - look.az) * look.ppr; if (x < -20 || x > W + 20) continue; if (names[a]) c.fillText(names[a], x, y); else if (a % 15 === 0) { c.font = '12px system-ui, sans-serif'; c.fillText(a + '°', x, y); c.font = '600 13px system-ui, sans-serif'; } else c.fillRect(x - .5, H - 28, 1, 5); }
  if (view.from) {
    const p = proj(view.from.az, view.top[Math.round(view.from.az / TAU * COLS) % COLS]), x = p[0]; if (x < 0 || x > W) return;
    c.fillStyle = '#ffb52e'; c.beginPath(); c.moveTo(x, H - 30); c.lineTo(x - 6, H - 40); c.lineTo(x + 6, H - 40); c.fill();
    c.font = '600 13px system-ui, sans-serif'; const t = `${view.from.name} · ${km(view.from.d)}`, w = c.measureText(t).width + 12, l = Math.max(4, Math.min(W - w - 4, x - w / 2));
    c.lineJoin = 'round'; c.strokeStyle = 'rgba(12,22,30,.7)'; c.lineWidth = 4; c.strokeText(t, l + w / 2, H - 46); c.fillStyle = '#ffc65c'; c.fillText(t, l + w / 2, H - 46);
  }
}

function draw() {
  requestAnimationFrame(draw);
  if (mode === 'camera' && !inStep && pose.step()) dirty = true;
  if (mode === 'camera' && glideLock()) dirty = true;
  if (!dirty || mode === 'home') return;
  dirty = false;
  const c = over.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  if (!view || (mode === 'camera' && !pose.ready)) return;
  setProjection();
  if (mode === 'view') drawLand();
  drawLines(c);
  drawLabels(c);
  if (mode === 'view') drawCompass(c);
}
requestAnimationFrame(draw);

// ---------- touch ----------
const touches = new Map(); let moved = 0, pinch = 0, fling = null, drag = false, pinched = false;
over.addEventListener('pointerdown', e => { over.setPointerCapture(e.pointerId); touches.set(e.pointerId, [e.clientX, e.clientY]); if (touches.size === 1) { moved = 0; pinched = false; } else pinched = true; pinch = spread(); fling = null; });
const spread = () => { const t = [...touches.values()]; return t.length < 2 ? 0 : Math.hypot(t[0][0] - t[1][0], t[0][1] - t[1][1]); };
over.addEventListener('pointermove', e => {
  const t = touches.get(e.pointerId); if (!t) return;
  const dx = (e.clientX - t[0]) / touches.size, dy = (e.clientY - t[1]) / touches.size; t[0] = e.clientX; t[1] = e.clientY; moved += Math.hypot(dx, dy);
  if (touches.size === 2) { const s = spread(); if (pinch > 20 && s > 20) scaleBy(s / pinch); pinch = s; moved += 10; }
  if (moved < 6) return;
  if (mode === 'view') { look.az = (look.az - dx / look.ppr + TAU) % TAU; look.el += dy / look.ppr; limitLook(); fling = { vx: dx, t: e.timeStamp }; }
  else if (mode === 'camera' && touches.size === 1 && !pinched && pose.ready && view) { drag = true; nudge(dx, dy); }
  dirty = true;
});
const lift = e => {
  if (!touches.delete(e.pointerId)) return;
  pinch = spread();
  if (drag && !touches.size) { drag = false; setLock('locked'); lock.next = performance.now() + 3000; }
  if (e.type === 'pointerup' && moved < 8 && !touches.size) tap(e.clientX, e.clientY);
  if (touches.size || !fling || e.timeStamp - fling.t > 60 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const f = fling; (function go() { if (fling !== f || Math.abs(f.vx) < .4 || mode !== 'view') return; look.az = (look.az - f.vx / look.ppr + TAU) % TAU; f.vx *= .93; dirty = true; requestAnimationFrame(go); })();
};
over.addEventListener('pointerup', lift); over.addEventListener('pointercancel', lift);
over.addEventListener('wheel', e => { e.preventDefault(); scaleBy(Math.exp(-e.deltaY / 500)); }, { passive: false });

function limitLook() { look.ppr = Math.max(W / (150 * D2R), Math.min(W / (2 * D2R), look.ppr)); const m = 55 * D2R; look.el = Math.max(-m, Math.min(m, look.el)); }
function scaleBy(k) {
  if (mode === 'view') { look.ppr *= k; limitLook(); }
  else { zoom = Math.max(1, Math.min(MAXZOOM, zoom * k)); showZoom(); useLens(); }
  dirty = true;
}
function showZoom() {
  video.style.transform = `scale(${zoom / lens})`;
}
/* The camera's own zoom gives a sharper picture than enlarging it. lens = how much of the zoom the
   camera does; the rest is done by enlarging. The lines use the whole zoom, so they always fit. */
const MAXZOOM = 20; let lens = 1, lensT, lensBusy = false;
function lensRange() { const t = stream?.getVideoTracks()[0], c = t?.getCapabilities?.().zoom; if (!c || !(c.max > c.min)) return null; t.start1 ??= t.getSettings().zoom || 1; return { t, base: t.start1, max: c.max / t.start1 }; }
function useLens(delay = 250) { clearTimeout(lensT); lensT = setTimeout(setLens, delay); }
async function setLens() {
  const r = lensRange(); if (!r || lensBusy || mode !== 'camera') return;
  const want = Math.max(1, Math.min(zoom, r.max)); if (Math.abs(want / lens - 1) < .02) return;
  lensBusy = true;
  try {
    await r.t.applyConstraints({ advanced: [{ zoom: want * r.base }] });
    await nextFrames(3);                                    // pictures already on their way still have the old zoom
    lens = (r.t.getSettings().zoom || r.base) / r.base; follow.pairs = []; follow.last = null; showZoom(); dirty = true;
  } catch { }
  lensBusy = false;
  if (Math.abs(Math.max(1, Math.min(zoom, r.max)) / lens - 1) >= .02 && want !== lastWant) { lastWant = want; useLens(50); }
}
let lastWant = 0;
const nextFrames = n => new Promise(done => { const go = () => n-- > 0 && stream && video.requestVideoFrameCallback ? video.requestVideoFrameCallback(go) : done(); setTimeout(done, 600); go(); });

function tap(x, y) {
  if (!view || !proj) return;
  let best = null, bs = 1e9;
  for (const m of labels) { const b = m.box, inBox = x > b.l - 4 && x < b.r + 4 && y > b.t - 4 && y < b.b + 4, s = inBox ? 0 : Math.hypot(x - m.x, y - m.y); if (s < bs) { bs = s; best = m.p; } }
  if (bs > 26) best = onLand(x, y);
  picked = best && best.id !== picked?.id ? best : null; showCard(); dirty = true;
}
// The mountain under the finger: the visible summit that best belongs to the ground that was hit
function onLand(x, y) {
  let az, el;
  if (mode === 'view') { az = look.az + (x - W / 2) / look.ppr; el = look.el - (y - H / 2) / look.ppr; }
  else { const b = now(), F = focal(), a = (x - W / 2) / F, u = -(y - H / 2) / F, d = b.f.map((v, i) => v + b.r[i] * a + b.u[i] * u); az = Math.atan2(d[0], d[1]); el = Math.asin(d[2] / Math.hypot(...d)); }
  const c = ((Math.round(az / TAU * COLS) % COLS) + COLS) % COLS; let i = view.start[c]; const end = view.start[c + 1];
  if (end === i) return null;
  while (i < end - 1 && view.el[i] < el) i++;
  if (el > view.top[c] + 30 / proj.F) return null;       // sky
  const D = view.dist[i]; let best = null, bs = Infinity;
  for (const p of view.peaks) {
    const side = Math.abs(wrap(p.az - az)) * p.d, deep = Math.abs(p.d - D), s = (side + deep * .6) / (1 + .25 * Math.max(0, rank(p))) + (p.el < el - 20 / proj.F ? 3000 : 0);
    if (s < bs && Math.abs(wrap(p.az - az)) < proj.half) { bs = s; best = p; }
  }
  return bs < Math.max(4000, D * .15) ? best : null;
}
function showCard() {
  document.body.classList.toggle('picked', !!picked); $('card').hidden = !picked; showZoom(); if (!picked) return;
  const q = peaks[picked.id], a = Math.round(picked.az * R2D) % 360;
  $('card').querySelector('h2').textContent = q[0];
  $('card').querySelector('p').textContent = `${q[6] ? 'Also ' + q[6] + '. ' : ''}${metres(q[3])} high, ${km(picked.d)} to the ${WIND[Math.round(a / 45) % 8]} (${a}°)`;
}
$('close').onclick = () => { picked = null; showCard(); dirty = true; };
$('go').onclick = () => openView(peaks[picked.id], { lat: view.lat, lon: view.lon, name: view.peak?.[0] ?? 'You' });

// Dragging moves the lines by hand
function nudge(dx, dy) {
  const F = focal(); pose.locked = true; lock.goal = null; lock.id++; lock.busy = 0;
  pose.user = { ...pose.user, yaw: pose.user.yaw - dx / F / Math.max(.3, Math.cos(elevation(now()))), pitch: pose.user.pitch + dy / F };
}

// ---------- search ----------
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
let names;
function openSearch() { $('search').showModal(); $('q').value = ''; list(); }
function list() {
  const q = plain($('q').value.trim()), words = q.split(/\s+/);
  names ??= peaks.length ? peaks.map(p => plain(p[0] + ' ' + (p[6] || ''))) : null; if (!names) return;
  const asturias = p => p[2] > -7.25 && p[2] < -4.45 && p[1] > 42.85 && p[1] < 43.7, covered = p => p[2] > -8.2 && p[2] < -3.4 && p[1] > 42.2 && p[1] < 43.8;
  const found = []; peaks.forEach((p, i) => { if (covered(p) && (q ? words.every(w => names[i].includes(w)) : asturias(p))) found.push([p, (q && names[i].startsWith(q) ? 100 : 0) + (asturias(p) ? 5 : 0) + p[5] * 4 + Math.log2(1 + p[4]) + p[3] / 700]); });
  found.sort((a, b) => b[1] - a[1]);
  $('hits').replaceChildren(...found.slice(0, 40).map(([p]) => { const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('span'); b.append(p[0], s); s.textContent = metres(p[3]); b.onclick = () => { $('search').close(); openView(p); }; li.append(b); return li; }));
  if (!found.length) { const li = document.createElement('li'); li.textContent = 'No peak with that name in the area covered so far.'; $('hits').append(li); }
}
$('q').oninput = list; $('find').onclick = $('browse').onclick = () => peaksReady.then(openSearch, () => { });
$('camera').onclick = openCamera; $('back').onclick = goBack;

// ---------- offline ----------
$('offline').onclick = async e => {
  const b = e.currentTarget; b.disabled = true;
  try {
    const ix = await (await fetch('data/terrain/index.json')).json(), all = Object.entries(ix.bytes), total = all.reduce((s, [, n]) => s + n, 0);
    const cache = await caches.open('terrain-1'); let done = 0, next = 0;
    await navigator.storage?.persist?.();
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < all.length) {
        const [k, n] = all[next++], u = new URL(`data/terrain/${k}.bin`, location.href).href;
        if (!await cache.match(u)) { const r = await fetch(u); if (!r.ok) throw 0; if (!await cache.match(u)) await cache.put(u, r); }
        done += n; b.textContent = `Saving ${Math.round(done / 1e6)} of ${Math.round(total / 1e6)} MB`;
      }
    }));
    b.textContent = 'Saved. Works without signal.';
  } catch { b.textContent = 'Not finished. Tap to continue.'; b.disabled = false; }
};
window.mfBack = () => { if ($('search').open) $('search').close(); else if (mode === 'home' || (NATIVE && mode === 'camera' && !picked)) return false; else goBack(); return true; };
if (NATIVE) $('offline').hidden = true;      // everything is already on the phone
else if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (mode === 'camera') { stream?.getTracks().forEach(t => t.stop()); stream = null; } } else if (mode === 'camera') { lock.miss = 8; startVideo(); } });
setInterval(() => { if (mode === 'camera' && view === camView) { cameraTitle(); showLock(); } }, 250);

peaksReady.then(() => NATIVE?.ready?.(), () => { });     // tells the Android app that this version starts

// for the tests
if (NATIVE) { document.body.classList.add('native'); openCamera(); }      // the app opens on the camera

window.mf = { lock, scaleBy, get zoom() { return zoom; }, get lens() { return lens; }, follow, now, get inStep() { return inStep; }, get view() { return view; }, get look() { return look; }, get labels() { return labels; }, get peaks() { return peaks; }, get fov() { return fov; }, set fov(v) { fov = v; dirty = true; }, pose, openView, redraw() { dirty = true; }, project: (a, e) => { setProjection(); return proj(a, e); }, fromAngles };
