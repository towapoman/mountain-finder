import { D2R, R2D, frame } from './geo.js';
import { Pose, direction, project, fromAngles, heading, elevation, wrap } from './pose.js';
import { Follow } from './follow.js';
import { Names, ROW, LIFT, TALL } from './names.js';
import { sunset } from './sun.js';

const $ = id => document.getElementById(id), TAU = 2 * Math.PI, COLS = 7200, GOLD = '#f6b73c', INK = '#0e1b26';
const over = $('over'), land = $('land'), video = $('video');
const store = { get: k => { try { return JSON.parse(localStorage.getItem('mf.' + k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem('mf.' + k, JSON.stringify(v)); } catch { } } };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

let mode = 'home', view = null, peaks = [], info = {}, picked = null, dirty = true, W = 0, H = 0, dpr = 1;
const NATIVE = window.Phone;                             // set inside the Android app
const realFov = NATIVE?.fov() || 0, BASE = realFov > 40 && realFov < 100 ? realFov : 63;
let zoom = 1, fov = store.get('fov') || BASE;             // degrees across the long side of the picture
let look = { az: 0, el: 0, ppr: 700 };                  // panorama: centre and pixels per radian
let here = null, camView = null, history = [], labels = [], marks = [];
const pose = new Pose(() => { dirty = true; });
const MAXZOOM = 20; let lens = 1, lensT, lensBusy = false;       // see setLens
const buzz = ms => { if (NATIVE?.buzz) NATIVE.buzz(ms); else navigator.vibrate?.(ms); };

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
  if (lock.busy || time < lock.next || drag || !view || view.rough || view !== camView || pose.offset == null || pose.speed > .1 || lensBusy || lens > 4) return;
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
  if (!r.ok || r.score < (wide ? .52 : .45)) { lock.miss++; lock.last = null; lock.next = time + (wide ? 500 : 1200); return showStatus(); }
  const to = { yaw: lock.sent.yaw + r.yaw, pitch: lock.sent.pitch + r.pitch, roll: lock.sent.roll + r.roll }, l = lock.last;
  if (wide && !(l && Math.abs(wrap(to.yaw - l.yaw)) < .8 * D2R && Math.abs(to.pitch - l.pitch) < .8 * D2R)) { lock.last = to; lock.next = time + 200; return; }
  const zoomed = f => 2 * R2D * Math.atan(Math.tan(fov * D2R / 2) / r.scale ** f);
  pose.locked = true; to.yaw -= pose.offset; lock.goal = to; lock.miss = 0; lock.last = null; lock.next = time + 1200;
  fov = Math.max(35, Math.min(100, zoomed(wide ? 1 : .25))); store.set('fov', fov);
  if (lock.state !== 'locked') setLock('locked'); dirty = true;
};
function setLock(state) {
  if (state === 'locked' && lock.state !== 'locked' && !drag) { lock.sweep = performance.now(); buzz(28); }     // you feel it catch
  lock.state = state; lock.since = performance.now(); lock.miss = 0; lock.last = null; lock.next = 0; showStatus();
}
function glideLock() {
  const g = lock.goal, u = pose.user; if (!g || drag) return false;
  const k = .14, dy = wrap(g.yaw - u.yaw), dp = g.pitch - u.pitch, dr = g.roll - u.roll;
  if (Math.abs(dy) + Math.abs(dp) + Math.abs(dr) < 1e-5) { pose.user = { ...g }; lock.goal = null; return true; }
  pose.user = { yaw: u.yaw + dy * k, pitch: u.pitch + dp * k, roll: u.roll + dr * k }; return true;
}

// ---------- worker ----------
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const pilot = new Worker(new URL('./flight.js', import.meta.url), { type: 'module' });
{ const line = new MessageChannel(); line.port1.onmessage = ({ data }) => pilot.postMessage(data, [...data.mos.map(m => m.a.buffer)]); worker.postMessage({ pilot: true }, [line.port2]); }
let job = 0, waiting = null;
worker.onmessage = ({ data: m }) => {
  if (m.map) return drawMap(m);
  if (m.id !== job) return;
  if (m.progress != null) { $('progress').hidden = false; $('progress').firstElementChild.style.transform = `scaleX(${m.progress})`; return; }
  $('progress').hidden = true;
  if (m.error) waiting?.no(m.error); else if (m.fine) sharpen(m.view); else waiting?.ok(m.view);
};
worker.onerror = () => { $('progress').hidden = true; waiting?.no('old'); };
// The full view takes the place of its quick draft wherever that is in use
function sharpen(v) {
  const is = o => o && o.rough && o.lat === v.lat && o.lon === v.lon, take = o => Object.assign(v, { peak: o.peak, from: o.from });
  const olds = [view, camView, ...history.map(h => h.view)].filter(is); if (!olds.length) { waiting.fine = v; return; }
  take(olds[0]); if (is(view)) view = v; if (is(camView)) camView = v; for (const h of history) if (is(h.view)) h.view = v;
  if (picked) picked = v.peaks.find(p => p.id === picked.id) || picked; dirty = true;
}
const latest = v => { if (v.rough && waiting?.fine && waiting.fine.lat === v.lat && waiting.fine.lon === v.lon) return waiting.fine; return v; };
const compute = req => new Promise((ok, no) => { waiting = { ok, no }; worker.postMessage({ ...req, id: ++job }); });
const cancel = () => { job++; $('progress').hidden = true; };

const keyOf = p => `${p[0]}|${p[1]}|${p[2]}`, saved = new Set(store.get('saved') || []);
const peaksReady = fetch('data/peaks.json').then(r => r.json()).then(j => { peaks = j.peaks; });
peaksReady.catch(() => note('Names did not load', 'Check your connection, then try again.', 'Try again', () => location.reload()));
fetch('data/info.json').then(r => r.json()).then(j => { info = j; }, () => { });

let toastT;
function toast(t, ms = 5000) { clearTimeout(toastT); $('toast').textContent = t || ''; $('toast').hidden = !t; if (t && ms) toastT = setTimeout(() => $('toast').hidden = true, ms); }
// Something is in the way: say what, and offer the one thing that helps
function note(title, text, button, act) {
  const n = $('note'), on = title && mode === 'camera'; n.hidden = !on; document.body.classList.toggle('noted', !!on); if (!on) return showStatus();
  n.querySelector('h2').textContent = title; n.querySelector('p').textContent = text; const b = n.querySelector('button'); b.textContent = button; b.onclick = () => { note(); act(); }; showStatus();
}
const again = () => { stopCamera(); openCamera(); }, noted = () => document.body.classList.contains('noted');
const settings = what => NATIVE?.settings ? ['Open settings', () => { NATIVE.settings(); }] : ['Try again', again];
function trouble(e) {
  if (e === 'outside') return note('No mountains here yet', 'The app covers Asturias and the land around it. You can still visit any peak there.', 'Choose a peak', openSearch);
  if (e === 'old') return note('This phone needs an update', 'Update the browser or Android System WebView, then open the app again.', 'Try again', () => location.reload());
  note('The terrain did not load', 'Check your connection, then try again.', 'Try again', () => here && locate());
}
const km = d => d < 950 ? Math.round(d / 10) * 10 + ' m' : d < 9950 ? (d / 1000).toFixed(1) + ' km' : Math.round(d / 1000) + ' km';
const metres = h => h.toLocaleString('en-US') + ' m';
const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], point = az => POINTS[Math.round(az / TAU * 8 + 8) % 8];

function setMode(m) {
  mode = m; document.body.dataset.mode = m; $('toCamera').setAttribute('aria-pressed', m === 'camera'); $('toDiagram').setAttribute('aria-pressed', m === 'view');
  picked = null; $('choose').hidden = true; showCard(); note(); setSun(false); states.clear(); dirty = true;
}
function setTitle(a, b = '', state = 'plain') { if ($('title').textContent !== a) $('title').textContent = a; if ($('sub').textContent !== b) $('sub').textContent = b; $('where').dataset.state = state; }
// The line at the top while the camera runs
function showStatus() {
  if (mode !== 'camera') return;
  const age = lock.since ? performance.now() - lock.since : 0;
  if (noted()) return setTitle('');
  if (!here) return setTitle('Finding where you are', '', 'search');
  if (!view) return setTitle('Drawing the mountains', '', 'search');
  if (!pose.ready) return setTitle('Move the phone a little', '', 'search');
  if (lock.state !== 'locked') return age > 9000 ? setTitle('Not sure yet', 'Aim at the skyline or drag the line', 'search') : setTitle('Hold still on the skyline', '', 'search');
  const a = (heading(now()) + TAU) % TAU;
  if (age < 2200) setTitle('Locked on', '', 'locked'); else setTitle(`${point(a)}  ${Math.round(a * R2D) % 360}°`, '', 'locked');
}

// ---------- camera ----------
let stream, watch, awake;
async function openCamera() {
  // the motion prompt must come straight from the tap on iPhone
  const motion = Pose.allow().catch(() => false);
  store.set('seen', 1); setMode('camera'); toast(''); zoom = 1; showZoom();
  view = camView; showStatus();
  const old = store.get('place');       // most likely you are still there: get those mountains ready while the GPS wakes up
  if (here && camView && frame(here.lat, here.lon).to(camView.lat, camView.lon)[1] > 60) locate();     // walked on meanwhile
  else if (!here && !guess && old && Date.now() - old.t < 6 * 36e5) { guess = { lat: old.lat, lon: old.lon }; guess.view = compute(guess); guess.view.catch(() => { }); }
  const cam = startVideo();
  startLocation();
  const allowed = await motion; if (allowed || NATIVE) pose.start(); else note('Motion is off', 'The app needs it to know where you point the phone.', 'Allow motion', openCamera);
  await cam;
  try { awake = await navigator.wakeLock?.request('screen'); } catch { }
  setTimeout(() => { if (mode === 'camera' && !pose.ready && !noted()) note('No motion sensor', 'This device cannot tell where it points. You can still visit any peak.', 'Choose a peak', openSearch); }, 5000);
}
async function startVideo() {
  if (stream?.active) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (mode !== 'camera') return stopCamera();
    lens = 1; showZoom(); useLens(600); video.srcObject = stream; await video.play().catch(() => { });
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame);
  } catch (e) {
    if (e.name === 'NotReadableError') note('The camera is busy', 'Close other apps that use it, then try again.', 'Try again', again);
    else note('The camera is off', NATIVE ? 'Turn on Camera under Permissions, then come back.' : 'Allow the camera for this page, then try again.', ...settings());
  }
}
function stopCamera() {
  stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null;
  if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; awake?.release?.(); awake = null;
}
let guess = null, noPlace = false;
function startLocation() {
  if (watch != null) return;
  watch = navigator.geolocation?.watchPosition(p => {
    const c = p.coords, was = here;
    if (noPlace) { noPlace = false; note(); }
    const moved = was ? frame(was.lat, was.lon).to(c.latitude, c.longitude)[1] : Infinity;
    // recompute after a real move, or once a rough first fix gets much better
    if (was && moved < Math.max(60, c.accuracy) && !(c.accuracy < was.acc / 2 && moved > 25)) return;
    here = { lat: c.latitude, lon: c.longitude, acc: c.accuracy }; pose.place = [here.lat, here.lon]; store.set('place', { lat: here.lat, lon: here.lon, t: Date.now() });
    locate();
  }, e => {
    if (here) return;
    noPlace = true;
    if (e.code === 1) note('Location is off', NATIVE ? 'Turn on Location under Permissions, then come back.' : 'Allow location for this page, so the app knows where you stand.', ...settings());
    else note('No location yet', 'Step outside with a clear view of the sky, and check that location is on.', 'Try again', () => { navigator.geolocation.clearWatch(watch); watch = null; startLocation(); });
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
}
async function locate() {
  if (mode !== 'camera') return;
  showStatus();
  try {
    const g = guess, ready = g && frame(here.lat, here.lon).to(g.lat, g.lon)[1] < 40; guess = null;
    const v = latest(await (ready ? g.view : compute({ lat: here.lat, lon: here.lon })));
    camView = v; if (mode === 'camera') { view = v; states.clear(); born = performance.now(); if (lock.state !== 'locked') lock.since = performance.now(); dirty = true; showStatus(); }
    if (here.acc > 150) toast(`Your location is only good to ${Math.round(here.acc)} m, so close mountains may be off.`);
  } catch (e) { trouble(e); }
}

// focal length in screen pixels
const cover = () => { const vw = video.videoWidth || 1080, vh = video.videoHeight || 1920; return { vw, vh, s: Math.max(W / vw, H / vh) }; };
function focal() { const { vw, vh, s } = cover(); return Math.max(vw, vh) / 2 / Math.tan(fov * D2R / 2) * s * zoom; }

// ---------- panorama ----------
const keep = () => ({ mode, view, look: { ...look }, title: $('title').textContent, sub: $('sub').textContent });
async function openView(p, from) {
  const old = keep(), F = frame(p[1], p[2]), back = from && F.to(from.lat, from.lon);
  toast(''); $('go').disabled = true;
  try {
    const fly = from && view && !calm.matches && (mode === 'view' || pose.ready), work = compute({ lat: p[1], lon: p[2], ele: p[3], fly }), wide = W > H;
    const next = { ppr: W / ((wide ? 72 : 58) * D2R), az: back ? back[0] : 0 }; next.el = (wide ? .04 : .11) * H / next.ppr;
    if (fly) {
      const b = mode === 'camera' && now(), out = frame(view.lat, view.lon).to(p[1], p[2]);
      startFlight({ a: [view.lat, view.lon, view.h0], b: [p[1], p[2], p[3] + 2], d: out[1], to: out[0], W, az0: b ? heading(b) : look.az, el0: b ? elevation(b) : look.el, ppr0: b ? focal() : look.ppr, az1: next.az, el1: next.el, ppr1: next.ppr });
      picked = null; showCard();
    } else setTitle(p[0], 'Drawing the view', 'search');
    let v = await work; if (fly) await flight?.done; v = latest(v);
    history.push(old); if (history.length > 20) history.splice(1, 1);
    v.peak = p; setMode('view'); view = v; born = performance.now(); setTitle(p[0], `View from ${metres(p[3])}`);
    // face the place we came from, else the highest skyline
    look = next; if (!back) look.az = [...v.peaks].sort((a, b) => rank(b) - rank(a))[0]?.az || 0;
    v.from = back && { az: back[0], d: back[1], name: from.name };
    limitLook(); dirty = true; draw1(); endFlight();
  } catch (e) {
    endFlight(); setTitle(old.title, old.sub); if (mode === 'home') setMode('home');
    toast(e === 'outside' ? 'This peak is outside the area covered so far.' : 'The terrain did not load. Check your connection and try again.');
  }
  $('go').disabled = false;
}
// The same mountains from where you stand, drawn without the camera, facing the same way
function openHere() {
  if (!camView) return toast('One moment: the mountains are not drawn yet.');
  const b = pose.ready && now(), F = focal(); history.push(keep()); note();
  setMode('view'); view = camView; view.from = null; born = 0; setTitle('Where you stand', metres(Math.round(view.ground)));
  look = b ? { az: (heading(b) + TAU) % TAU, el: elevation(b), ppr: F } : { az: 0, el: 0, ppr: W / D2R / 58 }; limitLook(); toast(''); dirty = true;
}
$('toDiagram').onclick = () => { if (mode === 'camera') openHere(); };
$('toCamera').onclick = () => { if (mode === 'camera') return; cancel(); history = []; openCamera(); };
$('where').onclick = () => { if (mode === 'camera' && lock.state === 'locked') { pose.locked = true; setLock('search'); } };

function goBack() {
  if (flight) { cancel(); endFlight(); $('go').disabled = false; return; }
  if (!$('shot').hidden) { $('shot').hidden = true; return; }
  if (!$('choose').hidden) { $('choose').hidden = true; document.body.classList.remove('picked'); return; }
  if (picked) return pick(null);
  cancel();
  if (mode === 'view' && history.length) {
    const h = history.pop();
    if (h.mode === 'camera') { history = []; return openCamera(); }
    setMode(h.mode); view = h.view; look = h.look; setTitle(h.title, h.sub); born = 0;
    if (h.mode === 'home') history = [];
    return;
  }
  stopCamera(); toast(''); history = []; setMode('home');
}

// ---------- the flight ----------
let flight = null;
function startFlight(path) {
  const c = $('fly'), f = flight = { t: 0, hover: 0, sent: 0, begin: 0, last: 0, w: Math.round(W > H ? 560 : 340), long: 2500 + Math.min(1500, path.d / 45) };
  f.done = new Promise(ok => { f.ok = ok; }); f.stopAt = performance.now() + 15000;
  pilot.postMessage({ path }); c.hidden = false;
  const go = () => {
    if (flight !== f) return;
    const time = performance.now(); if (f.begin) f.t = Math.min(1, (time - f.begin) / f.long);
    if (time > f.stopAt) f.ok();
    if (!f.sent || time - f.sent > 250) { f.sent = time; pilot.postMessage({ t: f.t, w: f.w, h: Math.round(f.w * H / W), hover: f.t === 1 ? (time - f.begin - f.long) / 1000 : 0 }); }
    requestAnimationFrame(go);
  };
  pilot.onmessage = ({ data: m }) => {
    if (flight !== f) return;
    const time = performance.now(); if (!f.begin) { f.begin = time; c.classList.add('on'); document.body.classList.add('flying'); buzz(12); }
    else if (time - f.sent > 42 && f.w > 150) f.w = Math.round(f.w * .88);            // slower phones get a coarser picture, not a jerky one
    if (c.width !== m.w || c.height !== m.h) { c.width = m.w; c.height = m.h; }
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(m.px.buffer), m.w, m.h), 0, 0); f.sent = 0; f.frames = (f.frames || 0) + 1;
    if (m.t >= 1) f.ok();
  };
  go();
}
function endFlight() {
  if (!flight) return; mf.flown = { frames: flight.frames, seconds: (performance.now() - flight.begin) / 1000 }; flight = null; pilot.postMessage({ stop: true });
  document.body.classList.remove('flying'); $('fly').classList.remove('on'); setTimeout(() => { if (!flight) $('fly').hidden = true; }, 500);
}

// ---------- drawing ----------
function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2.5); W = innerWidth; H = innerHeight;
  over.width = W * dpr; over.height = H * dpr; sprites.clear(); landKey = ''; dirty = true;
}
let landKey = '', still = 0;      // when the diagram last moved
const sprites = new Map(), states = new Map(), names = new Names();
let born = 0;                                    // when these mountains appeared, for a soft start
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

/* The ground is painted by a worker (painter.js), larger than the screen. Turning and zooming only moves that
   picture, which costs nothing; a new one is asked for when its edge comes near, and a sharper one when you stop. */
const painter = new Worker(new URL('./painter.js', import.meta.url), { type: 'module' });
const paint = { have: null, asked: 0, view: null, ready: [] };
painter.onmessage = ({ data: m }) => {
  paint.asked = 0; if (m.view !== paint.id) return;
  if (land.width !== m.w || land.height !== m.h) { land.width = m.w; land.height = m.h; }
  land.getContext('bitmaprenderer').transferFromImageBitmap(m.bitmap); paint.have = m; dirty = true;
  if (m.fine) paint.ready.splice(0).forEach(f => f());
};
function showLand() {
  const v = view, time = performance.now();
  if (paint.view !== v) { const same = paint.view && paint.view.lat === v.lat && paint.view.lon === v.lon; paint.view = v; paint.id = (paint.id || 0) + 1; if (!same) { paint.have = null; land.style.visibility = 'hidden'; } painter.postMessage({ load: paint.id, start: v.start, el: v.el, dist: v.dist, shade: v.shade, steep: v.steep, lat: v.lat, lon: v.lon, h0: v.h0, ground: v.ground }); }
  const p = paint.have; let cover = false, k = 0;
  if (p) {
    k = look.ppr / p.ppr; const x = wrap(p.az - look.az) * look.ppr, y = (look.el - p.el) * look.ppr;
    land.style.width = p.cw + 'px'; land.style.height = p.ch + 'px'; land.style.transform = `translate(${W / 2 - p.cw / 2 + x}px,${H / 2 - p.ch / 2 + y}px) scale(${k})`; land.style.visibility = '';
    const mx = p.cw * k / 2 - Math.abs(x) - W / 2, my = p.ch * k / 2 - Math.abs(y) - H / 2; cover = mx > W * .12 && my > H * .06;
  }
  const quiet = !touches.size && time - still > 110, sharp = p && p.fine && p.view === paint.id && k < 1.05 && k > .7;
  if ((!paint.asked || time - paint.asked > 3000) && (!p || !cover || p.view !== paint.id || k > 1.6 || k < .6 || (quiet && !sharp))) {
    paint.asked = time; const fine = quiet && !!p, q = Math.min(dpr, 2) * (fine ? 1 : .5), cw = Math.round(W * 1.7), ch = Math.round(H * 1.35);
    painter.postMessage({ view: paint.id, az: look.az, el: look.el, ppr: look.ppr, cw, ch, h: Math.round(ch * q), w: Math.min(Math.round(cw * q), Math.ceil(cw / look.ppr / TAU * COLS * 1.5)), fine });
  }
  if (!sharp) dirty = true;
}
const sharpLand = () => new Promise(done => { if (paint.have?.fine && paint.have.view === paint.id) return done(); paint.ready.push(done); setTimeout(done, 2500); dirty = true; });

const runsOf = R => { const out = []; for (let i = 0; i < R.length;) { const n = R[i], a = R[i + 1] / COLS * TAU, b = R[i + 1 + (n - 1) * 3] / COLS * TAU; out.push([i + 1, n, (a + b) / 2, (b - a) / 2]); i += 1 + n * 3; } return out.sort((x, y) => y[1] - x[1]); };
function drawLines(c) {
  const v = view, R = v.ridges, inside = az => Math.abs(wrap(az - proj.mid)) < proj.half, cam = mode === 'camera';
  const path = (n, at) => { let pen = false; for (let i = 0; i < n; i++) { const [az, el, ok] = at(i); const p = ok !== false && inside(az) && proj(az, el); if (!p) { pen = false; continue; } pen ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]); pen = true; } };
  c.lineJoin = c.lineCap = 'round';
  // when it locks, the line draws itself outwards from the middle
  const sweep = cam && lock.state === 'locked' && lock.sweep ? (performance.now() - lock.sweep) / 750 : 1, part = calm.matches || sweep >= 1 ? 1 : 1 - (1 - sweep) ** 3;
  c.save(); if (part < 1) { dirty = true; }
  // inner ridges: only the long ones, or they turn into scribble
  const least = 70 / (proj.F * TAU / COLS);
  c.beginPath(); v.runs ??= runsOf(R); const skip = Math.max(1, Math.floor(1.4 / (proj.F * TAU / COLS)));
  for (const [o, n, mid, half] of v.runs) { if (n < least) break; if (Math.abs(wrap(mid - proj.mid)) < half + proj.half) path(Math.ceil(n / skip), k => { const j = k * skip; return [R[o + j * 3] / COLS * TAU, R[o + j * 3 + 1], R[o + j * 3 + 2] > 600]; }); }
  c.strokeStyle = cam ? 'rgba(255,255,255,.28)' : 'rgba(22,40,54,.30)'; c.lineWidth = 1; c.stroke();
  // skyline
  const c0 = Math.floor((proj.mid - proj.half) / TAU * COLS), hop = Math.max(1, Math.floor(1.2 / (proj.F * TAU / COLS))), n = Math.ceil(2 * proj.half / TAU * COLS / hop);
  const top = i => { const k = ((c0 - c0 % hop + i * hop) % COLS + COLS) % COLS; return [k / COLS * TAU, v.top[k]]; };
  c.beginPath(); path(n, top);
  if (cam) {
    c.globalAlpha = lock.state === 'locked' ? 1 : .6;      // faint until it is sure
    c.strokeStyle = 'rgba(8,16,22,.35)'; c.lineWidth = 5; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke(); c.globalAlpha = 1;
    if (part < 1) { c.beginPath(); c.rect(W / 2 * (1 - part), 0, W * part, H); c.clip(); c.beginPath(); path(n, top); c.globalAlpha = Math.min(1, 3 * (1 - part)); c.strokeStyle = GOLD; c.lineWidth = 4.5; c.stroke(); c.globalAlpha = 1; }
  } else { c.strokeStyle = 'rgba(22,40,54,.6)'; c.lineWidth = 1.1; c.stroke(); }
  c.restore();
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
      c.beginPath(); path(b - a + 1, i => [R[o + (a + i) * 3] / COLS * TAU, R[o + (a + i) * 3 + 1]]); c.strokeStyle = GOLD; c.lineWidth = 3.5; c.stroke();
    }
  }
}

// ---------- names and dots ----------
// how much a peak deserves its name written
const rank = p => { const q = peaks[p.id]; return Math.log2(1 + q[4]) + q[5] * 1.6 + (p.sky ? 1.6 : 0) - 1.1 * Math.log2(1 + p.d / 9000) + Math.min(2, Math.max(0, p.el * 25)) + (saved.has(keyOf(q)) ? 4 : 0); };
const NAME = '600 16px Barlow, system-ui, sans-serif', FAR = '500 14px Barlow, system-ui, sans-serif', pen = document.createElement('canvas').getContext('2d');
function listOf(v) {
  return v.list ??= v.peaks.map(p => { const name = peaks[p.id][0], far = km(p.d); pen.font = NAME; const a = pen.measureText(name).width; pen.font = FAR; const b = pen.measureText(far).width; return { id: p.id, p, az: p.az, el: p.el, s: rank(p), name, far, a, w: Math.ceil(a + b + 27) }; }).sort((x, y) => y.s - x.s);
}
document.fonts.load(NAME).then(() => document.fonts.load(FAR)).then(() => { for (const v of [view, camView]) if (v) v.list = null; sprites.clear(); dirty = true; });
function sprite(o, on) {
  const key = o.id + (on ? '*' : '') + o.far; let s = sprites.get(key); if (s) return s;
  if (sprites.size > 160) sprites.clear();
  s = document.createElement('canvas'); s.width = Math.ceil(o.w * dpr); s.height = Math.ceil(TALL * dpr); const c = s.getContext('2d'); c.scale(dpr, dpr);
  c.beginPath(); c.roundRect(0, 0, o.w, TALL, TALL / 2); c.fillStyle = on ? GOLD : 'rgba(14,27,38,.80)'; c.fill();
  c.textBaseline = 'alphabetic'; c.fillStyle = on ? INK : '#fff'; c.font = NAME; c.fillText(o.name, 10, 19); c.fillStyle = on ? 'rgba(14,27,38,.75)' : 'rgba(255,255,255,.74)'; c.font = FAR; c.fillText(o.far, 17 + o.a, 19);
  sprites.set(key, s); return s;
}
let zones = [], drawnAt = 0;
const findZones = () => { zones = [...document.querySelectorAll('#where, #back, #sun, #dock > *, #toast, #note')].map(e => e.getBoundingClientRect()).filter(r => r.width).map(r => ({ l: r.left - 5, r: r.right + 5, t: r.top - 5, b: r.bottom + 5 })); if (mode === 'view') zones.push({ l: 0, r: W, t: H - 34, b: H }); };
const hits = (a, b, m = 0) => a.l < b.r + m && a.r > b.l - m && a.t < b.b + m && a.b > b.t - m;

function drawNames(c, time, atOnce = calm.matches) {
  const list = listOf(view), rows = H < 500 ? 3 : 4, cam = mode === 'camera', fast = atOnce ? 1 : 1 - Math.exp(-Math.min(60, time - drawnAt) / 85); drawnAt = time;
  names.update(view, list, proj.F, rows);
  const sure = !cam || lock.state === 'locked' || (lock.since && time - lock.since > 9000), soft = (sure ? 1 : .45) * (calm.matches ? 1 : Math.min(1, (time - born) / 500)); if (soft < 1 && time - born < 600) dirty = true;
  const seen = [], boxes = []; let moving = false;
  for (const o of list) {
    if (Math.abs(wrap(o.az - proj.mid)) > proj.half) { states.delete(o.id); continue; }
    const q = proj(o.az, o.el); if (!q || q[0] < -30 || q[0] > W + 30 || q[1] < -30 || q[1] > H + 30) { states.delete(o.id); continue; }
    seen.push({ o, x: q[0], y: q[1], g: names.of.get(o.id), on: picked?.id === o.id });
  }
  seen.sort((a, b) => b.on - a.on);                 // the chosen one goes first and always gets its name
  const make = (m, row) => { const w = m.o.w, l = Math.max(6, Math.min(W - w - 6, m.x - w / 2)), b = m.y - LIFT - row * ROW; return { l, r: l + w, t: b - TALL, b }; };
  for (const m of seen) {
    let s = states.get(m.o.id); const g = m.g, rep = g.rep === m.o.id;
    if (!s) states.set(m.o.id, s = { n: 0, a: rep ? 1 : 0, az: g.az, el: g.el, row: g.row || 0, fresh: true });
    // where its name would go, if nothing more important is in the way
    let box = null;
    if ((g.named || m.on) && (m.on || atOnce || !(time - s.left < 800)) && m.x > 8 && m.x < W - 8 && m.y > 0 && m.y < H - 20) {
      const margin = s.n > .5 ? 0 : 6;               // a name that is showing gives way later than one that wants in: no flicker
      for (const row of m.on ? [g.row || 0, 0, 1, 2, 3] : [g.row]) {
        const b = make(m, row); if (b.t < 4 || zones.some(z => hits(b, z, margin)) || boxes.some(z => hits(b, z, margin) || hits(b, z.stem, 2) || hits({ l: m.x - 1, r: m.x + 1, t: b.b, b: m.y }, z, 2))) continue;
        b.stem = { l: m.x - 1, r: m.x + 1, t: b.b, b: m.y };
        box = b; m.row = row; break;
      }
    }
    if (box) boxes.push(box); else if (s.shows) { s.left = time; if (g.named) setTimeout(() => { dirty = true; }, 820); }      // a name that had to go rests a moment before it may return
    s.shows = !!box; m.box = box;
    const n = box ? 1 : 0, a = rep ? 1 : 0, r = m.row ?? s.row; if (s.fresh || !s.n) s.row = r;
    const k = s.fresh ? 1 : fast; s.fresh = false;
    s.n += (n - s.n) * fast; s.a += (a - s.a) * k; s.az += wrap(g.az - s.az) * k; s.el += (g.el - s.el) * k; s.row += (r - s.row) * k;
    if (Math.abs(n - s.n) > .01 || Math.abs(a - s.a) > .01 || Math.abs(wrap(g.az - s.az)) * proj.F > .3 || Math.abs(r - s.row) > .01) moving = true; else { s.n = n; s.a = a; s.az = g.az; s.el = g.el; s.row = r; }
    m.s = s;
  }
  // stems, then dots, then names on top
  c.lineCap = 'butt';
  for (const m of seen) if (m.s.n > .02) {
    const b = m.y - LIFT - m.s.row * ROW; c.globalAlpha = m.s.n * soft; c.beginPath(); c.moveTo(m.x, m.y); c.lineTo(m.x, b);
    if (cam) { c.strokeStyle = 'rgba(8,16,22,.4)'; c.lineWidth = 3.5; c.stroke(); } c.strokeStyle = m.on ? GOLD : cam ? '#fff' : 'rgba(14,27,38,.75)'; c.lineWidth = 1.3; c.stroke();
  }
  marks = [];
  for (const m of seen) if (m.s.a > .02) {
    const q = proj(m.s.az, m.s.el); if (!q) continue; const many = m.g.group?.length > 1;
    c.globalAlpha = m.s.a * soft;
    // one peak: a dot. Several: a slightly bigger one with a fine ring
    if (many) { c.beginPath(); c.arc(q[0], q[1], 5.1, 0, 7); c.strokeStyle = 'rgba(14,27,38,.28)'; c.lineWidth = 2.4; c.stroke(); c.strokeStyle = 'rgba(246,183,60,.62)'; c.lineWidth = 1; c.stroke(); }
    c.beginPath(); c.arc(q[0], q[1], many ? 2.7 : 2.4, 0, 7); c.strokeStyle = 'rgba(14,27,38,.55)'; c.lineWidth = 2; c.stroke(); c.fillStyle = GOLD; c.fill();
    if (m.g.rep === m.o.id) marks.push({ id: m.o.id, x: q[0], y: q[1], group: m.g.group });
  }
  labels = [];
  for (const m of [...seen].reverse()) if (m.s.n > .02) {
    const b = make(m, m.s.row), s = sprite(m.o, m.on); c.globalAlpha = m.s.n * (m.on ? 1 : soft); c.drawImage(s, b.l, b.t, s.width / dpr, s.height / dpr);
    if (m.box) labels.push({ p: m.o.p, name: m.o.name, box: m.box, x: m.x, y: m.y });
  }
  c.globalAlpha = 1; labels.reverse(); if (moving) dirty = true;
}

// ---------- where the sun sets ----------
let sun = null;
const clock = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function setSun(on) {
  sun = null; $('sun').setAttribute('aria-pressed', !!on); dirty = true; if (!on || !view) return;
  const s = sunset(view.top, view.lat, view.lon, Date.now()); if (!s) { $('sun').setAttribute('aria-pressed', false); return toast('The sun does not come out here today.'); }
  let near = null; for (const p of view.peaks) { const a = Math.abs(wrap(p.az - s.az)); if (p.sky && a < 2.2 * D2R && (!near || rank(p) > rank(near))) near = p; }
  sun = s; const day = new Date(s.t).getDate() === new Date().getDate() ? 'Sunset' : 'Sunset tomorrow';
  toast(`${day} ${clock(s.t)}, ${near ? 'by ' + peaks[near.id][0] : 'in the ' + { N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west' }[point(s.az)]}`, 7000);
  if (mode === 'view') turnTo(s.az);
}
$('sun').onclick = () => { if (!view) return; toast(''); setSun(!sun); };
function turnTo(az) {
  const from = look.az, by = wrap(az - from), t0 = performance.now(), id = turnTo.id = {}; if (calm.matches) { look.az = az; dirty = true; return; }
  (function go() { if (turnTo.id !== id || mode !== 'view') return; const t = Math.min(1, (performance.now() - t0) / 900), e = 1 - (1 - t) ** 3; look.az = (from + by * e + TAU) % TAU; dirty = true; if (t < 1) requestAnimationFrame(go); })();
}
function drawSun(c) {
  c.save(); c.beginPath(); let down = false; for (const [az, el] of sun.path) { const p = Math.abs(wrap(az - proj.mid)) < proj.half + .2 && proj(az, el); if (p) { down ? c.lineTo(...p) : c.moveTo(...p); } down = !!p; }
  c.setLineDash([2, 7]); c.lineCap = 'round'; c.strokeStyle = 'rgba(14,27,38,.35)'; c.lineWidth = 4.5; c.stroke(); c.strokeStyle = GOLD; c.lineWidth = 2.5; c.stroke(); c.restore();
  const p = Math.abs(wrap(sun.az - proj.mid)) < proj.half && proj(sun.az, sun.el), inside = p && p[0] > 0 && p[0] < W;
  if (inside) {
    const g = c.createRadialGradient(p[0], p[1], 4, p[0], p[1], 60); g.addColorStop(0, 'rgba(255,214,120,.85)'); g.addColorStop(1, 'rgba(255,190,80,0)'); c.fillStyle = g; c.fillRect(p[0] - 60, p[1] - 60, 120, 120);
    c.beginPath(); c.arc(p[0], p[1], Math.max(8, .267 * D2R * proj.F), 0, 7); c.fillStyle = '#fff3d0'; c.fill();
  } else if (mode === 'camera') {
    const right = wrap(sun.az - proj.mid) > 0, t = 'Sunset', y = H * .5; c.font = NAME; const w = c.measureText(t).width + 40, l = right ? W - w - 8 : 8;
    c.beginPath(); c.roundRect(l, y, w, 32, 16); c.fillStyle = GOLD; c.fill(); c.fillStyle = INK; c.fillText(t, l + (right ? 12 : 28), y + 21); c.beginPath(); const x = right ? l + w - 13 : l + 13, s = right ? -7 : 7; c.moveTo(x, y + 16); c.lineTo(x + s, y + 10); c.lineTo(x + s, y + 22); c.fill();
  }
}

function drawCompass(c) {
  const y = H - 10; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  const g = c.createLinearGradient(0, H - 90, 0, H); g.addColorStop(0, 'rgba(14,27,38,0)'); g.addColorStop(1, 'rgba(14,27,38,.85)'); c.fillStyle = g; c.fillRect(0, H - 90, W, 90); c.fillStyle = '#fff';
  for (let a = 0; a < 360; a += 5) { const x = W / 2 + wrap(a * D2R - look.az) * look.ppr; if (x < (a % 15 ? 2 : 18) || x > W - (a % 15 ? 2 : 18)) continue; if (a % 45 === 0) { c.font = '600 16px Barlow, system-ui, sans-serif'; c.fillText(POINTS[a / 45], x, y); } else if (a % 15 === 0) { c.font = '500 14px Barlow, system-ui, sans-serif'; c.fillStyle = 'rgba(255,255,255,.72)'; c.fillText(a + '°', x, y); c.fillStyle = '#fff'; } else c.fillRect(x - .5, H - 16, 1, 5); }
  if (view.from) {
    const x = proj(view.from.az, 0)[0]; if (x > 20 && x < W - 20) { c.fillStyle = GOLD; c.beginPath(); c.moveTo(x, H - 27); c.lineTo(x - 5, H - 35); c.lineTo(x + 5, H - 35); c.fill(); c.font = '600 14px Barlow, system-ui, sans-serif'; if (H > 500) c.fillText(view.from.name, x, H - 40); }
  }
  c.textAlign = 'left';
}

function paintOver(c) { drawLines(c); if (sun) drawSun(c); drawNames(c, performance.now()); if (mode === 'view') drawCompass(c); }
function draw1() {
  dirty = false;
  const c = over.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  if (!view || (mode === 'camera' && !pose.ready)) return;
  setProjection();
  if (mode === 'view') { const key = [look.az, look.el, look.ppr].join(); if (key !== landKey) { landKey = key; still = performance.now(); } showLand(); }
  paintOver(c);
}
function draw() {
  requestAnimationFrame(draw);
  if (mode === 'camera' && !inStep && pose.step()) dirty = true;
  if (mode === 'camera' && glideLock()) dirty = true;
  if (dirty && mode !== 'home' && !flight) draw1();
}
requestAnimationFrame(draw);

// ---------- touch ----------
const touches = new Map(); let moved = 0, pinch = 0, fling = null, drag = false, pinched = false;
over.addEventListener('pointerdown', e => { over.setPointerCapture(e.pointerId); touches.set(e.pointerId, [e.clientX, e.clientY]); if (touches.size === 1) { moved = 0; pinched = false; } else pinched = true; pinch = spread(); fling = null; turnTo.id = null; });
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
  if (drag && !touches.size) { setLock('locked'); drag = false; lock.next = performance.now() + 3000; }
  if (e.type === 'pointerup' && moved < 8 && !touches.size) tap(e.clientX, e.clientY);
  if (touches.size || !fling || e.timeStamp - fling.t > 60 || calm.matches) return;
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
function showZoom() { video.style.transform = `scale(${zoom / lens})`; }
/* The camera's own zoom gives a sharper picture than enlarging it. lens = how much of the zoom the
   camera does; the rest is done by enlarging. The lines use the whole zoom, so they always fit. */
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

// Drag moves the lines by hand
function nudge(dx, dy) {
  const F = focal(); pose.locked = true; lock.goal = null; lock.id++; lock.busy = 0;
  pose.user = { ...pose.user, yaw: pose.user.yaw - dx / F / Math.max(.3, Math.cos(elevation(now()))), pitch: pose.user.pitch + dy / F };
}

// ---------- choosing a peak ----------
const peakOf = id => view.peaks.find(p => p.id === id);
function tap(x, y) {
  if (!view || !proj || (mode === 'camera' && !pose.ready)) return;
  if (!$('choose').hidden) { $('choose').hidden = true; document.body.classList.remove('picked'); return; }
  const on = labels.find(m => x > m.box.l - 5 && x < m.box.r + 5 && y > m.box.t - 5 && y < m.box.b + 5); if (on) return pick(on.p);
  // every marker within a thumb's reach, with all the peaks behind it
  const near = marks.map(m => ({ m, d: Math.hypot(m.x - x, m.y - y) })).filter(q => q.d < 28).sort((a, b) => a.d - b.d);
  if (near.length) {
    const close = near.filter(q => q.d < near[0].d + 12), all = [...new Set(close.flatMap(q => q.m.group))].map(peakOf);
    return all.length === 1 ? pick(all[0]) : choose(all.sort((a, b) => rank(b) - rank(a)));
  }
  pick(picked ? null : onLand(x, y));
}
function choose(all) {
  const box = $('choose'); picked = null; showCard();
  box.querySelector('ul').replaceChildren(...all.slice(0, 12).map(p => row(peaks[p.id][0], `${metres(peaks[p.id][3])} · ${km(p.d)}`, () => { box.hidden = true; pick(p); })));
  box.hidden = false; document.body.classList.add('picked'); box.scrollTop = 0;
}
$('choose').querySelector('.bare').onclick = () => { $('choose').hidden = true; document.body.classList.remove('picked'); };
function row(name, side, act) { const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('span'); s.textContent = side; b.append(name, s); b.onclick = act; li.append(b); return li; }
function pick(p) { picked = p && p.id !== picked?.id ? p : null; if (picked) buzz(8); showCard(); dirty = true; }

let mapJob = 0, mapFor = null;
function showCard() {
  document.body.classList.toggle('picked', !!picked); $('card').hidden = !picked; findZones(); if (!picked) return;
  const q = peaks[picked.id], a = Math.round(picked.az * R2D) % 360, i = info[keyOf(q)] || {};
  $('card').scrollTop = 0; $('card').querySelector('h2').textContent = q[0]; $('also').textContent = q[6] ? 'Also ' + q[6] : '';
  $('high').textContent = metres(q[3]); $('far').textContent = km(picked.d);
  $('way').innerHTML = `<svg viewBox="0 0 24 24" style="transform:rotate(${a}deg)" aria-hidden="true"><path d="M12 3l6 17-6-4-6 4z"/></svg>${point(picked.az)} ${a}°`;
  $('star').setAttribute('aria-pressed', saved.has(keyOf(q)));
  const f = $('photo'), im = f.querySelector('img'); f.hidden = true; im.removeAttribute('src');
  if (i.p) { im.onload = () => { f.hidden = false; }; im.src = `data/photos/${i.p}.webp`; const l = document.createElement('a'); l.href = i.s; l.target = '_blank'; l.textContent = `${i.a}, ${i.c}`; f.querySelector('figcaption').replaceChildren(l); }
  $('text').replaceChildren(); if (i.t) { const l = document.createElement('a'); l.href = i.u; l.target = '_blank'; l.textContent = 'Wikipedia'; $('text').append(i.t + ' ', l); $('text').lang = i.l; }
  // the map: you, the peak and the ground between
  const c = $('map'), w = c.clientWidth || 340, h = c.clientHeight || 130, k = Math.min(dpr, 2), E = (q[2] - view.lon) * 111320 * Math.cos(view.lat * D2R), N = (q[1] - view.lat) * 111130;
  const span = Math.max(4000, Math.abs(E) * 1.5, Math.abs(N) * 1.7 * w / h); c.width = w * k; c.height = h * k;
  mapFor = { E, N, span, w, h, k }; worker.postMessage({ map: ++mapJob, lat: (q[1] + view.lat) / 2, lon: (q[2] + view.lon) / 2, span, w: Math.round(w * k), h: Math.round(h * k) });
}
function drawMap(m) {
  if (m.map !== mapJob || !mapFor) return;
  const c = $('map').getContext('2d'), { E, N, span, w, h, k } = mapFor, s = w / span; c.setTransform(1, 0, 0, 1, 0, 0);
  c.putImageData(new ImageData(new Uint8ClampedArray(m.px.buffer), m.w, m.h), 0, 0); c.scale(k, k);
  const a = [w / 2 - E / 2 * s, h / 2 + N / 2 * s], b = [w / 2 + E / 2 * s, h / 2 - N / 2 * s];
  c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.setLineDash([1, 6]); c.lineCap = 'round'; c.strokeStyle = INK; c.lineWidth = 3; c.stroke(); c.setLineDash([]);
  const dot = (p, fill, r) => { c.beginPath(); c.arc(...p, r, 0, 7); c.fillStyle = fill; c.fill(); c.strokeStyle = INK; c.lineWidth = 2.5; c.stroke(); }; dot(a, '#fff', 5.5); dot(b, GOLD, 6.5);
  const write = (t, p) => { c.font = '600 14px Barlow, system-ui, sans-serif'; const tw = c.measureText(t).width, x = Math.max(6, Math.min(w - tw - 6, p[0] + 11)), y = Math.max(16, Math.min(h - 8, p[1] + 5)); c.beginPath(); c.roundRect(x - 5, y - 14, tw + 10, 19, 9); c.fillStyle = 'rgba(14,27,38,.8)'; c.fill(); c.fillStyle = '#fff'; c.fillText(t, x, y); };
  write(view.peak ? view.peak[0] : 'You', a);
}
$('close').onclick = () => pick(null);
$('go').onclick = () => openView(peaks[picked.id], { lat: view.lat, lon: view.lon, name: view.peak?.[0] ?? 'You' });
$('star').onclick = () => {
  const k = keyOf(peaks[picked.id]), on = !saved.has(k); on ? saved.add(k) : saved.delete(k); store.set('saved', [...saved]); $('star').setAttribute('aria-pressed', on); buzz(12);
  for (const v of [view, camView]) if (v) v.list = null; dirty = true;
};

// ---------- a picture with the names on it ----------
let shot = null;
$('shoot').onclick = async () => {
  if (!view || (mode === 'camera' && !pose.ready)) return toast('One moment: the mountains are not drawn yet.');
  const c = document.createElement('canvas'); c.width = over.width; c.height = over.height; const g = c.getContext('2d');
  if (mode === 'camera') { const { vw, vh, s } = cover(), k = s * zoom / lens * dpr; g.drawImage(video, (c.width - vw * k) / 2, (c.height - vh * k) / 2, vw * k, vh * k); }
  else { await sharpLand(); const p = paint.have; g.imageSmoothingQuality = 'high'; if (p) { const k = look.ppr / p.ppr * dpr; g.drawImage(land, c.width / 2 - p.cw * k / 2 + wrap(p.az - look.az) * look.ppr * dpr, c.height / 2 - p.ch * k / 2 + (look.el - p.el) * look.ppr * dpr, p.cw * k, p.ch * k); } }
  // the controls are not in the picture, so names may stand where they were
  const was = [zones, picked, new Map([...states].map(([k, v]) => [k, { ...v }]))]; zones = []; picked = null; g.setTransform(dpr, 0, 0, dpr, 0, 0); setProjection(); states.clear();
  const lb = labels, mk = marks, bn = born; born = 0; drawLines(g); if (sun) drawSun(g); drawNames(g, performance.now(), true); labels = lb; marks = mk; born = bn; zones = was[0]; picked = was[1]; states.clear(); for (const [k, v] of was[2]) states.set(k, v); dirty = true; buzz(15);
  shot = c.toDataURL('image/jpeg', .9); $('shot').querySelector('img').src = shot; $('shot').hidden = false; document.body.classList.add('picked');
};
const shotName = () => `Mountains ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.jpg`, closeShot = () => { $('shot').hidden = true; document.body.classList.toggle('picked', !!picked); };
$('unshot').onclick = closeShot;
$('save').onclick = () => {
  if (NATIVE) { closeShot(); return toast(NATIVE.save(shotName(), shot.slice(23)) ? 'Saved to your photos.' : 'It could not be saved. Check that the phone has free space.'); }
  const a = document.createElement('a'); a.href = shot; a.download = shotName(); a.click(); closeShot(); toast('Saved to your downloads.');
};
$('share').onclick = async () => {
  if (NATIVE) { if (!NATIVE.share(shotName(), shot.slice(23))) toast('It could not be shared. Check that the phone has free space.'); return; }
  try { const file = new File([await (await fetch(shot)).blob()], shotName(), { type: 'image/jpeg' }); if (!navigator.canShare?.({ files: [file] })) throw 0; await navigator.share({ files: [file] }); } catch (e) { if (e?.name !== 'AbortError') toast('This browser cannot share pictures. Use Save.'); }
};
if (NATIVE && !NATIVE.save) $('shoot').style.visibility = 'hidden';      // needs the newer app

// ---------- search ----------
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
let words;
function openSearch() { peaksReady.then(() => { $('search').showModal(); $('q').value = ''; list(); }, () => { }); }
function list() {
  const q = plain($('q').value.trim()), parts = q.split(/\s+/);
  words ??= peaks.map(p => plain(p[0] + ' ' + (p[6] || '')));
  const asturias = p => p[2] > -7.25 && p[2] < -4.45 && p[1] > 42.85 && p[1] < 43.7, covered = p => p[2] > -8.2 && p[2] < -3.4 && p[1] > 42.2 && p[1] < 43.8, F = here && frame(here.lat, here.lon);
  const found = []; peaks.forEach((p, i) => { if (covered(p) && (q ? parts.every(w => words[i].includes(w)) : asturias(p))) found.push([p, (q && words[i].startsWith(q) ? 100 : 0) + (asturias(p) ? 5 : 0) + p[5] * 4 + Math.log2(1 + p[4]) + p[3] / 700]); });
  found.sort((a, b) => b[1] - a[1]);
  const line = p => row(p[0], metres(p[3]) + (F ? ` · ${km(F.to(p[1], p[2])[1])}` : ''), () => { $('search').close(); openView(p); }), title = t => { const li = document.createElement('li'); li.className = 'head'; li.textContent = t; return li; };
  const mine = q ? [] : peaks.filter(p => saved.has(keyOf(p))), rest = found.slice(0, 40).map(([p]) => p).filter(p => !mine.includes(p));
  $('hits').replaceChildren(...(mine.length ? [title('Your favourites'), ...mine.map(line)] : []), ...(q ? [] : [title('Best-known peaks')]), ...rest.map(line)); $('hits').scrollTop = 0;
  if (!rest.length && !mine.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = `No peak called “${$('q').value.trim()}” in Asturias or nearby. Try part of the name.`; $('hits').replaceChildren(li); }
}
$('q').oninput = list; $('find').onclick = $('browse').onclick = openSearch; $('search').querySelector('form').onsubmit = e => { if (document.activeElement === $('q') && $('q').value) { e.preventDefault(); $('q').blur(); } };
$('camera').onclick = openCamera; $('back').onclick = goBack;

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
    b.textContent = 'Saved. Works without signal';
  } catch { b.textContent = 'Not finished. Tap to go on'; b.disabled = false; }
};
window.mfBack = () => { if ($('search').open) $('search').close(); else if (mode === 'home' || (NATIVE && mode === 'camera' && !picked && !flight && $('shot').hidden && $('choose').hidden)) return false; else goBack(); return true; };
if (NATIVE) $('offline').hidden = true;      // everything is already on the phone
else if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (mode === 'camera') { stream?.getTracks().forEach(t => t.stop()); stream = null; } return; }
  if (mode !== 'camera') return;
  lock.miss = 8; if (noted()) again(); else startVideo();       // perhaps you just allowed it in the settings
});
setInterval(() => { showStatus(); findZones(); if (mode === 'camera' && lock.state !== 'locked' && lock.since) dirty = true; }, 250);

peaksReady.then(() => NATIVE?.ready?.(), () => { });     // tells the Android app that this version starts
if (NATIVE) document.body.classList.add('native');
if (NATIVE && store.get('seen')) openCamera();           // after the first time the app opens on the camera

// for the tests
window.mf = { lock, get painted() { return !!paint.have?.fine && paint.have.view === paint.id; }, scaleBy, names, get marks() { return marks; }, get sun() { return sun; }, get zoom() { return zoom; }, get lens() { return lens; }, follow, now, get inStep() { return inStep; }, get view() { return view; }, get look() { return look; }, get labels() { return labels; }, get peaks() { return peaks; }, get fov() { return fov; }, set fov(v) { fov = v; dirty = true; }, pose, openView, tap, redraw() { dirty = true; }, project: (a, e) => { setProjection(); return proj(a, e); }, fromAngles };
