/* BIOMOTOR – Autism folder in the sidebar (EX.PX Clinical → Autism):
     Autism guide
     Speech & Communication (Autism)   Count With Me, Speak Read & Write, picture board, home practice, progress
     Autism Games                      five calm hand games
   Each item has its own page and opens the same files as the Games page (games/). Game scores stay on this device;
   Count With Me rounds and a daily speech summary can be saved to an athlete's record (db.autismLog). */
(() => {
'use strict';
if (typeof P === 'undefined' || typeof NAV === 'undefined' || !P['expx-autism']) return;
const SP = 'autism-speech', GA = 'autism-games';
const T = [ // page, name, address, icon, short text, folder
 ['autism-count', 'Count With Me: 123 & ABC', 'games/count.html', '<path d="M5 7l2-1.500V18M11 8a2.500 2.500 0 1 1 4.500 1.500L11 18h5M19 6v12"/>', 'Numbers and alphabet in English, Hindi and Marathi. Bio says one, then waits until the child has said it.', SP],
 ['autism-read', 'Speak, Read & Write: Indian languages', 'games/read.html', '<path d="M12 6c-2-1.500-5-2-9-2v14c4 0 7 .5 9 2 2-1.500 5-2 9-2V4c-4 0-7 .5-9 2zM12 6v14M6 9h3M6 12h3M15 9h3"/>', 'Vowels, consonants, joined signs and words in 22 Indian languages and English. BIOMOTOR says it and writes it, then listens to the child.', SP],
 ['autism-board', 'Picture Board', 'games/speech.html#board', '<rect x="3" y="3" width="8" height="8" rx="1.500"/><rect x="13" y="3" width="8" height="8" rx="1.500"/><rect x="3" y="13" width="8" height="8" rx="1.500"/><rect x="13" y="13" width="8" height="8" rx="1.500"/>', 'The child taps a picture and the board says the word. Showing words on a board does not stop a child from learning to speak.', SP],
 ['autism-home', 'Home Practice', 'games/speech.html#home', '<path d="M4 11l8-7 8 7v9h-5v-6h-6v6H4z"/>', 'Six short cards for parents, inside things the family already does.', SP],
 ['autism-progress', 'Speech Progress', 'games/speech.html#prog', '<path d="M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6"/>', 'Pictures the child chose and words an adult heard.', SP],
 ['autism-lotus', 'Lotus’s Pluck', 'games/?g=lotus', '<path d="M12 19c-5 0-8-3-9-7 3 0 5 1 6 3-1-4 0-8 3-11 3 3 4 7 3 11 1-2 3-3 6-3-1 4-4 7-9 7z"/>', 'Pinch the petals, pull them off and drop them on the lily pad. Practises pinch grip and finger control.', GA],
 ['autism-blocks', 'Block Match', 'games/?g=blocks', '<rect x="3" y="12" width="8" height="8" rx="1"/><circle cx="17" cy="16" r="4"/><path d="M12 3l4 7H8z"/>', 'Carry each coloured shape to the outline that looks the same. Practises matching and attention.', GA],
 ['autism-feelings', 'Feelings Match', 'games/?g=feel', '<circle cx="12" cy="12" r="9"/><path d="M8.500 14.500q3.500 3 7 0M9 9.500v.5M15 9.500v.5"/>', 'Look at Bio’s face and choose the same feeling. Practises recognising and naming feelings.', GA],
 ['autism-copy', 'Copy My Hand', 'games/?g=copy', '<path d="M8 13V5a1.500 1.500 0 0 1 3 0v6M11 11V4a1.500 1.500 0 0 1 3 0v7M14 11V6a1.500 1.500 0 0 1 3 0v8c0 4-2 6-5 6-2.500 0-4-1-5.500-3.500L4.500 13a1.400 1.400 0 0 1 2.300-1.500L8 13"/>', 'My turn, your turn: copy Bio’s hand shape and hold it. Practises imitation and turn-taking.', GA],
 ['autism-breathe', 'Breathe with Bio', 'games/?g=breathe', '<path d="M3 9h10a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h6"/>', 'Open and close the hand slowly with each breath. Practises slow breathing and calming down.', GA]];
const byKey = k => T.find(t => t[0] === k), inF = f => T.filter(t => t[5] === f);
const esc2 = t => esc(String(t));
// shared with js/page-access.js: what an athlete or parent gets when the Owner opens the Autism section
window.BM_AUTISM = T.map(t => [t[0], t[1]]);
try {
 T.forEach(([k, n, , ic]) => { TITLES[k] = n + ' (Autism)'; if (typeof SKI !== 'undefined') { SKI[k] = ic; SKMAP[k] = k; } });
 if (typeof SKI !== 'undefined') { SKI[SP] = '<path d="M4 5h16v11H10l-5 4v-4H4zM8 9h8M8 12h5"/>'; SKI[GA] = '<rect x="3" y="8" width="18" height="10" rx="5"/><path d="M8 11v4M6 13h4M15.500 12v.5M18 14v.5"/>'; }
 NAV.forEach(([, L]) => { const i = L.findIndex(x => x[0] === 'expx-autism'); if (i >= 0) L.splice(i + 1, 0, ...T.filter(t => !L.some(x => x[0] === t[0])).map(t => [t[0], t[1]])); });
 // folders inside folders: EX.PX Clinical → Autism → the two folders. Outer groups first, each one takes its items
 const all = T.map(t => [t[0], t[1]]), g = NAVG.find(x => x.id === 'expx'); if (g) g.items.push(...all);
 NAVG.push({ id: 'autism', label: 'Autism', ico: (typeof SKMAP !== 'undefined' && SKMAP['expx-autism']) || 'clin', items: [['expx-autism', 'Autism guide'], ...all] },
  { id: SP, label: 'Speech & Communication (Autism)', ico: SP, items: inF(SP).map(t => [t[0], t[1]]) }, { id: GA, label: 'Autism Games', ico: GA, items: inF(GA).map(t => [t[0], t[1]]) });
 const st = document.createElement('style'); st.textContent = '#nav .nav-sub .nav-sub a{padding-left:46px!important}#nav .nav-sub .nav-sub .nav-sub a{padding-left:60px!important}#nav .nav-sub[data-g=expx]{background:rgba(0,0,0,.14);border-radius:14px;margin:2px 0 6px;padding:2px 0}#nav .nav-sub[data-g=autism]{border-left:2px solid rgba(255,255,255,.35);margin-left:18px}#nav .nav-sub[data-g=autism] a{padding-left:20px!important}#nav .nav-sub[data-g=autism] .nav-sub a{padding-left:36px!important}'; document.head.appendChild(st);
} catch (e) { console.warn('autism tools nav', e); }

/* ---- save results to an athlete ---- */
let who = '';
const STEP = ['Together', 'Repeat', 'Whole row', 'On my own', 'Take turns'], LANG = { en: 'English', hi: 'Hindi', mr: 'Marathi' }, SAVES = inF(SP).map(t => t[0]);
const canSave = () => { const me = authUser(); return !!me && !roUser(me) && !portalUser(me); };
const recs = (id, act) => (db.autismLog || []).filter(x => x.act === act && x.athlete === id);
const isSpeech = k => k !== 'autism-count' && k !== 'autism-read' && SAVES.includes(k);
const RSTEP = ['Vowels', 'Consonants', 'Join signs', 'Words', 'Own words', 'Build a word', 'Drag and join'], RLANG = { en: 'English', hi: 'Hindi', mr: 'Marathi', ml: 'Malayalam', te: 'Telugu', ta: 'Tamil', kn: 'Kannada', gu: 'Gujarati', bn: 'Bengali', pa: 'Punjabi', or: 'Odia', as: 'Assamese', ur: 'Urdu', kok: 'Konkani', ne: 'Nepali', sa: 'Sanskrit', mai: 'Maithili', doi: 'Dogri', brx: 'Bodo', mni: 'Manipuri', sat: 'Santali', sd: 'Sindhi', ks: 'Kashmiri' };
function whoBox(k) {
 if (!canSave()) return ''; if (who && !byId('athletes', who)) who = '';
 return `<div class="card" style="padding:12px 16px"><label for="acWho" style="display:block"><b>${isSpeech(k) ? 'Child using this board' : 'Save results to'}</b></label><select id="acWho" onchange="acSetWho(this.value)" style="margin-top:6px;max-width:420px"><option value="">This device only</option>${nutAthletes().map(a => `<option value="${esc(a.id)}" ${a.id === who ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>${isSpeech(k) ? '<p class="muted" style="font-size:12px;margin:6px 0 0">Each child has an own board and own words on this device. A daily summary goes to the child’s record.</p>' : ''}</div>`; }
const names = (x, v) => x.r.filter(q => q[1] === v).map(q => esc2(x.kind || x.act === 'read' ? q[0] : q[0] + 1)).join(', ') || '—';
function recBox(k) {
 const a = who && byId('athletes', who); if (!a || !canSave()) return '';
 const sp = isSpeech(k), rd = k === 'autism-read', L = recs(who, sp ? 'speech' : rd ? 'read' : 'count').slice().sort((x, y) => y.at - x.at), del = x => `<td><button class="btn sm" onclick="acDel('${x.id}')">Delete</button></td>`, wl = q => (Array.isArray(q) ? q : []).map(esc2).join(', ') || '—';
 const rows = L.slice(0, 20).map(x => sp ? `<tr><td>${fmtDate(x.date)}</td><td>${esc2(x.taps || 0)}</td><td>${wl(x.own)}</td><td>${wl(x.shown)}</td><td>${wl(x.said)}</td><td>${wl(x.copied)}</td>${del(x)}</tr>`
  : `<tr><td>${fmtDate(x.date)}</td><td>${esc((rd ? RSTEP : STEP)[x.step] || '')}<div class="muted" style="font-size:12px">${rd ? RLANG[x.lang] || '' : x.kind ? (x.kind === 'a' ? 'Alphabet' : 'Numbers') + ', ' + (LANG[x.lang] || '') : 'Numbers'}</div></td><td>${names(x, 'own')}</td><td>${names(x, 'help')}</td><td>${names(x, 'skip')}</td><td>${esc(x.by || '')}</td>${del(x)}</tr>`).join('');
 return `<div class="card"><h3 style="margin-top:0">${sp ? 'Speech and communication' : rd ? 'Speak, Read &amp; Write' : 'Count With Me'} – ${esc(a.name)}</h3>${L.length ? `<div class="tbl" style="overflow:auto"><table><tr>${(sp ? ['Date', 'Pictures', 'Chosen alone', 'After showing', 'Said', 'Copied', ''] : ['Date', 'Step', 'Said alone', 'With help', 'Skipped first', 'By', '']).map(h => `<th>${h}</th>`).join('')}</tr>${rows}</table></div>${L.length > 20 ? `<p class="muted" style="font-size:12px">Showing the last 20 of ${L.length}.</p>` : ''}` : '<p class="muted" style="margin:0">Nothing saved yet.</p>'}</div>`; }
const page = () => location.hash.slice(1), frame = () => document.getElementById('autismFrame');
const redraw = () => { const b = document.getElementById('acRec'); if (b) b.innerHTML = recBox(page()); };
function tellFrame() { const f = frame(), a = who && canSave() && byId('athletes', who); if (!f || !f.contentWindow) return;
 if (page() === 'autism-read') { f.contentWindow.postMessage(a ? { type: 'bm-read-who', id: a.id, name: a.name, log: recs(a.id, 'read').slice(-200).map(x => ({ t: x.at, s: x.step, l: x.lang, r: x.r })) } : { type: 'bm-read-who', id: '' }, location.origin); return; }
 f.contentWindow.postMessage(isSpeech(page()) ? { type: 'bm-speech-who', id: a ? a.id : '' } : a ? { type: 'bm-count-who', id: a.id, name: a.name, log: recs(a.id, 'count').slice(-200).map(x => ({ t: x.at, s: x.step, kind: x.kind, l: x.lang, r: x.r })) } : { type: 'bm-count-who', id: '' }, location.origin); }
window.acSetWho = v => { who = v; tellFrame(); redraw(); };
window.acDel = id => { if (!canSave()) return; db.autismLog = (db.autismLog || []).filter(x => x.id !== id); save(); redraw(); if (!isSpeech(page())) tellFrame(); toast('Deleted'); };
addEventListener('message', e => {
 const f = frame(), m = e.data; if (!f || e.source !== f.contentWindow || e.origin !== location.origin || !m) return;
 if (m.type === 'bm-count-ready' || m.type === 'bm-read-ready' || m.type === 'bm-speech-ready') { if (who) tellFrame(); return; }
 if (!canSave() || !who || m.who !== who || !byId('athletes', who)) return;
 const by = (authUser() || {}).name || '', str = (v, n) => String(v == null ? '' : v).slice(0, n), words = q => (Array.isArray(q) ? q : []).slice(0, 80).map(x => str(x, 24)); db.autismLog = db.autismLog || [];
 if (m.type === 'bm-read') { const q = m.round || {}, r = (Array.isArray(q.r) ? q.r : []).slice(0, 10).filter(z => Array.isArray(z) && ['own', 'help', 'skip'].includes(z[1])).map(z => [str(z[0], 24), z[1]]); if (!r.length || !RLANG[q.l]) return;
  db.autismLog.push({ id: uid('au'), act: 'read', athlete: who, date: today(), at: Date.now(), step: Math.max(0, Math.min(6, q.s | 0)), lang: q.l, r, by }); save(); redraw(); }
 if (m.type === 'bm-count') { const q = m.round || {}, r = (Array.isArray(q.r) ? q.r : []).slice(0, 10).filter(z => Array.isArray(z) && ['own', 'help', 'skip'].includes(z[1])).map(z => [str(z[0], 6), z[1]]); if (!r.length) return;
  db.autismLog.push({ id: uid('au'), act: 'count', athlete: who, date: today(), at: Date.now(), step: Math.max(0, Math.min(4, q.s | 0)), kind: q.kind === 'a' ? 'a' : 'n', lang: LANG[q.l] ? q.l : 'en', r, by }); save(); redraw(); }
 if (m.type === 'bm-speech') { const date = /^\d{4}-\d\d-\d\d$/.test(m.date) ? m.date : today(), id = 'as_' + who + '_' + date + '_' + str(m.dev, 8).replace(/\W/g, '');
  const x = { id, act: 'speech', athlete: who, date, at: Date.now(), taps: m.taps | 0, two: m.two | 0, own: words(m.own), shown: words(m.shown), said: words(m.said), copied: words(m.copied), by }, i = db.autismLog.findIndex(z => z.id === id);
  if (!x.taps && !x.said.length && !x.copied.length) { if (i < 0) return; } if (i < 0) db.autismLog.push(x); else db.autismLog[i] = x; save(); redraw(); } });

T.forEach(([k, n, u, , d, f]) => { const s = SAVES.includes(k); P[k] = () => head(f === SP ? 'Speech & Communication (Autism)' : 'Autism Games', n, d) + (s ? whoBox(k) : '') +
 `<iframe id="autismFrame" src="${u}" class="vbt-frame" allow="camera *; microphone *; fullscreen *; screen-wake-lock *; autoplay *; web-share *; clipboard-write *" allowfullscreen title="${n}"></iframe>` +
 `<p class="muted" style="font-size:12px">For practice and play, not a treatment or a test. A qualified therapist should set the goals. An adult stays with the child; stop if the child is upset.${s ? '' : ' Video and results stay on this device unless you download the video.'}</p>` + (s ? '<div id="acRec">' + recBox(k) + '</div>' : ''); });
/* a data refresh from the cloud must not restart an activity the child is in the middle of */
let was = '';
/* the sidebar is long: bring the open page's item into view (only when the page changes, never during a background update) */
function showOn() { try { const s = document.getElementById('side'), a = document.querySelector('#nav a.on'); if (!s || !a || !a.offsetParent) return; const r = a.getBoundingClientRect(), b = s.getBoundingClientRect(); if (r.top < b.top + 60 || r.bottom > b.bottom - 40) s.scrollTop += r.top - b.top - b.height * .4; } catch (e) {} }
/* the AI Coach button would lie on top of the game's own buttons */
function playing(h) { document.body.classList.toggle('bm-playing', h === '#games' || !!byKey(String(h).slice(1))); }
const _r = render;
render = function () {
 const h = location.hash, same = h === was, me = authUser(); was = h;
 if (same && h === '#games' && me && document.getElementById('gamesFrame')) { try { drawNav('games'); } catch (e) {} return; }   // a cloud update must not stop a game
 if (same && byKey(h.slice(1)) && frame() && me && (!window.BMAccess || window.BMAccess.allowed(me, h.slice(1)))) { try { drawNav(h.slice(1)); } catch (e) {} return; }
 const o = _r.apply(this, arguments); if (!same) { showOn(); playing(h); } return o;
};
playing(location.hash);
// this file loads after the first drawing: show the new items, and draw a page that was opened directly
try { const nv = document.getElementById('nav'); if (byKey(location.hash.slice(1))) render(); else if (nv && nv.children.length) drawNav(location.hash.slice(1)); } catch (e) {}
})();
