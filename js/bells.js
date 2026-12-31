/* BIOMOTOR – the bells (v306): athlete attendance, coach attendance, Sunday backup reminder. Each has its own switch and its own sound.
   Load this file AFTER js/attendance-photo.js and BEFORE js/page-access.js. Server side: supabase/stage3/85_closed_app_bells.sql and the
   Edge Function supabase/functions/bell. Until these are there, the bells ring only while BIOMOTOR is open, as before.

   WHILE BIOMOTOR IS OPEN  : js/attendance-photo.js rings for photos; this file for check-ins without a photo and for the reminder.
   WHILE IT IS CLOSED      : the server sends a push message to every device where "When BIOMOTOR is closed" is on.
     Android app (BIOMOTOR-Push in its name): Firebase, three notification channels with three own sounds.
     Browsers, and BIOMOTOR on the iPhone Home Screen: Web Push. No browser lets a page choose the sound, so there every bell has the sound
     of the device and the title says which one it is.
   WHAT IS SENT            : no names, only "1 athlete marked attendance. 5 today."
   OFF MEANS OFF           : a switch counts only after the server has it; without internet it jumps back and says so. */
(function () {
'use strict';
if (!window.BMATT || !BMATT._ || !BMATT.ui) return;
const A = BMATT, { $, at, me, uidMe, org, online, cloud, adm, ist, isNet, missing, say, ls, lsSet, rpc, paintBody, PG } = A._, { sw, row, bellOn } = A.ui;
const KEY = 'bm_bells', KINDS = ['athlete', 'coach', 'backup'], ASKS = ['ask', 'own', 'said', 'join'], NAME = { ask: 'Attendance approval', athlete: 'Athlete attendance', coach: 'Coach attendance', backup: 'Sunday backup reminder' };
const B = window.BMBell = { srv: null, busy: '', err: '', heard: 0, saved: '' };
const UA = navigator.userAgent, net = () => online() && navigator.onLine !== false;
const mine = () => ls(KEY, {})[uidMe()] || {}, put = x => { const o = ls(KEY, {}); o[uidMe()] = Object.assign({}, o[uidMe()], x); lsSet(KEY, o); };
const draw = () => { if (B.painted) B.painted(); if (at() === PG && A.tab === 'bell') paintBody(); };

/* ---------- the switches ---------- */
const boss = () => { const u = me(); return !!u && (u.owner || u.role === 'Owner'); };
const def = k => k !== 'backup' || !!(me() || {}).owner;                                      // the reminder is on by itself only for the BIOMOTOR Owner
B.is = k => { const s = mine().set || {}; return k === 'backup' && !boss() ? false : s[k] == null ? def(k) : !!s[k]; };
B.rings = k => bellOn() && (!k || B.is(k));
B.on = () => !!mine().on;
const want = () => ({ all: bellOn(), athlete: B.is('athlete'), coach: B.is('coach'), backup: B.is('backup'), ask: B.is('ask') });
// tell the server. false = it does not know yet, so nothing may be shown as changed
B.sync = async () => { const L = mine(); if (!L.on || !L.adr) return true; if (!net()) return false; try { await save(L.kind, L.adr, L.p, L.s); return true; } catch (e) { return false; } };
const NO = 'No internet: this bell was not changed. Try again';
B.set = async (k, on) => { const old = mine().set || {}; put({ set: Object.assign({}, old, { [k]: on ? 1 : 0 }) }); if (!await B.sync()) { put({ set: old }); toast(NO); } else toast(NAME[k] + (on ? ': on' : ': off')); draw(); };

/* ---------- what can this device do? ---------- */
const cap = () => { try { const C = window.Capacitor; return C && C.isNativePlatform && C.isNativePlatform() ? C : null; } catch (e) { return null; } };
const PN = () => { const C = cap(); return C && /BIOMOTOR-Push\/1/.test(UA) ? (C.Plugins && C.Plugins.PushNotifications) || null : null; };
const iOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1), home = () => navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
B.way = () => cap() || /BIOMOTOR-App/.test(UA) ? (PN() ? 'fcm' : 'oldapp') : /Electron/.test(UA) ? 'desktop' : iOS && !home() ? 'iostab' : 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window ? 'web' : 'none';
const thing = () => iOS ? (/iPhone/.test(UA) ? 'iPhone' : 'iPad') : /Android/i.test(UA) ? 'phone' : 'computer';

/* ---------- the server ---------- */
const asks = () => !!window.BMAsk && BMAsk.ready();                                          // js/attendance-approve.js: athletes, parents and coaches have a bell too
async function info(force) { if (!net() || !me() || me().role === 'Viewer' || (!adm(me()) && !asks()) || B.ib) return B.srv; const w = uidMe(); if (B.srv && B.srv.w === w && !force) return B.srv; B.ib = 1;
  try { B.srv = Object.assign(await rpc('bell_info', {}), { w: w }); } catch (e) { if (missing(e)) B.srv = { w: w, miss: 1 }; } B.ib = 0; draw(); return B.srv; }
async function save(kind, adr, p, s, old) { const r = await rpc('bell_save', { p_kind: kind, p_address: adr, p_p256dh: p || '', p_auth: s || '', p_label: thing() + (kind === 'fcm' ? ' app' + (/BIOMOTOR-Bell\/2/.test(UA) ? ' 2' : '') : ''), p_set: want(), p_old: old || null }); put({ on: 1, kind: kind, adr: adr, p: p || '', s: s || '', at: Date.now() }); B.saved = uidMe(); return r; }
const late = (p, ms, why) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(why)), ms))]);
const DENIED = 'denied';

/* ---------- browsers and the iPhone Home Screen ---------- */
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), un64 = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function web(ask) { const st = ask ? await Notification.requestPermission() : Notification.permission; if (st !== 'granted') throw new Error(DENIED);      // asked first: iPhone and Safari allow the question only straight after the press
  let S = B.srv; for (let i = 0; i < 4 && !(S && S.key); i++) { if (i) await new Promise(ok => setTimeout(ok, 2500)); S = await info(true); } if (!S || !S.key) throw new Error('The server is not ready yet. Try again in a minute');
  const reg = await late(navigator.serviceWorker.ready, 10000, 'BIOMOTOR is still loading on this device. Close it, open it and try again'); let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options && sub.options.applicationServerKey && b64(sub.options.applicationServerKey) !== S.key) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await late(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: un64(S.key) }), 20000, 'This browser gave no answer. Try again');
  const old = mine().adr; await save('web', sub.endpoint, b64(sub.getKey('p256dh')), b64(sub.getKey('auth')), old); }

/* ---------- the Android app ---------- */
const CH = { athlete: 'Rings when an athlete or their parent checks in', coach: 'Rings when a coach marks their own attendance', backup: 'Rings every Sunday at 10 AM' };
let gotTok = null;
async function app(ask) { const P = PN(); let st = (await (ask ? P.requestPermissions() : P.checkPermissions())).receive; if (st !== 'granted') throw new Error(DENIED);
  for (const k of KINDS) await P.createChannel({ id: 'bm_bell_' + k, name: NAME[k], description: CH[k], sound: 'bell_' + k + '.wav', importance: 4, visibility: 1, vibration: true, lights: true, lightColor: '#c8102e' }).catch(() => {});
  const tok = await late(new Promise((ok, no) => { gotTok = [ok, no]; P.register().catch(no); }), 25000, 'Google Play services gave no answer. Check the internet and try again'); await save('fcm', tok, '', '', mine().adr); }
(function listen() { const P = PN(); if (!P) return; const on = (n, f) => { try { P.addListener(n, f); } catch (e) {} };
  on('registration', r => { const t = r && r.value; if (!t) return; if (gotTok) { gotTok[0](t); gotTok = null; } else if (B.on() && mine().adr !== t && net()) save('fcm', t, '', '', mine().adr).catch(() => {}); });
  on('registrationError', e => { if (gotTok) { gotTok[1](new Error(String((e && e.error) || 'no address').slice(0, 120))); gotTok = null; } });
  on('pushNotificationReceived', n => { const d = (n && n.data) || {}; hear({ k: d.k, t: n.title || d.t, b: n.body || d.b, go: d.go }); });       // BIOMOTOR is open: Android shows nothing by itself
  on('pushNotificationActionPerformed', a => { const d = (a && a.notification && a.notification.data) || {}; if (d.go) B.open(d.go); }); })();

/* ---------- on / off ---------- */
const connect = ask => B.way() === 'fcm' ? app(ask) : web(ask);
B.turn = async on => { if (B.busy) return; if (!net()) { toast('No internet. Try again'); draw(); return; } B.busy = on ? 'on' : 'off'; B.err = ''; draw();
  try { if (on) { await connect(true); toast('This ' + thing() + ' now rings also when BIOMOTOR is closed'); } else { await rpc('bell_drop', { p_address: mine().adr || '' }); put({ on: 0, adr: '' }); forget(); toast('Off: this ' + thing() + ' rings only while BIOMOTOR is open'); } }
  catch (e) { B.err = e && e.message === DENIED ? DENIED : isNet(e) ? 'No internet. Try again' : say(e); if (!on) toast('⚠ Not switched off. ' + B.err); }
  B.busy = ''; draw(); };
// this device gives its push address back
function forget() { try { const P = PN(); if (P) { P.unregister().catch(() => {}); return; } if (B.way() === 'web') navigator.serviceWorker.getRegistration().then(r => r && r.pushManager.getSubscription()).then(s => s && s.unsubscribe()).catch(() => {}); } catch (e) {} }
B.test = async k => { if (!B.rings(k)) { toast('This bell is off'); return; } try { const r = await rpc('bell_test', { p_address: mine().adr || '', p_kind: k }); if (r.ok) modal(`<h3 style="margin-top:0">Close BIOMOTOR now</h3><p>The ${esc(NAME[k])} bell rings in about 15 seconds.</p><div class="row" style="justify-content:flex-end"><button class="btn" onclick="closeModal()">OK</button></div>`); else if (r.why === 'many') toast('Too many tests. Wait 10 minutes'); else { put({ on: 0 }); draw(); toast('Switch it on again'); } } catch (e) { toast('⚠ ' + (isNet(e) ? 'No internet' : say(e))); } };
// once after every start: is this device still known with this login?
async function keep() { const L = mine(); if (!L.on || B.kb || !net() || (B.saved === uidMe() && Date.now() - (L.at || 0) < 432e5) || (B.lost || 0) > Date.now() - 6e5) return; B.kb = 1;
  try { if (['fcm', 'web'].includes(B.way())) await connect(false); B.lost = 0; if (B.err) { B.err = ''; draw(); } } catch (e) { B.lost = Date.now(); if (e && e.message === DENIED) { B.err = DENIED; draw(); } } B.kb = 0; }
signOut = (f => function () { try { const L = mine(); if (L.on && L.adr) { rpc('bell_drop', { p_address: L.adr }).catch(() => {}); put({ adr: '' }); forget(); } B.saved = ''; B.srv = null; B.after = null; } catch (e) {} return f.apply(this, arguments); })(signOut);     // the wish stays: the same person has the bells again after signing in here

/* ---------- a bell while BIOMOTOR is open ---------- */
const openCard = go => () => B.open(go);
function hear(d) { if (d && (ASKS.includes(d.k) || d.go === 'my-attendance' || d.go === 'approvals')) return window.BMAsk ? BMAsk.push(d) : false; if (!d || !KINDS.includes(d.k)) return false; if (d.k !== 'backup' && Date.now() - (A.photoRang || 0) < 30000) return true;      // the photo bell has just rung for it
  if (d.k !== 'backup') B.heard = Date.now(); return A.ring(String(d.t || NAME[d.k]).slice(0, 80) + ': ' + String(d.b || '').slice(0, 160), '', '', () => false, openCard(d.go), d.k, { push: 1 }) === true; }
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { const d = e.data || {}; if (d.bmBell) { const ok = hear(d.bmBell); if (e.ports && e.ports[0]) e.ports[0].postMessage({ rang: ok }); } else if (d.bmOpen) B.open(d.bmOpen); });
// from the message to the right page, also when BIOMOTOR first has to start and sign in
let GO = ''; B.open = go => { GO = ['backup', 'attendance', 'my-attendance', 'approvals'].includes(go) ? go : ''; walk(); };
function walk() { if (GO === 'my-attendance' || GO === 'approvals') { if (me() && cloud() && asks()) { GO = ''; BMAsk.open(); } return; } if (!GO || !adm(me()) || !cloud()) return; const g = GO; GO = ''; if (g === 'backup') { if (typeof STG !== 'undefined') STG.tab = 'danger'; if (at() === 'app-settings') render(); else go('app-settings'); } else { A.tab = A.x.count && A.x.count() ? 'photo' : 'mark'; if (at() === PG) render(); else go(PG); } }
try { const m = /[?&]bell=(backup|attendance|my-attendance|approvals)(?=&|$)/.exec(location.search); if (m) { GO = m[1]; history.replaceState(null, '', location.pathname + location.hash); } } catch (e) {}
setInterval(() => { if (GO) walk(); }, 700);
// this device is not on for closed bells: look for check-ins without a photo, and for Sunday 10 o'clock
async function look() { if (!net() || !adm(me()) || !B.srv || B.srv.miss || B.on() || B.lb) return; const o = org(); B.lb = 1;
  try { if (B.after && B.after.o === o) { const r = await rpc('bell_recent', { p_org: o, p_after: B.after.t }); if (o === org()) { B.after = { o: o, t: r.now }; const n = { athlete: r.athlete, coach: r.coach };
        for (const k of ['athlete', 'coach']) if (n[k] && B.rings(k)) { A.ring(n[k] + ' ' + k + (n[k] === 1 ? '' : k === 'coach' ? 'es' : 's') + ' marked attendance', n[k] + ' new', NAME[k], () => at() === PG && A.tab === 'mark', openCard('attendance'), k); break; } } }
    else { const r = await rpc('bell_recent', { p_org: o, p_after: null }); B.after = { o: o, t: r.now }; } } catch (e) {} B.lb = 0;
  const d = new Date(Date.now() + 198e5); if (d.getUTCDay() === 0 && d.getUTCHours() >= 10 && B.rings('backup') && ls('bm_bell_sun', '') !== ist()) { lsSet('bm_bell_sun', ist()); A.ring('It is Sunday. Take the weekly backup: Export All Data', 'Take the weekly backup', 'BIOMOTOR backup', () => false, openCard('backup'), 'backup'); } }
B.tick = async () => { if (!net() || !me() || (!adm(me()) && !asks())) return; await info(); if (B.srv && B.srv.ok) { keep(); if (adm(me())) look(); } };

/* ---------- the page: Attendance > Bells ---------- */
const btn = (t, f, o) => `<button data-ro-ok class="btn sm ${o || ''}" ${B.busy ? 'disabled' : ''} onclick="${f}">${t}</button>`;
const HOW = {
  iostab: () => `<p style="margin:0">On iPhone and iPad this works only from the Home Screen:</p><ol style="padding-left:20px;margin:8px 0 0"><li>Open BIOMOTOR in Safari, press Share, then “Add to Home Screen”.</li><li>Open BIOMOTOR from the Home Screen and sign in.</li><li>Come back to this page and switch it on. It needs iOS 16.4 or newer.</li></ol>`,
  oldapp: () => '<p style="margin:0">Install the newest BIOMOTOR Android app first. It installs over the old one and you stay signed in. <a href="https://app.biomotorsports.com/download.html" target="_blank" rel="noopener" style="color:var(--accent)">Download page</a></p>',
  desktop: () => '<p style="margin:0">The desktop app rings only while it is open. For bells on this computer when BIOMOTOR is closed, open app.biomotorsports.com in Chrome or Edge and switch them on there.</p>',
  none: () => '<p style="margin:0">This browser cannot receive bells when BIOMOTOR is closed. Use a current Chrome, Edge, Firefox or Safari.</p>' };
function closed() { const w = B.way(), S = B.srv; if (HOW[w]) return HOW[w](); if (!S) return `<p class="muted" style="margin:0">${net() ? 'Loading…' : 'No internet.'}</p>`;
  if (S.miss || !S.ok || (w === 'fcm' && !S.fcm)) return '<p class="muted" style="margin:0">This is not switched on on the server yet. Until then the bells ring only while BIOMOTOR is open.</p>';
  const on = B.on(), t = thing(), bad = B.err === DENIED ? `Notifications are not allowed for BIOMOTOR on this ${t}. Allow them in the ${w === 'fcm' || iOS ? 'settings of the ' + t + ' (Notifications, BIOMOTOR)' : 'browser: press the icon left of the address, then Notifications'}, and switch this on again.` : B.err;
  return row(on ? `This ${t} rings also when BIOMOTOR is closed` : `Ring on this ${t} also when BIOMOTOR is closed`, B.busy ? 'One moment…' : on ? 'Signing out switches it off.' : `The ${t} asks once if BIOMOTOR may send notifications. Press Allow.`, sw(on, 'BMBell.turn(this.checked)', 'Ring when BIOMOTOR is closed')) +
    (bad ? `<p style="color:var(--bad);margin:0 0 10px">⚠ ${esc(bad)}</p>` : '') +
    (on ? row('Test', 'Press one, then close BIOMOTOR completely. It rings after about 15 seconds.', `<span class="row" style="gap:8px;flex-wrap:wrap">${(adm(me()) ? KINDS.filter(k => k !== 'backup' || boss()) : []).concat(asks() ? ['ask'] : []).map(k => btn({ ask: 'Approval', athlete: 'Athlete', coach: 'Coach', backup: 'Backup' }[k], `BMBell.test('${k}')`)).join('')}</span>`) : '') +
    `<p class="muted" style="font-size:13px;margin:10px 0 0">${w === 'fcm' ? 'Each bell has its own sound here. If a bell does not come: phone settings, Apps, BIOMOTOR, Battery, and choose “No restrictions”. After “Force stop” the phone rings again only when BIOMOTOR was opened once.' : `Here every bell has the notification sound of the ${t}, because no browser allows its own sounds. The title says which bell it is.${/Android/i.test(UA) ? ' The BIOMOTOR Android app has three different sounds.' : ''}`}</p>`; }
function page() { info(); const tone = k => btn('Listen', `BMATT.listen('${k}')`), r = (k, s) => row(NAME[k], s, `<span class="row" style="gap:10px">${tone(k)}${sw(B.is(k), `BMBell.set('${k}',this.checked)`, NAME[k])}</span>`);
  return `<div class="card"><h3 style="margin-top:0">Bells on this ${thing()}</h3>
  ${row('All bells', 'Off: nothing rings here. The number on the bell stays.', sw(bellOn(), 'BMATT.bellSet(this.checked)', 'All bells'))}
  <div style="${bellOn() ? '' : 'opacity:.5;pointer-events:none'}">${asks() ? r('ask', adm(me()) ? 'When an athlete or parent marks a day themselves, answers a coach’s mark, or asks for a coach.' : 'When an athlete of yours, or their parent, marks a day themselves or asks to connect to you.') : ''}${adm(me()) ? r('athlete', 'When an athlete, or their parent, checks in.') + r('coach', 'When a coach marks their own attendance.') : ''}${boss() ? r('backup', 'Every Sunday at 10 AM: time for Export All Data.') : ''}</div></div>
  <div class="card"><h3 style="margin-top:0">When BIOMOTOR is closed</h3>${closed()}</div>
  <div class="card"><h3 style="margin-top:0">Good to know</h3><ul style="margin:0;padding-left:18px"><li>These switches count for you on this device. Every phone and computer has its own.</li><li>Your own attendance never rings for you.</li><li>A message to you shows no names, also on a locked screen.</li>${boss() ? '<li>When a coach asks to open a locked setting, it rings only while BIOMOTOR is open.</li>' : ''}</ul></div>`; }
B.closed = () => { info(); return closed(); };
Object.assign(A.x, { bells: () => cloud(), bellPage: page });
})();
