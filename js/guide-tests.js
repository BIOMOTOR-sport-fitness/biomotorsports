/* BIOMOTOR – guided tests inside EX.PX Clinical > Autism > Assessment battery.  (v308)
   All 17 priority tests open as a guided screen: 3D and 2D demo, step pictures, how to give it, stopwatch / counters,
   score boxes beside the demo, norms and a PDF report. The page is js/guide/test.html (moves.js = figures, tests.js = tests).
   (The 17th, “Pencil screen”, has its own page: js/pencil-screen.js.)
   Stored: one record in the patient's Tests; .vals keeps the field names of the battery, .guide keeps every value that was typed. */
(function () {
'use strict';
if (typeof XPLIB === 'undefined' || !XPLIB.autism || !XPLIB.autism.battery || typeof window.xpTestForm !== 'function') return;
const CODES = ['BOT-2', 'MABC-2', 'TGMD-3', 'KTK', 'PBS', 'Single-leg balance', '6MWT', 'Sit and reach', 'Handgrip', '10 m sprint', 'CMJ', 'Vineland-3', 'PEDI-CAT', 'SRS-2', 'Sensory Profile-2', 'Aberrant Behavior Checklist'];
const str = (v, n) => String(v == null ? '' : v).slice(0, n), canSave = () => { const u = authUser(); return !!u && !(typeof roUser === 'function' && roUser(u)); };
const codeOf = tpl => CODES.find(c => String(tpl || '').startsWith(c + ' – ')) || '';
const KEY = /^[a-z0-9]{1,8}$/i, BAD = /^(__proto__|constructor|prototype)$/;
/* short texts only, checked on the way in and on the way out */
function clean(g) { g = g || {}; const R = {}; Object.keys(g.R || {}).slice(0, 40).forEach(i => { if (!KEY.test(i) || BAD.test(i)) return; const o = {}; Object.keys(g.R[i] || {}).slice(0, 30).forEach(k => { const v = g.R[i][k]; if (KEY.test(k) && !BAD.test(k) && v != null && v !== '' && typeof v !== 'object') o[k] = str(v, 60); }); R[i] = o; });
 const f = g.f || {}; return { v: 1, R, f: { exam: str(f.exam, 60), age: str(f.age, 8), sex: /^[fm]$/.test(f.sex) ? f.sex : '' }, big: (Array.isArray(g.big) ? g.big : []).slice(0, 3).filter(Array.isArray).map(q => [str(q[0], 40), str(q[1], 40)]) }; }
let S = null;   // the open screen
function shut() { if (!S) return; S.el.remove(); S = null; document.body.style.overflow = ''; }
function open(mode, code, cid, rec, tpl) { if (!canSave()) return toast('Only BIOMOTOR staff can open this test'); shut(); try { closeModal(); } catch (e) {}
 const el = document.createElement('div'); el.id = 'bmGuide'; el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:#c8102e;padding-top:env(safe-area-inset-top,0px)';
 const fr = document.createElement('iframe'); fr.title = 'Guided test'; fr.allow = 'autoplay'; fr.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#fff'; fr.src = 'js/guide/test.html'; el.appendChild(fr); document.body.appendChild(el); document.body.style.overflow = 'hidden';
 S = { el, fr, mode, code, cid: cid || '', rec: rec || '', tpl: tpl || '' }; }
const tell = m => { if (S) S.fr.contentWindow.postMessage(m, location.origin); };
function dark() { const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(getComputedStyle(document.body).backgroundColor); return !!m && (+m[1] + +m[2] + +m[3]) / 3 < 100; }
addEventListener('message', e => { const m = e.data; if (!S || e.source !== S.fr.contentWindow || e.origin !== location.origin || !m) return;
 const c = S.mode === 'case' ? xpCase(S.cid) : null;
 if (m.type === 'bm-guide-close') { shut(); try { render(); } catch (x) {} return; }
 if (m.type === 'bm-guide-pencil') { const id = S.cid, b = ((xpF('autism') || {}).battery || []).find(x => x.code === 'Pencil screen'); if (S.mode !== 'case' || !b) return; shut(); window.xpTestForm(id, '', xpBatN(b)); return; }
 if (m.type === 'bm-guide-ready') { const r = c && S.rec ? c.tests.find(t => t.id === S.rec) : null, V = c ? xpaFromCase(c) : {};
  const H = c ? c.tests.filter(t => t.tpl === S.tpl && t.guide && t.id !== S.rec).map(t => ({ at: new Date(t.date + 'T12:00').getTime(), big: clean(t.guide).big })).sort((a, b) => a.at - b.at) : [];
  return tell({ type: 'bm-guide-init', code: S.code, mode: S.mode, id: S.cid, name: c ? str(xpCaseName(c), 80) : '', age: V.age ? Math.round(V.age * 10) / 10 : '', sex: V.sex || '', by: str((authUser() || {}).name, 60), theme: dark() ? 'dark' : 'light', H, guide: r && r.guide ? clean(r.guide) : null, notes: r ? str(r.notes, 2000) : '', date: r ? r.date : '' }); }
 if (m.type === 'bm-guide-pdf') { if (m.buf instanceof ArrayBuffer) Promise.resolve(fcDownload(new Uint8Array(m.buf), str(m.name, 80).replace(/[^\w.-]+/g, '_') + '_' + today() + '.pdf')).catch(() => tell({ type: 'bm-guide-error', text: 'The PDF was not saved. Try again.' })); return; }
 if (m.type === 'bm-guide-save' && S.mode === 'case') { if (!canSave()) return tell({ type: 'bm-guide-error', text: 'Your account cannot save.' }); if (!c || m.id !== S.cid) return tell({ type: 'bm-guide-error', text: 'This patient is no longer in the list.' });
  const vals = {}; Object.keys(m.vals || {}).slice(0, 60).forEach(k => { const v = m.vals[k]; if (k && k.length <= 100 && !BAD.test(k) && v != null && v !== '') vals[k] = str(v, 300); }); if (!Object.keys(vals).length) return tell({ type: 'bm-guide-error', text: 'Enter at least one result first.' });
  const i = c.tests.findIndex(t => t.id === S.rec), r = { id: i >= 0 ? S.rec : uid('xpt'), date: i >= 0 ? c.tests[i].date : today(), tpl: S.tpl, vals, notes: str(m.notes, 2000), guide: clean(m.guide) };
  if (i >= 0) c.tests[i] = r; else c.tests.push(r); S.rec = r.id; save(); tell({ type: 'bm-guide-saved' }); } });
/* “Start”, “Re-test” and “Test a patient” open the guided screen; an older typed result still opens its typed form */
const _tf = window.xpTestForm;
window.xpTestForm = function (cid, tid, tpl) { const c = xpCase(cid), t = tid && c ? c.tests.find(x => x.id === tid) : null, name = t ? t.tpl : tpl, code = codeOf(name);
 if (c && c.fid === 'autism' && code && (!tid || (t && t.guide))) return open('case', code, cid, tid || '', name); return _tf.apply(this, arguments); };
window.bmGuideDemo = code => open('demo', code);
const _sh = window.xpaBatSheet; window.xpaBatSheet = function (code) { _sh.apply(this, arguments); if (!CODES.includes(code)) return; const b = document.getElementById('modalBody'), bar = b && b.querySelector('.btn.pri[onclick^="xpaBatStart"]'); if (!bar) return;
 const x = document.createElement('button'); x.className = 'btn'; x.type = 'button'; x.textContent = '▶ Demo: 3D, 2D and steps'; x.onclick = () => open('demo', code); bar.before(x); };
})();
