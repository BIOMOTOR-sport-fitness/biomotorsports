/* BIOMOTOR – Sport Coaching · LIVE BIOMECHANICS (all sports)
   Live:     camera → body tracking on this device → joint angles while the athlete moves, and every half second a kinetics estimate
             (ground reaction force, joint moments) from the last 3 seconds.
   Recorded: a trial of up to 10 s (running: 15 s) is filmed at the full camera speed (or a video is chosen) and EVERY frame is analysed afterwards.
             The body tracking model is slower than the camera, so live numbers use fewer frames than the recorded analysis.
   Frame rate: Auto = the highest speed this camera really gives (js/bmcam.js tests it); Manual = 30 / 60 / 90 / 120 / 240 fps.
   Device tuning (Tracking: Auto): on first use this device is measured with the real camera picture. The page tries the graphics chip and the
             processor, picks the most accurate body model that still runs smoothly, remembers it for 30 days, and steps down when the device gets hot.
   Kinetics: motion-lab/engine.js (centre-of-mass acceleration + inverse dynamics). An ESTIMATE from video, not a force-plate reading.
             Switched off for skills where the feet on the floor do not carry the body (water, bikes, hanging, sliding).
   One athlete: before a recorded trial is analysed, every person in a frame is found. With more than one person the coach taps the
             athlete; the analysis then follows only that body (a picture cut around it, and no jump to someone else), forwards and backwards.
   Videos are never uploaded or stored. Only the numbers are saved, and only when the coach presses Save. Staff only. */
(function () {
'use strict';
if (typeof P === 'undefined' || !window.CO_LIST) return;
const KEY = 'coach-biomech', NAMEP = 'Live Biomechanics', ENG = 'motion-lab/engine.js', MAXSEC = 10, MAXFR = 1200;
const E = s => esc(String(s == null ? '' : s)), ok = v => v != null && isFinite(v);
const LCOL = '#0284c7', RCOL = '#ea580c', TCOL = '#64748b';
const JN = { knee: 'Knee flexion', hip: 'Hip flexion', ankle: 'Ankle dorsiflexion', elbow: 'Elbow flexion', shoulder: 'Shoulder elevation', trunk: 'Trunk lean' };
const ALLJ = Object.keys(JN);

/* ---------- movements ----------
   kind: s = slow strength / squat, j = jump or landing, r = running, f = fast strike / throw / swing / kick, h = hold / posture, c = cycle or free movement
   view: side | front | 45; keys: joints shown first; last field 1 = kinetics possible (feet on the ground), 0 = angles only */
const KIND = { s: ['Strength', 4, 60], j: ['Jump / landing', 10, 60], r: ['Running', 10, 60], f: ['Fast action', 12, 60], h: ['Posture', 4, 30], c: ['Free movement', 8, 60] };
const BASE = 'Squat|s|45|knee hip ankle trunk|1;Countermovement jump|j|45|knee hip ankle|1;Drop jump / landing|j|45|knee hip ankle|1;Lunge|s|side|knee hip trunk|1;Hip hinge|s|side|hip trunk knee|1;Running|r|side|knee hip ankle|1;Single-leg squat|s|front|knee hip trunk|1;Posture / balance|h|front|trunk hip knee|1;Free movement|c|45|knee hip elbow shoulder|1';
const SK = {
 archery: 'Stance & full draw|h|front|elbow shoulder trunk|1;Release & follow-through|f|front|elbow shoulder|1',
 athletics: 'Set position & start|f|side|knee hip trunk|0;Acceleration|r|side|knee hip trunk|1;Maximum speed running|r|side|knee hip ankle|1;Hurdle clearance|r|side|hip knee trunk|1;Long jump take-off|j|side|knee hip ankle|1;High jump take-off|j|45|knee hip trunk|1;Shot put delivery|f|45|knee hip shoulder elbow|1;Discus delivery|f|45|hip trunk shoulder|1;Javelin delivery|f|side|shoulder elbow knee|1;Hammer turn|f|45|knee trunk|1',
 badminton: 'Smash|f|45|shoulder elbow knee|1;Clear / drop|f|45|shoulder elbow|1;Net lunge|s|side|knee hip trunk|1;Jump smash landing|j|45|knee hip|1',
 basketball: 'Jump shot|j|side|elbow shoulder knee|1;Rebound landing|j|front|knee hip|1;Defensive stance|h|side|knee hip trunk|1;Cutting|r|front|knee hip trunk|1',
 boxing: 'Straight punch|f|45|elbow shoulder hip|1;Hook|f|front|elbow shoulder trunk|1;Guard stance|h|side|knee elbow trunk|1',
 breaking: 'Top rock / footwork|c|45|knee hip trunk|0;Freeze|h|45|elbow shoulder hip|0',
 canoe: 'Paddle stroke (ergometer)|c|side|elbow shoulder trunk|0', cycling: 'Pedalling (trainer)|c|side|knee hip ankle trunk|0;Standing sprint (trainer)|c|side|knee hip trunk|0',
 diving: 'Take-off (dry board)|j|side|knee hip shoulder|0;Tuck / pike shape|f|side|hip knee|0', equestrian: 'Riding position|h|side|trunk hip knee ankle|0',
 fencing: 'Lunge|s|side|knee hip elbow|1;Advance / retreat|c|side|knee hip|1', football: 'Instep kick|f|side|knee hip trunk|1;Heading jump|j|side|knee hip trunk|1;Cutting|r|front|knee hip trunk|1;Sprint|r|side|knee hip ankle|1',
 golf: 'Full swing|f|front|trunk elbow knee|1;Putting stance|h|front|trunk elbow|1', gymnastics: 'Tumbling take-off / landing|j|side|knee hip trunk|1;Handstand shape|h|side|shoulder hip knee|0;Leap / split|j|side|hip knee|1',
 handball: 'Jump throw|f|45|shoulder elbow knee|1;Landing|j|front|knee hip|1', hockey: 'Hit / drag flick|f|45|trunk elbow knee|1;Low dribbling posture|h|side|trunk hip knee|1',
 judo: 'Throw entry (alone)|f|45|knee hip trunk|1;Stance|h|front|knee trunk|1', pentathlon: 'Running|r|side|knee hip ankle|1;Shooting stance|h|front|elbow shoulder trunk|1;Obstacle|c|45|elbow shoulder|0',
 rowing: 'Rowing stroke (ergometer)|c|side|knee hip trunk elbow|0', rugby7: 'Tackle posture (alone)|s|side|hip knee trunk|1;Pass|f|front|elbow trunk|1;Sprint|r|side|knee hip ankle|1',
 sailing: 'Hiking position (bench)|h|side|hip knee trunk|0', shooting: 'Aiming posture|h|front|elbow shoulder trunk|1', skateboarding: 'Ollie (camera still)|j|side|knee hip ankle|0',
 climbing: 'Hang & pull|c|front|elbow shoulder|0;Reach / high step|c|front|hip knee elbow|0', surfing: 'Pop-up (on land)|f|side|hip knee elbow|0;Stance (on land)|h|side|knee hip|1',
 swimming: 'Start (block, on land)|j|side|knee hip trunk|0;Arm stroke (dry land)|c|front|elbow shoulder|0;Streamline shape|h|side|shoulder hip|0', artswim: 'Land drill shape|h|side|hip knee shoulder|0', waterpolo: 'Throw (dry land)|f|45|shoulder elbow trunk|1',
 tabletennis: 'Forehand topspin|f|front|elbow shoulder knee|1;Backhand|f|front|elbow shoulder|1;Ready position|h|front|knee hip trunk|1', taekwondo: 'Roundhouse kick|f|front|hip knee trunk|1;Side kick|f|front|hip knee|1;Stance|h|side|knee trunk|1',
 tennis: 'Serve|f|45|shoulder elbow knee|1;Forehand|f|front|elbow shoulder trunk|1;Backhand|f|front|elbow shoulder trunk|1;Split step|j|front|knee hip|1', triathlon: 'Running|r|side|knee hip ankle|1;Cycling position (trainer)|c|side|knee hip trunk|0',
 volleyball: 'Spike|f|side|shoulder elbow knee|1;Block jump|j|front|knee hip shoulder|1;Dig / pass posture|h|side|knee hip trunk|1;Serve|f|side|shoulder elbow|1', weightlifting: 'Snatch|f|side|knee hip trunk|1;Clean|f|side|knee hip trunk|1;Jerk|f|side|knee shoulder elbow|1;Overhead squat|s|side|knee hip shoulder|1',
 wrestling: 'Shot / level change (alone)|f|side|knee hip trunk|1;Stance|h|side|knee hip trunk|1', cricket: 'Fast bowling delivery|f|side|elbow knee trunk|1;Spin bowling|f|side|elbow shoulder|1;Batting drive|f|side|knee elbow trunk|1;Throw|f|45|shoulder elbow|1',
 flagfootball: 'Throw|f|45|shoulder elbow|1;Route cut|r|front|knee hip|1', lacrosse: 'Shot|f|45|trunk elbow shoulder|1;Dodge / cut|r|front|knee hip|1', squash: 'Forehand drive|f|45|elbow shoulder knee|1;Lunge|s|side|knee hip trunk|1',
 baseball: 'Pitch|f|side|shoulder elbow knee|1;Bat swing|f|front|trunk elbow knee|1', alpine: 'Tuck / carving stance (dry land)|h|side|knee hip trunk|1;Lateral jump|j|front|knee hip|1', xcski: 'Double poling (ergometer)|c|side|elbow trunk hip|0;Skating imitation|c|front|knee hip|1',
 skijump: 'In-run & take-off imitation|j|side|knee hip trunk|1', nordic: 'Take-off imitation|j|side|knee hip trunk|1', freestyle: 'Landing (dry land)|j|45|knee hip trunk|1', snowboard: 'Stance (dry land)|h|45|knee hip trunk|1;Landing (dry land)|j|45|knee hip|1',
 biathlon: 'Standing shooting posture|h|front|elbow trunk|1;Skating imitation|c|front|knee hip|1', bobsleigh: 'Push start (dry land)|r|side|knee hip trunk|0', luge: 'Start pull (dry land)|c|side|elbow shoulder|0', figureskating: 'Jump (off-ice)|j|45|knee hip|1;Spin shape (off-ice)|h|front|trunk knee|1',
 speedskating: 'Skating position|h|side|knee hip trunk|1;Slide-board push|c|front|knee hip|0', icehockey: 'Shot (dry land)|f|45|trunk elbow knee|1;Slide-board push|c|front|knee hip|0', curling: 'Delivery slide|h|side|knee hip trunk|0', skimo: 'Uphill stride (treadmill)|c|side|hip knee ankle|0'
};
const parse = s => s.split(';').map(x => { const [n, kind, view, keys, k] = x.split('|'); return { n, kind, view, keys: keys.split(' '), k: k === '1' }; });
const skillsOf = sp => [...(SK[sp] ? parse(SK[sp]) : []), ...parse(BASE)];
const VIEW = { side: 'Side view: camera at hip height, straight from the side', front: 'Front view: camera at hip height, facing the athlete', '45': 'Diagonal view: camera about 45° from the front, at hip height' };

/* ---------- state ---------- */
const LB = window.BMBIO = { tab: 'live', sp: 'all', sk: 'Squat', aid: '', h: 170, m: 65, fpsMode: 'auto', fps: 120, size: '720', facing: 'environment', slow: 1, stream: null, info: null, pose: null, run: 0, buf: [], asp: 1, live: null,
  acc: 'auto', tune: null, now: null, rec: null, chunks: [], recT0: 0, res: null, cur: 0, el: null, busy: '', stop: false, demoT: 0, reps: 0, url: '', hz: { cam: 0, tr: 0 }, msg: '', series: 'knee', kser: 'grf' };
try { const s = JSON.parse(localStorage.getItem('bm_bio') || '{}'); ['fpsMode', 'fps', 'size', 'sp', 'sk', 'acc', 'maxF'].forEach(k => { if (s[k] != null) LB[k] = s[k]; }); if (LB.fps < 60) { LB.fps = 60; LB.fpsMode = 'auto'; } } catch (e) {}
const keep = () => { try { localStorage.setItem('bm_bio', JSON.stringify({ fpsMode: LB.fpsMode, fps: LB.fps, size: LB.size, sp: LB.sp, sk: LB.sk, acc: LB.acc, maxF: LB.maxF })); } catch (e) {} };
const skill = () => { const L = skillsOf(LB.sp); return L.find(x => x.n === LB.sk) || L[0]; };
const spName = id => id === 'all' ? 'General movements' : (CO_LIST.find(x => x[0] === id) || [])[1] || id;
const store = () => { db.coach = db.coach || {}; const C = db.coach; C.bio = C.bio || []; C.bioT = C.bioT || {}; return C; };
const athletes = () => (db.athletes || []).filter(a => a.status !== 'Inactive' && !a.archived);
const tKey = j => LB.sp + '|' + skill().n + '|' + j;
const target = j => { const t = store().bioT[tKey(j)]; return Array.isArray(t) ? t : null; };
const $ = id => LB.el && LB.el.querySelector('#' + id);
const maxSec = () => RM() ? (LB.test && 'tl'.includes(LB.test.course || '-') ? 25 : 15) : MAXSEC; // a runner needs time to walk to the cone and stand still
const wait = ms => new Promise(r => setTimeout(r, ms));
const canStaff = () => { try { return typeof xpStaff === 'function' ? xpStaff() : true; } catch (e) { return false; } };

/* ---------- maths ---------- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], len = a => Math.hypot(a[0], a[1], a[2]);
const vang = (u, v) => Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (len(u) * len(v) || 1e-9)))) * 180 / Math.PI;
const ang = (a, b, c) => vang(sub(a, b), sub(c, b));
// all joint angles of one frame; up = the direction of "up" in the axes of the points (camera world landmarks: y points down)
function angles(w, up) {
  if (!w) return null;
  const S = o => ({ knee: 180 - ang(w[o + 23], w[o + 25], w[o + 27]), hip: 180 - ang(w[o + 11], w[o + 23], w[o + 25]), ankle: 90 - vang(sub(w[o + 25], w[o + 27]), sub(w[o + 31], w[o + 29])), elbow: 180 - ang(w[o + 11], w[o + 13], w[o + 15]), shoulder: ang(w[o + 23], w[o + 11], w[o + 13]) });
  const t = vang(sub(mid(w[11], w[12]), mid(w[23], w[24])), up);
  return { L: Object.assign(S(0), { trunk: t }), R: Object.assign(S(1), { trunk: t }) };
}
const range = a => { let lo = Infinity, hi = -Infinity, at = 0; a.forEach((v, i) => { if (ok(v)) { if (v < lo) lo = v; if (v > hi) { hi = v; at = i; } } }); return hi > -Infinity ? { lo, hi, at, rom: hi - lo } : null; };
const deriv = (a, fs) => a.map((v, i) => i && i < a.length - 1 && ok(a[i - 1]) && ok(a[i + 1]) ? (a[i + 1] - a[i - 1]) * fs / 2 : null);
const asym = (l, r) => { const m = Math.max(Math.abs(l), Math.abs(r)); return m > 1e-6 ? Math.abs(l - r) / m * 100 : 0; };

/* ---------- engines ---------- */
let engP = null;
function engine() {
  if (window.BioEngine) return Promise.resolve(window.BioEngine); if (engP) return engP;
  engP = new Promise((res, rej) => { const s = document.createElement('script'); s.src = ENG; s.onload = () => window.BioEngine ? res(window.BioEngine) : rej(new Error('The biomechanics engine did not load')); setTimeout(() => { if (!window.BioEngine) { engP = null; rej(new Error('The biomechanics engine did not load. Check the internet connection and try again.')); } }, 40000); s.onerror = () => { engP = null; rej(new Error('The biomechanics engine did not load. Check the internet connection.')); }; document.head.appendChild(s); });
  return engP;
}
function analyse(d, sk) {
  const X = window.BioEngine, fc = Math.min(KIND[sk.kind][1], d.fps * 0.35);
  X.ACT.bio = { fc, l: KIND[sk.kind][0] };
  return X.analyse(d, { heightM: LB.h / 100, massKg: LB.m, act: sk.kind === 'j' ? 'jump' : 'bio' });
}
const toW = r => r && r.poseWorldLandmarks ? r.poseWorldLandmarks.map(p => [p.x, p.y, p.z, p.visibility == null ? 1 : p.visibility]) : null;
const toN = r => r && r.poseLandmarks ? r.poseLandmarks.map(p => [p.x, p.y, p.visibility == null ? 1 : p.visibility]) : null;

/* ---------- device tuning ----------
   cfg = { cx: 0 lite | 1 full | 2 heavy model, dg: 'GPU' | 'CPU' }; ms = time for one frame on this device */
const TUNE = 'bm_bio_tune1', MNAME = ['Fast', 'Standard', 'Most accurate'], SMOOTH = 66, median = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
const DEV = BMCam.device(), devKey = () => [DEV.kind, DEV.shell, DEV.cores, DEV.mem, (navigator.userAgent.match(/(Edg|OPR|Firefox|Chrome|CriOS|Version)\/\d+/) || [''])[0]].join('|');
function loadTune() { try { const t = (JSON.parse(localStorage.getItem(TUNE) || '{}'))[devKey()]; return t && Date.now() - t.at < 30 * 864e5 ? t : null; } catch (e) { return null; } }
function saveTune(t) { LB.tune = t; try { const o = JSON.parse(localStorage.getItem(TUNE) || '{}'); if (t) o[devKey()] = t; else delete o[devKey()]; localStorage.setItem(TUNE, JSON.stringify(o)); } catch (e) {} }
LB.tune = loadTune();
const other = d => d === 'GPU' ? 'CPU' : 'GPU', slowNet = () => { const c = navigator.connection; return !!c && (c.saveData || /2g|3g/.test(c.effectiveType || '')); };
// next setting to try, or null when enough is known. tried = { '1GPU': ms, … }
function nextCfg(c, tried, both) {
  const T = (x, d) => tried[x + d], m = T(c.cx, c.dg), o = other(c.dg);
  if (both && m > SMOOTH && T(c.cx, o) == null) return { cx: c.cx, dg: o };
  const d = T(c.cx, o) != null && T(c.cx, o) < m ? o : c.dg, b = Math.min(m, T(c.cx, o) == null ? 1e9 : T(c.cx, o));
  if (c.cx === 1 && b > SMOOTH && T(0, d) == null) return { cx: 0, dg: d };
  if (c.cx === 0 && b < 28 && T(1, d) == null) return { cx: 1, dg: d };
  return null;
}
function bestCfg(tried) { const L = Object.entries(tried).filter(([, m]) => m < 1e8).map(([k, ms]) => ({ cx: +k[0], dg: k.slice(1), ms })).sort((a, b) => a.ms - b.ms), f = L.filter(x => x.cx === 1 && x.ms <= SMOOTH)[0]; return f || L[0]; }
const startCfg = () => LB.acc === 'fast' ? { cx: 0, dg: LB.tune ? LB.tune.dg : '' } : LB.acc === 'best' ? { cx: 1, dg: LB.tune ? LB.tune.dg : '' } : LB.tune ? { cx: LB.tune.cx, dg: LB.tune.dg } : { cx: DEV.tier === 'low' ? 0 : 1, dg: '' };
// v302: on iPhone and iPad a video is analysed on the processor. Safari's graphics path can stop without an error while a video is open, and the page then waited for ever
async function makePose(c, live, np) { let p; if (!live && DEV.ios) c = { cx: c.cx, dg: 'CPU' }; try { p = await btCreate(c.cx, live, c.dg || undefined, np); } catch (e) { if (!c.dg) throw e; if (/downloaded/.test(e.message || '')) throw e; p = await btCreate(c.cx, live, other(c.dg), np); } p.cfg = { cx: c.cx, dg: p.delegate === 'GPU' || p.delegate === 'CPU' ? p.delegate : c.dg || 'GPU' }; p.both = p.delegate === 'GPU' || p.delegate === 'CPU'; return p; }
const dropPose = () => { if (LB.pose && LB.pose.close) LB.pose.close(); LB.pose = null; };
// on the processor a big picture costs a copy of every pixel: hand over a smaller one (the model itself looks at 256 × 256)
const SM = document.createElement('canvas');
function feed(v, p, max) { const L = Math.max(v.videoWidth, v.videoHeight); if (p.cfg.dg !== 'CPU' || L <= max) return v; const k = max / L; SM.width = Math.round(v.videoWidth * k); SM.height = Math.round(v.videoHeight * k); SM.getContext('2d').drawImage(v, 0, 0, SM.width, SM.height); return SM; }
const devText = () => { const t = LB.now || LB.tune; return `${DEV.kind}${LB.info ? ' · camera ' + LB.info.width + '×' + LB.info.height + ' at ' + LB.info.fps + ' fps' : ''}${t ? ` · ${MNAME[t.cx]} model on the ${t.dg === 'CPU' ? 'processor' : 'graphics chip'}${t.ms ? ` · about ${Math.round(1000 / t.ms)} tracked frames a second` : ''}` : ' · will be measured when the camera starts'}`; };
/* one-euro filter (Casiez 2012): steady numbers while still, little delay while moving, the same at every tracking speed */
function euro(st, v, dt) { if (!ok(v)) return v; if (!st.on) { st.on = 1; st.v = v; st.d = 0; return v; } const al = f => { const r = 2 * Math.PI * f * dt; return r / (r + 1); }; st.d += al(1) * ((v - st.v) / dt - st.d); st.v += al(1.5 + .025 * Math.abs(st.d)) * (v - st.v); return st.v; }

/* ---------- drawing ---------- */
const JM = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32];
const BN = [[11, 12], [23, 24], [11, 23], [12, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32]];
function drawPose(cv, n, asp, src, A) {
  const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1); if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const w = Math.min(W, H * asp), h = w / asp, ox = (W - w) / 2, oy = (H - h) / 2;
  if (src) try { g.drawImage(src, ox, oy, w, h); } catch (e) {}
  if (!n) return;
  const p = i => [ox + n[i][0] * w, oy + n[i][1] * h], lw = Math.max(3, h / 150); g.lineCap = 'round';
  for (const [a, b] of BN) { if (n[a][2] < .35 || n[b][2] < .35) continue; const u = p(a), v = p(b); g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = lw + 3; g.beginPath(); g.moveTo(...u); g.lineTo(...v); g.stroke(); g.strokeStyle = a % 2 === b % 2 ? (a % 2 ? '#38bdf8' : '#fb923c') : '#fff'; g.lineWidth = lw; g.beginPath(); g.moveTo(...u); g.lineTo(...v); g.stroke(); }
  // joint markers: a ring on every joint, in the colour of its side
  for (const i of JM) { if (n[i][2] < .35) continue; const q = p(i), r = i ? lw * 1.15 : lw * 1.5; g.beginPath(); g.arc(q[0], q[1], r + 1.5, 0, 7); g.fillStyle = 'rgba(0,0,0,.6)'; g.fill(); g.beginPath(); g.arc(q[0], q[1], r, 0, 7); g.fillStyle = i ? (i % 2 ? '#38bdf8' : '#fb923c') : '#fff'; g.fill(); g.beginPath(); g.arc(q[0], q[1], r * .45, 0, 7); g.fillStyle = '#fff'; g.fill(); }
  if (A) { g.font = '700 ' + Math.max(12, h / 38) + 'px Inter,system-ui,sans-serif'; g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.75)';
    const at = { knee: 25, hip: 23, ankle: 27, elbow: 13, shoulder: 11 };
    skill().keys.filter(k => at[k]).slice(0, 3).forEach(k => [['L', 0, '#7dd3fc'], ['R', 1, '#fdba74']].forEach(([s, o, c]) => { const i = at[k] + o; if (n[i][2] < .5 || !ok(A[s][k])) return; const q = p(i), t = Math.round(A[s][k]) + '°'; g.strokeText(t, q[0] + 9, q[1] - 6); g.fillStyle = c; g.fillText(t, q[0] + 9, q[1] - 6); })); }
}
function chart(L, fs, unit, id) {
  const W = 420, H = 200, l = 42, r = 10, t = 12, b = 26, N = Math.max(...L.map(s => s.v.length)), all = L.flatMap(s => s.v.filter(ok)); if (!all.length || N < 2) return '<p class="muted">No data for this graph.</p>';
  let lo = Math.min(...all), hi = Math.max(...all); if (hi - lo < 1e-3) hi = lo + 1; const pd = (hi - lo) * .08; lo -= pd; hi += pd;
  const x = i => l + i / (N - 1) * (W - l - r), y = v => t + (hi - v) / (hi - lo) * (H - t - b), step = Math.max(1, Math.floor(N / 400));
  const path = v => { let d = '', pen = 0; for (let i = 0; i < v.length; i += step) { if (!ok(v[i])) { pen = 0; continue; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v[i]).toFixed(1); pen = 1; } return d; };
  const dg = hi - lo < 5 ? 1 : 0;
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;display:block" role="img" aria-label="Graph over time" data-g="${id}" data-l="${l}" data-w="${W - l - r}">${[0, 1, 2, 3].map(k => { const v = lo + (hi - lo) * k / 3; return `<line x1="${l}" x2="${W - r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${l - 6}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="var(--muted)">${v.toFixed(dg).replace(/^-(0(\.0)?)$/, "$1")}</text>`; }).join('')}
   ${[0, .25, .5, .75, 1].map(k => `<text x="${l + k * (W - l - r)}" y="${H - 6}" text-anchor="${k === 1 ? 'end' : k ? 'middle' : 'start'}" font-size="12" fill="var(--muted)">${(k * (N - 1) / fs).toFixed(1)} s</text>`).join('')}
   ${L.map(s => `<path d="${path(s.v)}" fill="none" stroke="${E(s.c)}" stroke-width="2.4" stroke-linejoin="round"/>`).join('')}<line class="lb-cur" x1="${l}" x2="${l}" y1="${t}" y2="${H - b}" stroke="var(--text)" stroke-dasharray="3 3"/></svg><div class="lb-leg">${L.map(s => `<span><i style="background:${E(s.c)}"></i>${E(s.n)}</span>`).join('')}<span class="muted">${E(unit)}</span></div>`;
}

/* ---------- result numbers from one analysed trial ---------- */
function summarise(d, A, sk) {
  const X = window.BioEngine, fs = d.fps, fc = Math.min(KIND[sk.kind][1], fs * .35), ser = {}, vel = {};
  ALLJ.forEach(j => { ser[j] = { L: [], R: [] }; });
  A.G.forEach(g => { const a = angles(g, [0, 1, 0]); ALLJ.forEach(j => ['L', 'R'].forEach(s => ser[j][s].push(a ? a[s][j] : null))); });
  // the engine's own knee, hip and ankle angles include its standing calibration
  ['knee', 'hip', 'ankle'].forEach(j => ['L', 'R'].forEach(s => { if (A.K[j + '_' + s]) ser[j][s] = A.K[j + '_' + s]; }));
  const joints = {};
  ALLJ.forEach(j => { vel[j] = {}; joints[j] = {}; ['L', 'R'].forEach(s => { vel[j][s] = deriv(ser[j][s], fs); const r = range(ser[j][s]), v = range(vel[j][s].map(q => ok(q) ? Math.abs(q) : null)); joints[j][s] = r ? { max: r.hi, min: r.lo, rom: r.rom, vel: v ? v.hi : null } : null; }); });
  // speed of body points (m/s): order of the peaks from hips to hand or foot
  const sp = i => { const c = [0, 1, 2].map(q => X.lp(A.G.map(g => g ? (Array.isArray(i) ? (g[i[0]][q] + g[i[1]][q]) / 2 : g[i][q]) : null), fc, fs)), dv = c.map(q => deriv(q, fs)); return dv[0].map((v, t) => ok(v) && ok(dv[1][t]) && ok(dv[2][t]) ? Math.hypot(v, dv[1][t], dv[2][t]) : null); };
  const pk = i => { const s = sp(i), r = range(s); return r ? { v: r.hi, t: r.at / fs } : null; };
  const hand = [pk(15), pk(16)], foot = [pk(27), pk(28)], dom = (a) => (a[1] ? a[1].v : 0) >= (a[0] ? a[0].v : 0) ? 1 : 0, kick = /kick/i.test(sk.n), o = dom(kick ? foot : hand), side = o ? 'Right' : 'Left';
  const chain = kick ? [['Hips', [23, 24]], [side + ' knee', 25 + o], [side + ' foot', 27 + o]] : [['Hips', [23, 24]], ['Shoulders', [11, 12]], [side + ' elbow', 13 + o], [side + ' hand', 15 + o]];
  const seq = chain.map(([n, i]) => Object.assign({ n }, pk(i)));
  let kin = null;
  if (sk.k) { const K = A.K, tot = K.grf_L.map((v, i) => ok(v) && ok(K.grf_R[i]) ? v + K.grf_R[i] : null), mx = k => { const r = range(K[k] || []); return r ? r.hi : null; };
    kin = { tot, grf: (range(tot) || {}).hi, grfL: mx('grf_L'), grfR: mx('grf_R'), knee: [mx('knee_mom_L'), mx('knee_mom_R')], hip: [mx('hip_mom_L'), mx('hip_mom_R')], ankle: [mx('ankle_mom_L'), mx('ankle_mom_R')] };
    if (!ok(kin.grf)) kin = null; }
  // v299: forces no athlete can make are a tracking fault, not a result: do not show them
  const wild = !!kin && kin.grf > (sk.kind === 'r' ? 6 : 14); if (wild) kin = null;
  return { d, A, sk, sp: LB.sp, ser, vel, joints, seq, kin, wild, fs, jumps: sk.k && !wild && sk.kind !== 'r' ? A.jumps || [] : [], tracked: d.frames.filter(f => f.w).length / Math.max(1, d.frames.length) };
}

/* ---------- live ---------- */
// what is being downloaded, in the message under the picture
const loading = t => { say(t); let at = 0; if (typeof BT !== 'undefined') BT.onprog = (q, mb) => { const n = Date.now(); if (n - at < 200 && q < 1) return; at = n; if (!/^Loading|^Downloading/.test(LB.msg)) return; say(q > 0 && q < 1 ? `Downloading body tracking: ${Math.round(q * 100)} % of ${mb.toFixed(0)} MB (only the first time)` : t); const b = $('lbBar'); if (b && q > 0) b.style.width = q * 100 + '%'; }; };
function say(t, bad) { LB.alive = Date.now(); LB.msg = t || ''; const e = $('lbMsg'); if (e) { e.textContent = LB.msg; e.style.color = bad ? 'var(--bad)' : ''; } }
function resample(buf, sec, fps) {
  if (buf.length < 8) return null; const t1 = buf[buf.length - 1].ts, t0 = Math.max(buf[0].ts, t1 - sec * 1000), dt = 1000 / fps, fr = []; let j = 0;
  for (let t = t0; t <= t1 + .01; t += dt) { while (j < buf.length - 1 && Math.abs(buf[j + 1].ts - t) <= Math.abs(buf[j].ts - t)) j++; const f = buf[j], near = Math.abs(f.ts - t) <= 150; fr.push({ t: (t - t0) / 1000, w: near ? f.w : null, n: near ? f.n : null }); }
  return fr.length > 20 ? { fps, aspect: LB.asp, frames: fr, source: 'live' } : null;
}
// repetitions: one cycle of the first key joint (up and down by at least 25°)
const rc = { hi: -1e9, lo: 1e9, dir: 0 };
function repReset() { rc.hi = -1e9; rc.lo = 1e9; rc.dir = 0; LB.reps = 0; }
function repStep(v) { if (!ok(v)) return; rc.hi = Math.max(rc.hi, v); rc.lo = Math.min(rc.lo, v); if (rc.dir >= 0 && v < rc.hi - 25) { if (rc.dir === 1) LB.reps++; rc.dir = -1; rc.lo = v; } else if (rc.dir <= 0 && v > rc.lo + 25) { rc.dir = 1; rc.hi = v; } }
const RM = () => !!window.BMSprint && BMSprint.runMode(); // running: speed, steps and splits are drawn on the live picture
function push(ts, w, n) {
  LB.buf.push({ ts, w, n }); const cut = ts - (RM() ? (LB.test && 'tl'.includes(LB.test.course || '-') ? 22000 : 14000) : 6000); while (LB.buf.length && LB.buf[0].ts < cut) LB.buf.shift();
  const a = angles(w, [0, -1, 0]); if (a) { // smoothing for the numbers on the screen only
    const F = LB.flt = LB.ang && LB.flt || { ts: ts - 33 }, dt = Math.max(.004, Math.min(.5, (ts - F.ts) / 1000)); F.ts = ts; ALLJ.forEach(j => ['L', 'R'].forEach(s => { a[s][j] = euro(F[s + j] = F[s + j] || {}, a[s][j], dt); })); LB.ang = a;
    const key = skill().keys[0]; repStep((a.L[key] + a.R[key]) / 2); }
  const r = LB.buf.filter(f => f.ts > ts - 2000); LB.hz.tr = r.length > 4 ? (r.length - 1) * 1000 / (r[r.length - 1].ts - r[0].ts) : 0;
}
let lastA = 0, liveGap = 500;
function liveNums(now) {
  if (now - lastA < liveGap) return; lastA = now; if (RM() && LB.stream) return drawLive(); const c0 = performance.now();
  const sk = skill(), d = sk.k && window.BioEngine ? resample(LB.buf, 3, 30) : null; LB.live = null;
  if (d && d.frames.filter(f => f.w).length > d.frames.length * .7) { try { const A = analyse(d, sk), K = A.K, tot = K.grf_L.map((v, i) => ok(v) && ok(K.grf_R[i]) ? v + K.grf_R[i] : null), e = Math.max(0, tot.length - 6), pk = k => (range(K[k] || []) || {}).hi; LB.live = { tot, now: tot[e], L: K.grf_L[e], R: K.grf_R[e], pk: (range(tot) || {}).hi, knee: [pk('knee_mom_L'), pk('knee_mom_R')], hip: [pk('hip_mom_L'), pk('hip_mom_R')], ankle: [pk('ankle_mom_L'), pk('ankle_mom_R')] }; } catch (x) { console.warn('live kinetics', x); } }
  liveGap = Math.max(500, Math.min(2500, (performance.now() - c0) * 8)); // a slow device calculates the forces less often, so the tracking stays smooth
  drawLive();
}
const f1 = (v, n = 0) => ok(v) ? v.toFixed(n) : '–';
function drawLive() {
  const e = $('lbNums'); if (!e) return; if (RM() && LB.stream) return BMSprint.liveNums(e); const a = LB.ang, sk = skill(), js = [...sk.keys, ...ALLJ.filter(j => !sk.keys.includes(j))];
  e.innerHTML = `<h3>Kinematics <span class="muted">live joint angles</span></h3><div class="lb-tb"><div class="lb-h"><span>Joint</span><span>Left</span><span>Right</span><span>Diff.</span></div>${js.map(j => { const l = a && a.L[j], r = a && a.R[j], t = target(j), one = j === 'trunk', m = one ? l : (l + r) / 2, c = t && ok(m) ? (m >= t[0] && m <= t[1] ? ' in' : ' out') : ''; return `<div class="${sk.keys.includes(j) ? 'key' : ''}${c}"><span>${JN[j]}${t ? `<small>Target ${t[0]}–${t[1]}°</small>` : ''}</span><b style="color:${one ? 'inherit' : LCOL}">${f1(l)}°</b><b style="color:${RCOL}">${one ? '' : f1(r) + '°'}</b><span>${one || !a ? '' : f1(Math.abs(l - r)) + '°'}</span></div>`; }).join('')}</div>
   <h3 style="margin-top:14px">Kinetics <span class="muted">estimate from video</span></h3>${!sk.k ? '<p class="muted" style="margin:0">Not calculated for this skill: the feet on the floor do not carry the whole body here, so video alone cannot give the force. A force sensor is needed.</p>' : !LB.live ? '<p class="muted" style="margin:0">Appears after about 2 seconds with the whole body in view.</p>' : `<div class="lb-kpi"><div><b>${f1(LB.live.now, 2)}</b><span>× body weight now</span></div><div><b>${f1(LB.live.pk, 2)}</b><span>× BW peak, last 3 s</span></div><div><b>${f1(LB.live.pk * LB.m * 9.81)}</b><span>N peak force</span></div></div><div class="lb-tb"><div class="lb-h"><span>Peak, last 3 s</span><span>Left</span><span>Right</span><span></span></div>${[['knee', 'Knee moment'], ['hip', 'Hip moment'], ['ankle', 'Ankle moment']].map(([k, n]) => `<div><span>${n}</span><b style="color:${LCOL}">${f1(LB.live[k][0], 1)}</b><b style="color:${RCOL}">${f1(LB.live[k][1], 1)}</b><span>Nm/kg</span></div>`).join('')}</div>`}`;
  const c = $('lbChips'); if (c) c.innerHTML = [[LB.stream ? 'Camera ' + (LB.hz.cam ? Math.round(LB.hz.cam) : LB.info ? LB.info.fps : '…') + ' fps' : 'Demo'], ['Live tracking ' + Math.round(LB.hz.tr) + ' fps'], ['Repetitions ' + LB.reps]].map(x => `<span>${x[0]}</span>`).join('');
}
async function loop(id) {
  const v = $('lbV'); let lastT = -1, m0 = null, gone = 0, tried = {}, S = [], skip = 4, slow = 0, best = 0, light = 1e9, lightAt = 0, base = null;
  let tuning = LB.acc === 'auto' && !LB.tune; LB.now = Object.assign({}, LB.pose.cfg, { ms: !tuning && LB.tune && LB.tune.cx === LB.pose.cfg.cx ? LB.tune.ms : 0 });
  const swap = async c => { say(`Adjusting to this ${DEV.kind}…`); const old = LB.pose; let p = null; try { p = await makePose(c, true); } catch (e) {} if (LB.run !== id) { if (p) p.close(); return false; } if (!p || p.cfg.dg !== c.dg) { if (p) p.close(); return false; } LB.pose = p; if (old.close) old.close(); LB.now = Object.assign({}, p.cfg, { ms: 0 }); S = []; skip = 4; return true; };
  while (LB.run === id && LB.stream) {
    const meta = await new Promise(r => { let d = 0; const go = (n, m) => { if (!d) { d = 1; r(m || null); } }; try { if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(go); else requestAnimationFrame(() => go()); } catch (e) {} setTimeout(go, 120); });
    if (LB.run !== id) return;
    if (!LB.el.isConnected) { if (++gone > 15) return stopAll(); continue; } gone = 0;
    if (document.hidden) continue; if (v.paused) v.play().catch(() => {});
    if (meta && meta.presentedFrames) { const t = performance.now(); if (!m0 || t - m0.t > 2500) { m0 = { n: meta.presentedFrames, t }; } else if (t - m0.t > 800) LB.hz.cam = (meta.presentedFrames - m0.n) * 1000 / (t - m0.t); }
    if (v.readyState < 2 || v.currentTime === lastT) continue; lastT = v.currentTime; LB.asp = v.videoWidth / v.videoHeight;
    const t0 = performance.now(); let ts = t0, r = null;
    // the time the camera delivered the picture, not the time the calculation started: steadier speeds and forces
    if (meta && meta.mediaTime > 0) { const q = meta.mediaTime * 1000; if (base == null || Math.abs(base + q - t0) > 400) base = t0 - q; ts = base + q; const B = LB.buf[LB.buf.length - 1]; if (B && ts <= B.ts) ts = t0 > B.ts ? t0 : B.ts + 1; }
    const rm = RM(); let w = null, n = null; if (rm) { try { const q = await BMSprint.track(v, LB.pose, t0); w = q.w; n = q.n; } catch (e) { console.warn('live tracking', e); } } else try { r = await LB.pose.send(feed(v, LB.pose, 720), t0); } catch (e) {} if (LB.run !== id) return; const ms = performance.now() - t0; if (LB.rec && ms > 100) await wait(ms * 1.5); /* on a slow device the recording comes first */
    if (!rm) { w = toW(r); n = toN(r); } if (w && n) push(ts, w, n); const cv = $('lbC'); if (rm && cv) { v.style.opacity = '0'; BMSprint.liveDraw(cv, n, ts); } else drawPose(cv, n, LB.asp, null, w ? LB.ang : null);
    if (t0 - lightAt > 2500) { lightAt = t0; try { light = BMCam.luma(v); } catch (e) {} }
    say(LB.rec ? 'Recording…' : light < 45 ? 'Too dark. Add light or turn towards the light.' : rm ? (n ? 'Athlete found. Keep the phone still, side-on.' : 'Looking for the athlete. The whole body must be in the picture.') : guide(n, w)); liveNums(performance.now());
    if (skip > 0) { skip--; continue; } if (!n) continue; S.push(ms); if (S.length > 40) S.shift();
    if (tuning && S.length >= 14 && !LB.rec) {
      const c = LB.pose.cfg; tried[c.cx + c.dg] = median(S); let x = nextCfg(c, tried, LB.pose.both);
      while (x && !(await swap(x))) { if (LB.run !== id) return; tried[x.cx + x.dg] = 1e9; x = nextCfg(LB.pose.cfg, tried, LB.pose.both); }
      if (!x) { tuning = false; const b = bestCfg(tried); if (b.cx !== LB.pose.cfg.cx || b.dg !== LB.pose.cfg.dg) await swap(b); if (LB.run !== id) return; saveTune({ cx: b.cx, dg: b.dg, ms: b.ms, at: Date.now() }); LB.now = { cx: b.cx, dg: b.dg, ms: b.ms }; const e = $('lbDev'); if (e) e.textContent = devText(); }
    } else if (!tuning && S.length >= 20) {
      const m = median(S); if (!best || m < best) best = m; LB.now.ms = m;
      // hot or busy device: a lighter model for this session only
      if (m > SMOOTH * 1.3 && m > best * 1.8) slow++; else slow = 0; if (slow > 40 && LB.pose.cfg.cx > 0 && LB.acc === 'auto' && !LB.rec) { slow = 0; if (await swap({ cx: 0, dg: LB.pose.cfg.dg })) { best = 0; toast('This device has slowed down. A lighter tracking model is used now.'); } }
    }
  }
}
// what to change so that the measurement gets better, most important first
function guide(n, w) {
  if (!n) return 'No person found. Put the whole body in the picture.';
  if (Math.min(n[29][2], n[30][2], n[31][2], n[32][2]) < .3 || Math.max(n[31][1], n[32][1]) > 1) return 'The feet are not in the picture. Move the phone back.';
  if (n[0][1] < .02) return 'The head is at the edge. Move the phone back.';
  const Y = n.map(p => p[1]), h = Math.max(...Y) - Math.min(...Y), V = skill().view; if (h < .35 && Math.abs(n[23][1] - n[25][1]) > h * .15) return 'The athlete is small in the picture. Move the phone closer.';
  if (w) { const a = Math.atan2(Math.abs(w[24][2] - w[23][2]), Math.abs(w[24][0] - w[23][0])) * 180 / Math.PI; LB.va = LB.va == null ? a : LB.va + (a - LB.va) * .05; if (V === 'side' && LB.va < 45) return 'Whole body in view. For this skill, film more from the side.'; if (V === 'front' && LB.va > 45) return 'Whole body in view. For this skill, film from the front.'; if (V === '45' && (LB.va < 12 || LB.va > 78)) return 'Whole body in view. For this skill, film diagonally.'; }
  return 'Good position. Whole body in view.';
}
async function start() {
  if (LB.busy) return; stopAll(true); LB.busy = 'cam'; paint(); repReset(); LB.buf = []; LB.ang = null; LB.live = null; if (window.BMSprint) BMSprint.liveReset(true);
  try {
    say('Opening the camera…'); const [W, H] = LB.size === '1080' ? [1920, 1080] : [1280, 720], o = { facing: LB.facing, purpose: 'record', floor: 60, onStatus: t => say(t) };
    if (LB.fpsMode === 'manual') Object.assign(o, { manual: { w: W, h: H, f: LB.fps }, checkSoft: false });
    const r = await BMCam.open(o); LB.stream = r.stream; LB.info = r.info; LB.maxF = Math.max(r.info.maxFps || 0, r.info.fps); keep(); const v = $('lbV'); v.srcObject = r.stream; await v.play().catch(() => {});
    loading('Loading body tracking (the first time takes longer)…'); await engine(); const c = startCfg(); if (LB.pose && (LB.pose.cfg.cx !== c.cx || (c.dg && LB.pose.cfg.dg !== c.dg))) dropPose(); if (!LB.pose) LB.pose = await makePose(c, true); LB.va = null;
    if (!LB.stream) return; LB.busy = ''; LB.run++; paint();
    const got = LB.info.fps; if (LB.fpsMode === 'manual' && got < LB.fps * .9) toast(`You chose ${LB.fps} fps. This camera gives ${got} fps in the browser.`); else if (got < 55) toast(`This camera gives only ${got} fps here. Film with the camera app at 60 fps or more and use “Choose video”.`);
    loop(LB.run);
  } catch (e) { stopAll(true); LB.busy = ''; paint(); if (e && e.superseded) return; say(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'The camera is not allowed here. Allow the camera for this page, or use “Choose video”.' : e && e.name === 'NotFoundError' ? 'No camera was found. Use “Choose video”.' : 'Could not start: ' + (e && e.message || e), true); }
}
function stopAll(quiet) {
  clearInterval(LB.recT); LB.recT = 0; // v282: a recording timer left running would stop the next recording
  LB.run++; LB.stop = true; if (LB.pick) LB.pick.done(null); try { BMCam.cancel(); } catch (e) {} if (LB.rec) { const r = LB.rec; LB.rec = null; r.onstop = null; try { r.stop(); } catch (e) {} }
  if (LB.stream) LB.stream.getTracks().forEach(t => t.stop()); LB.stream = null; LB.demoOn = false; LB.hz = { cam: 0, tr: 0 }; const v = $('lbV'); if (v) v.srcObject = null; if (!quiet) { say(''); paint(); }
}
// a made-up athlete, to see the screens without a camera
async function demo() {
  if (LB.busy) return; stopAll(true); try { await engine(); } catch (e) { return say(e.message, true); }
  const j = skill().kind === 'j', d = BioEngine.demo({ fps: 60, seconds: 7, reps: 3, jump: j, jumps: 2 }); LB.demoD = d; LB.asp = d.aspect || .5625; repReset(); LB.buf = []; LB.ang = null; LB.demoOn = true; const id = ++LB.run, t0 = performance.now(); let last = -1, lap = 0; paint(); say('Sample movement (not a real athlete).');
  const step = () => { if (LB.run !== id) return; if (!LB.el.isConnected) return stopAll(); const t = performance.now(), T = d.frames.length / d.fps, i = Math.floor(((t - t0) / 1000 % T) * d.fps), k = Math.floor((t - t0) / 1000 / T); if (k !== lap) { lap = k; LB.buf = []; }
    if (i !== last) { last = i; const f = d.frames[i]; if (f.w) push(t, f.w, f.n.map(p => [p[0], p[1], p[2] == null ? 1 : p[2]])); drawPose($('lbC'), LB.buf.length ? LB.buf[LB.buf.length - 1].n : null, LB.asp, null, LB.ang); liveNums(t); } requestAnimationFrame(step); }; step();
}


/* ---------- one athlete only ----------
   q = { b: box [x0, y0, x1, y1], c: centre at the hips, s: size (box diagonal) }, all in pixels of the video */
function pbox(n, W, H) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, k = 0;
  for (const p of n) if (p[2] >= .3) { const x = p[0] * W, y = p[1] * H; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; k++; }
  if (k < 6 || x1 - x0 < 2 || y1 - y0 < 2) return null;
  const c = n[23][2] >= .3 && n[24][2] >= .3 ? [(n[23][0] + n[24][0]) / 2 * W, (n[23][1] + n[24][1]) / 2 * H] : [(x0 + x1) / 2, (y0 + y1) / 2];
  return { b: [x0, y0, x1, y1], c, s: Math.hypot(x1 - x0, y1 - y0) };
}
const iou = (a, b) => { const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]); if (w <= 0 || h <= 0) return 0; const i = w * h; return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i); };
// is q the same body as a, gap frames later? Small moves only, and about the same size; the allowance grows while the athlete is hidden
const same1 = (a, q, gap) => Math.hypot(q.c[0] - a.c[0], q.c[1] - a.c[1]) / a.s < Math.min(.8, .3 + .03 * gap) && Math.abs(Math.log(q.s / a.s)) < Math.min(.45, .35 + .005 * gap);
// the part of the picture given to the body model: a square around the athlete, larger while the athlete is lost
function cropOf(a, W, H, lost) {
  if (!a) return [0, 0, W, H];
  const side = Math.max(a.s * (1.5 + Math.min(lost, 30) * .05), Math.min(W, H) * .3), cw = Math.min(W, side), ch = Math.min(H, side);
  return [Math.max(0, Math.min(W - cw, a.c[0] - cw / 2)), Math.max(0, Math.min(H - ch, a.c[1] - ch / 2)), cw, ch];
}
const CR = document.createElement('canvas');
function cropFeed(v, r, max) { const k = Math.min(1, max / Math.max(r[2], r[3])); CR.width = Math.max(16, Math.round(r[2] * k)); CR.height = Math.max(16, Math.round(r[3] * k)); CR.getContext('2d').drawImage(v, r[0], r[1], r[2], r[3], 0, 0, CR.width, CR.height); return CR; }
const uncrop = (n, r, W, H) => n.map(p => [(r[0] + p[0] * r[2]) / W, (r[1] + p[1] * r[3]) / H, p[2]]);
// clothes colour: average colour of the upper body and of the thighs, from the picture given to the model (n in its 0…1 units).
// It tells two people apart who stand at the same place, for example when someone walks in front of the athlete.
const SG = document.createElement('canvas'); SG.width = 4; SG.height = 8;
function sig(src, n) {
  try {
    const sw = src.width, sh = src.height, box = ids => { const P = ids.map(i => n[i]).filter(p => p[2] >= .3); if (P.length < 3) return null; const xs = P.map(p => p[0] * sw), ys = P.map(p => p[1] * sh);
      let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); const mx = (x1 - x0) * .2, my = (y1 - y0) * .15; x0 = Math.max(0, x0 + mx); y0 = Math.max(0, y0 + my); x1 = Math.min(sw, x1 - mx); y1 = Math.min(sh, y1 - my); return x1 - x0 >= 2 && y1 - y0 >= 2 ? [x0, y0, x1 - x0, y1 - y0] : null; };
    const up = box([11, 12, 23, 24]), lo = box([23, 24, 25, 26]); if (!up || !lo) return null;
    const g = SG.getContext('2d', { willReadFrequently: true }); g.drawImage(src, ...up, 0, 0, 4, 4); g.drawImage(src, ...lo, 0, 4, 4, 4); const d = g.getImageData(0, 0, 4, 8).data, m = k => { const c = [0, 0, 0]; for (let i = k * 64; i < k * 64 + 64; i += 4) { c[0] += d[i] / 16; c[1] += d[i + 1] / 16; c[2] += d[i + 2] / 16; } return c; };
    return [...m(0), ...m(1)];
  } catch (e) { return null; }
}
// difference of two clothes colours: mostly the colour itself, a little the brightness (light changes in the nets)
function cdist(a, b) { let d = 0; for (const k of [0, 3]) { const sa = a[k] + a[k + 1] + a[k + 2] + 1, sb = b[k] + b[k + 1] + b[k + 2] + 1; for (let j = 0; j < 3; j++) d += Math.abs(a[k + j] / sa - b[k + j] / sb) * 255; d += Math.abs(sa - sb) / 3 * .15; } return d / 2; }
const CMAX = 45;
// a black picture: the body model forgets the person it was following and looks again
const BL = document.createElement('canvas'); BL.width = BL.height = 64; BL.getContext('2d').fillRect(0, 0, 64, 64);
// everyone in frame i, largest first, without double finds of one body
async function people(pm, v, ff, i, T) {
  await seek(v, (i + .5) / ff); await pm.send(BL, T.ts += 50); const r = await pm.send(feed(v, pm, 960), T.ts += 50), W = v.videoWidth, H = v.videoHeight, L = [];
  ((r && r.all) || (r ? [r] : [])).forEach(x => { const n = toN(x), q = n && pbox(n, W, H); if (q) L.push({ n, q }); });
  // v299: a runner filmed from far away is too small for the model in the whole picture: look again in overlapping squares, closer up
  if (!L.length) { const sd = Math.min(W, H) * .6, nx = Math.max(1, Math.ceil((W - sd) / (sd * .5)) + 1), ny = Math.max(1, Math.ceil((H - sd) / (sd * .5)) + 1);
    for (let y = ny - 1; y >= 0 && !LB.stop; y--) for (let x = 0; x < nx && !LB.stop; x++) { const c = [nx > 1 ? (W - sd) * x / (nx - 1) : 0, ny > 1 ? (H - sd) * y / (ny - 1) : 0, sd, sd]; await pm.send(BL, T.ts += 50); const z = await pm.send(cropFeed(v, c, 512), T.ts += 50);
      ((z && z.all) || (z ? [z] : [])).forEach(p => { const n0 = toN(p), n = n0 && uncrop(n0, c, W, H), q = n && pbox(n, W, H); if (q && Math.min(n[27][2], n[28][2]) > .3) L.push({ n, q }); }); } }
  L.sort((a, b) => b.q.s - a.q.s); return L.filter((x, k) => !L.slice(0, k).some(y => iou(x.q.b, y.q.b) > .6));
}
// returns { i: frame, q: box of the athlete, how } or null when nobody is found. force = always let the coach choose
async function chooseBody(v, ff, N, cfg, force, hint) {
  let pm = null; const T = { ts: 1 };
  try {
    pm = await makePose(cfg, false, 4); let i = 0, L = [];
    for (const f of [0, .25, .5, .75]) { i = Math.min(N - 1, Math.floor(N * f)); L = await people(pm, v, ff, i, T); if (L.length || LB.stop) break; }
    if (LB.stop || !L.length) return null;
    if (L.length === 1 && !force) return { i, q: L[0].q, how: 'one' };
    // a trial recorded here: the athlete who was followed on the live picture, when only one person has that size and height in the picture
    if (hint && !force) { const H = v.videoHeight, m = L.filter(p => Math.abs(p.q.c[1] / H - hint.y) < hint.s * .6 && Math.abs(Math.log(p.q.s / H / hint.s)) < .4); if (m.length === 1) return { i, q: m[0].q, how: 'live' }; }
    return await new Promise(res => {
      const P = LB.pick = { i, L, N, want: -1, busy: false, done: x => { if (LB.pick !== P) return; LB.pick = null; res(x); } };
      P.look = async k => { P.want = k; if (P.busy) return; P.busy = true; try { while (P.want >= 0 && LB.pick === P) { const j = P.want; P.want = -1; const L2 = await people(pm, v, ff, j, T); if (LB.pick !== P) break; P.i = j; P.L = L2; drawPick(); } } finally { P.busy = false; } };
      LB.busy = 'pick'; paint();
    });
  } finally { LB.pick = null; if (pm && pm.close) pm.close(); }
}
function pickGeo(cv) { const W = cv.clientWidth, H = cv.clientHeight, w = Math.min(W, H * LB.asp), h = w / LB.asp; return { w, h, ox: (W - w) / 2, oy: (H - h) / 2, vw: LB.vid.videoWidth || 1, vh: LB.vid.videoHeight || 1 }; }
function drawPick() {
  const P = LB.pick, cv = $('lbC'); if (!P || !cv) return; drawPose(cv, null, LB.asp, null, null); if (!cv.clientWidth) return;
  const G = pickGeo(cv), g = cv.getContext('2d'), X = x => G.ox + x / G.vw * G.w, Y = y => G.oy + y / G.vh * G.h, fz = Math.max(14, G.h / 30);
  P.L.forEach((p, k) => {
    const [x0, y0, x1, y1] = p.q.b; g.setLineDash([7, 5]); g.lineWidth = 3; g.strokeStyle = '#facc15'; g.strokeRect(X(x0) - 6, Y(y0) - 6, X(x1) - X(x0) + 12, Y(y1) - Y(y0) + 12); g.setLineDash([]);
    g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 2; g.lineCap = 'round'; for (const [a, b] of BN) { if (p.n[a][2] < .35 || p.n[b][2] < .35) continue; g.beginPath(); g.moveTo(G.ox + p.n[a][0] * G.w, G.oy + p.n[a][1] * G.h); g.lineTo(G.ox + p.n[b][0] * G.w, G.oy + p.n[b][1] * G.h); g.stroke(); }
    const cx = X(x0) - 6, cy = Y(y0) - 6; g.fillStyle = '#facc15'; g.beginPath(); g.arc(cx, cy, fz * .8, 0, 7); g.fill(); g.fillStyle = '#111'; g.font = '800 ' + fz + 'px Inter,system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(k + 1), cx, cy + 1); g.textAlign = 'start'; g.textBaseline = 'alphabetic';
  });
  pickBar();
}
function pickBar() {
  const P = LB.pick, b = $('lbPkB'); if (!P) return;
  say(P.L.length > 1 ? `${P.L.length} people in this frame. Tap the athlete to analyse, or a number below. If the athlete is hidden here, move the slider.` : P.L.length ? 'One person in this frame. Tap the athlete, or move the slider to check other frames.' : 'Nobody found in this frame. Move the slider to a frame where the athlete is clear.');
  if (b) b.innerHTML = P.L.map((x, k) => `<button class="btn" data-a="pk" data-i="${k}">Athlete ${k + 1}</button>`).join('');
}
function pickTap(ev) {
  const P = LB.pick, cv = $('lbC'); if (!P || !cv) return; const r = cv.getBoundingClientRect(), G = pickGeo(cv), x = (ev.clientX - r.left - G.ox) / G.w * G.vw, y = (ev.clientY - r.top - G.oy) / G.h * G.vh;
  const pad = q => q.s * .04, inside = P.L.filter(p => x >= p.q.b[0] - pad(p.q) && x <= p.q.b[2] + pad(p.q) && y >= p.q.b[1] - pad(p.q) && y <= p.q.b[3] + pad(p.q)).sort((a, b) => (a.q.b[2] - a.q.b[0]) * (a.q.b[3] - a.q.b[1]) - (b.q.b[2] - b.q.b[0]) * (b.q.b[3] - b.q.b[1]));
  const near = P.L.map(p => [p, Math.hypot(p.q.c[0] - x, p.q.c[1] - y)]).sort((a, b) => a[1] - b[1])[0], hit = inside[0] || (near && near[1] < Math.min(G.vw, G.vh) * .2 ? near[0] : null);
  if (!hit) return say('Tap inside one of the yellow boxes.', true); P.done({ i: P.i, q: hit.q, how: 'tap' });
}

/* ---------- record a trial and analyse every frame ---------- */
function record() {
  if (LB.demoOn) { const d = LB.demoD; stopAll(true); return finish(d, null); }
  if (LB.rec) { try { LB.rec.stop(); } catch (e) {} return; } if (!LB.stream) return;
  const mt = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
  if (!window.MediaRecorder) return say('This browser cannot record. Film with the phone camera and use “Choose video”.', true);
  LB.chunks = []; const r = LB.rec = new MediaRecorder(LB.stream, Object.assign({ videoBitsPerSecond: BMCam.bitrate(LB.stream) }, mt ? { mimeType: mt } : {})), t0 = performance.now(), fps = LB.info && LB.info.fps;
  r.ondataavailable = e => { if (e.data && e.data.size) LB.chunks.push(e.data); }; r.onstop = () => { clearInterval(LB.recT); LB.rec = null; const b = new Blob(LB.chunks, { type: r.mimeType || 'video/mp4' }), q = RM() && BMSprint.live.ref; stopAll(true); fromVideo(b, { cam: fps, slow: 1, rec: true, hint: q ? { y: q.c[1] / q.h, s: q.s / q.h } : null }); };
  if (RM()) { LB.buf = []; BMSprint.liveReset(); }
  r.start(250); paint(); LB.recT = setInterval(() => { const s = (performance.now() - t0) / 1000, b = $('lbRec'); if (b) b.textContent = `Stop (${Math.max(0, maxSec() - s).toFixed(0)} s left)`; if (s >= maxSec() && LB.rec === r) r.stop(); }, 200);
}
const seek = (v, t) => new Promise(r => { if (Math.abs(v.currentTime - t) < 1e-6 && !v.seeking) return r(); let d = 0; const go = () => { if (!d) { d = 1; v.removeEventListener('seeked', go); r(); } }; v.addEventListener('seeked', go); v.currentTime = t; setTimeout(go, 1500); });
// go to a time and return the real time of the picture shown there (null when the browser does not tell)
function seekM(v, t) {
  if (!v.requestVideoFrameCallback) return seek(v, t).then(() => null);
  return new Promise(res => { let m = null, d = 0; const h = v.requestVideoFrameCallback((n, q) => { m = q.mediaTime; if (d) fin(); }), fin = () => { if (d === 2) return; d = 2; try { v.cancelVideoFrameCallback(h); } catch (e) {} res(m); }; seek(v, t).then(() => { if (m != null) return fin(); d = 1; setTimeout(fin, 60); }); });
}
// pictures at their real times → evenly spaced frames (straight line between neighbours, no filling of gaps longer than 0.1 s)
function even(got, ff, N, fs, out) {
  let k = 0; const mix = (a, b, u) => a.map((p, i) => p.map((c, q) => c + (b[i][q] - c) * u));
  const t0 = got.length ? got[0].t : 0; for (let i = 0; i < N; i++) { const t = t0 + i / ff; while (k < got.length - 2 && got[k + 1].t <= t) k++; const a = got[k], b = got[k + 1]; let w = null, n = null;
    if (a && b && a.w && b.w && b.t - a.t < .1 && t <= b.t + .5 / ff) { const u = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t || 1))); w = u < .02 ? a.w : u > .98 ? b.w : mix(a.w, b.w, u); n = u < .02 ? a.n : u > .98 ? b.n : mix(a.n, b.n, u); }
    else if (a && a.w && Math.abs(a.t - t) <= .6 / ff) { w = a.w; n = a.n; } else if (b && b.w && Math.abs(b.t - t) <= .6 / ff) { w = b.w; n = b.n; }
    const sh = a && b && a.sh != null && b.sh != null ? a.sh + (b.sh - a.sh) * Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t || 1))) : a && a.sh || 0; out.push({ t: i / fs, w, n, sh }); }
}
// v303: frame rate written in an MP4 or MOV file (the length of every frame), without playing it. 0 = not found
async function boxFps(blob) {
  try {
    const rd = async (a, n) => new DataView(await blob.slice(a, a + n).arrayBuffer()), nm = (d, o) => String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3)); let at = 0, mv = null;
    for (let k = 0; k < 60 && at + 8 <= blob.size; k++) { const h = await rd(at, 16); let n = h.getUint32(0); if (n === 1 && h.byteLength >= 16) n = h.getUint32(8) * 4294967296 + h.getUint32(12); if (nm(h, 4) === 'moov') { if (n > 4e7) return 0; mv = await rd(at, n || blob.size - at); break; } if (n < 8) break; at += n; } if (!mv) return 0;
    const kids = (a, b) => { const L = []; while (a + 8 <= b) { const n = mv.getUint32(a); if (n < 8 || a + n > b) break; L.push([nm(mv, a + 4), a + 8, a + n]); a += n; } return L; }, get = (L, t) => L.find(x => x[0] === t);
    for (const t of kids(8, mv.byteLength).filter(x => x[0] === 'trak')) { const md = get(kids(t[1], t[2]), 'mdia'); if (!md) continue; const K = kids(md[1], md[2]), h = get(K, 'hdlr'), m = get(K, 'mdhd'), mi = get(K, 'minf'); if (!h || !m || !mi || nm(mv, h[1] + 8) !== 'vide') continue;
      const ts = mv.getUint32(m[1] + (mv.getUint8(m[1]) ? 20 : 12)), sb = get(kids(mi[1], mi[2]), 'stbl'), st = sb && get(kids(sb[1], sb[2]), 'stts'); if (!st || !ts) return 0; const n = mv.getUint32(st[1] + 4), D = []; let all = 0; for (let i = 0; i < n && st[1] + 16 + i * 8 <= st[2]; i++) { const c = mv.getUint32(st[1] + 8 + i * 8), d = mv.getUint32(st[1] + 12 + i * 8); if (d > 0) { D.push([d, c]); all += c; } }
      if (all < 10) return 0; D.sort((a, b) => a[0] - b[0]); let q = 0; for (const [d, c] of D) { q += c; if (q >= all * .5) { const f = ts / d; return f > 10 && f < 1000 ? snap(f) : 0; } } }
  } catch (e) { console.warn('frame rate', e); } return 0;
}
const snap = f => { const k = [24, 25, 30, 50, 60, 90, 100, 120, 240].sort((a, b) => Math.abs(a - f) - Math.abs(b - f))[0]; return Math.abs(k - f) / k < .07 ? k : Math.round(f); };
// real frame rate of a video file, from the times of its frames while it plays slowly
function fileFps(v) {
  if (!v.requestVideoFrameCallback) return Promise.resolve(0);
  return new Promise(res => { const T = []; let d = 0; const fin = () => { if (d) return; d = 1; try { v.pause(); v.playbackRate = 1; } catch (e) {} const q = T.slice(1).map((t, i) => t - T[i]).filter(x => x > .0005).sort((a, b) => a - b); if (q.length < 5) return res(0); const f = 1 / q[Math.floor(q.length * .4)]; res(snap(f)); };
    const cb = (n, m) => { T.push(m.mediaTime); if (T.length >= 40) return fin(); v.requestVideoFrameCallback(cb); }; v.requestVideoFrameCallback(cb); v.muted = true; try { v.playbackRate = .125; } catch (e) {} v.play().catch(fin); setTimeout(fin, 5000); });
}
// how far the background moved since the first picture (a coach who turns the phone with the athlete), in picture widths.
// The upper half of the picture is cut into 40 pieces; the movement most pieces agree on counts, so the athlete or a title in the video does not disturb it
function panner() {
  const W = 384, H = 50, NB = 5, BW = 40, S = 16, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d', { willReadFrequently: true }); let key = null, base = 0, last = 0;
  const prof = v => { g.drawImage(v, 0, v.videoHeight * .02, v.videoWidth, v.videoHeight * .53, 0, 0, W, H); const d = g.getImageData(0, 0, W, H).data, P = []; for (let b = 0; b < NB; b++) { const a = new Float32Array(W), o = new Float32Array(W); for (let x = 0; x < W; x++) { let q = 0; for (let y = b * 10; y < b * 10 + 10; y++) { const i = (y * W + x) * 4; q += d[i] + d[i + 1] + d[i + 2]; } a[x] = q / 30; } for (let x = 0; x < W; x++) { let q = 0, n = 0; for (let k = -10; k <= 10; k++) if (x + k >= 0 && x + k < W) { q += a[x + k]; n++; } o[x] = a[x] - q / n; } P.push(o); } return P; };
  return { reset: () => { key = null; base = last = 0; }, add: v => { let P; try { P = prof(v); } catch (e) { return last; } if (!key) { key = P; return 0; }
    const c0 = Math.round((last - base) * W), V = []; for (let b = 0; b < NB; b++) for (let x0 = 0; x0 + BW <= W; x0 += BW) { const A = key[b], B = P[b]; let tx = 0; for (let x = x0; x < x0 + BW; x++) tx += Math.abs(B[x]); if (tx / BW < 2.5) continue; const C = []; for (let s = c0 - S; s <= c0 + S; s++) { let e = 0, n = 0; for (let x = x0; x < x0 + BW; x++) { const q = x - s; if (q < 0 || q >= W) continue; e += Math.abs(B[x] - A[q]); n++; } C.push(n > BW * .7 ? e / n : 1e9); }
      let m = 0; C.forEach((q, i) => { if (q < C[m]) m = i; }); if (m === 0 || m === C.length - 1 || C[m] > tx / BW * .6) continue; const l = C[m - 1], r = C[m + 1], den = l + r - 2 * C[m], u = den > 1e-6 && l < 1e8 && r < 1e8 ? Math.max(-.5, Math.min(.5, .5 * (l - r) / den)) : 0; V.push([c0 - S + m + u, Math.min(30, tx / BW), x0]); }
    if (!V.length) return last; const all = V.reduce((e, q) => e + q[1], 0), grp = c => { const q = V.filter(z => Math.abs(z[0] - c) < 1.2), w = q.reduce((e, z) => e + z[1], 0); return [w, w ? q.reduce((e, z) => e + z[0] * z[1], 0) / w : 0, Math.max(...q.map(z => z[2])) - Math.min(...q.map(z => z[2]))]; };
    let best = [0, 0, 0], mv = [0, 0, 0]; for (const q of V) { const z = grp(q[0]); if (z[0] > best[0]) best = z; if (Math.abs(z[1]) > .8 && z[2] >= W * .4 && z[0] > mv[0]) mv = z; }
    if (Math.abs(best[1]) <= .8 && mv[0] > all * .2) best = mv; /* a title or a logo stands still on a picture that moves */ if (best[0] < all * .2) return last; last = base + best[1] / W; if (Math.abs(best[1]) > 9) { key = P; base = last; } return last; } };
}
async function fromVideo(blob, o) {
  if (LB.busy) return; stopPlay(); LB.busy = 'video'; LB.stop = false; LB.tab = 'live'; LB.blob = blob; LB.vidO = { cam: o.cam, slow: o.slow }; paint(); let pose = null; dropPose(); // one model in memory at a time: phones close pages that use too much
  const v = $('lbV'); if (LB.url) URL.revokeObjectURL(LB.url); LB.url = URL.createObjectURL(blob);
  const job = LB.job = (LB.job || 0) + 1; LB.alive = Date.now(); clearInterval(LB.dog);
  // if nothing at all happens for 90 seconds, say so and free the page
  LB.dog = setInterval(() => { if (LB.job !== job || (LB.busy !== 'video' && LB.busy !== 'pick')) return clearInterval(LB.dog); if (LB.busy === 'pick' || document.hidden) { LB.alive = Date.now(); return; } if (Date.now() - LB.alive < 90000) return; clearInterval(LB.dog); const at = LB.msg.replace(/…$/, ''); LB.job++; LB.busy = ''; LB.pick = null; paint(); say(`The analysis stopped at “${at}”. Close and open the app, then choose the video again. If it stops again, set Tracking to Fastest.`, true); }, 3000);
  const stopped = () => { if (LB.job !== job) throw Object.assign(new Error('Stopped'), { stopped: 1, old: 1 }); if (LB.stop) throw Object.assign(new Error('Stopped'), { stopped: 1 }); };
  try {
    say('Opening the video…'); v.srcObject = null; v.muted = true; v.preload = 'auto';
    await new Promise((r, j) => { const T = setTimeout(() => j(new Error('This video could not be opened.')), 20000); v.onloadeddata = () => { clearTimeout(T); r(); }; v.onerror = () => { clearTimeout(T); j(new Error('This browser cannot read this video. Use MP4 (H.264).')); }; v.src = LB.url; v.load(); }); v.onerror = v.onloadeddata = null;
    let dur = v.duration; if (!isFinite(dur)) { await seek(v, 1e7); dur = isFinite(v.duration) ? v.duration : v.currentTime; await seek(v, 0); }
    say('Measuring the frame rate…'); let ff = await boxFps(blob) || await fileFps(v); const guess = !ff; if (!ff) ff = Math.min(60, o.cam || 30); await seek(v, 0);
    const slow = o.slow || 1, fs = ff * slow, N = Math.min(RM() ? MAXFR * 2.5 : MAXFR, Math.floor(dur * ff), Math.floor(maxSec() * fs)); if (N < 15) throw new Error('The video is too short.');
    loading('Loading body tracking…'); await engine(); LB.asp = v.videoWidth / v.videoHeight; const dg = LB.tune ? LB.tune.dg : LB.dg || '', known = !!dg || DEV.ios, W = v.videoWidth, H = v.videoHeight;
    pose = await makePose({ cx: LB.acc === 'fast' ? 0 : LB.acc === 'best' ? 2 : 1, dg }, false); let use = pose.cfg;
    if (LB.acc === 'auto' || !known) { // time a few real frames, then choose the best model this device can finish in reasonable time
      const time = async () => { const T = []; for (let i = 0; i < 7; i++) { await seek(v, (i + .5) / ff); const q = performance.now(); await pose.send(feed(v, pose, 960), i * 1000 / ff + 1); if (i > 1) T.push(performance.now() - q); } return median(T); };
      let m = await time(); if ((pose.errs || 0) > 3 && pose.both) { const g = pose.cfg; pose.close(); pose = await makePose({ cx: g.cx, dg: other(g.dg) }, false); m = await time(); if (pose.errs > 3) throw new Error('Body tracking does not work in this browser: ' + (pose.err || '') + '. Update the browser and try again.'); LB.dg = pose.cfg.dg; }
      let c = pose.cfg, x = null;
      if (!known && pose.both && m > SMOOTH) { const g = c; pose.close(); pose = await makePose({ cx: g.cx, dg: other(g.dg) }, false); const m2 = pose.cfg.dg !== g.dg ? await time() : 1e9; if (m2 < m) { m = m2; c = pose.cfg; } LB.dg = c.dg; }
      if (LB.acc !== 'auto') x = { cx: c.cx, dg: c.dg }; else if (m * 3.5 * N < 45000 && !DEV.mobile && DEV.tier !== 'low' && !slowNet()) x = { cx: 2, dg: c.dg }; else if (m * N > 150000) x = { cx: 0, dg: c.dg };
      use = x || c;
    }
    pose.close(); pose = null; stopped();
    // who is the athlete? With more than one person in the picture the coach taps the athlete
    say('Looking for the athlete…'); const pk = await chooseBody(v, ff, N, { cx: Math.min(1, use.cx), dg: use.dg }, !!o.force, o.hint); stopped();
    LB.busy = 'video'; paint(); loading('Loading body tracking…');
    pose = await makePose(use, false); // a fresh start: the model needs its frames in time order
    const pan = RM() ? panner() : null, used = pose.cfg.cx, fr = [], got = [], seen = new Set(), t0 = performance.now(), p = pk ? pk.i : 0, step = Math.max(1, Math.round(1000 / ff));
    // a runner passes sky, trees and shadow, and the picture behind the legs mixes into the clothes colour: only a very different colour counts there
    const cmax = skill().kind === 'r' || (pk && pk.how === 'one') ? CMAX * 2.5 : CMAX;
    let lastP = 0, miss = 0, same = 0, done = 0, tsc = 1, ref = null; // ref = the athlete's clothes colour
    // a runner who was lost (behind a post, out of the picture) is looked for again part by part, at the same height and size, so a poster or a spectator is not taken: far away they are too small to be seen in the whole picture
    const tile = (k, w0, h0, a) => { const sd = Math.min(w0, h0, Math.max(Math.min(w0, h0) * .5, a.s * 2)), nx = Math.max(1, Math.ceil((w0 - sd) / (sd * .5)) + 1); return [nx > 1 ? (w0 - sd) * (k % nx) / (nx - 1) : 0, Math.max(0, Math.min(h0 - sd, a.c[1] - sd / 2)), sd, sd]; };
    // follow the athlete from frame `from` in steps of dir; a = the athlete's last box
    const run = async (from, to, dir, a) => {
      let lost = 0, bad = 0, first = null, at = null; if (pan) pan.reset();
      for (let i = from; dir > 0 ? i < to : i > to; i += dir) {
        stopped(); done++;
        // phones do not film at an exactly even speed: use the real time of the picture, and do not analyse the same picture twice
        const mt = miss > 5 ? (await seek(v, (i + .5) / ff), null) : await seekM(v, (i + .5) / ff); if (mt == null) miss++; else miss = 0;
        const key = mt != null ? Math.round(mt * 1e5) : null; if (key != null && seen.has(key)) { same++; continue; } if (key != null) seen.add(key);
        const tt = mt != null ? mt : i / ff, wide = RM() && !!a && lost > 1 && (lost > 12 || (at != null && Math.abs(tt - at) > .35)), cr = wide ? tile(lost, W, H, a) : cropOf(a, W, H, lost), img = cropFeed(v, cr, 720), r = await pose.send(img, tsc += step), w = toW(r), n0 = toN(r);
        const sh = pan ? pan.add(v) : 0, n = w && n0 ? uncrop(n0, cr, W, H) : null, q = n && pbox(n, W, H); let mine = !!q && (!a || same1(a, q, lost + 1) || (wide && Math.max(n[27][2], n[28][2]) > .3 && Math.abs(q.c[1] - a.c[1]) < a.s * .8 && Math.abs(Math.log(q.s / a.s)) < .5));
        if (mine) { const c = sig(img, n0); if (c && ref && cdist(ref, c) > (wide && pk && pk.how !== 'one' ? CMAX : cmax)) mine = false; else if (c) ref = ref ? ref.map((x, k) => x + (c[k] - x) * .1) : c; }
        if (mine) { a = q; at = tt; lost = 0; bad = 0; if (!first) first = q; got.push({ t: tt, w, n, sh }); }
        else { got.push({ t: tt, w: null, n: null, sh }); lost++; if (q && ++bad >= 3) { bad = 0; await pose.send(BL, tsc += step); } } // following someone else: make it look again
        const now = performance.now(); if (now - lastP > 150) { lastP = now; const left = (now - t0) / done * (N - done) / 1000; say(`Analysing every frame: ${done} of ${N} at ${fs} fps · ${MNAME[used]} model · ${pk && pk.how === 'tap' ? 'chosen athlete only' : 'one athlete only'} · about ${Math.ceil(left)} s left`); const b = $('lbBar'); if (b) b.style.width = done / N * 100 + '%'; drawPose($('lbC'), mine ? n : null, LB.asp, null, null); await wait(0); }
      }
      return first;
    };
    const first = await run(p, N, 1, pk ? pk.q : null);
    if (p > 0) { await pose.send(BL, tsc += step); await run(p - 1, -1, -1, first || pk.q); } // then backwards from the chosen frame to the start
    got.sort((x, y) => x.t - y.t); even(got, ff, N, fs, fr); o.used = used; o.same = same / N;
    // Auto learns: the recording holds fewer pictures than the camera promised → the next start uses the rate that is really kept
    if (o.rec && LB.fpsMode === 'auto' && o.cam) { const real = Math.min(ff, got.length / Math.max(.5, dur)); if (real < o.cam * .85) { const f = BMCam.learn(Math.max(60, real)); if (f) toast(`This ${DEV.kind} keeps about ${Math.round(real)} fps while recording. Auto uses ${f} fps from now on.`); } }
    LB.busy = ''; finish({ fps: fs, aspect: LB.asp, frames: fr, source: 'video' }, { ff, slow, cam: o.cam, rec: !!o.rec, cut: N < Math.floor(dur * ff) - 1, guess, used: o.used, same: o.same, pics: got.length / N, lock: pk ? pk.how : 'auto' });
  } catch (e) { if (e.old || LB.job !== job) return; LB.busy = ''; LB.pick = null; v.removeAttribute('src'); v.load(); paint(); say(e.stopped ? '' : e.message || String(e), !e.stopped); }
  finally { if (pose && pose.close) pose.close(); }
}
// the skeleton on the result video: steady, with no delay (filtered forwards and backwards), single stray points removed.
// Display only: the numbers come from the engine's own filtering.
function smoothView(frames, fs, kind) {
  const X = window.BioEngine, out = frames.map(f => f.n ? f.n.map(p => [p[0], p[1], p[2] == null ? 1 : p[2]]) : null); if (!X || !X.lp || out.length < 5) return out;
  const fc = Math.min(Math.max(6, KIND[kind][1]), fs * .4), med = a => a.map((v, i) => i && i < a.length - 1 && ok(v) && ok(a[i - 1]) && ok(a[i + 1]) ? [a[i - 1], v, a[i + 1]].sort((x, y) => x - y)[1] : v);
  for (let j = 0; j < 33; j++) for (let k = 0; k < 2; k++) { const y = X.lp(med(out.map(f => f ? f[j][k] : null)), fc, fs); out.forEach((f, t) => { if (f && ok(y[t])) f[j][k] = y[t]; }); }
  return out;
}
function finish(d, src) {
  const got = d.frames.filter(f => f.w).length; if (got < d.frames.length * .5) { paint(); if (src && src.pics < .6) return say(`This device recorded only ${Math.round(src.pics * 100)} % of the pictures, so the run cannot be measured. Close other apps and record again, or film with the phone camera and use “Choose video”.`, true); return say(`The body was found in only ${Math.round(got / d.frames.length * 100)} % of the frames. Film one athlete, whole body in view, in good light.`, true); }
  try { const sk = skill(); LB.res = summarise(d, analyse(d, sk), sk); LB.res.src = src; { const q = d.frames.map(f => f.sh || 0), r = Math.max(...q) - Math.min(...q); if (src && r > .025) LB.res.pan = window.BioEngine.lp(q, Math.min(5, d.fps * .2), d.fps); } LB.res.view = smoothView(d.frames, LB.res.fs, sk.kind); LB.res.demo = !src; LB.res.aid = LB.aid; if (LB.test && src) { LB.res.test = Object.assign({}, LB.test); LB.res.aid = LB.test.aid; } LB.res.m = LB.m; LB.res.h = LB.h; LB.res.runs = sk.kind === 'r' || travels(d); if (src) LB.res.sprint = { cal: src.rec && window.BMSprint ? BMSprint.liveCal(d.aspect) : null, tap: '', r: null }; } catch (e) { console.warn(e); paint(); return say('The movement could not be analysed: ' + (e.message || e), true); }
  LB.cur = 0; LB.series = LB.res.sk.keys[0]; LB.kser = 'grf'; LB.tab = 'res'; paint();
  if (window.BMSprint && BMSprint.run2(LB.res)) { const R = LB.res; setTimeout(() => { if (LB.res === R && LB.tab === 'res' && !playV && !playT && !LB.cur && !BMSprint.S(R).tap && LB.el.isConnected) play(); }, 600); } // the replay starts by itself
}
// does the athlete run through the picture? Then the sprint numbers are shown, whatever skill was chosen
function travels(d) {
  const P = d.frames.filter(f => f.n).map(f => { const n = f.n; return [(n[23][0] + n[24][0]) / 2 * d.aspect, Math.max(n[27][1], n[28][1]) - (n[11][1] + n[12][1]) / 2]; }); if (P.length < 10) return false;
  const h = median(P.map(p => p[1])), xs = P.map(p => p[0]).sort((a, b) => a - b), w = xs[Math.floor(xs.length * .97)] - xs[Math.floor(xs.length * .03)]; return h > 0 && w / h > 2;
}

/* ---------- screens ---------- */
const CSS = `<style>.lb{display:grid;gap:14px}.lb h3{margin:0 0 8px}.lb h3 .muted{font:400 13px Inter,sans-serif}.lb-tabs{display:flex;gap:8px;flex-wrap:wrap}.lb-tabs button{border:1px solid var(--line);background:var(--card);border-radius:99px;padding:9px 16px;font-weight:600;cursor:pointer}.lb-tabs button.on{background:var(--accent);border-color:var(--accent);color:#fff}
.lb-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;align-items:end}.lb-form label{font-size:13px;color:var(--muted);display:block;margin:0}.lb-form select,.lb-form input{width:100%;margin-top:4px;font-size:16px;color:var(--text)}
.lb-main{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:14px;align-items:start}@media(max-width:900px){.lb-main{grid-template-columns:minmax(0,1fr)}}
.lb-stage{position:relative;background:#0b0f16;border-radius:14px;overflow:hidden;height:min(62vh,560px)}.lb-stage video,.lb-stage canvas{position:absolute;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;border-radius:0;object-fit:contain}.lb-chips{position:absolute;left:8px;top:8px;right:8px;display:flex;gap:6px;flex-wrap:wrap}.lb-chips span{background:rgba(0,0,0,.7);color:#fff;font-size:13px;font-weight:600;border-radius:99px;padding:4px 10px}
.lb-empty{position:absolute;inset:0;display:grid;place-content:center;text-align:center;color:#cbd5e1;padding:24px;gap:6px}.lb-empty b{color:#fff;font-size:18px}.lb-act{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.lb-act .btn{min-height:44px}.lb-bar{height:6px;background:var(--line);border-radius:9px;overflow:hidden;margin-top:8px}.lb-bar i{display:block;height:100%;width:0;background:var(--accent)}
.lb-tb>div{display:grid;grid-template-columns:minmax(0,1.7fr) 1fr 1fr .9fr;gap:6px;padding:7px 4px;border-bottom:1px solid var(--line);align-items:baseline;font-size:14px}.lb-tb.five>div{grid-template-columns:minmax(0,1.5fr) repeat(4,1fr)}.lb-tb b{font-variant-numeric:tabular-nums}.lb-tb .lb-h{font-size:12.5px;color:var(--muted)}.lb-tb .key>span:first-child{font-weight:700}.lb-tb small{display:block;color:var(--muted);font-weight:400}.lb-tb .in{background:color-mix(in srgb,#16a34a 14%,transparent)}.lb-tb .out{background:color-mix(in srgb,#dc2626 11%,transparent)}
.lb-kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(98px,1fr));gap:8px;margin-bottom:8px}.lb-kpi>div{background:var(--card2);border:1px solid var(--line);border-radius:12px;padding:10px}.lb-kpi b{display:block;font:700 24px "Space Grotesk",Inter,sans-serif;font-variant-numeric:tabular-nums}.lb-kpi span{font-size:12.5px;color:var(--muted)}.lb-leg{display:flex;gap:14px;font-size:13px;flex-wrap:wrap;margin-top:4px}.lb-leg i{display:inline-block;width:16px;height:4px;border-radius:3px;margin-right:6px;vertical-align:middle}.lb-note{border:1px solid var(--line);background:var(--card2);border-radius:12px;padding:10px 12px;font-size:14px;margin:0}
.lb-fsm{position:fixed;inset:0;z-index:2147483000;background:var(--bg,#0b0f16);overflow:auto;box-sizing:border-box;padding:max(10px,env(safe-area-inset-top)) max(10px,env(safe-area-inset-right)) max(10px,env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-left))}.lb-fsm .lb>:not(.lb-fsw){display:none}
.lb-fsm .lb-fsw{grid-template-columns:minmax(0,2.4fr) minmax(280px,1fr)}@media(max-width:900px){.lb-fsm .lb-fsw{grid-template-columns:minmax(0,1fr)}}.lb-fsm .lb-fsc .lb-stage{height:calc(100vh - 190px);height:calc(100dvh - 190px);min-height:240px}</style>`;
const opt = (L, c) => L.map(([v, l]) => `<option value="${E(v)}"${String(v) === String(c) ? ' selected' : ''}>${E(l)}</option>`).join('');
const sel = (id, l, L, c, dis) => `<label>${l}<select id="${id}"${dis ? ' disabled' : ''}>${opt(L, c)}</select></label>`;
// Auto = the fastest rate this device really keeps, measured at the first start. The list holds only what the camera offers, once that is known
const fpsList = () => { const top = LB.maxF || 0, L = [60, 90, 120, 240].filter(f => f === 60 || !top || f <= top + 1 || (LB.fpsMode === 'manual' && f === LB.fps)); return [['auto', `Auto: best for this ${DEV.kind}${LB.fpsMode === 'auto' && LB.info ? ` (${LB.info.fps} fps)` : ''}`], ...L.map(f => [f, f + ' fps'])]; };
const devLine = lock => { const i = LB.info; return `<p class="muted" style="margin:10px 0 0;font-size:14px"><b>This ${E(DEV.kind)}:</b> ${i ? `camera ${i.width}×${E(i.height)} at ${i.fps} fps${LB.maxF ? `, up to ${LB.maxF} fps offered` : ''}${i.fps < 55 ? '. Below 60 fps: film with the camera app at 60 fps or more and use “Choose video”' : ''}` : 'the best frame rate is measured when the camera starts'}. ${lock || !i ? '' : '<button type="button" class="btn sm" data-a="retune">Measure again</button>'}</p>`; };
function setup() {
  const sk = skill(), lock = !!(LB.busy || LB.rec), T = LB.test && window.BMSprint;
  if (T) return `<div>${BMSprint.head(LB.test)}<div class="lb-form">${sel('lbFm', 'Frame rate', fpsList(), LB.fpsMode === 'manual' ? LB.fps : 'auto', lock)}${sel('lbFc', 'Camera', [['environment', 'Back camera'], ['user', 'Front camera']], LB.facing, lock)}${sel('lbAc', 'Tracking', [['auto', 'Auto (this device)'], ['fast', 'Fastest'], ['best', 'Most accurate']], LB.acc, lock)}</div>${devLine(lock)}</div>`;
  return `<div class="card"><div class="lb-form">${sel('lbSp', 'Sport', [['all', 'General movements'], ...CO_LIST.map(x => [x[0], x[1]])], LB.sp, lock)}${sel('lbSk', 'Skill', skillsOf(LB.sp).map(x => [x.n, x.n]), sk.n, lock)}${sel('lbAt', 'Athlete', [['', 'No athlete chosen'], ...athletes().map(a => [a.id, a.name])], LB.aid, lock)}
   <label>Height (cm)<input id="lbH" type="number" min="90" max="230" value="${E(LB.h)}"></label><label>Body mass (kg)<input id="lbM" type="number" min="15" max="250" value="${E(LB.m)}"></label></div>
   <div class="lb-form" style="margin-top:12px">${sel('lbFm', 'Frame rate', fpsList(), LB.fpsMode === 'manual' ? LB.fps : 'auto', lock)}${LB.fpsMode === 'manual' ? sel('lbSz', 'Picture size', [['720', 'HD 720p'], ['1080', 'Full HD 1080p']], LB.size, lock) : ''}${sel('lbFc', 'Camera', [['environment', 'Back camera'], ['user', 'Front camera']], LB.facing, lock)}${sel('lbAc', 'Tracking', [['auto', 'Auto (this device)'], ['fast', 'Fastest'], ['best', 'Most accurate']], LB.acc, lock)}</div>
   <p class="muted" style="margin:10px 0 0;font-size:14px">${VIEW[sk.view]}. Works from ${KIND[sk.kind][2]} fps; a higher rate gives finer times. ${LB.info && LB.info.maxFps ? `This camera offers up to ${LB.info.maxFps} fps in the browser.` : ''}</p><p class="muted" style="margin:6px 0 0;font-size:14px"><b>This device:</b> <span id="lbDev">${E(devText())}</span>${LB.tune && !lock ? ' <button class="btn sm" data-a="retune">Measure again</button>' : ''}</p></div>`;
}
function liveScreen() {
  const on = !!LB.stream || LB.demoOn, vid = LB.busy === 'video', P = LB.busy === 'pick' && LB.pick;
  return setup() + `<div class="lb-main lb-fsw"${LB.test && !LB.stream && !LB.demoOn ? ' style="grid-template-columns:minmax(0,1fr)"' : ''}><div class="card lb-fsc"><div id="lbStage"></div>${P ? `<input type="range" id="lbPk" min="0" max="${P.N - 1}" value="${E(P.i)}" aria-label="Frame to choose the athlete in" style="width:100%;margin-top:10px;padding:0">` : ''}<p id="lbMsg" class="muted" style="margin:10px 0 0;min-height:22px" role="status"></p>${vid ? '<div class="lb-bar"><i id="lbBar"></i></div>' : ''}
   ${P ? '<div class="lb-act" id="lbPkB"></div>' : ''}<div class="lb-act">${LB.busy ? (P ? '<button class="btn" data-a="pkBig">Use the largest person</button>' : '') + '<button class="btn" data-a="stop">Cancel</button>' : on ? `<button class="btn pri" id="lbRec" data-a="rec">${LB.demoOn ? 'Analyse this sample' : LB.rec ? 'Stop' : 'Record trial'}</button><button class="btn" data-a="stop">${LB.demoOn ? 'Stop sample' : 'Camera off'}</button><button class="btn" data-a="zero">Reset repetitions</button>` : `<button class="btn pri" data-a="start">Start camera</button><button class="btn" data-a="file">Choose video</button><button class="btn" data-a="demo">Show sample</button>`}${fsBtn()}<input type="file" id="lbFile" accept="video/*" hidden></div>
   ${on || LB.busy ? '' : `<div class="lb-form" style="margin-top:12px">${sel('lbSl', 'Chosen video was filmed in', [[1, 'Normal speed'], [2, 'Slow motion, slowed 2×'], [4, 'Slow motion, slowed 4×'], [8, 'Slow motion, slowed 8×']], LB.slow)}</div>`}${LB.busy ? '' : RM() ? BMSprint.liveBar() : window.BMSprint && !LB.demoOn ? '<div class="lb-note" style="margin-top:12px">Speed, step length, foot contacts and split times are shown for running. <button class="btn sm" data-a="torun">Switch to running</button></div>' : ''}</div>${LB.test && !LB.stream && !LB.demoOn ? '' : '<div class="card" id="lbNums"></div>'}</div>`;
}
const pct = (l, r) => ok(l) && ok(r) ? Math.round(asym(l, r)) + ' %' : '–';
function resScreen() {
  const R = LB.res; if (!R) return '<div class="card"><p class="muted" style="margin:0">No result yet. Record a trial, choose a video or open the sample on the Live tab.</p></div>';
  const a = (db.athletes || []).find(x => x.id === R.aid), k = R.kin, ref = store().bio.find(x => x.ref && x.aid === R.aid && x.sp === R.sp && x.sk === R.sk.n), low = R.fs < KIND[R.sk.kind][2] * .95 && ['j', 'r', 'f'].includes(R.sk.kind), js = [...R.sk.keys, ...ALLJ.filter(j => !R.sk.keys.includes(j))];
  const why = []; if (low) why.push(`${R.fs} fps is low for this skill: peak speeds and contact times can be missed. Aim for ${KIND[R.sk.kind][2]} fps.`); if (R.tracked < .95) why.push(`The body was found in ${Math.round(R.tracked * 100)} % of the frames.`); if (R.src && R.src.cut) why.push(`Only the first ${(R.d.frames.length / R.fs).toFixed(1)} s were analysed.`); if (R.src && R.src.same > .25) why.push(`About ${Math.round(R.src.same * 100)} % of the frames were repeats: the camera delivered fewer pictures than ${R.src.ff} a second. More light often helps.`); if (R.src && R.src.guess) why.push('This browser could not measure the frame rate of the video; times and speeds can be wrong.'); if (R.src && R.src.cam && R.src.ff < R.src.cam * .85) why.push(`The camera was set to ${R.src.cam} fps but the recording holds ${R.src.ff} fps.`); if (R.wild) why.push('Forces are not shown: this video gives values that are not possible for a person. A closer, sharper picture helps.'); if (R.sp === 'weightlifting') why.push('The weight of the barbell is not included in the forces.');
  const kc = { grf: ['Ground reaction force', [{ v: k && k.tot, c: TCOL, n: 'Both feet' }, { v: R.A.K.grf_L, c: LCOL, n: 'Left' }, { v: R.A.K.grf_R, c: RCOL, n: 'Right' }], '× body weight'] }; ['knee', 'hip', 'ankle'].forEach(q => { kc[q] = [q[0].toUpperCase() + q.slice(1) + ' moment', [{ v: R.A.K[q + '_mom_L'], c: LCOL, n: 'Left' }, { v: R.A.K[q + '_mom_R'], c: RCOL, n: 'Right' }], 'Nm per kg']; });
  const j = LB.series, sv = j === 'trunk' ? [{ v: R.ser.trunk.L, c: TCOL, n: 'Trunk' }] : [{ v: R.ser[j].L, c: LCOL, n: 'Left' }, { v: R.ser[j].R, c: RCOL, n: 'Right' }];
  const t1 = Math.max(...R.seq.map(s => s.t || 0));
  const vc = `<div class="card lb-fsc"><div class="lb-stage" id="lbRS"><canvas id="lbRC"></canvas></div><input type="range" id="lbCur" min="0" max="${R.d.frames.length - 1}" value="${E(LB.cur)}" aria-label="Frame" style="width:100%;margin-top:10px;padding:0"><div class="lb-act" style="align-items:center"><button class="btn" data-a="prev">− 1 frame</button><button class="btn" data-a="play">Play / pause</button><button class="btn" data-a="next">+ 1 frame</button>${fsBtn()}<span id="lbT" class="muted"></span></div>${window.BMSprint ? BMSprint.player(R) : ''}</div>`;
  if (R.test && window.BMSprint) return `<div class="lb-fsw">${vc}</div>` + BMSprint.card(R) + (R.src && LB.blob ? '<div class="lb-act"><button class="btn" data-a="rebody">Choose another athlete in the video</button></div>' : '');
  return `<div class="card"><h3>${E(R.sk.n)} · ${E(spName(R.sp))}</h3><p class="muted" style="margin:0 0 10px">${R.demo ? 'Sample movement, not a real athlete' : E(a ? a.name : 'No athlete chosen')} · ${R.d.frames.length} frames at ${R.fs} fps · tracking quality ${E(R.A.qualityLabel)} (${R.A.quality}/100)${R.src && R.src.used != null ? ' · ' + MNAME[R.src.used] + ' model' : ''}${R.src && R.src.lock ? ' · ' + ({ tap: 'locked on the athlete you chose', largest: 'locked on the largest person', one: 'locked on the only person in view', live: 'locked on the athlete followed live', auto: 'locked on one person' })[R.src.lock] : ''}</p>
   <div class="lb-kpi">${R.sk.keys.slice(0, 2).map(q => { const x = R.joints[q]; return x.L ? `<div><b>${Math.round(Math.max(x.L.max, x.R.max))}°</b><span>peak ${JN[q].toLowerCase()}</span></div>` : ''; }).join('')}${k ? `<div><b>${k.grf.toFixed(2)}</b><span>× BW peak force (${Math.round(k.grf * R.m * 9.81)} N)</span></div>` : ''}${R.jumps.length ? `<div><b>${Math.max(...R.jumps.map(q => q.heightFT)).toFixed(1)}</b><span>cm jump height (flight time)</span></div>` : ''}${R.sk.kind === 'f' ? `<div><b>${f1(R.seq[R.seq.length - 1].v, 1)}</b><span>m/s ${E(R.seq[R.seq.length - 1].n.toLowerCase())} peak speed</span></div>` : ''}</div>
   ${why.length ? `<p class="lb-note">${why.map(E).join(' ')}</p>` : ''}<div class="lb-act"><button class="btn pri" data-a="save">${R.saved ? 'Saved' : 'Save numbers'}</button><button class="btn" data-a="new">New trial</button><button class="btn" data-a="targets">Set target angles</button>${R.src && LB.blob ? '<button class="btn" data-a="rebody">Choose another athlete</button>' : ''}</div></div>${window.BMSprint && BMSprint.isRun(R) ? BMSprint.card(R) : ''}
  <div class="lb-main lb-fsw">${vc}
   <div class="card"><div class="lb-form"><label>Kinematics graph<select id="lbSer">${opt(ALLJ.map(q => [q, JN[q]]), j)}</select></label></div>${chart(sv, R.fs, 'degrees', 'a')}${k ? `<div class="lb-form" style="margin-top:14px"><label>Kinetics graph<select id="lbKs">${opt(Object.entries(kc).map(([q, x]) => [q, x[0]]), LB.kser)}</select></label></div>${chart(kc[LB.kser][1], R.fs, kc[LB.kser][2], 'k')}` : ''}</div></div>
  <div class="card"><h3>Kinematics <span class="muted">largest angle, range and speed</span></h3><div class="lb-tb five"><div class="lb-h"><span>Joint</span><span>Max L / R</span><span>Range L / R</span><span>Speed L / R (°/s)</span><span>Side diff.</span></div>${js.map(q => { const x = R.joints[q], t = store().bioT[R.sp + '|' + R.sk.n + '|' + q], one = q === 'trunk'; if (!x.L || !x.R) return ''; const m = one ? x.L.max : (x.L.max + x.R.max) / 2, c = t ? (m >= t[0] && m <= t[1] ? ' in' : ' out') : '', o = ref && ref.j && ref.j[q]; const two = f => one ? f1(x.L[f]) : f1(x.L[f]) + ' / ' + f1(x.R[f]); return `<div class="${R.sk.keys.includes(q) ? 'key' : ''}${c}"><span>${JN[q]}${t ? `<small>Target ${t[0]}–${t[1]}°</small>` : ''}${o ? `<small>Reference ${o[0]}${one ? '' : ' / ' + o[1]}°</small>` : ''}</span><b>${two('max')}</b><b>${two('rom')}</b><b>${two('vel')}</b><span>${one ? '' : pct(x.L.rom, x.R.rom)}</span></div>`; }).join('')}</div></div>
  <div class="lb-main"><div class="card"><h3>Kinetics <span class="muted">estimate from video</span></h3>${k ? `<div class="lb-tb"><div class="lb-h"><span>Peak</span><span>Left</span><span>Right</span><span>Side diff.</span></div>${[['Vertical force (× BW)', k.grfL, k.grfR, 2], ['Vertical force (N)', k.grfL * R.m * 9.81, k.grfR * R.m * 9.81, 0], ['Knee moment (Nm/kg)', ...k.knee, 2], ['Hip moment (Nm/kg)', ...k.hip, 2], ['Ankle moment (Nm/kg)', ...k.ankle, 2]].map(([n, l, r, dg]) => `<div><span>${n}</span><b style="color:${LCOL}">${f1(l, dg)}</b><b style="color:${RCOL}">${f1(r, dg)}</b><span>${pct(l, r)}</span></div>`).join('')}</div>${R.jumps.length ? `<div class="lb-tb" style="margin-top:12px"><div class="lb-h"><span>Jump</span><span>Height</span><span>Flight</span><span>Landing</span></div>${R.jumps.map((q, i) => `<div><span>Jump ${i + 1}</span><b>${q.heightFT} cm</b><b>${Math.round(q.flight * 1000)} ms</b><span>${q.landingGRF == null ? '–' : q.landingGRF + ' BW'}</span></div>`).join('')}</div>` : ''}<p class="muted" style="margin:10px 0 0;font-size:14px">Calculated from how the body mass accelerates. Not a force-plate reading. Use it to follow the same athlete with the same camera position, not for diagnosis or injury prediction.</p>` : R.wild ? '<p class="muted" style="margin:0">Not shown: the values from this video are not possible for a person.</p>' : '<p class="muted" style="margin:0">Not calculated for this skill: the feet on the floor do not carry the whole body here, so video alone cannot give the force. A force sensor is needed.</p>'}</div>
   ${R.sk.kind !== 'f' ? '' : `<div class="card"><h3>Order of peak speeds</h3><div class="lb-tb"><div class="lb-h"><span>Body part</span><span>Peak m/s</span><span>At</span><span>Before last</span></div>${R.seq.map(s => `<div><span>${E(s.n)}</span><b>${f1(s.v, 1)}</b><b>${f1(s.t, 2)} s</b><span>${ok(s.t) ? Math.round((t1 - s.t) * 1000) + ' ms' : '–'}</span></div>`).join('')}</div><p class="muted" style="margin:10px 0 0;font-size:14px">In throws, strikes and kicks the peaks normally run from the hips outwards. Film one repetition for this table.</p></div>`}</div>`;
}
function histScreen() {
  const L = store().bio.slice().reverse().filter(x => !LB.aid || x.aid === LB.aid);
  return (window.BMSprint ? BMSprint.progress(LB.aid) : '') + `<div class="card"><h3>Saved trials</h3><div class="lb-form" style="margin-bottom:10px;max-width:320px">${sel('lbAt', 'Athlete', [['', 'All athletes'], ...athletes().map(a => [a.id, a.name])], LB.aid)}</div>${L.length ? L.map(x => { const a = (db.athletes || []).find(q => q.id === x.aid); return `<div style="border-top:1px solid var(--line);padding:12px 0"><b>${E(x.sk)} · ${E(spName(x.sp))}</b><div class="muted">${E(a ? a.name : 'Athlete not found')} · ${E(x.d)} · ${E(x.fps)} fps · quality ${E(x.q)}/100</div><div style="margin:4px 0">${Object.entries(x.j || {}).slice(0, 3).map(([q, v]) => `${E(JN[q] || q)} ${E(v[0])}° / ${E(v[1])}°`).join(' · ')}${x.grf ? ` · peak force ${E(x.grf)} × BW` : ''}${x.jump ? ` · jump ${E(x.jump)} cm` : ''}</div><div class="lb-act" style="margin-top:6px"><button class="btn sm" data-a="ref" data-i="${E(x.id)}">${x.ref ? 'Reference ✓' : 'Use as reference'}</button><button class="btn sm danger" data-a="del" data-i="${E(x.id)}">Delete</button></div></div>`; }).join('') : '<p class="muted" style="margin:0">No saved trials yet.</p>'}</div>`;
}
function paint() {
  const e = LB.el; if (!e) return; const v = LB.vid;
  e.innerHTML = CSS + `<div class="lb"><div class="lb-tabs" role="tablist">${(LB.test ? [['live', 'Film'], ['res', 'Result']] : [['live', 'Live'], ['res', 'Result'], ['hist', 'Saved trials']]).map(([k, l]) => `<button role="tab" aria-selected="${LB.tab === k}" class="${LB.tab === k ? 'on' : ''}" data-t="${k}">${l}</button>`).join('')}</div>${LB.tab === 'live' ? liveScreen() : LB.tab === 'res' ? resScreen() : histScreen()}</div>`;
  const s = $('lbStage'); if (s) { s.className = 'lb-stage'; const c = document.createElement('canvas'); c.id = 'lbC'; const h = document.createElement('div'); h.className = 'lb-chips'; h.id = 'lbChips'; s.append(v, c, h); v.style.display = LB.stream || LB.busy ? '' : 'none';
    if (LB.busy === 'pick') { c.style.cursor = 'pointer'; c.setAttribute('aria-label', 'Tap the athlete'); }
    if (!LB.stream && !LB.busy && !LB.demoOn) { const q = document.createElement('div'); q.className = 'lb-empty'; q.innerHTML = '<b>Camera is off</b><span>Phone on a tripod, one athlete, whole body and both feet in the picture.</span>'; s.append(q); } else if (LB.stream) v.play().catch(() => {}); drawLive(); if (LB.stream || LB.demoOn) { /* chips are filled by drawLive */ } else h.innerHTML = ''; const m = $('lbMsg'); if (m) m.textContent = LB.msg; }
  const rs = $('lbRS'); if (rs) { rs.prepend(v); v.style.display = LB.res && LB.res.src && v.getAttribute('src') ? '' : 'none'; }
  v.style.opacity = rs && window.BMSprint && BMSprint.run2(LB.res) ? '0' : LB.stream && RM() ? '0' : ''; // running: the video is drawn on the canvas, with the zoom and the chosen drawings // the video itself under the skeleton
  if (LB.busy === 'pick') drawPick(); else if ($('lbRC')) showFrame();
  if (window.BMSprint) BMSprint.wire();
}
/* ---------- full screen ----------
   The page itself fills the screen (works on every phone); where the browser allows it, the screen also hides its own bars.
   Video, skeleton, slider, play, frame buttons and the graphs keep working. */
const fsBtn = () => `<button class="btn" data-a="fs">${LB.fs ? 'Exit full screen' : 'Full screen'}</button>`;
function fullScreen(on) {
  const e = LB.el, d = document; if (!e) return; if (on == null) on = !LB.fs; LB.fs = on; e.classList.toggle('lb-fsm', on);
  const cur = d.fullscreenElement || d.webkitFullscreenElement;
  try { const f = on ? !cur && (e.requestFullscreen || e.webkitRequestFullscreen) : cur === e && (d.exitFullscreen || d.webkitExitFullscreen); if (f) { const q = f.call(on ? e : d); if (q && q.catch) q.catch(() => {}); } } catch (x) {}
  e.querySelectorAll('[data-a="fs"]').forEach(b => { b.textContent = on ? 'Exit full screen' : 'Full screen'; }); [60, 400].forEach(t => setTimeout(redraw, t));
}
function redraw() { if (!LB.el || !LB.el.isConnected) return; if (LB.busy === 'pick') drawPick(); else if ($('lbRC') && !playV) showFrame(); }

/* ---------- result video: frame by frame, and play ----------
   Play lets the video itself run and draws the skeleton of the frame on screen (no jump per frame, so nothing gets stuck).
   Paused, the slider and the frame buttons ask for one jump at a time; a new wish replaces an old one that has not started. */
let playT = 0, playV = 0, playW = 0, playN = 0, seekQ = -1, seeking = false;
function frameUI(i) {
  const R = LB.res, T = $('lbT'); if (T) T.textContent = `Frame ${i + 1} of ${R.d.frames.length} · ${(i / R.fs).toFixed(3)} s`; const s = $('lbCur'); if (s && +s.value !== i) s.value = i;
  LB.el.querySelectorAll('svg[data-g]').forEach(g => { const x = +g.dataset.l + i / (R.d.frames.length - 1) * g.dataset.w, l = g.querySelector('.lb-cur'); l.setAttribute('x1', x); l.setAttribute('x2', x); });
}
function drawFrame(i) {
  const R = LB.res, c = $('lbRC'); if (!R || !c) return; if (window.BMSprint && BMSprint.screen(c, R, i)) return; const f = R.d.frames[i], A = { L: {}, R: {} }; ALLJ.forEach(j => ['L', 'R'].forEach(s => { A[s][j] = R.ser[j][s][i]; }));
  drawPose(c, R.view ? R.view[i] : f.n && f.n.map(p => [p[0], p[1], p[2] == null ? 1 : p[2]]), R.d.aspect, null, A); 
}
function showFrame() {
  const R = LB.res; if (!R || !$('lbRC')) return; const i = LB.cur, v = LB.vid; frameUI(i);
  if (!(R.src && v.getAttribute('src'))) return drawFrame(i);
  const ff = R.src.ff; if (!seeking && Math.abs(v.currentTime - (i + .5) / ff) < .3 / ff) return drawFrame(i);
  seekQ = i; if (seeking) return; seeking = true;
  (async () => { try { while (seekQ >= 0 && LB.res === R) { const k = seekQ; seekQ = -1; await seek(v, (k + .5) / ff); if (LB.res === R && !playV) drawFrame(k); } } finally { seeking = false; } })();
}
function stopPlay() { if (playT) clearInterval(playT); if (playW) clearInterval(playW); playT = playW = 0; if (playV) { playV = 0; try { LB.vid.pause(); } catch (e) {} } }
function play() {
  if (playT || playV) return stopPlay(); const R = LB.res, v = LB.vid; if (!R) return; const N = R.d.frames.length, gone = () => !$('lbRC') || LB.res !== R || !LB.el.isConnected;
  if (R.src && v.getAttribute('src') && v.requestVideoFrameCallback) {
    const ff = R.src.ff, last = (N - .5) / ff, id = playV = ++playN;
    // v300: a video that ends before its last picture is reported used to stay stuck there: start again from the beginning
    let back = 0; const again = () => { if (back) return; back = 1; v.pause(); seek(v, .5 / ff).then(() => { back = 0; if (playV !== id) return; LB.cur = 0; frameUI(0); drawFrame(0); v.requestVideoFrameCallback(tick); v.play().catch(stopPlay); }); };
    playW = setInterval(() => { if (playV !== id) return; if (gone()) stopPlay(); else if (v.ended) again(); }, 300);
    const tick = (now, m) => {
      if (playV !== id) return; if (gone()) return stopPlay();
      const mt = m && m.mediaTime != null ? m.mediaTime : v.currentTime, i = Math.max(0, Math.min(N - 1, Math.floor(mt * ff))); LB.cur = i; frameUI(i); drawFrame(i);
      if (mt < last && !v.ended) return v.requestVideoFrameCallback(tick);
      again(); // back to the start, and on
    };
    if (LB.cur >= N - 1) LB.cur = 0; seekQ = -1;
    (async () => { while (seeking) await wait(30); if (playV !== id) return; await seek(v, (LB.cur + .5) / ff); if (playV !== id) return; v.muted = true; try { v.playbackRate = window.BMSprint && BMSprint.run2(R) ? Math.max(.0625, Math.min(16, BMSprint.O.rate * (R.src.slow || 1))) : ff > 60 ? .5 : 1; } catch (e) {} v.requestVideoFrameCallback(tick); v.play().catch(() => { stopPlay(); toast('This browser would not play the video. Use the frame buttons or the slider.'); }); })();
    return;
  }
  // the sample (no video) or an old browser: step through the frames, never asking for a new jump before the last one is done
  const st = Math.max(1, Math.round(R.fs / 30)); playT = setInterval(() => { if (gone()) return stopPlay(); if (seeking) return; LB.cur = (LB.cur + st) % N; showFrame(); }, 1000 * st / R.fs * (R.fs > 60 ? 2 : 1));
}
function saveTrial() {
  const R = LB.res; if (!R || R.saved) return; if (R.demo) return toast('This is a sample movement. Only real trials can be saved.'); if (!R.aid) return toast('Choose the athlete on the Live tab before recording, then save.');
  const j = {}; [...R.sk.keys, ...ALLJ].forEach(q => { const x = R.joints[q]; if (x.L && x.R) j[q] = [Math.round(x.L.max), Math.round(x.R.max)]; }); const C = store(), u = typeof authUser === 'function' ? authUser() : null;
  C.bio.push({ id: 'bio' + Date.now().toString(36), aid: R.aid, sp: R.sp, sk: R.sk.n, d: new Date().toLocaleDateString('en-CA'), fps: R.fs, q: R.A.quality, j, grf: R.kin ? +R.kin.grf.toFixed(2) : null, jump: R.jumps.length ? Math.max(...R.jumps.map(q => q.heightFT)) : null, by: u ? u.id : '' }); const last = C.bio[C.bio.length - 1], run = window.BMSprint && BMSprint.isRun(R) && BMSprint.pack(R); if (run) last.run = run; R.savedId = last.id;
  R.saved = true; save(); toast('Saved'); paint();
}
function targets() {
  const R = LB.res, T = store().bioT;
  modal(`<h3 style="margin-top:0">Target angles – ${E(R.sk.n)}</h3><p class="muted">Set the range you want for the largest angle. Leave a row empty for no target. BIOMOTOR gives no fixed numbers, because the right range depends on the athlete and the event.</p>${ALLJ.map(j => { const t = T[R.sp + '|' + R.sk.n + '|' + j] || ['', '']; return `<div class="row" style="gap:8px;align-items:center;margin:8px 0;flex-wrap:nowrap"><span style="flex:1">${JN[j]}</span><input type="number" id="lbt_${j}_0" value="${E(t[0])}" placeholder="from" aria-label="${E(JN[j])} from" style="width:84px"><input type="number" id="lbt_${j}_1" value="${E(t[1])}" placeholder="to" aria-label="${E(JN[j])} to" style="width:84px"></div>`; }).join('')}<div class="row" style="gap:8px;margin-top:12px;justify-content:flex-end"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn pri" id="lbtOk">Save targets</button></div>`);
  document.getElementById('lbtOk').onclick = () => { for (const j of ALLJ) { const a = document.getElementById(`lbt_${j}_0`).value, b = document.getElementById(`lbt_${j}_1`).value, k = R.sp + '|' + R.sk.n + '|' + j; if (a === '' && b === '') delete T[k]; else if (a === '' || b === '' || +a > +b) return toast(JN[j] + ': fill both numbers, the smaller one first'); else T[k] = [+a, +b]; } save(); closeModal(); paint(); };
}
function pickAthlete(id) {
  LB.aid = id; const a = (db.athletes || []).find(x => x.id === id); if (!a) return; if (+a.height > 90) LB.h = Math.round(+a.height); const w = (db.weighins || []).filter(x => x.athlete === id && +x.weight > 0).sort((p, q) => String(q.date).localeCompare(String(p.date)))[0]; if (w) LB.m = +(+w.weight).toFixed(1); else toast('No weigh-in for this athlete: type the body mass');
}
function build() {
  const e = LB.el = document.createElement('div'), v = LB.vid = document.createElement('video'); v.id = 'lbV'; v.muted = true; v.playsInline = true; v.setAttribute('playsinline', '');
  e.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return; if (b.dataset.t) { if (LB.busy || LB.rec) return toast('Wait until the recording or analysis is finished'); stopPlay(); if (LB.tab === 'live' && b.dataset.t !== 'live') stopAll(true); LB.tab = b.dataset.t; return paint(); }
    const a = b.dataset.a, C = () => store().bio;
    if (a === 'start') start(); else if (a === 'stop') { stopAll(); if (LB.busy === 'cam') { LB.busy = ''; paint(); } } else if (a === 'demo') demo(); else if (a === 'rec') record(); else if (a === 'file') $('lbFile').click(); else if (a === 'zero') { repReset(); drawLive(); } else if (a === 'retune') { const on = !!LB.stream; saveTune(null); LB.now = null; BMCam.forget(); LB.info = null; LB.maxF = 0; if (on) start(); else { dropPose(); paint(); toast('This device is measured again at the next start'); } } else if (a === 'save') saveTrial(); else if (a === 'new') { stopPlay(); LB.tab = 'live'; LB.vid.removeAttribute('src'); say(''); paint(); } else if (a === 'targets') targets(); else if (a === 'torun') { LB.sk = (skillsOf(LB.sp).find(x => x.kind === 'r') || {}).n || 'Running'; repReset(); LB.buf = []; keep(); if (window.BMSprint) BMSprint.liveReset(true); paint(); }
    else if (a === 'prev' || a === 'next') { stopPlay(); const n = LB.res.d.frames.length; LB.cur = Math.max(0, Math.min(n - 1, LB.cur + (a === 'next' ? 1 : -1))); showFrame(); } else if (a === 'play') play();
    else if (a === 'pk' && LB.pick) { const x = LB.pick.L[+b.dataset.i]; if (x) LB.pick.done({ i: LB.pick.i, q: x.q, how: 'tap' }); } else if (a === 'pkBig' && LB.pick) { const x = LB.pick.L[0]; if (x) LB.pick.done({ i: LB.pick.i, q: x.q, how: 'largest' }); else say('Nobody found in this frame. Move the slider first.', true); }
    else if (a === 'fs') fullScreen();
    else if (a === 'rebody' && LB.blob) { stopPlay(); fromVideo(LB.blob, Object.assign({}, LB.vidO, { force: true })); }
    else if (a === 'del') { if (b.dataset.sure) { store().bio = C().filter(x => x.id !== b.dataset.i); save(); paint(); } else { b.dataset.sure = 1; b.textContent = 'Tap again to delete'; } } else if (a === 'ref') { const x = C().find(q => q.id === b.dataset.i), on = !x.ref; C().forEach(q => { if (q.aid === x.aid && q.sp === x.sp && q.sk === x.sk) q.ref = false; }); x.ref = on; save(); paint(); }
  });
  e.addEventListener('input', ev => { if (ev.target.id === 'lbCur') { stopPlay(); LB.cur = +ev.target.value; showFrame(); } else if (ev.target.id === 'lbPk' && LB.pick) LB.pick.look(+ev.target.value); });
  e.addEventListener('click', ev => { if (ev.target.id === 'lbC' && LB.busy === 'pick') pickTap(ev); });
  const fsc = () => { const f = document.fullscreenElement || document.webkitFullscreenElement; if (f === e) LB.fsNat = true; else if (LB.fsNat) { LB.fsNat = false; if (LB.fs) fullScreen(false); } }; // left with the browser's own key or gesture
  document.addEventListener('fullscreenchange', fsc); document.addEventListener('webkitfullscreenchange', fsc);
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && LB.fs && e.isConnected) fullScreen(false); });
  let rz = 0; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(redraw, 120); });
  e.addEventListener('change', ev => {
    const t = ev.target, x = t.value, live = !!LB.stream; let again = false;
    if (t.id === 'lbSp') { LB.sp = x; LB.sk = skillsOf(x)[0].n; repReset(); } else if (t.id === 'lbSk') { LB.sk = x; repReset(); } else if (t.id === 'lbAt') pickAthlete(x); else if (t.id === 'lbH') { LB.h = Math.max(90, Math.min(230, +x || 170)); } else if (t.id === 'lbM') { LB.m = Math.max(15, Math.min(250, +x || 65)); }
    else if (t.id === 'lbFm') { LB.fpsMode = x === 'auto' ? 'auto' : 'manual'; if (x !== 'auto') LB.fps = +x; again = true; } else if (t.id === 'lbSz') { LB.size = x; again = true; } else if (t.id === 'lbFc') { LB.facing = x; again = true; } else if (t.id === 'lbAc') { LB.acc = x; LB.now = null; again = true; } else if (t.id === 'lbSl') LB.slow = +x; else if (t.id === 'lbSer') LB.series = x; else if (t.id === 'lbKs') LB.kser = x;
    else if (t.id === 'lbFile') { const f = t.files[0]; t.value = ''; if (f) fromVideo(f, { slow: LB.slow }); return; } else return;
    keep(); if (again && live) return start(); if (LB.demoOn && (t.id === 'lbSp' || t.id === 'lbSk')) return demo(); paint();
  });
  paint();
}
function attach(h) { if (!LB.el) build(); if (LB.fs) fullScreen(false); if (LB.el.parentNode !== h) h.appendChild(LB.el); if (!LB.busy && !LB.stream && !LB.demoOn) paint(); else if (LB.stream) LB.vid.play().catch(() => {}); }
P[KEY] = () => {
  if (!canStaff()) return '<p class="muted">Available to coaches and staff.</p>';
  setTimeout(() => { const h = document.getElementById('lbHost'); if (!h) return; if (window.BMSprint) BMSprint.leave(); attach(h); }, 0);
  return `<div class="muted"><span style="color:var(--accent)">Sport coaching</span> / Coaching Home</div><h2 style="font-size:30px;margin:6px 0">${NAMEP}</h2><p class="muted" style="margin-top:0">Joint angles, speeds and estimated forces for every sport. The video stays on this device.</p><div id="lbHost"></div>`;
};
TITLES[KEY] = NAMEP;
LB._ui = { paint, showFrame, stopPlay, seek, attach, skill, chart, cropFeed, toN, toW, blank: BL };
LB._test = { pbox, same1, cdist, sig, cropOf, uncrop, iou, angles, skillsOf, SK, KIND, resample, summarise, analyse, fromVideo, engine, repStep, fileFps, boxFps, nextCfg, bestCfg, even, seekM, guide, euro, makePose };
/* ---------- sidebar and Coaching Home ---------- */
try {
  const g = NAV.find(x => x[1].some(i => i[0] === 'coaching')); if (g && !g[1].some(i => i[0] === KEY)) g[1].splice(1, 0, [KEY, NAMEP]);
  if (typeof SKMAP !== 'undefined') SKMAP[KEY] = 'video';
  if (P.coaching) { const old = P.coaching; P.coaching = function () { const h = old.apply(this, arguments); return canStaff() && window.CO && CO.ht === 'dash' ? h.replace('<div class="co-g"><button', `<div class="co-g"><button class="co-t" style="text-align:center" onclick="coGo('${KEY}')"><div class="co-ic" style="height:64px;font-size:34px">🎥</div><b style="display:block;margin-top:6px">${NAMEP}</b></button><button`) : h; }; }
  const nv = document.getElementById('nav'); if (nv && nv.children.length && typeof drawNav === 'function') drawNav(cur()); if (location.hash === '#' + KEY && typeof render === 'function') render();
} catch (e) { console.warn('live biomechanics nav', e); }
})();
