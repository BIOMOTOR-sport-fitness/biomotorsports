/* BIOMOTOR – Live Session effects (v279): background blur, ready-made and own backgrounds, low-light and colour styles
   Load this file BEFORE js/live-training.js (that file uses window.BMBG).

   HOW IT WORKS
   - Everything runs on this device. No picture leaves the phone except the finished video of the call.
   - The camera picture goes into a hidden <video>. Google MediaPipe (the same library as body tracking, btLib() in js/app.js) marks the
     person in it; the model is assets/vendor/selfie_segmentation.tflite (MediaPipe Selfie Segmentation, Apache 2.0, with input metadata added).
   - WebGL puts the person on the chosen background. The result is a canvas track that is sent in place of the camera track.
   - The ready-made backgrounds are drawn by code below (no pictures to download, no licences) in the shape of the video.
   - Own pictures stay on this device (IndexedDB "bm-live-bg").
   BMBG.start(cameraTrack) → the finished track. Called again with a new camera track it only changes the source, so the finished track
   (and the call) goes on and the real room is never shown in between. */
(function () {
'use strict';
const KEY = 'bm_live_bg', SEG = 256;
const O = Object.assign({ bg: 'none', low: false, style: '' }, (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } })());
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ bg: O.bg, low: O.low, style: O.style })); } catch (e) {} };
const active = () => O.bg !== 'none' || O.low || !!O.style;

/* ---------- ready-made backgrounds ---------- */
const rnd = seed => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
const lin = (g, x0, y0, x1, y1, ...st) => { const l = g.createLinearGradient(x0, y0, x1, y1); st.forEach((c, i) => l.addColorStop(st.length > 1 ? i / (st.length - 1) : 0, c)); return l; };
const glow = (g, x, y, r, c, c2) => { const l = g.createRadialGradient(x, y, 0, x, y, r); l.addColorStop(0, c); l.addColorStop(1, c2 || 'rgba(0,0,0,0)'); g.fillStyle = l; g.fillRect(x - r, y - r, 2 * r, 2 * r); };
const box = (g, c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
// draw small and enlarge: a soft, out-of-focus look (Safari has no canvas blur filter)
function soft(g, w, h, k, fn) { const c = document.createElement('canvas'); c.width = Math.max(8, Math.round(w / k)); c.height = Math.max(8, Math.round(h / k)); const q = c.getContext('2d'); q.scale(c.width / w, c.height / h); fn(q); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, w, h); }
function leaf(g, x, y, len, ang, wd, c) { g.save(); g.translate(x, y); g.rotate(ang); g.fillStyle = c; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * .5, -wd, len, 0); g.quadraticCurveTo(len * .5, wd, 0, 0); g.fill(); g.restore(); }
function plant(g, x, y, s, seed) {
  const r = rnd(seed), G = ['#2f6b3a', '#3f8a4b', '#58a55f', '#27573a'];
  for (let i = 0; i < 16; i++) leaf(g, x + (r() - .5) * s * .15, y - s * .3, s * (.5 + r() * .4), -Math.PI / 2 + (i / 15 - .5) * 2.5, s * .09, G[i % 4]);
  g.fillStyle = lin(g, x - s * .2, 0, x + s * .2, 0, '#f2efe9', '#c9c3b8'); g.beginPath(); g.moveTo(x - s * .2, y - s * .34); g.lineTo(x + s * .2, y - s * .34); g.lineTo(x + s * .15, y); g.lineTo(x - s * .15, y); g.fill();
}
function floor(g, w, h, y, a, b) { box(g, lin(g, 0, y, 0, h, a, b), 0, y, w, h - y); box(g, 'rgba(0,0,0,.18)', 0, y, w, h * .006); }
function boards(g, w, h, a, b, line) {
  box(g, lin(g, 0, 0, w, h, a, b), 0, 0, w, h); const n = Math.max(5, Math.round(w / h * 11)), r = rnd(7), pw = w / n;
  for (let i = 0; i < n; i++) { box(g, `rgba(${r() > .5 ? '255,240,215' : '70,40,15'},${(.03 + r() * .08).toFixed(3)})`, i * pw, 0, pw, h); box(g, line, i * pw, 0, Math.max(1, w * .0016), h);
    g.strokeStyle = 'rgba(80,45,15,.10)'; g.lineWidth = Math.max(1, h * .0015); for (let k = 0; k < 6; k++) { const x = (i + .1 + r() * .8) * pw; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + pw * .12, h * .3, x - pw * .12, h * .6, x + pw * .05, h); g.stroke(); } }
}
function dumbbell(g, x, y, s, c) { box(g, '#8d95a3', x, y - s * .06, s, s * .12); [[0, .26], [.12, .34], [.76, .34], [.88, .26]].forEach(([p, q]) => box(g, c, x + s * p, y - s * q, s * .12, s * q * 2)); }
const LOGO = {};
const logo = u => LOGO[u] || (LOGO[u] = new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = u; }));
const putLogo = (g, w, h, i, y, share) => { if (!i) return; const lw = Math.min(w * share, h * .75), lh = lw * i.height / i.width; g.drawImage(i, (w - lw) / 2, h * y, lw, lh); };
const SCENES = {
  bmdark: ['BIOMOTOR dark', 'BIOMOTOR', (g, w, h, L) => { box(g, lin(g, 0, 0, w, h, '#0a0e18', '#151c2e', '#080b13'), 0, 0, w, h); glow(g, w * .5, h * .5, Math.max(w, h) * .55, 'rgba(60,90,190,.35)', 'rgba(60,90,190,0)');
    g.save(); g.lineCap = 'round'; for (let i = 0; i < 9; i++) { g.strokeStyle = i % 3 ? `rgba(110,130,255,${.05 + i * .012})` : 'rgba(242,106,27,.28)'; g.lineWidth = h * .004; g.beginPath(); g.moveTo(-w * .1, h * (.95 - i * .035)); g.bezierCurveTo(w * .3, h * (1.0 - i * .06), w * .65, h * (.75 - i * .05), w * 1.1, h * (.35 - i * .02)); g.stroke(); } g.restore(); putLogo(g, w, h, L, .05, .5); }],
  bmlight: ['BIOMOTOR light', 'BIOMOTOR', (g, w, h, L) => { box(g, lin(g, 0, 0, 0, h, '#ffffff', '#e6eaf2'), 0, 0, w, h); g.fillStyle = '#f26a1b'; g.beginPath(); g.moveTo(0, h); g.lineTo(0, h * .72); g.lineTo(w * .55, h); g.fill(); g.fillStyle = '#2a2f86'; g.beginPath(); g.moveTo(w, h); g.lineTo(w, h * .6); g.lineTo(w * .35, h); g.fill(); g.fillStyle = 'rgba(42,47,134,.12)'; g.beginPath(); g.moveTo(w, h * .6); g.lineTo(w, h * .5); g.lineTo(w * .2, h); g.lineTo(w * .35, h); g.fill(); box(g, '#101521', 0, 0, w, h * .17); putLogo(g, w, h, L, .035, .42); }],
  bmorange: ['BIOMOTOR energy', 'BIOMOTOR', (g, w, h, L) => { box(g, lin(g, 0, 0, w, h, '#ff8a3c', '#f26a1b', '#a83a06'), 0, 0, w, h); for (let i = 0; i < 7; i++) { g.fillStyle = `rgba(255,255,255,${i % 2 ? .05 : .09})`; g.beginPath(); const x = w * (i * .22 - .3); g.moveTo(x, h); g.lineTo(x + w * .1, h); g.lineTo(x + w * .1 + h * .5, 0); g.lineTo(x + h * .5, 0); g.fill(); } box(g, 'rgba(10,14,24,.9)', 0, 0, w, h * .17); putLogo(g, w, h, L, .035, .42); }],
  studio: ['Grey studio', 'Professional', (g, w, h) => { box(g, '#aeb3ba', 0, 0, w, h); glow(g, w * .5, h * .42, Math.max(w, h) * .7, 'rgba(255,255,255,.85)', 'rgba(255,255,255,0)'); floor(g, w, h, h * .86, '#c3c7cd', '#8f959d'); }],
  wood: ['Wood wall', 'Professional', (g, w, h) => { boards(g, w, h, '#dcb98a', '#c79d6a', 'rgba(90,55,20,.28)'); glow(g, w * .5, h * .25, Math.max(w, h) * .6, 'rgba(255,240,210,.4)', 'rgba(255,240,210,0)'); }],
  shelf: ['Book shelf', 'Professional', (g, w, h) => soft(g, w, h, 2.6, q => { box(q, '#e9e2d6', 0, 0, w, h); const r = rnd(21), C = ['#8c3b2e', '#2f4a6d', '#d8a13a', '#40634a', '#ece6da', '#6b5876', '#b8623a', '#2b2f38'], R = 5, sh = h / R;
    for (let i = 0; i < R; i++) { const y = (i + 1) * sh; box(q, lin(q, 0, y - sh, 0, y, '#c9bda8', '#ded3c0'), 0, y - sh, w, sh); let x = w * .01 + r() * w * .05; while (x < w) { if (r() < .12) { const s = sh * .6; if (r() < .5) plant(q, x + s * .4, y - sh * .06, s, 5 + i); else { q.fillStyle = '#b88a5a'; q.beginPath(); q.ellipse(x + s * .3, y - sh * .3, s * .22, s * .36, 0, 0, 7); q.fill(); } x += s * .9; continue; } const bw = h * (.012 + r() * .02), bh = sh * (.5 + r() * .28); box(q, C[r() * C.length | 0], x, y - bh - sh * .06, bw, bh); box(q, 'rgba(255,255,255,.22)', x, y - bh * .8 - sh * .06, bw, sh * .03); x += bw + h * .002; } box(q, '#f7f3ec', 0, y - sh * .07, w, sh * .07); box(q, 'rgba(0,0,0,.15)', 0, y, w, sh * .025); } })],
  office: ['City office', 'Professional', (g, w, h) => { soft(g, w, h, 3, q => { box(q, lin(q, 0, 0, 0, h, '#9fc6ea', '#e6f0f7'), 0, 0, w, h); const r = rnd(33); for (let k = 0; k < 2; k++) for (let x = 0; x < w;) { const bw = h * (.07 + r() * .09), bh = h * (.2 + r() * (k ? .28 : .42)); box(q, k ? '#7d93ab' : '#b3c4d5', x, h * .8 - bh, bw, bh); for (let y = h * .8 - bh + h * .02; y < h * .78; y += h * .026) box(q, 'rgba(255,255,255,.28)', x + bw * .12, y, bw * .76, h * .01); x += bw * 1.08; } });
    floor(g, w, h, h * .8, '#d9d4cb', '#aaa398'); const n = Math.max(2, Math.round(w / h * 2.4)); for (let i = 0; i <= n; i++) box(g, '#3a424d', w * i / n - h * .006, 0, h * .012, h * .8); box(g, '#3a424d', 0, h * .1, w, h * .012); plant(g, w * .1, h * .95, h * .34, 3); plant(g, w * .9, h * .95, h * .34, 9); }],
  green: ['Green room', 'Professional', (g, w, h) => { box(g, lin(g, 0, 0, w, h, '#b9c9ae', '#8fa886'), 0, 0, w, h); glow(g, w * .2, h * .1, Math.max(w, h) * .6, 'rgba(255,250,225,.55)', 'rgba(255,250,225,0)'); floor(g, w, h, h * .86, '#caa77d', '#a88258'); plant(g, w * .1, h * .93, h * .46, 12); plant(g, w * .91, h * .93, h * .4, 17); }],
  gym: ['Gym', 'Sport', (g, w, h) => soft(g, w, h, 2.2, q => { box(q, lin(q, 0, 0, 0, h, '#23272f', '#3a404b'), 0, 0, w, h); const n = Math.max(3, Math.round(w / h * 4)); for (let i = 0; i < n; i++) { const x = w * (i + .5) / n; box(q, '#fff3d8', x - h * .06, h * .07, h * .12, h * .014); glow(q, x, h * .08, h * .3, 'rgba(255,225,170,.35)', 'rgba(255,225,170,0)'); }
    box(q, '#f26a1b', 0, h * .3, w, h * .018); floor(q, w, h, h * .8, '#2b2e35', '#14161a'); for (let k = 0; k < 2; k++) { const y = h * (.56 + k * .15); box(q, '#59606d', 0, y + h * .035, w, h * .014); for (let x = h * .02; x < w; x += h * .16) dumbbell(q, x, y, h * .12, k ? '#0e1013' : '#1c2027'); } for (let x = 0; x < w; x += h * .7) box(q, '#454c58', x, h * .5, h * .018, h * .33); })],
  track: ['Running track', 'Sport', (g, w, h) => { soft(g, w, h, 3, q => { box(q, lin(q, 0, 0, 0, h * .5, '#5aa5e0', '#d7ecf8'), 0, 0, w, h * .5); const r = rnd(5); for (let i = 0; i < 40; i++) { q.fillStyle = r() > .5 ? '#3c7a45' : '#2f6539'; q.beginPath(); q.arc(w * r(), h * (.44 + r() * .04), h * (.03 + r() * .05), 0, 7); q.fill(); } box(q, lin(q, 0, h * .46, 0, h * .58, '#5fae55', '#4a9446'), 0, h * .46, w, h * .13); });
    box(g, lin(g, 0, h * .58, 0, h, '#c4553a', '#a63c26'), 0, h * .58, w, h * .42); g.strokeStyle = 'rgba(255,255,255,.85)'; for (let i = -7; i <= 7; i++) { g.lineWidth = h * .005; g.beginPath(); g.moveTo(w / 2 + i * h * .06, h * .58); g.lineTo(w / 2 + i * h * .34, h); g.stroke(); } }],
  stadium: ['Stadium night', 'Sport', (g, w, h) => soft(g, w, h, 2, q => { box(q, lin(q, 0, 0, 0, h, '#050a1c', '#13234d', '#0b1430'), 0, 0, w, h); const r = rnd(77); box(q, '#141d3a', 0, h * .34, w, h * .28); for (let i = 0; i < 1600; i++) box(q, ['#ffd9a8', '#8fb0ff', '#ff9a5c', '#ffffff', '#5a6cb0'][r() * 5 | 0] + (r() > .6 ? 'cc' : '55'), w * r(), h * (.35 + r() * .26), h * .005, h * .005); box(q, '#f26a1b', 0, h * .62, w, h * .025); box(q, lin(q, 0, h * .645, 0, h, '#2f9a4c', '#1b6a33'), 0, h * .645, w, h * .36); for (let i = 0; i < 8; i += 2) box(q, 'rgba(255,255,255,.05)', 0, h * (.645 + i * .045), w, h * .045);
    [.12, .5, .88].forEach(x => { for (let i = 0; i < 6; i++) { q.fillStyle = '#fff'; q.beginPath(); q.arc(w * x + (i % 3 - 1) * h * .035, h * (.12 + (i / 3 | 0) * .035), h * .012, 0, 7); q.fill(); } glow(q, w * x, h * .13, h * .42, 'rgba(210,225,255,.6)', 'rgba(210,225,255,0)'); }); })],
  court: ['Indoor court', 'Sport', (g, w, h) => { soft(g, w, h, 2.4, q => { box(q, lin(q, 0, 0, 0, h * .68, '#dfe6ee', '#b9c6d4'), 0, 0, w, h * .68); for (let i = 0; i < 4; i++) box(q, i % 2 ? '#2a4f8f' : '#345fa8', 0, h * (.44 + i * .06), w, h * .06); const n = Math.max(3, Math.round(w / h * 3)); for (let i = 0; i < n; i++) { box(q, '#fff', w * (i + .2) / n, h * .06, w * .6 / n, h * .2); box(q, '#8796a8', w * (i + .5) / n, h * .06, h * .008, h * .2); } });
    box(g, lin(g, 0, h * .68, 0, h, '#e0a765', '#c27f3e'), 0, h * .68, w, h * .32); g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = h * .007; g.beginPath(); g.ellipse(w / 2, h * .86, h * .42, h * .09, 0, 0, 7); g.stroke(); g.beginPath(); g.moveTo(0, h * .86); g.lineTo(w, h * .86); g.stroke(); }],
  beach: ['Beach', 'Nature', (g, w, h) => soft(g, w, h, 1.8, q => { box(q, lin(q, 0, 0, 0, h * .5, '#3d9be0', '#c9ebfa'), 0, 0, w, h * .52); glow(q, w * .78, h * .14, h * .35, 'rgba(255,250,215,.95)', 'rgba(255,250,215,0)'); box(q, lin(q, 0, h * .5, 0, h * .76, '#1580a8', '#4cc6cf', '#a8ece2'), 0, h * .5, w, h * .28); const r = rnd(8); for (let i = 0; i < 70; i++) box(q, 'rgba(255,255,255,.3)', w * r(), h * (.52 + r() * .2), h * .05 * r(), h * .003); q.fillStyle = lin(q, 0, h * .74, 0, h, '#f7e6bf', '#e0bd84'); q.beginPath(); q.moveTo(0, h * .78); q.bezierCurveTo(w * .3, h * .73, w * .6, h * .81, w, h * .75); q.lineTo(w, h); q.lineTo(0, h); q.fill();
    [[0, .3, 1], [w, .24, -1]].forEach(([x, y, d]) => { for (let i = 0; i < 9; i++) leaf(q, x, h * (y - .16), h * .36, (d > 0 ? 0 : Math.PI) + d * (-.75 + i * .24), h * .022, i % 2 ? '#2f7d45' : '#256338'); }); })],
  mount: ['Mountains', 'Nature', (g, w, h) => soft(g, w, h, 1.6, q => { box(q, lin(q, 0, 0, 0, h * .7, '#6bb0e8', '#f3e9da'), 0, 0, w, h); [['#a9bfd6', .34, .16, 2], ['#7f9dbb', .46, .15, 5], ['#4f7a6d', .6, .11, 11], ['#2f5f45', .74, .08, 19]].forEach(([c, y, a, s]) => { const r = rnd(s * 101); q.fillStyle = c; q.beginPath(); q.moveTo(0, h); q.lineTo(0, h * y); const st = h * .11; for (let x = 0, k = 0; x <= w + st; x += st, k++) q.lineTo(x, h * (y + (k % 2 ? 1 : -1) * a * (.25 + r() * .6))); q.lineTo(w + st, h); q.fill(); }); box(q, lin(q, 0, h * .84, 0, h, '#5f9a4c', '#3f7336'), 0, h * .86, w, h * .14); })],
  sunset: ['Sunset', 'Nature', (g, w, h) => soft(g, w, h, 1.8, q => { box(q, lin(q, 0, 0, 0, h * .62, '#3b2a63', '#c2517a', '#ff9b54', '#ffd98a'), 0, 0, w, h * .63); glow(q, w * .5, h * .56, h * .5, 'rgba(255,240,190,.95)', 'rgba(255,240,190,0)'); box(q, lin(q, 0, h * .62, 0, h, '#d9735a', '#4a2f5e'), 0, h * .62, w, h * .38); const r = rnd(14); for (let i = 0; i < 90; i++) { const y = .63 + r() * .34; box(q, 'rgba(255,225,160,.4)', w * .5 + (r() - .5) * h * (.15 + (y - .62) * 1.4), h * y, h * .06 * r(), h * .004); } })],
  forest: ['Forest', 'Nature', (g, w, h) => soft(g, w, h, 2.4, q => { box(q, lin(q, 0, 0, 0, h, '#e3f0c0', '#8fbf72', '#3f6b3a'), 0, 0, w, h); const r = rnd(41); for (let k = 0; k < 3; k++) { for (let i = 0; i < 9 + w / h * 6; i++) { const tw = h * (.012 + k * .013) * (.7 + r()); box(q, ['#9bb78a', '#5f7d52', '#3b4a30'][k], w * r(), 0, tw, h * (.72 + k * .08)); } for (let i = 0; i < 60; i++) { q.fillStyle = ['rgba(190,220,140,.45)', 'rgba(110,165,85,.45)', 'rgba(60,115,55,.5)'][k]; q.beginPath(); q.arc(w * r(), h * r() * .34, h * (.03 + r() * .07), 0, 7); q.fill(); } } box(q, lin(q, 0, h * .78, 0, h, '#5e8a44', '#35552b'), 0, h * .84, w, h * .16); glow(q, w * .6, h * .1, h * .8, 'rgba(255,250,200,.55)', 'rgba(255,250,200,0)'); })]
};
async function sceneCanvas(k, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; const s = SCENES[k]; if (!s) return null; const L = /^bm/.test(k) ? await logo('assets/bm-logo.png') : null; s[2](c.getContext('2d'), w, h, L); return c; }

/* ---------- own pictures (this device only) ---------- */
const idb = (mode, fn) => new Promise((ok, no) => { const q = indexedDB.open('bm-live-bg', 1); q.onupgradeneeded = () => q.result.createObjectStore('p'); q.onerror = () => no(q.error); q.onsuccess = () => { const t = q.result.transaction('p', mode), r = fn(t.objectStore('p')); t.oncomplete = () => { q.result.close(); ok(r && r.result); }; t.onerror = () => { q.result.close(); no(t.error); }; }; });
const ownKeys = () => idb('readonly', s => s.getAllKeys()).then(a => (a || []).map(String).sort().reverse()).catch(() => []);
const ownImg = k => idb('readonly', s => s.get(k)).then(d => new Promise(ok => { if (!d) return ok(null); const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = d; })).catch(() => null);
async function addOwn(file) {
  if (!file || !/^image\//.test(file.type || 'image/')) throw new Error('Choose a picture');
  const u = URL.createObjectURL(file);
  try {
    const i = await new Promise((ok, no) => { const x = new Image(); x.onload = () => ok(x); x.onerror = () => no(new Error('This picture cannot be opened')); x.src = u; });
    const f = Math.min(1, 1280 / Math.max(i.width, i.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(i.width * f)); c.height = Math.max(1, Math.round(i.height * f)); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
    const k = 'u' + Date.now().toString(36), d = c.toDataURL('image/jpeg', .85), old = (await ownKeys()).slice(7);
    await idb('readwrite', s => { old.forEach(x => s.delete(x)); return s.put(d, k); }); return k;
  } finally { URL.revokeObjectURL(u); }
}

/* ---------- person finder ---------- */
let segP = null;
function segmenter() {
  return segP || (segP = (async () => {
    if (typeof btLib !== 'function') throw new Error('MediaPipe is not loaded');
    const { mod, fs } = await btLib(), url = new URL('assets/vendor/selfie_segmentation.tflite', location.href).href; let err;
    for (const delegate of ['CPU', 'GPU']) try { return await mod.ImageSegmenter.createFromOptions(fs, { baseOptions: { modelAssetPath: url, delegate }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false }); } catch (e) { err = e; }
    throw err;
  })().catch(e => { segP = null; throw e; }));
}

/* ---------- WebGL ---------- */
const VS = 'attribute vec2 p;varying vec2 u;void main(){u=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
const FS_DOWN = 'precision mediump float;varying vec2 u;uniform sampler2D v,m;void main(){float a=1.-smoothstep(.2,.7,texture2D(m,u).r);a=max(a,.004);gl_FragColor=vec4(texture2D(v,u).rgb*a,a);}';   // only the room, not the person: no halo around the head
const FS_BLUR = 'precision mediump float;varying vec2 u;uniform sampler2D v;uniform vec2 d;void main(){vec4 c=texture2D(v,u)*.1964;c+=(texture2D(v,u+d*1.41)+texture2D(v,u-d*1.41))*.2969;c+=(texture2D(v,u+d*3.29)+texture2D(v,u-d*3.29))*.0945;c+=(texture2D(v,u+d*5.18)+texture2D(v,u-d*5.18))*.0104;gl_FragColor=c;}';
const FS_OUT = `precision mediump float;varying vec2 u;uniform sampler2D v,m,b;uniform vec2 px,cs;uniform float mode,gam,st;
vec3 look(vec3 c){c=pow(c,vec3(gam));if(st>3.5)c=1.-(1.-c)*(1.-c*.35);else if(st>2.5)c=clamp((c-.5)*1.22+.5,0.,1.);else if(st>1.5)c*=vec3(.94,1.,1.1);else if(st>.5)c*=vec3(1.09,1.02,.88);return clamp(c,0.,1.);}
void main(){vec3 c=texture2D(v,u).rgb;if(mode<.5){gl_FragColor=vec4(look(c),1.);return;}
float a=0.,w=0.;for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){vec2 q=u+vec2(float(i),float(j))*px;vec3 e=texture2D(v,q).rgb-c;float k=exp(-dot(e,e)*24.);a+=texture2D(m,q).r*k;w+=k;}
a=smoothstep(.38,.78,a/w);vec3 r;if(mode<1.5){vec4 t=texture2D(b,u);r=look(t.rgb/max(t.a,.001));}else r=texture2D(b,(u-.5)*cs+.5).rgb;
gl_FragColor=vec4(mix(r,look(c),a),1.);}`;
function makeGL(cv) {
  const gl = cv.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }); if (!gl) throw new Error('No WebGL');
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o) || 'shader'); return o; };
  const prog = f => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, f)); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link'); const L = {}; return { p, l: n => n in L ? L[n] : (L[n] = gl.getUniformLocation(p, n)) }; };
  const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]].forEach(([a, b]) => gl.texParameteri(gl.TEXTURE_2D, a, b)); return t; };
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const vt = tex(), mt = tex(), bt = tex(), f = [0, 1].map(() => ({ t: tex(), b: gl.createFramebuffer() })), down = prog(FS_DOWN), blur = prog(FS_BLUR), out = prog(FS_OUT); let fw = 0, fh = 0;
  const bind = (n, t) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, t); };
  const pass = (to, w, h) => { gl.bindFramebuffer(gl.FRAMEBUFFER, to); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  return {
    gl,
    image(c) { bind(2, bt); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c); },
    mask(u8) { bind(1, mt); gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, SEG, SEG, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, u8); },
    draw(video, W, H, o) {
      bind(0, vt); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
      if (o.mode === 1) {
        const w = Math.round(W / 4), h = Math.round(H / 4);
        if (w !== fw || h !== fh) { fw = w; fh = h; f.forEach(x => { bind(3, x.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, x.b); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x.t, 0); }); }
        gl.useProgram(down.p); gl.uniform1i(down.l('v'), 0); gl.uniform1i(down.l('m'), 1); bind(1, mt); bind(3, null); pass(f[0].b, w, h);
        gl.useProgram(blur.p); gl.uniform1i(blur.l('v'), 3);
        const k = Math.min(w, h) / 180; o.steps.forEach(s => { bind(3, f[0].t); gl.uniform2f(blur.l('d'), s * k / w, 0); pass(f[1].b, w, h); bind(3, f[1].t); gl.uniform2f(blur.l('d'), 0, s * k / h); pass(f[0].b, w, h); });
        bind(2, f[0].t);
      } else bind(2, bt);
      gl.useProgram(out.p); gl.uniform1i(out.l('v'), 0); gl.uniform1i(out.l('m'), 1); gl.uniform1i(out.l('b'), 2); bind(1, mt);
      gl.uniform2f(out.l('px'), 1.5 / SEG, 1.5 / SEG); gl.uniform2f(out.l('cs'), o.cx || 1, o.cy || 1); gl.uniform1f(out.l('mode'), o.mode); gl.uniform1f(out.l('gam'), o.gam); gl.uniform1f(out.l('st'), o.st);
      pass(null, W, H); bind(3, null);
    }
  };
}

/* ---------- the running effect ---------- */
let R = null;          // { v, cv, G, out, src, t, img, ... }
const STY = { warm: 1, cool: 2, contrast: 3, bright: 4 };
const needSeg = () => O.bg !== 'none';
async function loadBg(r) {
  const k = O.bg, W = r.cv.width, H = r.cv.height, key = k + ':' + W + 'x' + H; if (!W || r.bgKey === key || r.bgBusy === key) return;
  if (k === 'none' || /^blur/.test(k)) { r.bgKey = key; r.img = null; return; }
  r.bgBusy = key;
  const c = /^u/.test(k) && !SCENES[k] ? await ownImg(k) : await sceneCanvas(k, W, H);
  if (R !== r) return; r.bgBusy = '';
  if (k !== O.bg) return loadBg(r);
  if (!c) { O.bg = 'blur2'; keep(); return; }
  r.G.image(c); r.img = { w: c.width, h: c.height }; r.bgKey = key;
}
function frame(r) {
  if (R !== r || r.busy) return;
  const v = r.v; if (v.readyState < 2 || !v.videoWidth) return;
  const now = performance.now(); if (now - r.last < 28) return;
  r.busy = true;
  try {
    if (r.cv.width !== v.videoWidth || r.cv.height !== v.videoHeight) { r.cv.width = v.videoWidth; r.cv.height = v.videoHeight; }
    const W = r.cv.width, H = r.cv.height; loadBg(r); r.n++;
    const seg = needSeg() && r.seg;
    if (seg && r.n % r.every === 0 || O.low && r.n % 12 === 0) {
      r.sg.drawImage(v, 0, 0, SEG, SEG);
      if (O.low && r.n % 12 === 0) { r.lg.drawImage(r.sc, 0, 0, 16, 16); const d = r.lg.getImageData(0, 0, 16, 16).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11; const l = Math.max(.02, s / 256 / 255); r.gam += ((l < .5 ? Math.max(.5, Math.log(.5) / Math.log(l)) : 1) - r.gam) * .3; }
      if (seg && r.n % r.every === 0) {
        const t0 = performance.now(); r.ts = Math.max(r.ts + 1, Math.round(t0));
        seg.segmentForVideo(r.sc, r.ts, res => { const k = res.confidenceMasks && res.confidenceMasks[0]; if (!k) return; const a = k.getAsFloat32Array(), m = r.m; for (let i = 0; i < m.length; i++) m[i] = m[i] * .3 + a[i] * 178.5; });
        r.G.mask(r.m); r.has = true;
        r.ms = r.ms * .9 + (performance.now() - t0) * .1; r.every = r.ms > 55 ? 3 : r.ms > 26 ? 2 : 1;   // slow phone: find the person in every 2nd / 3rd picture
      }
    }
    // until the person is found and the background is ready nothing is drawn: the real room must not flash up
    const img = !/^(none|blur)/.test(O.bg); if (needSeg() && !r.has || img && !r.img) return;
    let cx = 1, cy = 1; if (img) { const a = (W / H) / (r.img.w / r.img.h); if (a > 1) cy = 1 / a; else cx = a; }
    r.G.draw(v, W, H, { mode: O.bg === 'none' ? 0 : img ? 2 : 1, steps: O.bg === 'blur1' ? [1] : [1, 2.2, 3.4], cx, cy, gam: O.low ? r.gam : 1, st: STY[O.style] || 0 });
    r.last = now; if (!r.ok) { r.ok = true; r.ready(); }
  } catch (e) { if (++r.err > 30) fail(r, e); } finally { r.busy = false; }
}
function fail(r, e) { if (R !== r) return; console.warn('live effects', e); stop(); if (API.onfail) API.onfail(e); }
function pump(r) {
  if (R !== r) return;
  if (r.v.requestVideoFrameCallback) { const cb = () => { if (R !== r) return; r.v.requestVideoFrameCallback(cb); frame(r); }; r.v.requestVideoFrameCallback(cb); }
  r.t = setInterval(() => { if (performance.now() - r.last > 60) frame(r); }, 40);        // also where the call above is missing or paused
}
async function start(track) {
  if (!track) return null;
  if (R && R.out.readyState === 'live') {
    if (R.src !== track) { R.src = track; R.v.srcObject = new MediaStream([track]); R.v.play().catch(() => {}); }
    await update(); return R ? R.out : null;
  }
  stop();
  const cv = document.createElement('canvas'), G = makeGL(cv), v = document.createElement('video'), sc = document.createElement('canvas'), lc = document.createElement('canvas');
  if (!cv.captureStream) throw new Error('This browser cannot change the video');
  sc.width = sc.height = SEG; lc.width = lc.height = 16; v.muted = true; v.autoplay = true; v.setAttribute('playsinline', ''); v.playsInline = true;
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:-1'; document.body.appendChild(v);   // Safari stops a video that is not in the page
  const s = track.getSettings ? track.getSettings() : {}; cv.width = s.width || 640; cv.height = s.height || 480;
  const r = R = { cv, G, v, sc, lc, sg: sc.getContext('2d', { willReadFrequently: true }), lg: lc.getContext('2d', { willReadFrequently: true }), m: new Uint8Array(SEG * SEG), src: track, last: 0, n: 0, every: 1, ms: 15, ts: 0, gam: 1, err: 0, bgKey: '', bgBusy: '', img: null, has: false, ok: false, busy: false, seg: null, ready: () => {} };
  const done = new Promise((ok, no) => { r.ready = ok; r.no = no; });
  cv.addEventListener('webglcontextlost', e => { e.preventDefault(); fail(r, new Error('Graphics restarted')); });
  r.out = cv.captureStream(30).getVideoTracks()[0]; try { r.out.contentHint = 'motion'; } catch (e) {}
  v.srcObject = new MediaStream([track]); v.play().catch(() => {});
  try {
    if (needSeg()) r.seg = await segmenter();
    if (R !== r) return null;
    pump(r); let tm; await Promise.race([done, new Promise((_, no) => { tm = setTimeout(() => no(new Error('The effect did not start')), 15000); })]); clearTimeout(tm);
  } catch (e) { if (R === r) stop(); throw e; }
  return R === r ? r.out : null;
}
async function update() { const r = R; if (!r) return; if (needSeg() && !r.seg) { const s = await segmenter(); if (R === r) r.seg = s; } r.v.play().catch(() => {}); }
function stop() { const r = R; R = null; if (!r) return; clearInterval(r.t); if (r.no) r.no(new Error('stopped')); try { r.out.stop(); } catch (e) {} try { r.v.srcObject = null; r.v.remove(); } catch (e) {} try { const x = r.G.gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } catch (e) {} }

/* ---------- the Effects panel ---------- */
const CSS = `.lt-fx{display:none;background:#14181f;color:#e8ebf2;border-top:1px solid #1d2331;border-radius:18px 18px 0 0;max-height:44vh;overflow:auto;padding:10px 12px}.lt-fx.open{display:block}
.fx-h{display:flex;align-items:center;gap:6px;justify-content:center;position:sticky;top:-10px;background:#14181f;padding:4px 0 8px;z-index:2}.fx-h button{border:0;background:none;color:#cfd6e4;font:inherit;font-weight:600;padding:9px 16px;border-radius:99px;cursor:pointer}.fx-h button.on{background:#f26a1b;color:#fff}.fx-h .fx-x{position:absolute;right:0;font-size:18px;padding:9px 14px}
.fx-g{background:#232830;border-radius:14px;padding:10px 12px;margin-bottom:8px}.fx-g>b{font-size:13.5px;display:block;margin-bottom:8px}.fx-r{display:flex;gap:10px;overflow-x:auto;padding:3px}
.fx-t{flex:0 0 76px;border:0;background:none;color:#cfd6e4;font:inherit;font-size:11.5px;padding:0;cursor:pointer;text-align:center;position:relative}.fx-t i{display:flex;align-items:center;justify-content:center;width:76px;height:76px;border-radius:16px;background:#3a4049 center/cover;font-style:normal;font-size:26px;margin-bottom:4px}.fx-t.on i{box-shadow:0 0 0 3px #14181f,0 0 0 6px #f26a1b}.fx-t u{position:absolute;right:-2px;top:-2px;width:24px;height:24px;border-radius:50%;background:#e8ebf2;color:#111;text-decoration:none;line-height:24px;font-size:13px}
.fx-n{font-size:12.5px;color:#9aa3b5;margin:2px 2px 8px}`;
let tab = 'bg'; const TH = {};
function thumb(k, el) { if (TH[k]) { el.style.backgroundImage = `url(${TH[k]})`; return; } sceneCanvas(k, 160, 160).then(c => { if (c) { TH[k] = c.toDataURL('image/jpeg', .8); el.style.backgroundImage = `url(${TH[k]})`; } }).catch(() => {}); }
/* el = the panel; o.apply() = the choice changed; o.close() ; o.role */
async function panel(el, o) {
  if (!document.getElementById('fxCss')) { const s = document.createElement('style'); s.id = 'fxCss'; s.textContent = CSS; document.head.appendChild(s); }
  const own = await ownKeys(), top = el.scrollTop, sx = [...el.querySelectorAll('.fx-r')].map(x => x.scrollLeft); el.innerHTML = '';
  const add = (p, t, c, tx, fn) => { const e = document.createElement(t); if (c) e.className = c; if (tx != null) e.textContent = tx; if (fn) e.onclick = fn; p.appendChild(e); return e; };
  const set = (k, v) => { O[k] = v; keep(); panel(el, o); o.apply(); };
  const h = add(el, 'div', 'fx-h'); [['bg', 'Backgrounds'], ['ap', 'Appearance']].forEach(([k, l]) => add(h, 'button', tab === k ? 'on' : '', l, () => { tab = k; el.scrollTop = 0; panel(el, o); })); add(h, 'button', 'fx-x', '✕', o.close).setAttribute('aria-label', 'Close effects');
  const grp = t => { const g = add(el, 'div', 'fx-g'); add(g, 'b', '', t); return add(g, 'div', 'fx-r'); };
  const item = (r, on, icon, label, fn) => { const b = add(r, 'button', 'fx-t' + (on ? ' on' : '')); const i = add(b, 'i', '', icon); add(b, 'span', '', label); b.setAttribute('aria-pressed', on); b.onclick = fn; return [b, i]; };
  if (tab === 'bg') {
    if (o.role === 'client') add(el, 'div', 'fx-n', 'Training 2–3 m from the phone? No background or blur gives your coach the clearest view of your movement.');
    const r = grp('Blur and your own picture');
    item(r, O.bg === 'none', '🚫', 'None', () => set('bg', 'none')); item(r, O.bg === 'blur1', '🌫', 'Light blur', () => set('bg', 'blur1')); item(r, O.bg === 'blur2', '💨', 'Strong blur', () => set('bg', 'blur2'));
    const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.style.display = 'none'; f.onchange = async () => { try { set('bg', await addOwn(f.files[0])); } catch (e) { if (typeof toast === 'function') toast(e.message || 'This picture cannot be used'); } }; el.appendChild(f);
    item(r, false, '＋', 'Upload', () => f.click());
    own.forEach(k => { const [b, i] = item(r, O.bg === k, '', 'My picture', () => set('bg', k)); ownImg(k).then(x => { if (x) i.style.backgroundImage = `url(${x.src})`; }); const d = add(b, 'u', '', '✕'); d.title = 'Delete this picture'; d.onclick = async ev => { ev.stopPropagation(); await idb('readwrite', s => s.delete(k)).catch(() => {}); if (O.bg === k) set('bg', 'none'); else panel(el, o); }; });
    [...new Set(Object.values(SCENES).map(s => s[1]))].forEach(g => { const q = grp(g); Object.keys(SCENES).filter(k => SCENES[k][1] === g).forEach(k => { const [, i] = item(q, O.bg === k, '', SCENES[k][0], () => set('bg', k)); thumb(k, i); }); });
  } else {
    const l = grp('Adjust video for low light'); item(l, !O.low, '🚫', 'Off', () => set('low', false)); item(l, O.low, '💡', 'On', () => set('low', true));
    const s = grp('Styles'); [['', '🚫', 'None'], ['warm', '🌤', 'Warm'], ['cool', '❄️', 'Cool'], ['contrast', '◐', 'Contrast'], ['bright', '✨', 'Bright']].forEach(([k, i, n]) => item(s, O.style === k, i, n, () => set('style', k)));
  }
  el.scrollTop = top; [...el.querySelectorAll('.fx-r')].forEach((x, i) => { x.scrollLeft = sx[i] || 0; });
}
const API = window.BMBG = { active, start, stop, panel, kick: () => { if (R) R.v.play().catch(() => {}); }, opts: O, scenes: SCENES, sceneCanvas, onfail: null, running: () => !!R, info: () => R && { ms: R.ms, every: R.every, gam: R.gam } };
})();
