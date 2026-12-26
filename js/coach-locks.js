/* BIOMOTOR – locked settings for coaches: ask with a purpose, the Owner opens or locks.
   Load this file AFTER js/attendance-photo.js (the bell) and js/page-access.js. Server side: supabase/stage3/79_coach_locks.sql and
   81_attendance_lock.sql (v295: Load Settings are open for every coach, the attendance reports of the athletes are locked).

   WHO        : every staff login that may not save a setting by its role (Coach, Sport Scientist, Trainer, Physio …). Owner and Organization
                Admin save everything as before; Head Coach and Staff Manager keep "Create Team" and all attendance.
   A LOCK     : one person and one setting. Locked is the normal state. The person writes what they need it for, the academy OWNER decides,
                and the Owner can lock it again at any time (page "Coach Locks").
   THE SERVER DECIDES. This file only shows the lock. Every save asks the server again, so a lock that was closed a moment ago holds also on a
   phone that is still open, was offline, or runs changed code. The change is then undone and the coach reads why.
   Until 79_coach_locks.sql has been run nothing changes on the server: the settings stay refused and the lock says "ask your Owner". */
(() => {
'use strict';
if (typeof P === 'undefined' || typeof BMT === 'undefined') return;
const E = esc, $ = id => document.getElementById(id), at = () => location.hash.slice(1), me = () => { try { return authUser(); } catch (e) { return null; } };
/* n: name, d: what it covers, pg: page, form: the form that belongs to it, rx: buttons and fields that change it */
const AREA = {
 attendance: { n: 'Attendance reports', d: 'Month report, Month by month and days more than 7 days ago. Marking athletes and their own check-in are not locked', pg: 'attendance',
  on: 'You can see and download the attendance of your athletes. The Owner can lock it again at any time.', eg: 'e.g. December report for the parents’ meeting' },
 load: { n: 'Load Settings', d: 'Weekly progression, deload and rounding in Quick Programs', pg: 'programs', form: 'lf' },
 ready: { n: 'Readiness limits', d: 'When an athlete is shown as Ready, Watch or Modify in Live Team Lift and Live Speed Track', pg: 'live-lift', pg2: 'speed-log', form: 'rsF', rx: /db\.meta\.ready=/ },
 analytics: { n: 'Team Analytics sections', d: 'Which sections are Auto, On or Off for the whole academy', pg: 'team-analytics', rx: /anCfg\(\)\[/ },
 teams: { n: 'Create Team', d: 'New teams, and changes to the teams this person created', pg: 'teams', form: 'tmF' },
 recruiting: { n: 'Recruiting board', d: 'Contacts, media review, content plan and the module switch. Athlete profiles are not locked', pg: 'recruiting', form: 'crF',
  rx: /rcDb\(\)\.(on=|media=|crm=|posts)|rcMediaAdd\(|rcPhoto\(|rcMediaDel\(|rcMSet\(|rcMReject\(|crmStage\(|crmLogSave\(|crmSend\(|crmEdit\(\)|ssSave\(/ } };
// which locks exist: the server says it ("areas"). A server without 81_attendance_lock.sql still locks Load Settings and not the attendance
const KEYS_NEW = ['attendance', 'ready', 'analytics', 'teams', 'recruiting'], KEYS_79 = ['load', 'ready', 'analytics', 'teams', 'recruiting'];
let KEYS = KEYS_NEW; const areas = L => { KEYS = ST.ready === false ? KEYS_79 : Array.isArray(L) ? L.filter(a => AREA[a]) : ST.ready ? KEYS_79 : KEYS_NEW; };
const isAre = a => /s$/.test(AREA[a].n) ? 'are' : 'is';
const WIDE = ['Head Coach', 'Staff Manager'], STAFFR = WIDE.concat('Coach', 'Sport Scientist', 'Trainer', 'Assistant', 'Physio');   // Doctor, Nutritionist and Sport Psychologist have only their own pages
const PG = 'coach-locks', CACHE = 'bm_locks', HEARD = 'bm_lk_heard', SEEN = 'bm_lk_seen';
const ls = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }, lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const ORG = () => BMT.org || (typeof CME !== 'undefined' && CME && CME.org) || '';   // a start without internet fills only CME
const table = () => typeof CLOUD !== 'undefined' && !!CLOUD && !!ORG() && typeof SB !== 'undefined' && !!SB && typeof CME !== 'undefined' && !!CME && !!CME.id;
const net = () => navigator.onLine !== false && !(typeof OFF !== 'undefined' && OFF.on);
const when = t => { try { return new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }); } catch (e) { return ''; } };

/* ---------- what the server says ---------- */
// ready: null = not known yet, false = the server does not have 79_coach_locks.sql
let ST = { key: '', ready: null, rows: [], fill: [] }, LOADED = 0, BUSY = false, RUN = null;
const key = () => table() ? CME.id + '|' + ORG() : '';
function here() { const k = key(); if (!k || ST.key === k) return !!k; const c = ls(CACHE, {}); ST = { key: k, ready: null, rows: c.key === k ? c.rows || [] : [], fill: c.key === k ? c.fill || [] : [] }; areas(c.key === k ? c.areas : null); LOADED = 0; return true; }
const needs = (u, a) => !!u && !u.owner && !isAdmin(u) && STAFFR.includes(u.role) && KEYS.includes(a) && !((a === 'teams' || a === 'attendance') && WIDE.includes(u.role));
const any = u => KEYS.some(a => needs(u, a));
const row = a => ST.rows.find(r => r.u === CME.id && r.a === a) || {};
const state = a => here() && ST.ready !== false ? row(a).s || 'locked' : 'locked';
const shut = a => table() && needs(me(), a) && state(a) !== 'open';
// a team this person created (a brand-new one is not in the last synced copy yet)
const mine = id => { const by = (BMT.ctx && BMT.ctx.teamBy) || {}; return by[id] ? by[id] === CME.id : !((typeof CBASE !== 'undefined' && CBASE.data && CBASE.data.teams) || []).some(t => t && String(t.id) === String(id)); };
const canEdit = id => !needs(me(), 'teams') || (state('teams') === 'open' && mine(id)), canFill = id => canEdit(id) || ST.fill.includes(String(id));

async function rpc(fn, a) { const { data, error } = await SB.rpc(fn, Object.assign({ p_org: ORG() }, a || {})); if (error) throw error; return data; }
const missing = e => /PGRST202|Could not find the function|42883|does not exist/i.test(String((e && e.code) || '') + ' ' + String((e && e.message) || e));
function load() { if (RUN) return RUN; const u = me(); if (!here() || !u || !(u.owner || any(u)) || !net()) return Promise.resolve(false); LOADED = Date.now();
 RUN = (async () => { const k = ST.key, was = ST, wasA = shut('attendance'), wasK = KEYS.join(); try { const r = await rpc('setting_access_state'); if (key() !== k) return false; ST = { key: k, ready: true, rows: r.rows || [], fill: r.fill || [] }; areas(r.areas); } catch (e) { if (key() !== k || !missing(e)) return false; ST = { key: k, ready: false, rows: [], fill: [] }; areas(); }
  const u2 = me(); if (!u2) return false; if (any(u2)) { lsSet(CACHE, ST.ready ? { key: k, rows: ST.rows, fill: ST.fill, areas: KEYS } : null); if (was.ready) tell(was); if (wasA !== shut('attendance') && window.BMATT && BMATT.fresh) BMATT.fresh(); } else if (u2.owner) hear();
  if (wasK !== KEYS.join() || JSON.stringify([was.ready, was.rows, was.fill]) !== JSON.stringify([ST.ready, ST.rows, ST.fill])) refresh(); return true; })().finally(() => { RUN = null; }); return RUN; }
// the coach: say it at once when the Owner decided
function tell(was) { KEYS.forEach(a => { const o = was.rows.find(r => r.u === CME.id && r.a === a) || {}, n = row(a); if (o.s === n.s || !n.d) return; if (n.s === 'open') toast(`🔓 ${AREA[a].n} ${isAre(a)} open for you`); else if (o.s === 'open') toast(`🔒 The Owner locked ${AREA[a].n} again`); else if (o.s === 'requested' && n.s === 'refused') toast(`🔒 ${AREA[a].n} ${isAre(a)} still locked`); }); }
// the Owner: the bell of the check-in photos also rings for a new request
const waiting = () => { const u = me(); return u && u.owner && here() ? ST.rows.filter(r => r.s === 'requested' && AREA[r.a]) : []; };
const person = id => { const u = (db.users || []).find(x => x && x.id === id); return (u && (u.name || u.email)) || 'A coach'; };
function hear() { const W = waiting(), S = ls(HEARD, {}), last = Date.parse(S[ST.key]) || 0, fresh = W.filter(r => Date.parse(r.r) > last); if (!fresh.length) return; S[ST.key] = W.map(r => r.r).sort((a, b) => Date.parse(b) - Date.parse(a))[0]; lsSet(HEARD, S);
 const t = fresh.length === 1 ? `${person(fresh[0].u)} asks to open ${AREA[fresh[0].a].n}` : `${fresh.length} requests to open a locked setting`;
 try { if (window.BMATT && BMATT.ring) BMATT.ring(t, W.length === 1 ? 'A coach asks to open a locked setting' : W.length + ' requests to open a locked setting', 'BIOMOTOR', () => at() === PG, () => go(PG)); } catch (e) {} }
// show the new state, but never throw away what somebody is typing
function refresh() { const p = at(); try { bellCount.textContent = todayItems().length || ''; } catch (e) {} badge(); if (p !== PG && !KEYS.some(a => AREA[a].pg === p || AREA[a].pg2 === p)) return; if (cBusy()) { ['modal', 'view'].forEach(i => dress($(i))); LATE = true; return; } LATE = false; render(); }
let LATE = false; setInterval(() => { if (LATE && !cBusy()) refresh(); }, 3000);

/* ---------- the lock on the screen ---------- */
if (!$('lkCss')) { const s = document.createElement('style'); s.id = 'lkCss'; s.textContent = `
.lk-bar{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;border:1px solid var(--line);border-left:4px solid var(--warn);border-radius:10px;padding:10px 12px;margin:0 0 14px;background:var(--card2);grid-column:1/-1}
.lk-bar.on{border-left-color:var(--ok)}.lk-bar>div{flex:1 1 220px;min-width:0;overflow-wrap:anywhere}.lk-row{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:12px 0;border-top:1px solid var(--line)}.lk-row>div{min-width:0;overflow-wrap:anywhere}
.lk-sw{display:flex;gap:8px;align-items:center;flex-shrink:0;cursor:pointer;font-size:14px;font-weight:600;white-space:nowrap}.lk-sw input{width:22px;height:22px;margin:0;accent-color:var(--accent);cursor:pointer}
details.lk-p{border-top:1px solid var(--line);padding:4px 0}details.lk-p>summary{cursor:pointer;padding:12px 0;font-size:16px;overflow-wrap:anywhere}`; document.head.appendChild(s); }
function barTxt(a) { const r = row(a), s = state(a);
 if (s === 'open') return `<b>🔓 ${E(AREA[a].n)} ${isAre(a)} open for you</b><div class="muted" style="font-size:13px">${AREA[a].on || 'Your changes count for the whole academy. The Owner can lock it again at any time.'}</div>`;
 if (s === 'requested') return `<b>🔒 Waiting for the Owner</b><div class="muted" style="font-size:13px">You asked on ${E(when(r.r))}: “${E(r.p)}”</div>`;
 const why = s === 'refused' ? `The Owner kept it locked on ${E(when(r.d))}.${r.n ? ` “${E(r.n)}”` : ''}` : r.d ? `The Owner locked it again on ${E(when(r.d))}.` : 'Only the Owner can open this for you.';
 return `<b>🔒 ${E(AREA[a].n)} ${isAre(a)} locked</b><div class="muted" style="font-size:13px">${why}${ST.ready === false ? ' Please talk to the Owner of your academy.' : ''}</div>`; }
const barBtn = a => { const s = state(a); return s === 'open' || ST.ready === false ? '' : s === 'requested' ? `<button type="button" class="btn sm" onclick="BMLock.back('${a}')">Take back</button>` : `<button type="button" class="btn sm pri" onclick="BMLock.ask('${a}')">Ask the Owner</button>`; };
const bar = (a, extra) => `<div class="lk-bar${state(a) === 'open' ? ' on' : ''}" data-lkbar="${a}" role="status"><div>${barTxt(a)}${extra ? `<div class="muted" style="font-size:13px">${extra}</div>` : ''}</div>${barBtn(a)}</div>`;
const put = (el, pos, a, extra) => { const root = pos === 'afterbegin' || pos === 'beforeend' ? el : el.parentNode, old = root.querySelector(`:scope>[data-lkbar="${a}"]`), h = bar(a, extra); if (old) { if (old.outerHTML !== h && old.dataset.h !== h) { const t = document.createElement('div'); t.innerHTML = h; t.firstChild.dataset.h = h; old.replaceWith(t.firstChild); } return; } el.insertAdjacentHTML(pos, h); const n = root.querySelector(`:scope>[data-lkbar="${a}"]`); if (n) n.dataset.h = h; };
const off = el => { if (!el.disabled) el.disabled = true; };
// a button that changes a locked setting: it shows the lock and opens the question instead
function lockBtn(b, a) { if (b.dataset.lk) return; b.dataset.lk = a; b.setAttribute('onclick', `BMLock.ask('${a}')`); b.insertAdjacentText('afterbegin', '🔒 '); }
function dress(root) { const u = me(); if (!root || !table() || !any(u)) return; here(); const p = at(), view = root.id === 'view';
 KEYS.forEach(a => { if (!needs(u, a)) return; const A = AREA[a], closed = shut(a), f = A.form && root.querySelector('#' + A.form);
  // the form stays readable: greyed values, no Save
  if (f) { put(f, 'afterbegin', a); const sm = closed && f.closest('details') && f.closest('details').querySelector('summary'); if (sm && !sm.dataset.lk) { sm.dataset.lk = a; sm.insertAdjacentText('afterbegin', '🔒 '); }
   if (closed) f.querySelectorAll('input,select,textarea,button').forEach(el => { if (el.closest('[data-lkbar]')) return; if (el.tagName === 'BUTTON') { if (el.type !== 'button' || (A.rx && A.rx.test(el.getAttribute('onclick') || ''))) el.style.display = 'none'; } else off(el); }); }
  if (closed && A.rx) root.querySelectorAll('[onclick],[onchange]').forEach(el => { if (el.closest('[data-lkbar]')) return; const c = el.getAttribute('onclick') || el.getAttribute('onchange') || ''; if (/^copyText\(/.test(c) || !A.rx.test(c)) return;
   if (el.tagName === 'SELECT' || el.tagName === 'INPUT') { off(el); const l = el.closest('label.btn'); if (l && !l.dataset.lk) { l.dataset.lk = a; l.style.opacity = '.55'; l.insertAdjacentText('afterbegin', '🔒 '); } } else if (!f || !f.contains(el)) lockBtn(el, a); }); });
 if (!view) return;
 if (p === 'programs' && shut('load')) root.querySelectorAll('[onclick="loadSettings()"]').forEach(b => { if (!b.dataset.lk) { b.dataset.lk = 'load'; b.insertAdjacentText('afterbegin', '🔒 '); } });
 if (p === 'recruiting') { const h = root.querySelector('.pagehead'); if (h) put(h, 'afterend', 'recruiting', shut('recruiting') ? 'Contacts, media review, the content plan and the module switch. You can work on athlete profiles as before.' : ''); }
 if (p === 'team-analytics') { const s = [...root.querySelectorAll('select')].find(x => AREA.analytics.rx.test(x.getAttribute('onchange') || '')); if (s) put(s.closest('.card'), 'beforeend', 'analytics'); }
 if (p === 'teams' && needs(u, 'teams')) teams(root); }
// Squads: a coach changes only teams they created; athletes also in teams they are on the staff of
function teams(root) { const T = String(tmSel || ''), fill = canFill(T) || (ST.ready !== true && !ST.fill.length);
 root.querySelectorAll('[onclick]').forEach(b => { const c = b.getAttribute('onclick') || '', m = /openForm\('teams','([^']+)'\)|byId\('teams','([^']+)'\)\.archived=|^tmDelete\('([^']+)'\)/.exec(c); if (m) { const id = m[1] || m[2] || m[3]; if (m[3] || !canEdit(id)) b.style.display = 'none'; return; }
  if (!fill && /^tRemove\(/.test(c)) b.style.display = 'none'; if (!fill && /^(tmAddSel|tmAddAll|tmCsvRun)\(/.test(c)) off(b); });
 if (fill || !T) return; root.querySelectorAll('[onchange]').forEach(x => { if (/tmPick\.add|tmCsvRun\(/.test(x.getAttribute('onchange'))) off(x); });
 const q = root.querySelector('#tmQ'), c = q && q.closest('.card'); if (c && !c.querySelector('[data-lkfill]')) c.querySelector('h3').insertAdjacentHTML('afterend', '<div class="lk-bar" data-lkfill="1"><div><b>🔒 View only</b><div class="muted" style="font-size:13px">The athletes of this team are changed by the Owner, an Organization Admin, a Head Coach or a Staff Manager. You can change teams that you create yourself.</div></div></div>'); }
const obs = new MutationObserver(ms => { const s = new Set(); ms.forEach(m => { const r = m.target.closest && m.target.closest('#view,#modal'); if (r) s.add(r); }); s.forEach(r => { try { dress(r); } catch (e) {} }); });
['view', 'modal'].forEach(i => { const el = $(i); if (el) obs.observe(el, { childList: true, subtree: true }); });
// a form that was open when the Owner locked the setting
document.addEventListener('submit', e => { const a = KEYS.find(k => AREA[k].form && e.target && e.target.id === AREA[k].form); if (a && shut(a)) { e.preventDefault(); e.stopImmediatePropagation(); window.BMLock.ask(a); } }, true);
openForm = (f => function (c, id) { if (c === 'teams' && table() && needs(me(), 'teams') && !(id ? canEdit(id) : state('teams') === 'open')) { id ? modal('<h3 style="margin-top:0">🔒 View only</h3><p>This team is changed by the Owner, an Organization Admin, a Head Coach or a Staff Manager.</p><div class="row" style="justify-content:flex-end"><button class="btn" onclick="closeModal()">Close</button></div>') : window.BMLock.ask('teams'); return; } return f.apply(this, arguments); })(openForm);

/* ---------- asking ---------- */
const why = e => { const m = String((e && e.message) || e || ''); return /too many requests/i.test(m) ? 'You asked five times today. Talk to the Owner' : /what you need it for/i.test(m) ? 'Write what you need it for' : /request has changed/i.test(m) ? 'This request has changed. Look at it again' : /only the academy Owner/i.test(m) ? 'Only the Owner can do this' : /not an active coach/i.test(m) ? 'This person is not an active coach or staff member any more' : /nothing to ask/i.test(m) ? 'Your role does not need this' : /fetch|network|connected/i.test(m) ? 'No internet. Try again' : 'It did not work. Try again'; };
async function run(fn, args, ok) { if (BUSY) return false; if (!net()) { toast('No internet. Try again'); return false; } BUSY = true; let good = false; try { const r = await rpc(fn, args); good = true; toast(typeof ok === 'function' ? ok(r) : ok); } catch (e) { toast(missing(e) ? 'Not switched on yet. Please talk to the Owner' : why(e)); } if (RUN) await RUN; await load(); BUSY = false; return good; }
window.BMLock = { name: a => (AREA[a] || {}).n || a, needs: a => table() && needs(me(), a), shut, bar, server: () => here() && ST.ready !== false, state, load, get st() { return ST; }, dress,
 ask: a => { if (!AREA[a] || !table()) return; const s = state(a); if (s === 'open') return; const box = h => modal(`<h3 style="margin-top:0">🔒 ${E(AREA[a].n)}</h3><p class="muted" style="margin-top:0">${E(AREA[a].d)}.</p>${h}`), close = '<button type="button" class="btn" onclick="closeModal()">Close</button>';
  if (s === 'requested' || ST.ready === false) { box(`${bar(a)}<div class="row" style="justify-content:flex-end">${close}</div>`); return; }
  const r = row(a); box(`${r.s === 'refused' ? `<p>${barTxt(a)}</p>` : '<p>Only the Owner can open this for you.</p>'}<form id="lkF"><label for="lkWhy">What do you need it for? *</label><textarea id="lkWhy" maxlength="300" required placeholder="${E(AREA[a].eg || 'e.g. New limits for the U19 squad this month')}" style="min-height:90px"></textarea><p class="muted" style="font-size:13px;margin:6px 0 0">The Owner reads this and decides. When it is approved, it opens only for you.</p><div class="row" style="justify-content:flex-end;gap:8px;margin-top:14px">${close}<button class="btn pri" id="lkGo">Send request</button></div></form>`);
  const w = $('lkWhy'); w.focus(); $('lkF').onsubmit = async e => { e.preventDefault(); const t = w.value.trim(); if (t.length < 3) { toast('Write what you need it for'); w.focus(); return; } const b = $('lkGo'); b.disabled = true; if (await run('request_setting_access', { p_area: a, p_purpose: t }, x => x === 'open' ? 'It is already open for you' : 'Request sent to the Owner')) closeModal(); else if ($('lkGo')) $('lkGo').disabled = false; }; },
 back: a => run('cancel_setting_request', { p_area: a }, 'Request taken back').then(ok => { if (ok && $('modal').classList.contains('open') && $('modal').querySelector('[data-lkbar]')) closeModal(); }),
 // the Owner
 ok: (u, a, r) => run('set_setting_access', { p_user: u, p_area: a, p_open: true, p_seen: r || null }, `🔓 ${AREA[a].n} ${isAre(a)} open for ${person(u)}`),
 no: (u, a, r) => { modal(`<h3 style="margin-top:0">Keep ${E(AREA[a].n)} locked?</h3><p>${E(person(u))} sees your answer and can ask again.</p><label for="lkNo">Answer (you can leave this empty)</label><input id="lkNo" maxlength="200" placeholder="e.g. Let us talk about it on Monday"><div class="row" style="justify-content:flex-end;gap:8px;margin-top:14px"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn pri" id="lkNoGo">Keep locked</button></div>`); $('lkNoGo').onclick = async () => { const n = $('lkNo').value.trim(); closeModal(); await run('set_setting_access', { p_user: u, p_area: a, p_open: false, p_note: n, p_seen: r || null }, 'Stays locked'); }; $('lkNo').focus(); },
 set: async (u, a, locked) => { if (!(await run('set_setting_access', { p_user: u, p_area: a, p_open: !locked }, locked ? `🔒 ${AREA[a].n} ${isAre(a)} locked for ${person(u)}` : `🔓 ${AREA[a].n} ${isAre(a)} open for ${person(u)}`))) render(); } };

/* ---------- the Owner's page ---------- */
TITLES[PG] = 'Coach Locks'; if (typeof SKMAP !== 'undefined') SKMAP[PG] = 'lock'; if (!OWNER_PAGES.includes(PG)) OWNER_PAGES.push(PG);
NAV.forEach(([, L]) => { const i = L.findIndex(x => x[0] === 'coaches-users'), j = L.findIndex(x => x[0] === 'page-access'); if (i >= 0 && !L.some(x => x[0] === PG)) L.splice((j >= 0 ? j : i) + 1, 0, [PG, TITLES[PG]]); });
const staff = () => (db.users || []).filter(u => u && u.status === 'Active' && any(u)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
const OPEN = {}; window.lkOpen = (id, on) => { OPEN[id] = on; };
P[PG] = () => { const live = table() && here(), L = live ? staff() : [], W = waiting().filter(r => L.some(u => u.id === r.u)), of = (u, a) => ST.rows.find(r => r.u === u && r.a === a) || {};
 const sub = r => r.s === 'open' ? `Open since ${E(when(r.d))}${r.p ? ` · “${E(r.p)}”` : ''}` : r.s === 'requested' ? `Asked on ${E(when(r.r))}: “${E(r.p)}”` : r.s === 'refused' ? `Kept locked on ${E(when(r.d))}` : r.d ? `Locked again on ${E(when(r.d))}` : 'Locked';
 const card = u => { const A = KEYS.filter(a => needs(u, a)), n = A.filter(a => of(u.id, a).s === 'open').length, w = A.some(a => of(u.id, a).s === 'requested'), op = OPEN[u.id] !== undefined ? OPEN[u.id] : n > 0 || w || L.length < 4;
  return `<details class="lk-p" ${op ? 'open' : ''} ontoggle="lkOpen('${E(u.id)}',this.open)"><summary><b>${E(u.name || u.email || '')}</b> <span class="muted" style="font-size:13px">${E(u.role)}</span> ${n ? `<span class="pill p-ok">${n} open</span>` : '<span class="pill p-blue">All locked</span>'}</summary>${A.map(a => { const r = of(u.id, a), lk = r.s !== 'open'; return `<div class="lk-row"><div><b>${lk ? '🔒' : '🔓'} ${E(AREA[a].n)}</b><div class="muted" style="font-size:13px">${E(AREA[a].d)}.</div><div style="font-size:13px">${sub(r)}</div></div><label class="lk-sw"><input type="checkbox" role="switch" aria-label="Lock ${E(AREA[a].n)} for ${E(u.name || '')}" ${lk ? 'checked' : ''} ${ST.ready ? '' : 'disabled'} onchange="BMLock.set('${E(u.id)}','${a}',this.checked)"><span>${lk ? 'Lock on' : 'Lock off'}</span></label></div>`; }).join('')}${WIDE.includes(u.role) ? '<p class="muted" style="font-size:13px;margin:0 0 10px">This role may always create and change teams and see all attendance.</p>' : ''}</details>`; };
 return head('Organisation', TITLES[PG], 'What a coach can use only after your approval. You open or lock each one for each person.') +
 (!live ? '<div class="card"><p class="muted" style="margin:0">The locks are kept in the cloud. Sign in with internet to see them.</p></div>' : ST.ready === false ? '<div class="card" id="lkOff" style="border:2px solid var(--bad)"><b>Requests are not switched on in the database yet.</b><p class="muted" style="margin:6px 0 0">Run supabase/stage3/79_coach_locks.sql once in the Supabase SQL Editor. Until then these settings stay locked for coaches.</p></div>' : '') +
 (live ? `<div class="card" id="lkWait"><h3 style="margin-top:0">Waiting for your approval</h3>${W.length ? W.map(r => `<div class="lk-row"><div><b>${E(person(r.u))}</b> asks to open <b>${E(AREA[r.a].n)}</b><div style="margin:4px 0">“${E(r.p)}”</div><div class="muted" style="font-size:13px">${E(when(r.r))}</div></div><div class="row" style="flex-shrink:0;gap:8px"><button class="btn sm pri" onclick="BMLock.ok('${E(r.u)}','${r.a}','${E(r.r)}')">Approve</button><button class="btn sm" onclick="BMLock.no('${E(r.u)}','${r.a}','${E(r.r)}')">Keep locked</button></div></div>`).join('') : `<p class="muted" style="margin:0">${ST.ready === null ? 'Loading…' : 'Nobody is waiting.'}</p>`}</div>
 <div class="card" id="lkAll"><h3 style="margin-top:0">Coaches and staff</h3><p class="muted" style="margin-top:0">Lock on: the person cannot change this setting or open this report. Lock off: it is open for this one person.</p>${L.map(card).join('') || '<p class="muted" style="margin:0">No active coach or staff accounts yet.</p>'}</div>` : '') +
 `<p class="muted" style="font-size:12.5px">You and Organization Admins can always use all of them. When a person becomes inactive or gets another role, their open locks close. Every request, approval and lock is written to the audit log. The bell rings for a new request while BIOMOTOR is open.</p>`; };
function badge() { const a = document.querySelector('#nav a[href="#' + PG + '"]'); if (!a) return; let b = a.querySelector('.pa-n'); const n = waiting().length; if (!n) { if (b) b.remove(); return; } if (!b) { b = document.createElement('span'); b.className = 'pa-n'; b.style.cssText = 'margin-left:auto;background:#fff;color:#b3122b;border-radius:99px;padding:1px 8px;font-size:12px;font-weight:800'; a.appendChild(b); } b.textContent = n; }
drawNav = (f => function () { f.apply(this, arguments); try { badge(); } catch (e) {} })(drawNav);
/* the bell list: the Owner's requests; for a coach the Owner's answers of the last three days, until they open that page */
notifExtra = (f => function () { const L = f.apply(this, arguments) || []; try { if (!table() || !here()) return L; waiting().forEach(r => L.push({ u: 1, txt: `🔒 ${person(r.u)} asks to open ${AREA[r.a].n}: “${r.p}”`, go: PG }));
 const u = me(); if (any(u)) { const S = ls(SEEN, {}); KEYS.forEach(a => { const r = row(a); if (!r.d || !needs(u, a) || Date.now() - Date.parse(r.d) > 2592e5 || S[ST.key + '|' + a] === r.d) return; L.push({ u: 2, txt: r.s === 'open' ? `🔓 The Owner opened ${AREA[a].n} for you` : r.s === 'refused' ? `🔒 The Owner kept ${AREA[a].n} locked${r.n ? `: “${r.n}”` : ''}` : `🔒 The Owner locked ${AREA[a].n} again`, go: AREA[a].pg }); }); } } catch (e) {} return L; })(notifExtra);

/* ---------- keep it fresh ---------- */
render = (f => function () { const out = f.apply(this, arguments); try { const u = me(), p = at(); if (u && table() && (u.owner || any(u))) { const k = ST.key; here(); if (k !== ST.key || Date.now() - LOADED > 20000) load();
  if (any(u)) { const S = ls(SEEN, {}); let c = 0; KEYS.forEach(a => { const d = (AREA[a].pg === p || AREA[a].pg2 === p) && row(a).d; if (d && S[ST.key + '|' + a] !== d) { S[ST.key + '|' + a] = d; c = 1; } }); if (c) lsSet(SEEN, S); } } } catch (e) {} return out; })(render);
setInterval(() => { const u = me(); if (u && (u.owner || !document.hidden)) load(); }, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
