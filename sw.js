/* BIOMOTOR Sport and Fitness — offline support for the installed app */
const VERSION = 'biomotor-v324-2027-01-01';
const SHELL = ['./', './index.html', './download.html', './css/styles.css', './js/cloud-tables.js', './js/app.js', './js/bmcam.js', './js/expx-autism.js', './js/expx-autism-lib.js', './js/autism-tools.js', './js/pencil-screen.js', './js/guide-tests.js', './js/fms-guide.js', './js/guide/test.html', './js/guide/moves.js', './js/guide/tests.js', './js/pencil/screen.html', './js/pencil/setup.jpg', './js/pencil/three-r128.min.js', './js/pencil/jspdf.umd.min.js', './js/rehab-data.js', './js/rehab-viz.js', './js/rehab.js', './js/greeting.js', './js/page-access.js', './js/coach-locks.js', './js/live-bg.js', './js/live-training.js', './js/attendance.js', './js/bell-tones.js', './js/attendance-photo.js', './js/bells.js', './js/attendance-approve.js', './assets/vendor/selfie_segmentation.tflite', './js/portal-charts.js', './js/expx-rtt.js', './js/expx-rtt-vis.js', './js/expx-rtt-inj.js', './js/coaching-data.js', './js/coaching.js', './js/coaching-sci.js', './js/coaching-venue.js', './js/live-biomech.js', './js/sprint-lab.js', './js/gpu-guard.js', './js/tv-cast.js', './js/tv-mode.js', './js/tv-remote.js', './js/vendor/qrcode.js', './js/vendor/jsqr.js', './tv.html', './js/ppd.js', './js/rpe.js', './js/test-protocols-data.js', './js/test-protocols-viz.js', './js/skill-tests-data.js', './js/skill-tests-viz.js', './js/skill-tests.js', './js/test-protocols.js', './sk/config.sk', './manifest.webmanifest',
  './assets/bm-logo.png', './assets/bm-mark.png', './assets/bm-fav.png', './assets/icons/icon-192.png', './assets/icons/icon-512.png', './assets/vendor/pdf-lib.min.js', './vbt/index.html', './motion-lab/', './motion-lab/engine.js','./motion-lab/three.min.js','./motion-lab/bones.js','./motion-lab/mp4-muxer.min.js','./games/','./games/logo.png','./games/count.html','./games/speech.html','./games/track-worker.js','./games/native-voice.js','./games/voice.js','./games/myvoice.js','./games/read.html','./games/read.js','./games/langs.js','./games/join.js'];
const CDN = /^(https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com|storage\.googleapis\.com\/mediapipe-models))/;
const BIG = /\/assets\/mediapipe\//;   // body-tracking model files: cache first, they never change
const MODELS = 'biomotor-models';      // v282: kept across releases, so a new version does not download the models again
// v282: if one of these fails to download, the update waits (the working version stays) instead of breaking offline start
const CORE = ['./', './index.html', './css/styles.css', './js/cloud-tables.js', './js/app.js'];

// a response that came through a redirect (Firebase "cleanUrls": /index.html -> /) must not be handed to the page as it is:
// Safari refuses it ("Response served by service worker has redirections") – copy it into a fresh response first
const clean = r => (r && r.redirected) ? r.blob().then(b => new Response(b, { status: r.status, statusText: r.statusText, headers: r.headers })) : Promise.resolve(r);
self.addEventListener('install', e => {
  // fresh copies of this version's files (bypass the browser HTTP cache)
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(SHELL.map(u => { const core = CORE.includes(u), p = fetch(new Request(u, { cache: 'reload' })).then(r => r.ok ? clean(r).then(x => c.put(u, x)) : core ? Promise.reject(new Error('missing ' + u)) : null); return core ? p : p.catch(() => null); }))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== MODELS).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (/supabase\.(co|in)$/.test(url.hostname)) return;              // never cache login / data calls
  if (url.origin === location.origin && BIG.test(url.pathname)) {
    e.respondWith(caches.match(req).then(m => m || fetch(req).then(r => { if (r.ok) { const c = r.clone(); caches.open(MODELS).then(x => x.put(req, c)); } return r; })));
    return;
  }
  if (url.origin === location.origin) {
    if (/\/sw\.js$/.test(url.pathname) || req.cache === 'no-store') return;   // update checks always go to the network
    if (req.mode === 'navigate') {
      // pages: network first (always the newest page), the cached copy when offline
      e.respondWith(fetch(req).then(r => { if (r.ok) { const c = r.clone(); clean(c).then(x => caches.open(VERSION).then(k => k.put(req, x))); } return r; })
        .catch(() => caches.open(VERSION).then(async k => clean((await k.match(req)) || (await k.match('./index.html')) || (await k.match('./'))).then(x => x || Response.error()))));
      return;
    }
    // code and the VBT tracker: open at once from this version's cache, refresh the cache in the background
    // (every release changes VERSION, so a new version installs fresh copies of all files and the app reloads itself)
    e.respondWith(caches.open(VERSION).then(async c => {
      const hit = await c.match(req);
      const net = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) { const x = r.clone(); clean(x).then(y => c.put(req, y)); } return r; }).catch(() => null);
      if (hit) { e.waitUntil(net); return clean(hit); }
      const r = await net;
      return r ? clean(r) : Response.error();
    }));
    return;
  }
  if (CDN.test(req.url)) {
    // libraries and fonts: cache first
    e.respondWith(caches.match(req).then(m => m || fetch(req).then(r => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); } return r; })));   // v282: an error page is not kept
  }
});

/* v306: the bells when BIOMOTOR is closed (js/bells.js, supabase/functions/bell). The message has no names in it. */
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) {}
  e.waitUntil((async () => {
    const W = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }), open = W.find(c => c.visibilityState === 'visible');
    // BIOMOTOR is open in front: it rings with the bell's own sound, and the message then comes without a second sound
    const rang = open ? await new Promise(ok => { const c = new MessageChannel(); c.port1.onmessage = m => ok(!!(m.data && m.data.rang)); setTimeout(() => ok(false), 700); open.postMessage({ bmBell: d }, [c.port2]); }) : false;
    // always show it: iPhone and Safari take the permission away from a page that receives a message and shows nothing
    await self.registration.showNotification(String(d.t || 'BIOMOTOR'), { body: String(d.b || ''), tag: 'bm-' + (d.k || 'bell'), renotify: true, silent: rang || null, requireInteraction: d.k === 'backup' || d.k === 'ask',
      icon: './assets/icons/icon-192.png', badge: './assets/icons/bell-96.png', data: { go: d.go || '' } });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close(); const go = (e.notification.data && e.notification.data.go) || '';
  e.waitUntil((async () => { const W = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }), c = W.find(x => /^\/(index(\.html)?)?$/.test(new URL(x.url).pathname));
    if (c) { try { await c.focus(); } catch (x) {} if (go) c.postMessage({ bmOpen: go }); } else await self.clients.openWindow('./' + (go ? '?bell=' + go : '')); })());
});
