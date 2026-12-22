/* BIOMOTOR – locked sections for athletes and parents.
   An athlete or parent sees their own pages as before, and below them the other sections with a lock. They can ask for a
   section; only the academy OWNER can open it, for that one person, and can lock it again at any time.
   The decision is kept and checked on the server (supabase/stage3/61_page_access.sql). An open section still shows an
   athlete or parent only their own records: the server never sends them anybody else's. */
(() => {
'use strict';
if (typeof P === 'undefined' || typeof ATH_NAV === 'undefined') return;
/* what can be opened: [key, name, pages]. Not in the list on purpose: accounts, payments, subscription, organisation and settings,
   medical / nutrition / psychology / clinical staff pages. They hold other people's data or change the academy. */
const SEC = [['autism', 'Autism: speech and games', (window.BM_AUTISM || []).map(x => x[0])]].concat(
 ['teams', 'programs', 'periodisation', 'workout-review', 'testing', 'testing-library', 'athlete-goals', 'fitness-consultation', 'sports-tests', 'events'].filter(k => P[k] && !ATH_NAV.some(g => g[1].some(x => x[0] === k))).map(k => [k, TITLES[k] || k, [k]]));
const sec = k => SEC.find(s => s[0] === k), PORTAL0 = PORTAL_PAGES.slice(), LK = 'lock-', NAME = k => TITLES[k] || k;
let ROWS = [], READY = null, LOADED = 0, SEL = '', BUSY = false;                        // READY: null not known yet, false = the server does not have it
const table = () => typeof CLOUD !== 'undefined' && !!CLOUD && typeof BMT !== 'undefined' && !!BMT.org && typeof SB !== 'undefined' && !!SB;
const uidOf = me => (typeof CME !== 'undefined' && CME && CME.id) || (me && (me.user || me.id)) || '';
const st = (user, k) => { const r = ROWS.find(x => x.user_id === user && x.page === k); return r ? r.status : 'locked'; };
const isOpen = (me, k) => st(uidOf(me), k) === 'open';
const pagesOpen = me => SEC.filter(s => isOpen(me, s[0])).flatMap(s => s[2]);
window.BMAccess = { allowed: (me, p) => !portalUser(me) || PORTAL0.includes(p) || pagesOpen(me).includes(p) };

/* ---------- reading and changing (server) ---------- */
async function load(quiet) {
 const me = authUser(); if (!me || !(portalUser(me) || me.owner)) return;
 if (!table()) { if (typeof CLOUD !== 'undefined' && CLOUD) return; ROWS = (db.pageAccess || []); READY = true; return; }   // one-device mode: kept in the local data
 const { data, error } = await SB.from('page_access').select('user_id,page,status,requested_at,decided_at').eq('org_id', BMT.org);
 LOADED = Date.now(); const old = JSON.stringify([ROWS, READY]);
 if (error) { if (/PGRST205|42P01|does not exist|schema cache/i.test((error.code || '') + ' ' + (error.message || ''))) { READY = false; ROWS = []; } else return; } else { READY = true; ROWS = data || []; }
 if (JSON.stringify([ROWS, READY]) !== old && !quiet) refresh(); }
/* redraw only what depends on the locks: never a page somebody is typing in */
function refresh() { const p = location.hash.slice(1), me = authUser(); if (!me) return; if (p === 'page-access' || p.startsWith(LK) || (portalUser(me) && !window.BMAccess.allowed(me, p))) render(); else try { drawNav(p); } catch (e) {} badge(); }
async function call(fn, args, local) {
 if (table()) { const { data, error } = await SB.rpc(fn, Object.assign({ p_org: BMT.org }, args)); if (error) throw error; await load(true); return data; }
 if (typeof CLOUD !== 'undefined' && CLOUD) throw new Error('The cloud is not connected');
 local(); ROWS = db.pageAccess; READY = true; try { localStorage.setItem(KEY, Shubham.stringify(db)); } catch (e) {} }
const put = (u, k, s, ask) => { db.pageAccess = (db.pageAccess || []).filter(x => !(x.user_id === u && x.page === k)); db.pageAccess.push({ user_id: u, page: k, status: s, requested_at: ask ? new Date().toISOString() : null, decided_at: ask ? null : new Date().toISOString() }); };
const why = e => { const m = String(e && e.message || e || ''); return /only the academy Owner/i.test(m) ? 'Only the Owner can do this' : /not an active athlete/i.test(m) ? 'This person is not an active athlete or parent' : /fetch|network|connected/i.test(m) ? 'No internet. Try again' : 'It did not work. Try again'; };
window.paAsk = async k => { if (BUSY || !sec(k)) return; BUSY = true; const me = authUser(); try { await call('request_page_access', { p_page: k }, () => put(uidOf(me), k, 'requested', true)); toast('Request sent to the Owner'); } catch (e) { toast(why(e)); } BUSY = false; render(); };
window.paSet = async (u, k, on) => { const me = authUser(); if (BUSY || !me || !me.owner || !sec(k)) return; BUSY = true; try { await call('set_page_access', { p_user: u, p_page: k, p_open: !!on }, () => put(u, k, on ? 'open' : 'locked')); toast(on ? 'Opened' : 'Locked'); } catch (e) { toast(why(e)); } BUSY = false; render(); badge(); };
window.paSel = v => { SEL = v; render(); };

/* ---------- athlete / parent: sidebar and lock page ---------- */
try { SKI.lock = '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'; } catch (e) {}
SEC.forEach(([k, n]) => { const id = LK + k; TITLES[id] = n; if (typeof SKMAP !== 'undefined') SKMAP[id] = 'lock';
 P[id] = () => { const me = authUser(), s = st(uidOf(me), k), mine = portalUser(me);
  return head('Locked section', n, 'The Owner decides who can open this section.') + `<div class="card" id="paLock" style="max-width:620px"><h3 style="margin-top:0">🔒 ${esc(n)} is locked</h3>` +
   (!mine ? '<p class="muted" style="margin:0">Athletes and parents see this page until the Owner opens the section for them.</p>'
   : s === 'requested' ? '<p style="margin:0"><b>Your request was sent.</b> The section opens here as soon as the Owner approves it.</p>'
   : READY === false ? '<p class="muted" style="margin:0">Please ask the academy Owner to open this section for you.</p>'
   : `<p>Ask the Owner to open it for your account. When it is approved, it appears in your menu.</p><button class="btn pri" data-ro-ok onclick="paAsk('${k}')">Ask the Owner</button>`) + '</div>'; }; });
axNav = (f => function (me) { const N = f(me); if (!portalUser(me)) return N;
 const out = N.map(g => [g[0], g[1].slice()]), open = SEC.filter(s => isOpen(me, s[0])), shut = SEC.filter(s => !isOpen(me, s[0])), at = out.findIndex(g => g[0] === 'ACCOUNT'), add = [];
 open.forEach(s => s[0] === 'autism' ? add.push(['AUTISM', (window.BM_AUTISM || []).slice()]) : null);
 const rest = open.filter(s => s[0] !== 'autism'); if (rest.length) add.push(['OPENED FOR YOU', rest.map(s => [s[0], s[1]])]);
 if (shut.length) add.push(['LOCKED', shut.map(s => [LK + s[0], s[1]])]);
 out.splice(at >= 0 ? at : out.length, 0, ...add); return out; })(axNav);
NAVG.push({ id: 'locked', label: 'Locked sections', ico: 'lock', one: 1, items: SEC.map(s => [LK + s[0], s[1]]) });
navGrpOpen = (f => id => { if (id === 'locked') { try { return localStorage.getItem('bm_nav_locked') === '1'; } catch (e) { return false; } } return f(id); })(navGrpOpen);

/* ---------- the Owner's page ---------- */
const PG = 'page-access'; TITLES[PG] = 'Athlete & Parent Access'; if (typeof SKMAP !== 'undefined') SKMAP[PG] = 'lock'; if (!OWNER_PAGES.includes(PG)) OWNER_PAGES.push(PG);
NAV.forEach(([, L]) => { const i = L.findIndex(x => x[0] === 'coaches-users'); if (i >= 0 && !L.some(x => x[0] === PG)) L.splice(i + 1, 0, [PG, TITLES[PG]]); });
const people = () => (db.users || []).filter(u => u && ['Athlete', 'Parent'].includes(u.role) && u.status === 'Active').sort((a, b) => String(a.name).localeCompare(String(b.name)));
const waiting = () => ROWS.filter(r => r.status === 'requested' && sec(r.page) && people().some(u => u.id === r.user_id));
P[PG] = () => { const L = people(), W = waiting(), nm = id => { const u = L.find(x => x.id === id); return u ? `${esc(u.name || u.email || '')} <span class="muted" style="font-size:13px">${esc(u.role)}</span>` : ''; };
 if (!L.some(u => u.id === SEL)) SEL = '';
 const openN = u => SEC.filter(s => st(u, s[0]) === 'open').length;
 return head('Organisation', TITLES[PG], 'Open a locked section for one athlete or parent, or lock it again. Only you, the Owner, can do this.') +
 (READY === false ? '<div class="card" id="paOff" style="border:2px solid var(--bad)"><b>Locks are not switched on in the database yet.</b><p class="muted" style="margin:6px 0 0">Run supabase/stage3/61_page_access.sql once in the Supabase SQL Editor. Until then every section below stays locked.</p></div>' : '') +
 `<div class="card" id="paWait"><h3 style="margin-top:0">Waiting for your approval</h3>${W.length ? W.map(r => `<div class="item"><span><b>${nm(r.user_id)}</b><div class="muted" style="font-size:13px">asks for ${esc(sec(r.page)[1])}</div></span><span class="row"><button class="btn sm pri" onclick="paSet('${esc(r.user_id)}','${r.page}',1)">Approve</button><button class="btn sm" onclick="paSet('${esc(r.user_id)}','${r.page}',0)">Keep locked</button></span></div>`).join('') : '<p class="muted" style="margin:0">Nobody is waiting.</p>'}</div>
 <div class="card" id="paOne"><h3 style="margin-top:0">One athlete or parent</h3>${L.length ? `<select onchange="paSel(this.value)" style="max-width:420px" aria-label="Athlete or parent"><option value="">Choose a person</option>${L.map(u => `<option value="${esc(u.id)}" ${u.id === SEL ? 'selected' : ''}>${esc(u.name || u.email || '')} (${esc(u.role)})${openN(u.id) ? ', ' + openN(u.id) + ' open' : ''}</option>`).join('')}</select>
 ${SEL ? SEC.map(([k, n]) => { const s = st(SEL, k), on = s === 'open'; return `<div class="item"><span><b>${on ? '🔓' : '🔒'} ${esc(n)}</b><div class="muted" style="font-size:13px">${on ? 'Open for this person' : s === 'requested' ? 'Locked, asked for it' : 'Locked'}</div></span><button class="btn sm ${on ? '' : 'pri'}" onclick="paSet('${esc(SEL)}','${k}',${on ? 0 : 1})" ${READY === false ? 'disabled' : ''}>${on ? 'Lock again' : 'Open'}</button></div>`; }).join('') : ''}` : '<p class="muted" style="margin:0">No active athlete or parent accounts yet.</p>'}</div>
 <p class="muted" style="font-size:12px">Always visible to athletes and parents: ${[...new Set(ATH_NAV.flatMap(g => g[1].map(x => x[1])))].map(esc).join(', ')}. Never available to them: accounts, payments, settings and clinical staff pages. In an open section they still see only their own records and cannot change anything.</p>`; };
function badge() { const a = document.querySelector('#nav a[href="#' + PG + '"]'); if (!a) return; let b = a.querySelector('.pa-n'); const n = waiting().length; if (!n) { if (b) b.remove(); return; } if (!b) { b = document.createElement('span'); b.className = 'pa-n'; b.style.cssText = 'margin-left:auto;background:#fff;color:#b3122b;border-radius:99px;padding:1px 8px;font-size:12px;font-weight:800'; a.appendChild(b); } b.textContent = n; }
drawNav = (f => function () { f.apply(this, arguments); try { badge(); } catch (e) {} })(drawNav);

/* ---------- which pages an athlete or parent may open right now ---------- */
const _r = render;
render = function () { const me = authUser();
 if (portalUser(me)) { const p = location.hash.slice(1), s = SEC.find(x => x[2].includes(p)); PORTAL_PAGES.length = 0; PORTAL_PAGES.push(...PORTAL0, ...pagesOpen(me), ...SEC.map(x => LK + x[0]));
  if (s && !PORTAL0.includes(p) && !isOpen(me, s[0]) && (READY !== null || !table())) { history.replaceState(null, '', '#' + LK + s[0]); }
  const k = location.hash.startsWith('#' + LK) && sec(location.hash.slice(1 + LK.length)); if (k && isOpen(me, k[0])) history.replaceState(null, '', '#' + k[2][0]); }
 const out = _r.apply(this, arguments); if (me && (portalUser(me) || me.owner) && Date.now() - LOADED > 20000) { LOADED = Date.now(); load().catch(() => {}); } return out; };
setInterval(() => { if (!document.hidden) { LOADED = Date.now(); load().catch(() => {}); } }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load().catch(() => {}); });
load().then(() => { try { if (authUser()) render(); } catch (e) {} }).catch(() => {});
})();
