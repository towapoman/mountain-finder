// Offline: terrain never changes under the same name, so keep it. Everything else: network first.
const SHELL = 'shell-1', TERRAIN = 'terrain-1';
const FILES = ['./', 'style.css', 'icon.svg', 'app.webmanifest', 'js/app.js', 'js/geo.js', 'js/pose.js', 'js/align.js', 'js/follow.js', 'js/locker.js', 'js/worker.js', 'js/view.js', 'js/terrain.js', 'data/peaks.json', 'data/terrain/index.json'];
addEventListener('install', e => { skipWaiting(); e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES))); });
addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== SHELL && k !== TERRAIN && /^(shell|terrain)-/.test(k)) await caches.delete(k); await clients.claim(); })()));
addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const tile = u.pathname.endsWith('.bin');
  e.respondWith((async () => {
    const c = await caches.open(tile ? TERRAIN : SHELL);
    if (tile) { const hit = await c.match(e.request); if (hit) return hit; }
    try { const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()).catch(() => { }); return r; }
    catch (x) { const hit = await c.match(e.request, { ignoreSearch: true }); if (hit) return hit; throw x; }
  })());
});
