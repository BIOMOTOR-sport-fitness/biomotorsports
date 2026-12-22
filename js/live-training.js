/* BIOMOTOR – Online Live Training (v269, step 1: sidebar page + live video room)
   Load this file BEFORE js/page-access.js: that file keeps a copy of the athlete / parent pages when it loads.
   A coach (for example in Mumbai) runs a live training session with an athlete who trains at home in another city.
   Both open BIOMOTOR on their own phone. The athlete only joins and puts the phone in front of them.

   HOW IT CONNECTS
   - The coach creates a session for one athlete (server: live_create, supabase/stage3/63_live_training.sql).
   - Everyone in the session opens the PRIVATE Supabase channel live:<session id>. The server lets in only:
       coach  = staff who may change this athlete's records
       client = the athlete's own login
       parent = a parent / guardian login, only while the athlete is under 18 (they watch; no camera)
     The channel carries only the short "connect" messages (WebRTC offer / answer / network candidates).
   - The video and sound go straight between the phones (WebRTC, encrypted). Nothing is recorded or stored.
     When a mobile network blocks a direct connection, an optional relay (TURN) is asked from the
     live-ice Edge Function (supabase/functions/live-ice). Without it, STUN only.
   - Each pair of phones also opens a data channel "bm". Step 1 uses it for coach cues and a rest timer.
     Later steps send their commands and numbers on it (coach taps the plate → VBT tracking runs on the
     athlete's phone → only the numbers come back), so the full-quality video is analysed where it is filmed.
     window.BMLIVE.listen(type, fn) and BMLIVE.send(msg) are the hooks for those steps.
   Under 18: the session can be created only when a parent login is linked; the parent sees every session of
   their child, can watch it live and sees who joined and left. */
(function () {
'use strict';
if (typeof P === 'undefined' || typeof NAV === 'undefined') return;
const E = typeof esc === 'function' ? esc : s => String(s == null ? '' : s);
const KEY = 'live-training', NAMEP = 'Online Live Training';
const STUN = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/* ---------- sidebar: its own section for staff, and for athletes / parents ---------- */
if (!NAV.some(g => g[1].some(x => x[0] === KEY))) {
  const i = NAV.findIndex(g => g[0] === 'TRAIN');
  NAV.splice(i >= 0 ? i + 1 : 1, 0, ['ONLINE LIVE TRAINING', [[KEY, NAMEP]]]);
}
try {
  if (typeof ATH_NAV !== 'undefined' && !ATH_NAV.some(g => g[1].some(x => x[0] === KEY))) {
    const i = ATH_NAV.findIndex(g => g[0] === 'MY TRAINING');
    ATH_NAV.splice(i >= 0 ? i + 1 : ATH_NAV.length - 1, 0, ['ONLINE LIVE TRAINING', [[KEY, NAMEP]]]);
  }
  if (typeof PORTAL_PAGES !== 'undefined' && !PORTAL_PAGES.includes(KEY)) PORTAL_PAGES.push(KEY);
} catch (e) {}
TITLES[KEY] = NAMEP;

/* ---------- state ---------- */
const LT = window.BMLIVE = {
  on: false, id: '', role: '', title: '', athlete: '', minor: false, myName: '', pid: '', ch: null, local: null, ice: STUN,
  peers: {}, main: '', facing: 'user', mic: true, cam: true, timerEnd: 0, cueT: null, statT: null, helloT: null, wake: null,
  list: null, listAt: 0, listErr: '', busy: false, handlers: {}, joinedAt: 0, noRelay: false
};
const me = () => { try { return authUser(); } catch (e) { return null; } };
const cloudOk = () => typeof CLOUD !== 'undefined' && !!CLOUD && typeof SB !== 'undefined' && !!SB && typeof BMT !== 'undefined' && !!BMT.org;
const isPortal = u => typeof portalUser === 'function' && portalUser(u);
const isViewer = u => !!u && !u.owner && u.role === 'Viewer';
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
const fmtWhen = t => { try { return new Date(t).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };
const errText = e => String((e && (e.message || e.error_description)) || e || 'Unknown problem').slice(0, 220);
const notReady = e => /PGRST202|live_list|live_create|live_join|function .* does not exist|Could not find the function/i.test(String((e && (e.code + ' ' + e.message)) || e));
function under18(a) { if (!a || !a.dob) return true; const d = new Date(a.dob), n = new Date(); n.setFullYear(n.getFullYear() - 18); return !(d <= n); }

/* ---------- styles (kept with this feature) ---------- */
if (!document.getElementById('ltCss')) {
  const s = document.createElement('style'); s.id = 'ltCss';
  s.textContent = `
.lt-grid{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:14px}@media(max-width:900px){.lt-grid{grid-template-columns:1fr}}
.lt-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 0;border-bottom:1px solid var(--line)}.lt-row:last-child{border-bottom:0}
.lt-live{display:inline-flex;align-items:center;gap:6px;color:var(--bad);font-weight:700;font-size:12px}.lt-live:before{content:'';width:8px;height:8px;border-radius:50%;background:var(--bad);animation:ltp 1.2s infinite}
@keyframes ltp{50%{opacity:.25}}
.lt-room{position:fixed;inset:0;z-index:9000;background:#05070b;color:#fff;display:flex;flex-direction:column;font-family:inherit}
.lt-top{display:flex;align-items:center;gap:10px;padding:calc(8px + env(safe-area-inset-top)) 12px 8px;background:#0c1018;border-bottom:1px solid #1d2331;flex-wrap:wrap}
.lt-top b{font-size:15px}.lt-top .lt-sub{font-size:12px;color:#9aa3b5}.lt-chip{font-size:11.5px;padding:3px 8px;border-radius:99px;background:#1a2130;color:#cfd6e4;white-space:nowrap}
.lt-chip.ok{background:#12351f;color:#5fe08f}.lt-chip.warn{background:#3a2c0c;color:#ffc94d}.lt-chip.bad{background:#3d1414;color:#ff7a7a}.lt-chip.minor{background:#2b1f45;color:#c9b3ff}
.lt-stage{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;background:#000;overflow:hidden}
.lt-stage video{width:100%;height:100%;object-fit:contain;background:#000}
.lt-wait{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;text-align:center;padding:20px;color:#c8cfdc;font-size:15px}
.lt-cue{position:absolute;left:50%;top:12%;transform:translateX(-50%);max-width:92%;background:rgba(242,106,27,.94);color:#fff;font-size:clamp(22px,6vw,54px);font-weight:800;padding:10px 22px;border-radius:16px;text-align:center;display:none;box-shadow:0 10px 30px rgba(0,0,0,.5)}
.lt-timer{position:absolute;right:14px;top:14px;background:rgba(0,0,0,.65);border:2px solid #f26a1b;color:#fff;font-size:clamp(26px,7vw,60px);font-weight:800;padding:4px 16px;border-radius:14px;display:none;font-variant-numeric:tabular-nums}
.lt-thumbs{position:absolute;left:10px;bottom:10px;display:flex;gap:8px;flex-wrap:wrap;max-width:calc(100% - 20px)}
.lt-thumb{position:relative;width:min(28vw,150px);aspect-ratio:3/4;background:#111;border:2px solid #2a3142;border-radius:12px;overflow:hidden;cursor:pointer}
.lt-thumb.on{border-color:#f26a1b}.lt-thumb video{width:100%;height:100%;object-fit:cover}.lt-thumb span{position:absolute;left:4px;bottom:4px;font-size:11px;background:rgba(0,0,0,.6);padding:1px 6px;border-radius:6px}
.lt-thumb.self video{transform:scaleX(-1)}.lt-thumb.self.back video{transform:none}
.lt-bar{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;padding:10px 10px calc(10px + env(safe-area-inset-bottom));background:#0c1018;border-top:1px solid #1d2331}
.lt-bar button{min-width:58px;padding:9px 12px;border-radius:12px;border:1px solid #343a4d;background:#1a1f2c;color:#fff;font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.lt-bar button.off{background:#3d1414;border-color:#6b2121}.lt-bar button.pri{background:#f26a1b;border-color:#f26a1b}.lt-bar button.red{background:#b3261e;border-color:#b3261e}
.lt-coach{display:none;gap:6px;flex-wrap:wrap;justify-content:center;padding:8px 10px 0;background:#0c1018}.lt-coach.open{display:flex}
.lt-coach button{padding:7px 11px;border-radius:10px;border:1px solid #343a4d;background:#151a25;color:#fff;font:inherit;font-size:13px;cursor:pointer}
.lt-coach input{flex:1;min-width:140px;padding:7px 10px;border-radius:10px;border:1px solid #343a4d;background:#0f131c;color:#fff;font:inherit}
`;
  document.head.appendChild(s);
}

/* ---------- page ---------- */
P[KEY] = function () {
  const u = me();
  const h = head('Train online', NAMEP, 'Live video training with a coach, from anywhere. Video goes straight from phone to phone and is never recorded.');
  if (!cloudOk()) return h + `<div class="card empty">Online Live Training needs the BIOMOTOR cloud and a signed-in account. Check the internet and sign in again.</div>`;
  const staff = !isPortal(u);
  const canCreate = staff && !isViewer(u);
  setTimeout(() => ltLoad(false), 0);
  return h + `<div class="lt-grid"><div>
   ${canCreate ? createCard() : ''}
   <div class="card"><div class="row" style="justify-content:space-between"><b>${staff ? 'Live sessions' : u && u.role === 'Parent' ? 'Live sessions of your child' : 'My live sessions'}</b>
     <button class="btn sm" onclick="ltLoad(true)">↻ Refresh</button></div>
     <div id="ltList" style="margin-top:6px">${listHtml()}</div></div>
  </div><div>${tipsCard(staff, u)}</div></div>`;
};

function createCard() {
  const aths = (db.athletes || []).filter(a => a && a.status !== 'Inactive' && !a.deletedAt && (!BMT.athUuid || BMT.athUuid(a.id)))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (!aths.length) return `<div class="card"><b>Start a live session</b><p class="muted" style="margin:6px 0 0">Add an athlete first (with a login), then start a live session for them here.</p></div>`;
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000 + 15 * 60000).toISOString().slice(0, 16);
  return `<div class="card"><b>Start a live session</b>
  <div class="muted" style="font-size:13px;margin:2px 0 10px">The athlete opens ${E(NAMEP)} on their phone and presses Join. Under 18: a parent login must be linked, and the parent can watch.</div>
  <label class="muted" style="font-size:12px">Athlete</label>
  <select id="ltAth" style="width:100%;margin:3px 0 8px" onchange="ltAthNote()">${aths.map(a => `<option value="${E(a.id)}">${E(a.name)}${a.sport ? ' · ' + E(a.sport) : ''}</option>`).join('')}</select>
  <div id="ltAthNote" class="muted" style="font-size:12.5px;margin:-4px 0 8px">${under18(aths[0]) ? '👪 Under 18 (or no date of birth): the parent can watch this session.' : ''}</div>
  <label class="muted" style="font-size:12px">Session name</label>
  <input id="ltTitle" maxlength="120" placeholder="e.g. Lower body strength" value="Live training" style="width:100%;margin:3px 0 8px">
  <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn pri" id="ltNowBtn" onclick="ltCreate(true)">● Start now</button>
   <span class="muted" style="font-size:12px">or</span><input id="ltAt" type="datetime-local" value="${now}" style="min-width:180px"><button class="btn" onclick="ltCreate(false)">Schedule</button></div></div>`;
}
function ltAthNote() { const s = document.getElementById('ltAth'), n = document.getElementById('ltAthNote'); if (!s || !n) return; const a = (db.athletes || []).find(x => String(x.id) === s.value); n.textContent = under18(a) ? '👪 Under 18 (or no date of birth): the parent can watch this session.' : ''; }

function tipsCard(staff, u) {
  return `<div class="card"><b>How it works</b><ol style="margin:8px 0 0;padding-left:20px;font-size:13.5px;line-height:1.55">
   ${staff ? `<li>Start a session for the athlete (now, or at a set time).</li><li>Press <b>Join</b>. You see the athlete's camera; they see and hear you.</li><li>Use <b>Cue</b> to put a big instruction on their screen and <b>Rest</b> for a countdown on both phones.</li><li>Press <b>End for everyone</b> when the workout is done.</li>`
     : u && u.role === 'Parent' ? `<li>When the coach starts a session for your child, it shows here.</li><li>Press <b>Watch</b> to see the session live. Your camera and microphone stay off.</li><li>Under each session you can see who joined and left.</li>`
     : `<li>When your coach starts a session, it shows here with a red LIVE mark.</li><li>Press <b>Join</b> and allow the camera and microphone.</li><li>Put the phone on the floor or a shelf, 2 to 3 m away, so your whole body is in the picture.</li><li>Train. Your coach sees you and talks to you live.</li>`}
  </ol><div class="muted" style="font-size:12.5px;margin-top:10px">Best on Wi-Fi or a strong 4G/5G signal. Keep the phone charging for long sessions. The video goes straight between the phones and is not saved anywhere.</div></div>`;
}

function listHtml() {
  if (LT.listErr) return `<p class="muted">${E(LT.listErr)}</p>`;
  if (LT.list === null) return `<p class="muted">Loading…</p>`;
  if (!LT.list.length) return `<p class="muted">No live sessions yet.</p>`;
  return LT.list.map(s => {
    const live = s.status === 'live', open = s.status === 'open', id = UUID.test(s.id) ? s.id : '';
    const state = live ? `<span class="lt-live">LIVE</span>` : open ? `<span class="pill p-warn">${new Date(s.starts_at) > new Date(Date.now() + 60000) ? 'Scheduled' : 'Waiting'}</span>` : `<span class="pill">${s.status === 'cancelled' ? 'Cancelled' : 'Ended'}</span>`;
    const btn = !id || !s.joinable ? '' : s.my_role === 'parent' ? `<button class="btn sm pri" onclick="ltJoin('${id}')">👁 Watch</button>` : `<button class="btn sm pri" onclick="ltJoin('${id}')">● Join</button>`;
    const end = id && s.my_role === 'coach' && (live || open) ? `<button class="btn sm ghost danger" onclick="ltEnd('${id}')">${live ? 'End' : 'Cancel'}</button>` : '';
    const log = id && (s.my_role === 'coach' || s.my_role === 'parent') ? `<button class="btn sm ghost" onclick="ltLog('${id}')">Who joined</button>` : '';
    return `<div class="lt-row"><div style="flex:1;min-width:180px"><b>${E(s.title)}</b> ${state}${s.minor ? ' <span class="pill" title="Under 18: the parent can watch">👪 Under 18</span>' : ''}
      <div class="muted" style="font-size:12.5px">${E(s.athlete_name)} · ${E(fmtWhen(s.started_at || s.starts_at))} · by ${E(s.created_by_name)}</div></div>${btn}${end}${log}</div>`;
  }).join('');
}
function listDraw() { const el = document.getElementById('ltList'); if (el) el.innerHTML = listHtml(); }

async function ltLoad(force) {
  if (!cloudOk() || LT.busy) return;
  if (!force && LT.list !== null && Date.now() - LT.listAt < 15000) return listDraw();
  LT.busy = true;
  try {
    const { data, error } = await SB.rpc('live_list', { p_org: BMT.org });
    if (error) throw error;
    LT.list = Array.isArray(data) ? data : []; LT.listErr = '';
  } catch (e) {
    LT.list = []; const u = me();
    LT.listErr = notReady(e) ? (u && (u.owner || (typeof isAdmin === 'function' && isAdmin(u))) ? 'Online Live Training is not set up on the server yet: run supabase/stage3/63_live_training.sql in the Supabase SQL Editor.' : 'Online Live Training is not switched on for this academy yet.') : 'Could not load the sessions: ' + errText(e);
  } finally { LT.busy = false; LT.listAt = Date.now(); listDraw(); }
}
async function ltCreate(now) {
  const s = document.getElementById('ltAth'), t = document.getElementById('ltTitle'), at = document.getElementById('ltAt');
  if (!s || !s.value) return toast('Choose an athlete');
  const aid = BMT.athUuid ? BMT.athUuid(s.value) : null;
  if (!aid) return toast('This athlete is not saved in the cloud yet. Wait for the sync and try again.');
  let when = new Date();
  if (!now) { when = at && at.value ? new Date(at.value) : null; if (!when || isNaN(when)) return toast('Choose the date and time'); }
  const b = document.getElementById('ltNowBtn'); if (b) b.disabled = true;
  try {
    const { data, error } = await SB.rpc('live_create', { p_org: BMT.org, p_athlete: aid, p_title: (t && t.value || '').trim() || 'Live training', p_starts_at: when.toISOString() });
    if (error) throw error;
    toast(now ? 'Session created – opening the room' : 'Session scheduled');
    await ltLoad(true);
    if (now && UUID.test(String(data))) ltJoin(String(data));
  } catch (e) { toast(notReady(e) ? 'Server not set up yet (63_live_training.sql)' : errText(e)); modalNote('Could not start the session', errText(e)); }
  finally { if (b) b.disabled = false; }
}
function modalNote(t, m) { try { modal(`<h3 style="margin-top:0">${E(t)}</h3><p>${E(m)}</p><div style="text-align:right"><button class="btn" onclick="closeModal()">OK</button></div>`); } catch (e) {} }
async function ltEnd(id) {
  if (!UUID.test(id)) return;
  if (!confirm('End this live session for everyone?')) return;
  try {
    const { error } = await SB.rpc('live_end', { p_session: id }); if (error) throw error;
    if (LT.on && LT.id === id) { sig({ t: 'end' }); ltLeave('You ended the session.'); }
    toast('Session ended'); ltLoad(true);
  } catch (e) { toast(errText(e)); }
}
async function ltLog(id) {
  if (!UUID.test(id)) return;
  try {
    const { data, error } = await SB.rpc('live_log', { p_session: id }); if (error) throw error;
    const W = { create: 'created the session', join: 'joined', leave: 'left', end: 'ended the session', cancel: 'cancelled the session' };
    const R = { coach: 'coach', client: 'athlete', parent: 'parent' };
    modal(`<h3 style="margin-top:0">Who joined</h3>${(data || []).length ? `<table>${data.map(r => `<tr><td class="muted" style="white-space:nowrap">${E(fmtWhen(r.at))}</td><td><b>${E(r.who)}</b> <span class="muted">(${E(R[r.role] || r.role)})</span> ${E(W[r.action] || r.action)}</td></tr>`).join('')}</table>` : '<p class="muted">Nobody yet.</p>'}
     <div style="text-align:right;margin-top:10px"><button class="btn" onclick="closeModal()">Close</button></div>`);
  } catch (e) { toast(errText(e)); }
}

/* ---------- the live room ---------- */
async function iceFor(id) {
  // optional relay for networks that block direct phone-to-phone video (Edge Function live-ice)
  if (LT.noRelay) return STUN;
  try {
    const tok = window.BMP && BMP.token ? await BMP.token() : '';
    if (!tok || typeof CLOUD_CFG === 'undefined' || !CLOUD_CFG.url) return STUN;
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 3000);
    const r = await fetch(CLOUD_CFG.url + '/functions/v1/live-ice', { method: 'POST', signal: ctl.signal, headers: { Authorization: 'Bearer ' + tok, apikey: CLOUD_CFG.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ session: id }) });
    clearTimeout(tm);
    if (r.status === 404) { LT.noRelay = true; return STUN; }
    const j = r.ok ? await r.json() : null;
    const s = j && Array.isArray(j.iceServers) ? j.iceServers.filter(x => x && x.urls) : [];
    return s.length ? s : STUN;
  } catch (e) { return STUN; }
}
async function getMedia(role) {
  if (role === 'parent' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return null;
  const video = role === 'client' ? { facingMode: LT.facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } }
                                  : { facingMode: LT.facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } };
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  try { return await navigator.mediaDevices.getUserMedia({ video, audio }); }
  catch (e) {
    try { const s = await navigator.mediaDevices.getUserMedia({ audio }); LT.cam = false; toast('Camera not available – joining with sound only'); return s; }
    catch (e2) { toast('Camera and microphone were not allowed – you can still watch'); LT.cam = false; LT.mic = false; return null; }
  }
}
async function ltJoin(id) {
  if (!UUID.test(id)) return;
  if (LT.on) { if (LT.id === id) return; ltLeave(''); }
  if (!window.RTCPeerConnection) return modalNote('This browser cannot do live video', 'Use Chrome on Android, or Safari on iPhone, and update it.');
  if (!cloudOk()) return toast('Needs the internet and a signed-in account');
  let info;
  try { const { data, error } = await SB.rpc('live_join', { p_session: id }); if (error) throw error; info = data || {}; }
  catch (e) { return modalNote('Could not join', notReady(e) ? 'The server is not set up for live sessions yet.' : errText(e)); }
  Object.assign(LT, { on: true, id, role: info.role || '', title: info.title || NAMEP, athlete: info.athlete || '', minor: !!info.minor, myName: info.name || (me() || {}).name || '',
    pid: rid(), peers: {}, main: '', mic: true, cam: info.role !== 'parent', facing: 'user', timerEnd: 0, joinedAt: Date.now() });
  showRoom(); status('Starting camera…');
  LT.local = await getMedia(LT.role);
  if (!LT.on || LT.id !== id) { stopLocal(); return; }
  if (LT.local) LT.local.getVideoTracks().forEach(t => { try { t.contentHint = 'motion'; } catch (e) {} });
  drawSelf(); drawBar();
  LT.ice = await iceFor(id);
  try { const { data } = await SB.auth.getSession(); const tok = data && data.session && data.session.access_token; if (tok && SB.realtime && SB.realtime.setAuth) await SB.realtime.setAuth(tok); } catch (e) {}
  const ch = LT.ch = SB.channel('live:' + id, { config: { private: true, broadcast: { self: false, ack: false } } });
  ch.on('broadcast', { event: 'sig' }, ({ payload }) => onSig(payload || {}));
  status('Connecting to the room…');
  ch.subscribe((st, err) => {
    if (!LT.on || LT.ch !== ch) return;
    if (st === 'SUBSCRIBED') { status(LT.role === 'coach' ? 'Waiting for the athlete to join…' : 'Waiting for the coach…'); hello(); clearInterval(LT.helloT); LT.helloT = setInterval(() => { if (LT.on && !Object.values(LT.peers).some(p => p.pc && p.pc.connectionState === 'connected')) hello(); }, 4000); }
    else if (st === 'CHANNEL_ERROR') status('The room refused this connection' + (err && /unauthori|denied|permission/i.test(String(err.message || err)) ? ' (not allowed, or the session has ended).' : '. Check the internet.'), 'bad');
    else if (st === 'TIMED_OUT') status('No answer from the BIOMOTOR cloud. Check the internet.', 'bad');
  });
  wakeOn();
  clearInterval(LT.statT); LT.statT = setInterval(stats, 2000);
}

/* signaling: tiny messages on the private channel */
function sig(m) { try { if (LT.ch) LT.ch.send({ type: 'broadcast', event: 'sig', payload: Object.assign({ from: LT.pid }, m) }); } catch (e) {} }
function hello(to) { sig({ t: 'hello', to: to || '*', role: LT.role, name: String(LT.myName || '').slice(0, 60), media: !!LT.local }); }
async function onSig(m) {
  if (!LT.on || !m || m.from === LT.pid || typeof m.from !== 'string' || m.from.length > 40) return;
  if (m.to && m.to !== '*' && m.to !== LT.pid) return;
  if (m.t === 'end') { ltLeave('The coach ended the session.'); return; }
  if (m.t === 'bye') { dropPeer(m.from); return; }
  if (m.t === 'hello') {
    const r = ['coach', 'client', 'parent'].includes(m.role) ? m.role : 'client';
    if (LT.role === 'parent' && r === 'parent') return;                       // two watchers have nothing to send each other
    let p = LT.peers[m.from];
    if (p && p.pc && ['failed', 'closed'].includes(p.pc.connectionState)) { dropPeer(m.from); p = null; }
    if (!p) { p = newPeer(m.from, r, m.name); if (m.to === '*') hello(m.from); }
    else { p.role = r; p.name = String(m.name || p.name || '').slice(0, 60); drawThumbs(); }
    return;
  }
  const p = LT.peers[m.from]; if (!p) return;
  // one message at a time per person: a network candidate must not overtake the offer it belongs to
  p.q = (p.q || Promise.resolve()).then(() => peerSig(p, m));
}
async function peerSig(p, m) {
  if (LT.peers[p.id] !== p) return;
  try {
    if (m.t === 'sdp' && m.d && (m.d.type === 'offer' || m.d.type === 'answer')) {
      const collide = m.d.type === 'offer' && (p.making || p.pc.signalingState !== 'stable');
      p.ignore = !p.polite && collide; if (p.ignore) return;
      await p.pc.setRemoteDescription(m.d);
      if (m.d.type === 'offer') { await p.pc.setLocalDescription(); sig({ t: 'sdp', to: p.id, d: p.pc.localDescription && p.pc.localDescription.toJSON ? p.pc.localDescription.toJSON() : p.pc.localDescription }); }
    } else if (m.t === 'ice' && m.c) {
      try { await p.pc.addIceCandidate(m.c); } catch (e) { if (!p.ignore) throw e; }
    }
  } catch (e) { console.warn('live room', e); }
}
function newPeer(id, role, name) {
  const pc = new RTCPeerConnection({ iceServers: LT.ice });
  const p = LT.peers[id] = { id, role, name: String(name || '').slice(0, 60), pc, polite: LT.pid > id, making: false, ignore: false, stream: null, dc: null, discT: null, failT: null, tuned: 0, stat: null, audio: null, vSender: null };
  if (LT.local) LT.local.getTracks().forEach(t => { const s = pc.addTrack(t, LT.local); if (t.kind === 'video') p.vSender = s; });
  p.dc = pc.createDataChannel('bm', { negotiated: true, id: 0 });
  p.dc.onmessage = e => { let d = null; try { d = JSON.parse(e.data); } catch (x) {} if (d && typeof d.t === 'string') onData(p, d); };
  pc.onnegotiationneeded = async () => {
    try { p.making = true; await pc.setLocalDescription(); sig({ t: 'sdp', to: id, d: pc.localDescription && pc.localDescription.toJSON ? pc.localDescription.toJSON() : pc.localDescription }); }
    catch (e) { console.warn('live offer', e); } finally { p.making = false; }
  };
  pc.onicecandidate = e => { if (e.candidate) sig({ t: 'ice', to: id, c: e.candidate.toJSON() }); };
  pc.ontrack = e => { p.stream = e.streams && e.streams[0] ? e.streams[0] : (p.stream || new MediaStream()); if (!e.streams || !e.streams[0]) p.stream.addTrack(e.track); playAudio(p); pickMain(); drawThumbs(); };
  pc.onconnectionstatechange = () => {
    const c = pc.connectionState;
    clearTimeout(p.discT);
    if (c === 'connected') { clearTimeout(p.failT); status(''); pickMain(); if (!p.tuned) { p.tuned = 1; pc.getSenders().forEach(s => { if (s.track && s.track.kind === 'video') tuneSender(s); }); } }
    else if (c === 'disconnected') { p.discT = setTimeout(() => { try { if (pc.connectionState === 'disconnected') pc.restartIce(); } catch (e) {} }, 6000); status('Connection weak – trying to keep the video…', 'warn'); }
    else if (c === 'failed') {
      try { pc.restartIce(); } catch (e) {}
      status('The video could not get through this network. Trying again…', 'bad');
      clearTimeout(p.failT); p.failT = setTimeout(() => { if (LT.peers[id] === p && pc.connectionState !== 'connected') { dropPeer(id); hello(); } }, 20000);
    }
    drawThumbs();
  };
  drawThumbs();
  return p;
}
async function tuneSender(s) {
  try {
    const p = s.getParameters(); p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
    p.encodings[0].maxBitrate = LT.role === 'client' ? 1500000 : 600000;
    p.encodings[0].maxFramerate = 30;
    p.degradationPreference = 'maintain-framerate';     // movement needs smooth frames more than sharpness
    await s.setParameters(p);
  } catch (e) {}
}
function dropPeer(id) {
  const p = LT.peers[id]; if (!p) return;
  clearTimeout(p.discT); clearTimeout(p.failT); try { p.pc.close(); } catch (e) {}
  try { if (p.audio) { p.audio.srcObject = null; p.audio.remove(); } } catch (e) {}
  delete LT.peers[id]; if (LT.main === id) LT.main = ''; pickMain(); drawThumbs();
  if (LT.on && !Object.keys(LT.peers).length) status(LT.role === 'coach' ? 'The athlete left. Waiting…' : 'Waiting for the coach…');
}

/* the data channel: step 1 = cues + rest timer; later steps register their own message types with BMLIVE.listen(type, fn) */
function onData(p, d) {
  if (d.t === 'cue' && p.role === 'coach') return showCue(String(d.text || '').slice(0, 80));
  if (d.t === 'timer' && p.role === 'coach') return startTimer(Math.max(0, Math.min(600, +d.sec || 0)), false);
  const h = LT.handlers[d.t]; if (h) h.forEach(fn => { try { fn(d, { from: p.id, role: p.role, name: p.name }); } catch (e) { console.warn(e); } });
}
LT.send = (msg, to) => { const s = JSON.stringify(msg); Object.values(LT.peers).forEach(p => { if ((!to || p.id === to) && p.dc && p.dc.readyState === 'open') try { p.dc.send(s); } catch (e) {} }); };
LT.listen = (type, fn) => { (LT.handlers[type] = LT.handlers[type] || []).push(fn); };
function sendCue(text) { text = String(text || '').trim().slice(0, 80); if (!text) return; LT.send({ t: 'cue', text }); showCue(text); }
function sendTimer(sec) { LT.send({ t: 'timer', sec }); startTimer(sec, true); }
function showCue(text) { const c = document.getElementById('ltCue'); if (!c) return; c.textContent = text; c.style.display = text ? 'block' : 'none'; clearTimeout(LT.cueT); LT.cueT = setTimeout(() => { c.style.display = 'none'; }, 5000); beep(880, 0.12); }
function startTimer(sec, mine) {
  LT.timerEnd = sec ? Date.now() + sec * 1000 : 0;
  const el = document.getElementById('ltTimer'); if (!el) return;
  clearInterval(LT.timerT);
  if (!sec) { el.style.display = 'none'; return; }
  const tick = () => {
    const left = Math.max(0, Math.ceil((LT.timerEnd - Date.now()) / 1000));
    el.style.display = 'block'; el.textContent = (left >= 60 ? Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') : left + 's');
    if (left <= 3 && left > 0 && left !== LT.lastBeep) { LT.lastBeep = left; beep(660, 0.1); }
    if (!left) { clearInterval(LT.timerT); beep(990, 0.35); el.textContent = 'GO'; setTimeout(() => { if (!LT.timerEnd || Date.now() >= LT.timerEnd) el.style.display = 'none'; }, 2500); }
  };
  tick(); LT.timerT = setInterval(tick, 250);
}
let AC = null;
function beep(f, d) { try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); const o = AC.createOscillator(), g = AC.createGain(); o.frequency.value = f; g.gain.value = 0.15; o.connect(g); g.connect(AC.destination); o.start(); o.stop(AC.currentTime + d); } catch (e) {} }

/* ---------- drawing the room ---------- */
function showRoom() {
  let r = document.getElementById('ltRoom');
  if (!r) { r = document.createElement('div'); r.id = 'ltRoom'; r.className = 'lt-room'; document.body.appendChild(r); }
  r.style.display = 'flex';
  const RN = { coach: 'Coach', client: 'Athlete', parent: 'Parent (watching)' };
  r.innerHTML = `<div class="lt-top"><div style="flex:1;min-width:150px"><b id="ltTitleTop"></b><div class="lt-sub" id="ltSubTop"></div></div>
    ${LT.minor ? '<span class="lt-chip minor" title="Under 18: the parent can watch this session">👪 Under 18 · parent can watch</span>' : ''}
    <span class="lt-chip" id="ltNet">Connecting…</span><span class="lt-chip" id="ltClock">0:00</span></div>
   <div class="lt-stage" id="ltStage"><video id="ltMain" playsinline autoplay muted></video><div id="ltAudio" style="display:none"></div>
    <div class="lt-wait" id="ltWait"><div style="font-size:34px">📡</div><div id="ltWaitTx">Starting…</div><button class="btn" id="ltSound" style="display:none">🔊 Tap for sound</button></div>
    <div class="lt-cue" id="ltCue"></div><div class="lt-timer" id="ltTimer"></div><div class="lt-thumbs" id="ltThumbs"></div></div>
   <div class="lt-coach" id="ltCoach"></div><div class="lt-bar" id="ltBar"></div>`;
  document.getElementById('ltTitleTop').textContent = LT.title || NAMEP;
  document.getElementById('ltSubTop').textContent = [LT.athlete, RN[LT.role] || ''].filter(Boolean).join(' · ');
  document.getElementById('ltSound').onclick = () => { Object.values(LT.peers).forEach(p => { if (p.audio) p.audio.play().catch(() => {}); }); const v = document.getElementById('ltMain'); if (v) v.play().catch(() => {}); document.getElementById('ltSound').style.display = 'none'; status(''); };
  document.body.style.overflow = 'hidden';
  drawBar(); drawThumbs(); pickMain();
  clearInterval(LT.clockT); LT.clockT = setInterval(() => { const c = document.getElementById('ltClock'); if (c && LT.joinedAt) { const s = Math.floor((Date.now() - LT.joinedAt) / 1000); c.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); } }, 1000);
}
function status(t, tone) {
  const w = document.getElementById('ltWait'), x = document.getElementById('ltWaitTx');
  if (!w || !x) return;
  const has = !!(LT.main && LT.peers[LT.main] && LT.peers[LT.main].stream);
  if (t) { x.textContent = t; w.style.display = 'flex'; w.style.background = has ? 'rgba(0,0,0,.5)' : ''; }
  else if (has) w.style.display = 'none';
  else { x.textContent = LT.role === 'coach' ? 'Waiting for the athlete to join…' : 'Waiting for the coach…'; w.style.display = 'flex'; w.style.background = ''; }
  x.style.color = tone === 'bad' ? '#ff8a8a' : tone === 'warn' ? '#ffd166' : '';
}
function drawBar() {
  const b = document.getElementById('ltBar'); if (!b) return;
  const hasV = !!(LT.local && LT.local.getVideoTracks().length), hasA = !!(LT.local && LT.local.getAudioTracks().length);
  const btn = (id, label, cls, fn) => { const e = document.createElement('button'); e.id = id; e.textContent = label; if (cls) e.className = cls; e.onclick = fn; return e; };
  b.innerHTML = '';
  if (hasA) b.appendChild(btn('ltMic', LT.mic ? '🎙 Mic' : '🔇 Mic off', LT.mic ? '' : 'off', () => { LT.mic = !LT.mic; LT.local.getAudioTracks().forEach(t => { t.enabled = LT.mic; }); drawBar(); }));
  if (hasV) b.appendChild(btn('ltCam', LT.cam ? '📷 Camera' : '🚫 Camera off', LT.cam ? '' : 'off', () => { LT.cam = !LT.cam; LT.local.getVideoTracks().forEach(t => { t.enabled = LT.cam; }); drawBar(); }));
  if (hasV) b.appendChild(btn('ltFlip', '🔄 Flip', '', flipCam));
  if (LT.role === 'coach') b.appendChild(btn('ltTools', '🗣 Cue / Rest', '', () => { const c = document.getElementById('ltCoach'); if (c) { c.classList.toggle('open'); drawCoach(); } }));
  b.appendChild(btn('ltLeave', 'Leave', LT.role === 'coach' ? '' : 'red', () => ltLeave('')));
  if (LT.role === 'coach') b.appendChild(btn('ltEndAll', 'End for everyone', 'red', () => ltEnd(LT.id)));
}
function drawCoach() {
  const c = document.getElementById('ltCoach'); if (!c || !c.classList.contains('open')) return;
  c.innerHTML = '';
  ['Go!', 'Slow down', 'Go deeper', 'Knees out', 'Chest up', 'Brace your core', 'Good rep!', 'Last rep'].forEach(t => { const e = document.createElement('button'); e.textContent = t; e.onclick = () => sendCue(t); c.appendChild(e); });
  const i = document.createElement('input'); i.maxLength = 80; i.placeholder = 'Type a cue and press Enter'; i.onkeydown = ev => { if (ev.key === 'Enter') { sendCue(i.value); i.value = ''; } }; c.appendChild(i);
  [30, 60, 90, 120].forEach(s => { const e = document.createElement('button'); e.textContent = '⏱ ' + (s < 60 ? s + 's' : s / 60 + ' min'); e.onclick = () => sendTimer(s); c.appendChild(e); });
  const x = document.createElement('button'); x.textContent = 'Stop timer'; x.onclick = () => sendTimer(0); c.appendChild(x);
}
function pickMain() {
  const ids = Object.keys(LT.peers).filter(k => LT.peers[k].stream);
  // the coach watches the athlete; the athlete and the parent watch the coach (else whoever has video)
  const want = LT.role === 'coach' ? 'client' : 'coach';
  if (!LT.main || !LT.peers[LT.main] || !LT.peers[LT.main].stream) LT.main = ids.find(k => LT.peers[k].role === want) || ids[0] || '';
  const v = document.getElementById('ltMain'); if (!v) return;
  const s = LT.main ? LT.peers[LT.main].stream : null;
  if (v.srcObject !== s) { v.srcObject = s; if (s) v.play().catch(() => {}); }
  if (s) status('');
}
function playAudio(p) {
  const box = document.getElementById('ltAudio'); if (!box || !p.stream || !p.stream.getAudioTracks().length) return;
  if (!p.audio) { p.audio = document.createElement('audio'); p.audio.autoplay = true; p.audio.setAttribute('playsinline', ''); box.appendChild(p.audio); }
  if (p.audio.srcObject !== p.stream) p.audio.srcObject = p.stream;
  p.audio.play().catch(() => { const b = document.getElementById('ltSound'); if (b) { b.style.display = ''; status('Tap the button for sound'); } });
}
function drawSelf() { drawThumbs(); }
function drawThumbs() {
  const box = document.getElementById('ltThumbs'); if (!box) return;
  const RN = { coach: 'Coach', client: 'Athlete', parent: 'Parent' };
  const want = new Set();
  const make = (key, label, stream, cls, onclick) => {
    want.add(key);
    let d = box.querySelector(`[data-k="${key}"]`);
    if (!d) { d = document.createElement('div'); d.dataset.k = key; d.innerHTML = '<video playsinline autoplay muted></video><span></span>'; box.appendChild(d); }
    d.className = 'lt-thumb ' + (cls || '');
    d.querySelector('span').textContent = label;
    const v = d.querySelector('video'); if (v.srcObject !== stream) { v.srcObject = stream || null; if (stream) v.play().catch(() => {}); }
    d.onclick = onclick || null;
  };
  if (LT.local && LT.local.getVideoTracks().length) make('self', 'You', LT.local, 'self' + (LT.facing === 'environment' ? ' back' : ''), null);
  Object.values(LT.peers).forEach(p => {
    const st = p.pc.connectionState, nm = (p.name || RN[p.role] || 'Guest') + (p.role === 'parent' ? ' (watching)' : '') + (st !== 'connected' ? ' · ' + (st === 'new' || st === 'connecting' ? 'connecting' : st) : '');
    if (p.id === LT.main) { want.add('chip-' + p.id); return; }
    make(p.id, nm, p.stream && p.stream.getVideoTracks().length ? p.stream : null, '', () => { LT.main = p.id; pickMain(); drawThumbs(); });
  });
  [...box.children].forEach(c => { if (!want.has(c.dataset.k)) c.remove(); });
  const main = LT.peers[LT.main];
  const n = document.getElementById('ltSubTop');
  if (n) n.textContent = [LT.athlete, ({ coach: 'You are the coach', client: 'You are the athlete', parent: 'You are watching' })[LT.role], main ? 'Showing: ' + (main.name || RN[main.role] || '') : ''].filter(Boolean).join(' · ');
}
async function flipCam() {
  if (!LT.local || !LT.local.getVideoTracks().length) return;
  const want = LT.facing === 'user' ? 'environment' : 'user';
  const old = LT.local.getVideoTracks()[0], c = old.getSettings ? old.getSettings() : {};
  LT.local.removeTrack(old); old.stop();                    // many Android phones cannot open two cameras at once
  const open = f => navigator.mediaDevices.getUserMedia({ video: { facingMode: f, width: { ideal: c.width || 1280 }, height: { ideal: c.height || 720 }, frameRate: { ideal: 30, max: 30 } } });
  let ns = null;
  try { ns = await open(want); LT.facing = want; } catch (e) { try { ns = await open(LT.facing); } catch (e2) {} toast('Could not switch the camera'); }
  if (!ns) { LT.cam = false; drawBar(); drawThumbs(); return; }
  const nt = ns.getVideoTracks()[0]; try { nt.contentHint = 'motion'; } catch (e) {}
  nt.enabled = LT.cam; LT.local.addTrack(nt);
  Object.values(LT.peers).forEach(p => { if (p.vSender) p.vSender.replaceTrack(nt).catch(() => {}); });
  drawThumbs();
}
async function stats() {
  if (!LT.on) return;
  const el = document.getElementById('ltNet'); if (!el) return;
  const p = LT.peers[LT.main] || Object.values(LT.peers)[0];
  if (!p) { el.textContent = 'Nobody else here yet'; el.className = 'lt-chip'; return; }
  try {
    const r = await p.pc.getStats(); let rtt = null, fps = null, h = null, relay = false, lost = 0, recv = 0, pair = null;
    r.forEach(s => {
      if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.selected)) { pair = s; if (s.currentRoundTripTime != null) rtt = Math.round(s.currentRoundTripTime * 1000); }
      if (s.type === 'inbound-rtp' && s.kind === 'video') { fps = s.framesPerSecond != null ? Math.round(s.framesPerSecond) : fps; h = s.frameHeight || h; lost += s.packetsLost || 0; recv += s.packetsReceived || 0; }
    });
    if (pair) r.forEach(s => { if (s.id === pair.localCandidateId && s.candidateType === 'relay') relay = true; });
    const loss = recv ? lost / (lost + recv) : 0;
    const q = p.pc.connectionState !== 'connected' ? 'bad' : (rtt != null && rtt > 400) || loss > 0.05 || (fps != null && fps < 12) ? 'warn' : 'ok';
    el.className = 'lt-chip ' + q;
    el.textContent = (q === 'ok' ? 'Good' : q === 'warn' ? 'Weak' : 'Poor') + (h ? ' · ' + h + 'p' : '') + (fps != null ? ' ' + fps + 'fps' : '') + (rtt != null ? ' · ' + rtt + ' ms' : '') + (relay ? ' · relay' : '');
    p.stat = { rtt, fps, h, relay, loss };
  } catch (e) {}
}
async function wakeOn() { try { if ('wakeLock' in navigator) LT.wake = await navigator.wakeLock.request('screen'); } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (LT.on && document.visibilityState === 'visible') wakeOn(); });
function stopLocal() { try { LT.local && LT.local.getTracks().forEach(t => t.stop()); } catch (e) {} LT.local = null; }
function ltLeave(note) {
  if (!LT.on) return;
  const id = LT.id, ch = LT.ch;
  sig({ t: 'bye' });
  Object.keys(LT.peers).forEach(k => { try { LT.peers[k].pc.close(); } catch (e) {} });
  stopLocal();
  clearInterval(LT.helloT); clearInterval(LT.statT); clearInterval(LT.clockT); clearInterval(LT.timerT); clearTimeout(LT.cueT);
  try { LT.wake && LT.wake.release(); } catch (e) {}
  if (ch) setTimeout(() => { try { SB.removeChannel ? SB.removeChannel(ch) : ch.unsubscribe(); } catch (e) {} }, 300);
  Object.assign(LT, { on: false, id: '', ch: null, peers: {}, main: '', wake: null, timerEnd: 0 });
  try { SB.rpc('live_leave', { p_session: id }).then(() => {}, () => {}); } catch (e) {}
  const r = document.getElementById('ltRoom'); if (r) { r.style.display = 'none'; r.innerHTML = ''; }
  document.body.style.overflow = '';
  if (note) toast(note);
  if (location.hash === '#' + KEY) ltLoad(true);
}
addEventListener('pagehide', () => { if (LT.on) { sig({ t: 'bye' }); try { SB.rpc('live_leave', { p_session: LT.id }); } catch (e) {} } });

/* an app update must not reload the page in the middle of a live session */
try { if (typeof updBusy === 'function') { const _ub = updBusy; updBusy = function () { return LT.on || _ub.apply(this, arguments); }; } } catch (e) {}
/* keep the list fresh while the page is open */
setInterval(() => { if (!LT.on && location.hash === '#' + KEY && document.visibilityState === 'visible') ltLoad(true); }, 20000);

Object.assign(window, { ltLoad, ltCreate, ltJoin, ltEnd, ltLog, ltAthNote, ltLeave });
// the first page may be drawn before this file loads
try { const n = document.getElementById('nav'); if (n && n.children.length && me()) { if (location.hash === '#' + KEY) render(); else drawNav(cur()); } } catch (e) {}
})();
