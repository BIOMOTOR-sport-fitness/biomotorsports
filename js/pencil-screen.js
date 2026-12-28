/* BIOMOTOR – Pencil Motor Screen inside EX.PX Clinical > Autism > Assessment battery.  (v307)
   Ten drawing tasks of BIOMOTOR's own (not BOT-2 items) on a tablet with a pencil: 3D and 2D demo, step pictures,
   automatic score, age norms from BIOMOTOR's own reference children, PDF. The page itself is js/pencil/screen.html.
   Stored: patient result = one record in the patient's Tests (c.tests, with .pen = drawings and details);
           reference children = db.xp.penRef; norms typed from a study = db.xp.penNorm. */
(function () {
'use strict';
if (typeof XPLIB === 'undefined' || !XPLIB.autism || !XPLIB.autism.battery) return;
const CODE = 'Pencil screen', NAME = 'BIOMOTOR Pencil Motor Screen (tablet and pencil)', TPL = CODE + ' – ' + NAME;
const TASK = { dots: 'Connect dots', road1: 'Straight road', road2: 'Curvy road', road3: 'Corner road', fill: 'Colour the fish', c1: 'Copy circle', c2: 'Copy cross', c3: 'Copy triangle', c4: 'Copy boat', tap: 'Fast taps' };
const F = ['Line control (0–100)', 'Copying shapes (0–100)', 'Fast taps (15 s)', 'Line control – age norm', 'Copying shapes – age norm', 'Fast taps – age norm',
 ...Object.keys(TASK).filter(k => k !== 'tap').map(k => TASK[k]), 'Hand used', 'Drawn with', 'Examiner', 'Official BOT-2 fine motor precision', 'Official BOT-2 fine motor integration', 'Official BOT-2 fine manual control'];
const ITEM = { cat: '1. Motor skills & physical fitness', pri: '1. Motor proficiency', code: CODE, name: NAME, purpose: 'Pencil control and copying on the screen: connect dots, roads, colouring, copying shapes and fast taps. Every task has a 3D and 2D demo with steps. It scores itself and makes a PDF.',
 age: '4–21 y', who: 'BIOMOTOR test – trained examiner', time: '10–15 min', interp: '0–100 is drawing accuracy, not a BOT-2 score. A percentile appears only when an age group has 30 reference children or a study norm is entered. Without it, compare the child with their own earlier sessions on the same tablet.',
 ref: 'BIOMOTOR’s own tasks and scoring; no published norms yet.', f: F };
const L0 = XPLIB.autism.battery, putIn = L => { if (!L.some(b => b.code === CODE)) { const i = L.findIndex(b => b.code === 'BOT-2'); L.splice(i + 1, 0, JSON.parse(JSON.stringify(ITEM))); } };
putIn(L0);
// a battery that was edited by hand is stored with the data: the new test is shown there too
const _f = window.xpF; window.xpF = function (id) { const f = _f.apply(this, arguments); if (f && id === 'autism' && Array.isArray(f.battery)) putIn(f.battery); return f; };

const str = (v, n) => String(v == null ? '' : v).slice(0, n), num = (v, a, b) => { const x = v === '' || v == null ? NaN : +v; return isFinite(x) ? Math.max(a, Math.min(b, x)) : null; };
const canSave = () => { const u = authUser(); return !!u && !(typeof roUser === 'function' && roUser(u)); };
/* only known fields with checked types are stored or shown – the same check on the way in and on the way out */
function clean(p) { p = p || {}; const R = {}; let pts = 0;
 Object.keys(TASK).forEach(k => { const q = p.R && p.R[k]; if (!q || typeof q !== 'object') return; const tap = k === 'tap', score = tap ? null : num(q.score, 0, 100); if (!tap && score == null) return;
  const o = { score, facts: (Array.isArray(q.facts) ? q.facts : []).slice(0, 6).filter(Array.isArray).map(x => [str(x[0], 60), str(x[1], 40)]), time: num(q.time, 0, 3600) || 0, lifts: tap ? null : num(q.lifts, 0, 9999) || 0, trial: num(q.trial, 1, 2) || 1, tries: (Array.isArray(q.tries) ? q.tries : []).slice(0, 2).map(x => num(x, 0, 999) || 0), demo: !!q.demo, flag: str(q.flag, 120), S: [] };
  if (tap) o.count = num(q.count, 0, 999) || 0; if (!tap && num(q.ed, 0, 100) != null) o.ed = num(q.ed, 0, 100);
  (Array.isArray(q.S) ? q.S : []).slice(0, 200).forEach(l => { if (!Array.isArray(l) || pts > 8000) return; const m = l.slice(0, 1500).filter(Array.isArray).map(z => [Math.round(num(z[0], -50, 1050) || 0), Math.round(num(z[1], -50, 650) || 0)]); pts += m.length; if (m.length) o.S.push(m); });
  R[k] = o; });
 const f = p.f || {}, g = k => str(f[k], 60); return { v: 1, pencil: !!p.pencil, p: num(p.p, 0, 100), c: num(p.c, 0, 100), t: num(p.t, 0, 999), R, f: { exam: g('exam'), age: g('age'), hand: /^(Right|Left)$/.test(f.hand) ? f.hand : '', ss: g('ss'), pr: g('pr'), sfp: g('sfp'), sfi: g('sfi') } }; }
const refs = () => (Array.isArray(xpDb().penRef) ? xpDb().penRef : []).map(x => ({ code: str(x.code, 40), age: num(x.age, 0, 99), at: +x.at || 0, ref: true, p: num(x.p, 0, 100), c: num(x.c, 0, 100), t: num(x.t, 0, 999) }));
function normsIn(q) { const o = {}; Object.keys(q || {}).forEach(k => { const x = q[k]; if (!/^[0-5][pct]$/.test(k) || !x) return; const n = num(x.n, 1, 1e6), mean = num(x.mean, 0, 999), sd = num(x.sd, 0.01, 999); if (n && mean != null && sd) o[k] = { n: Math.round(n), mean, sd, src: str(x.src, 80) }; }); return o; }
const past = (c, not) => (c.tests || []).filter(t => t.tpl === TPL && t.pen && t.id !== not).map(t => ({ code: c.id, at: new Date(t.date + 'T12:00').getTime(), p: num(t.pen.p, 0, 100), c: num(t.pen.c, 0, 100), t: num(t.pen.t, 0, 999) })).sort((a, b) => a.at - b.at);
let S = null;   // the open screen: { el, frame, mode, cid, rec }
function shut() { if (!S) return; S.el.remove(); S = null; document.body.style.overflow = ''; }
function open(mode, cid, rec) { if (!canSave()) return toast('Only BIOMOTOR staff can open this test'); shut(); try { closeModal(); } catch (e) {}
 const el = document.createElement('div'); el.id = 'bmPencil'; el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:#c8102e;padding-top:env(safe-area-inset-top,0px)';
 const fr = document.createElement('iframe'); fr.title = 'Pencil motor screen'; fr.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#fff'; fr.src = 'js/pencil/screen.html'; el.appendChild(fr); document.body.appendChild(el); document.body.style.overflow = 'hidden';
 S = { el, fr, mode, cid: cid || '', rec: rec || '' }; }
const tell = m => { if (S) S.fr.contentWindow.postMessage(m, location.origin); };
function dark() { const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(getComputedStyle(document.body).backgroundColor); return !!m && (+m[1] + +m[2] + +m[3]) / 3 < 100; }
addEventListener('message', e => { const m = e.data; if (!S || e.source !== S.fr.contentWindow || e.origin !== location.origin || !m) return;
 const c = S.mode === 'case' ? xpCase(S.cid) : null;
 if (m.type === 'bm-pencil-close') { shut(); try { render(); } catch (x) {} return; }
 if (m.type === 'bm-pencil-ready') { const r = c && S.rec ? c.tests.find(t => t.id === S.rec) : null, A = c ? xpaFromCase(c).age : null, by = str((authUser() || {}).name, 60);
  return tell({ type: 'bm-pencil-init', mode: S.mode, id: S.cid, rec: S.rec, name: c ? str(xpCaseName(c), 80) : '', age: A ? Math.round(A * 10) / 10 : '', by, theme: dark() ? 'dark' : 'light', H: refs().concat(c ? past(c, S.rec) : []), NM: normsIn(xpDb().penNorm), pen: r ? clean(r.pen) : null, notes: r ? str(r.notes, 2000) : '', date: r ? r.date : '' }); }
 if (m.type === 'bm-pencil-pdf') { if (m.buf instanceof ArrayBuffer) Promise.resolve(fcDownload(new Uint8Array(m.buf), str(m.name, 80).replace(/[^\w.-]+/g, '_') + '_' + today() + '.pdf')).catch(() => tell({ type: 'bm-pencil-error', text: 'The PDF was not saved. Try again.' })); return; }
 if (!canSave()) return tell({ type: 'bm-pencil-error', text: 'Your account cannot save.' });
 if (m.type === 'bm-pencil-norms') { xpDb().penNorm = normsIn(m.NM); save(); return; }
 if (m.type === 'bm-pencil-ref' && S.mode === 'ref') { const q = m.ref || {}, x = { id: uid('pr'), code: str(q.code, 40).trim(), age: num(q.age, 4, 21.99), hand: /^(Right|Left)$/.test(q.hand) ? q.hand : '', p: num(q.p, 0, 100), c: num(q.c, 0, 100), t: num(q.t, 0, 999), at: Date.now(), by: str((authUser() || {}).name, 60) }; if (!x.code || x.age == null) return tell({ type: 'bm-pencil-error', text: 'Enter a child code and an age from 4 to 21.' });
  const X = xpDb(); X.penRef = (Array.isArray(X.penRef) ? X.penRef : []).filter(y => y.code !== x.code).concat(x); save(); return tell({ type: 'bm-pencil-saved', H: refs(), text: 'Saved as a reference child.' }); }
 if (m.type === 'bm-pencil-save' && S.mode === 'case') { if (!c || m.id !== S.cid) return tell({ type: 'bm-pencil-error', text: 'This patient is no longer in the list.' });
  const vals = {}; F.forEach(k => { const v = m.vals && m.vals[k]; if (v != null && v !== '') vals[k] = str(v, 160); }); if (!Object.keys(vals).length) return tell({ type: 'bm-pencil-error', text: 'Finish at least one task first.' });
  const i = c.tests.findIndex(t => t.id === S.rec), r = { id: i >= 0 ? S.rec : uid('xpt'), date: i >= 0 ? c.tests[i].date : today(), tpl: TPL, vals, notes: str(m.notes, 2000), pen: clean(m.pen) };
  if (i >= 0) c.tests[i] = r; else c.tests.push(r); S.rec = r.id; save(); tell({ type: 'bm-pencil-saved', rec: r.id, H: refs().concat(past(c, r.id)), text: 'Saved in the patient record.' }); } });
/* “Start”, “Re-test”, “Edit” and “Test a patient” open the screen instead of the typed form */
const _tf = window.xpTestForm; window.xpTestForm = function (cid, tid, tpl) { const c = xpCase(cid), t = tid && c ? c.tests.find(x => x.id === tid) : null;
 if (c && ((!tid && tpl === TPL) || (t && t.tpl === TPL && t.pen))) return open('case', cid, tid || ''); return _tf.apply(this, arguments); };
window.bmPencilRef = () => open('ref');
window.bmPencilInfo = () => window.xpaBatSheet(CODE);
const _sh = window.xpaBatSheet; window.xpaBatSheet = function (code) { _sh.apply(this, arguments); if (code !== CODE && code !== 'BOT-2') return; const b = document.getElementById('modalBody'), bar = b && b.querySelector('.btn.pri[onclick^="xpaBatStart"]'); if (!bar) return;
 const x = document.createElement('button'); x.className = 'btn'; x.type = 'button'; if (code === CODE) { x.textContent = '▶ Demo / reference child'; x.onclick = window.bmPencilRef; } else { x.textContent = '✏️ Pencil motor screen'; x.onclick = window.bmPencilInfo; } bar.before(x); };
if (location.hash === '#expx-autism' || location.hash === '#expx') { try { render(); } catch (e) {} }
})();
