/* BIOMOTOR – the phone as the TV's remote (v288)
   Works with every TV that can open app.biomotorsports.com in a browser (Sony / Android TV, Google TV, Samsung, LG, Fire TV, HDMI stick
   or laptop …). The TV shows a 6-character code and a QR code. On the phone: 📺 → Phone remote → scan it or type the code.
   The phone then has: arrows, OK, Back, Home, Menu, scroll, a touch pad with a pointer, a page list, typing, video keys, text size.
   - The code is used once, to hand over a long random key through a Supabase broadcast channel; after that both devices talk on a
     channel named after that key and find each other again after a reload. Nothing is written to the database.
   - When both are on the same Wi-Fi a direct link (WebRTC data channel) takes over, so presses arrive faster; the cloud stays as reserve.
   - A TV that is signed in only obeys a phone signed in with the same account (an athlete who sees the code cannot use a coach's TV).
   - The TV only accepts the fixed list of actions below. Passwords are never typed from the phone.
   - A web page cannot change the TV's own volume, power or inputs. Real full screen, the camera question and choosing a file also need
     the TV's own remote (browser rule).
   This file runs on old TV browsers as it is: no ?. or ??, no CSS "inset". */
(function () {
'use strict';
const TVM = window.BMTVM; if (!TVM || typeof modal !== 'function') return;
const UA = navigator.userAgent || '', E = typeof esc === 'function' ? esc : s => String(s == null ? '' : s);
const LS = { get: k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} } };
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const rnd = (n, abc) => Array.from(crypto.getRandomValues(new Uint32Array(n)), x => abc[x % abc.length]).join('');
const uid = () => { try { const u = BMP.user(); return u ? String(u.id) : ''; } catch (e) { return ''; } };
const TOUCH = navigator.maxTouchPoints > 0 && /Mobile|iPhone|iPad|iPod|Macintosh/i.test(UA) && !TVM.tvBrowser;
const okKey = k => /^[A-Za-z0-9]{32}$/.test(k || '');
/* one channel with automatic new tries; returns { send, close } or null while the cloud is not ready */
function line(name, onMsg, onUp) {
  const L = { ch: null, dead: false };
  const up = () => { if (L.dead) return; const ch = L.ch = window.BMP && BMP.channel ? BMP.channel(name) : null; if (!ch) { setTimeout(up, 1500); return; }
    // the same channel may still be closing (remote closed and opened again at once): then try again a moment later
    try { ch.on('broadcast', { event: 'rc' }, ({ payload: m }) => { if (!L.dead && m) onMsg(m); })
      .on('broadcast', { event: 'tv' }, ({ payload: m }) => { if (!L.dead && m) onMsg(m); })
      .subscribe(s => { if (L.dead || ch !== L.ch) return; if (s === 'SUBSCRIBED') { L.up = true; onUp && onUp(); } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') { L.up = false; L.ch = null; try { ch.unsubscribe(); } catch (e) {} setTimeout(up, 4000); } }); } catch (e) { L.ch = null; setTimeout(up, 1200); } };
  up();
  L.send = (m, ev) => { try { if (L.ch && L.up) L.ch.send({ type: 'broadcast', event: ev || 'rc', payload: m }); } catch (e) {} };
  L.close = () => { L.dead = true; const c = L.ch; L.ch = null; if (c) setTimeout(() => { try { c.unsubscribe(); } catch (e) {} }, 300); };
  return L;
}
const css = document.createElement('style');
css.textContent = `
#tvrBox{position:fixed;right:16px;bottom:16px;z-index:90;display:none;align-items:center;pointer-events:none;background:#a00d22;background:var(--side-bg,#a00d22);color:#fff;border:2px solid #fff;border-radius:18px;padding:10px 14px;font-size:14px;line-height:1.35;box-shadow:0 8px 24px rgba(0,0,0,.35)}
#tvrBox b{font:800 26px/1.25 ui-monospace,Menlo,Consolas,monospace;letter-spacing:4px;display:block}
#tvrBox .q{width:104px;height:104px;background:#fff;border-radius:8px;margin-right:12px;flex:none}#tvrBox .q svg{display:block;width:100%;height:100%}
#tvrBox.sm{padding:4px 12px;font-size:13px}#tvrBox.sm b{display:inline;font-size:16px;letter-spacing:2px;margin-left:8px}#tvrBox.sm .q,#tvrBox.sm .x{display:none}
#tvrPtr{position:fixed;left:0;top:0;width:34px;height:34px;z-index:2147483001;pointer-events:none;display:none;transition:transform .11s linear}
#tvrList{position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147482000;background:rgba(20,8,10,.6);display:flex;align-items:center;justify-content:center;padding:4vh}
#tvrList>div{background:var(--card,#fff);color:var(--text,#111);border-radius:18px;padding:18px;width:min(640px,90vw);max-height:84vh;overflow:auto}
#tvrList button{display:block;width:100%;text-align:left;font:600 19px/1.3 inherit;font-family:inherit;padding:12px 16px;margin:6px 0;border-radius:12px;border:2px solid var(--line,#ccc);background:transparent;color:inherit}
#tvrList button:focus{border-color:#c8102e;border-color:var(--accent,#c8102e);background:rgba(200,16,46,.12);outline:0}
#tvr{position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147482500;--ac:var(--accent,#c8102e);--sd:var(--side-bg,#a00d22);--sL:max(14px,env(safe-area-inset-left));--sR:max(14px,env(safe-area-inset-right));background:var(--bg,#f6f6f7);color:var(--text,#1d1d22);display:flex;flex-direction:column;gap:12px;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;overscroll-behavior:none}
#tvr button{font:700 15px/1.15 inherit;font-family:inherit;color:var(--text,#1d1d22);background:var(--card,#fff);border:1px solid var(--line,#e3e3e8);box-shadow:0 3px 10px -4px rgba(60,10,18,.22);border-radius:16px;min-height:50px;padding:0 10px;touch-action:manipulation;display:flex;align-items:center;justify-content:center;gap:7px}
#tvr button svg{color:var(--ac)}#tvr button:active,#tvr button.dn{background:var(--ac);border-color:var(--ac);color:#fff}#tvr button:active svg,#tvr button.dn svg{color:#fff}
#tvr svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;flex:none}
#tvr .hd{display:flex;align-items:center;gap:10px;background:var(--sd);color:#fff;padding:max(12px,env(safe-area-inset-top)) var(--sR) 12px var(--sL);border-radius:0 0 22px 22px;box-shadow:0 10px 24px -14px rgba(90,0,15,.7)}#tvr .hd>div{flex:1;min-width:0;line-height:1.3}#tvr .hd b{display:block;font-size:17px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#tvr .hd small{font-size:13px;color:#ffe3e6}
#tvr .hd button{min-height:44px;background:#fff;border-color:#fff;color:#a00d22}#tvr .ty,#tvr .pw,#tvr .pane{margin:0 var(--sR) 0 var(--sL)}
#tvr .dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#f59e0b;margin-right:6px}#tvr.live .dot{background:#22c55e}
#tvr .ty{display:none;gap:8px}#tvr .ty.on{display:flex}#tvr .ty input,#tvr .pg input{flex:1;min-width:0;width:100%;font-size:17px;padding:11px 13px;border-radius:12px;border:2px solid var(--ac);background:var(--card,#fff);color:var(--text,#111);user-select:text;-webkit-user-select:text}
#tvr .pw{display:none;font-size:14px;font-weight:600;color:var(--ac)}#tvr .pw.on{display:block}
#tvr .pg input{flex:none}
#tvr .pane{flex:1;min-height:0;display:none;flex-direction:column;gap:10px}#tvr[data-tab=rem] .rm,#tvr[data-tab=pad] .pd,#tvr[data-tab=pages] .pg,#tvr[data-tab=more] .mo{display:flex}
#tvr .mid{display:flex;gap:12px;justify-content:center;align-items:stretch;flex:3 1 200px;max-height:330px;min-height:170px;touch-action:none}
#tvr .pad4{display:grid;grid-template:repeat(3,1fr)/repeat(3,1fr);gap:7px;flex:1;max-width:330px}
#tvr .pad4 button,#tvr .scr button{min-height:0;touch-action:none}#tvr .pad4 .ok{background:linear-gradient(140deg,#e0193a,#a00d22);background:linear-gradient(140deg,var(--ac),color-mix(in srgb,var(--ac) 72%,#000));border-color:transparent;color:#fff;font-size:23px;font-weight:900;border-radius:50%}#tvr .pad4 .ok:active,#tvr .pad4 .ok.dn{background:var(--card,#fff);color:var(--ac);border-color:var(--ac)}
#tvr .scr{display:flex;flex-direction:column;gap:7px;width:76px}#tvr .scr button{flex:1;flex-direction:column;gap:2px;font-size:13px}
#tvr .rw{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:8px}#tvr .rw button{touch-action:none}
#tvr .vid{display:none}#tvr.hasvid .vid{display:grid}
#tvr .tp{flex:2 1 90px;min-height:76px;border:2px dashed var(--ac);background:var(--card,#fff);border-radius:18px;display:flex;align-items:center;justify-content:center;text-align:center;color:var(--muted,#646873);font-size:14px;line-height:1.45;padding:10px;touch-action:none}
#tvr .pd .tp{flex:1}
#tvr .ls{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;display:block}#tvr .ls h4{margin:14px 4px 6px;font-size:13px;font-weight:700;color:var(--muted,#646873)}
#tvr .ls button{width:100%;justify-content:flex-start;text-align:left;margin:0 0 6px;padding:0 14px}#tvr .ls button.cur{background:var(--ac);border-color:var(--ac);color:#fff}
#tvr .mo{overflow-y:auto}#tvr .mo .it{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:600}#tvr .mo .it>span{flex:1}#tvr .mo .it button{min-width:52px}#tvr .mo input[type=range]{flex:1.2;accent-color:var(--ac);height:44px;min-width:0}#tvr .mo p{font-size:14px;line-height:1.5;color:var(--muted,#646873);margin:4px 0}
#tvr .tabs{margin:0;display:grid;grid-template-columns:repeat(4,1fr);gap:6px;background:var(--sd);border-radius:22px 22px 0 0;padding:8px var(--sR) max(8px,env(safe-area-inset-bottom)) var(--sL)}#tvr .tabs button{flex-direction:column;gap:3px;font-size:12.5px;background:transparent;border-color:transparent;box-shadow:none;color:#fff;min-height:52px;padding:0}#tvr .tabs button svg{color:inherit}#tvr .tabs button[aria-selected=true]{color:#a00d22;background:#fff}#tvr .tabs button[aria-selected=true] svg{color:#a00d22}
#tvrCam{position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147482600;background:#000;color:#fff}#tvrCam video{width:100%;height:100%;max-height:none;border-radius:0;object-fit:cover}#tvrCam div{position:absolute;left:50%;top:44%;width:min(66vw,280px);height:min(66vw,280px);transform:translate(-50%,-50%);border:4px solid #c8102e;border-radius:24px}#tvrCam p{position:absolute;left:16px;right:16px;bottom:100px;text-align:center;font-weight:700;text-shadow:0 1px 6px #000}#tvrCam button{position:absolute;left:16px;right:16px;bottom:30px;min-height:52px;font:700 17px inherit;font-family:inherit;border-radius:14px;border:0;background:#fff;color:#111}
@media(orientation:landscape) and (max-height:520px){#tvr{gap:6px}#tvr .hd{padding-top:6px;padding-bottom:6px}#tvr .hd small{display:inline}#tvr .hd b{display:inline;font-size:15px;margin-right:10px}#tvr .hd button{min-height:36px}#tvr[data-tab=rem] .rm{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:auto;gap:6px 12px}#tvr .mid{grid-row:1/4;min-height:0;max-height:none}#tvr .rw button{min-height:44px}#tvr .tabs{padding-top:4px;padding-bottom:4px}#tvr .tabs button{flex-direction:row;min-height:36px;gap:6px}#tvr .tp{min-height:50px;padding:4px 10px;font-size:13px}}`;
document.head.appendChild(css);

/* =============================== the TV =============================== */
const TV = { pc: null, dc: null, code: '', codeL: null, keyL: null, key: LS.get('bm_tvr_key'), seen: 0, codeAt: 0, px: null, py: 0, away: false };
/* the document that has the focus: the platform, or a page inside it (games, trackers) */
function inner() { let d = document; for (let i = 0; i < 4; i++) { const a = d.activeElement; let c = null; if (a && a.tagName === 'IFRAME') { try { c = a.contentDocument; } catch (e) {} } if (!c || !c.body) break; d = c; } return d; }
const FOC = 'a[href],button,input:not([type=hidden]),select,textarea,iframe,summary,[tabindex]:not([tabindex="-1"]),[onclick]';
const vis = e => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const c = e.ownerDocument.defaultView.getComputedStyle(e); return c.visibility !== 'hidden' && c.display !== 'none'; };
const list = () => document.getElementById('tvrList');
const textual = a => !!a && (a.isContentEditable || a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/^(button|submit|checkbox|radio|range|color|file|reset|image)$/.test(a.type)));
const DIR = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
/* arrows inside a page that has no remote support of its own */
function navIn(d, dir) {
  const L = [...d.querySelectorAll(FOC)].filter(e => !e.disabled && vis(e)), a = d.activeElement; if (!L.length) return false;
  if (!a || a === d.body || !L.includes(a)) { if (!L[0].hasAttribute('tabindex') && !L[0].matches('a,button,input,select,textarea,summary')) L[0].tabIndex = 0; L[0].focus(); return true; }
  const r = a.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2; let best = null, bs = 1e12;
  for (const x of L) { if (x === a || x.contains(a) || a.contains(x)) continue; const q = x.getBoundingClientRect(), dx = q.left + q.width / 2 - cx, dy = q.top + q.height / 2 - cy, al = dx * dir[0] + dy * dir[1]; if (al <= 4) continue; const sc = al + (Math.abs(dx * dir[1]) + Math.abs(dy * dir[0])) * 2.5; if (sc < bs) { bs = sc; best = x; } }
  if (!best) return false;
  if (!best.matches('a,button,input,select,textarea,summary,iframe,[tabindex]')) best.tabIndex = 0;
  best.focus({ preventScroll: true }); best.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return true;
}
function key(d, k) { const t = d.activeElement || d.body, W = d.defaultView, e = new W.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); t.dispatchEvent(e); return e.defaultPrevented; }
function arrow(k) {
  const dir = DIR[k]; hidePtr();
  const o = list(); if (o) { const B = [...o.querySelectorAll('button')], i = B.indexOf(document.activeElement), n = B[Math.max(0, Math.min(B.length - 1, i + (dir[1] || dir[0])))]; if (n) { n.focus(); n.scrollIntoView({ block: 'nearest' }); } return; }
  const d = inner(), a = d.activeElement;
  // after scrolling, start from what is on the screen now, not from the old place
  if (TV.away && a && a !== d.body && a.tagName !== 'IFRAME') { const r = a.getBoundingClientRect(), H = d.defaultView.innerHeight; if (r.bottom < 0 || r.top > H) { const side = a.closest('#side'), L = [...(side || d.querySelector('#view') || d).querySelectorAll(FOC)].filter(e => { if (e.disabled || !vis(e)) return false; const q = e.getBoundingClientRect(); return q.top >= 60 && q.bottom <= H; }); if (L[0]) { TV.away = false; if (!L[0].matches('a,button,input,select,textarea,summary,iframe,[tabindex]')) L[0].tabIndex = 0; L[0].focus({ preventScroll: true }); return; } } }
  TV.away = false;
  if (d !== document) {
    if (textual(a) || (a && a.tagName === 'SELECT') || !key(d, k)) { if (!navIn(d, dir)) { const f = d.defaultView.frameElement; window.focus(); if (f && f.ownerDocument === document && TVM.move) TVM.move(f, dir); } }
    return;
  }
  if (location.hash.startsWith('#tv-')) { key(d, k); return; }
  if (a && a.type === 'range' && dir[0]) { dir[0] > 0 ? a.stepUp() : a.stepDown(); fire(a, 'input'); fire(a, 'change'); return; }   // sliders
  if (a && (textual(a) || a.tagName === 'SELECT') && TVM.move) { TVM.move(a, dir); return; }   // text boxes and lists: leave them
  key(d, k);
}
const editable = a => textual(a) && !a.readOnly && !a.disabled;
/* a list or a question, shown large on the TV and answered with the arrows and OK */
function ask(title, opts, on, cur) {
  closeAsk(); const back = document.activeElement, o = document.createElement('div'); o.id = 'tvrList'; o._back = back;
  o.innerHTML = `<div role="dialog"><div style="font-size:19px;font-weight:800;margin-bottom:8px;white-space:pre-line">${E(title)}</div></div>`;
  opts.forEach((t, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.onclick = () => { closeAsk(); on(i); }; o.firstChild.appendChild(b); });
  document.body.appendChild(o); const B = o.querySelectorAll('button'), f = B[Math.max(0, cur || 0)] || B[0]; if (f) { f.focus(); f.scrollIntoView({ block: 'center' }); }
}
function closeAsk() { const o = list(); if (!o) return; const b = o._back; o.remove(); try { b && b.isConnected && b.focus({ preventScroll: true }); } catch (e) {} }
function fire(el, t) { el.dispatchEvent(new (el.ownerDocument.defaultView.Event)(t, { bubbles: true })); }
/* "Are you sure?" windows of the browser cannot be answered from a phone: while the phone presses, BIOMOTOR asks in its own window */
let PRESS = null; const native = window.confirm;
window.confirm = function (msg) {
  const p = PRESS; if (!p) return native.apply(window, arguments);
  const m = String(msg == null ? '' : msg); if (p.yes.has(m)) return true;
  setTimeout(() => ask(m, ['Cancel', 'OK'], i => { if (i === 1 && p.el.isConnected) { p.yes.add(m); press(p.el, p.yes); } }), 0);
  return false;
};
function press(el, yes) { PRESS = { el, yes: yes || new Set() }; try { el.click ? el.click() : el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); } finally { PRESS = null; } }
function ok(el) {
  if (!el || el === el.ownerDocument.body) return;
  if (el.tagName === 'SELECT' && !el.disabled) { const O = [...el.options].filter(x => !x.disabled); ask(label(el) || 'Choose', O.map(x => x.text), i => { el.value = O[i].value; el.selectedIndex = O[i].index; fire(el, 'input'); fire(el, 'change'); }, O.findIndex(x => x.selected)); return; }
  if (editable(el)) { el.focus(); state(); return; }
  press(el);
}
function label(a) { const l = a.labels && a.labels[0]; return String(a.getAttribute('aria-label') || a.placeholder || (l && l.textContent) || a.title || '').trim().replace(/\s+/g, ' ').slice(0, 60); }
/* scroll: the box around the focus or the pointer if it can still move that way, otherwise the page */
const room = (e, d) => d > 0 ? e.scrollTop + e.clientHeight < e.scrollHeight - 2 : e.scrollTop > 1;
function scroller(el, dy) {
  while (el) { const d = el.ownerDocument;
    for (let x = el; x && x !== d.body && x !== d.documentElement; x = x.parentElement) { const o = d.defaultView.getComputedStyle(x).overflowY; if ((o === 'auto' || o === 'scroll') && x.scrollHeight > x.clientHeight + 4 && room(x, dy)) return x; if (x.id === 'side' || x.id === 'modal') return null; }
    const s = d.scrollingElement || d.documentElement; if (room(s, dy)) return s; el = d.defaultView.frameElement; }
  return null;
}
let glide = null, gRaf = 0;
function scroll(dy) {
  const o = list(), m = document.getElementById('modal'), d = inner(); let el = TV.px != null ? at(TV.px, TV.py).el : null;
  if (!el) { const a = d.activeElement; el = o ? o.firstChild : m && m.classList.contains('open') && !m.contains(a) && d === document ? document.getElementById('modalBody') : a && a !== d.body ? a : d === document ? document.getElementById('view') : d.documentElement; }
  const s = scroller(el, dy); if (!s) return; TV.away = true;
  if (!glide || glide.s !== s) glide = { s, left: 0 }; glide.left += dy;
  if (!gRaf) { const step = () => { const g = glide, v = Math.trunc(g.left * .2) || Math.sign(g.left); g.left -= v; g.s.scrollTo({ top: g.s.scrollTop + v, behavior: 'instant' }); gRaf = Math.abs(g.left) >= 1 ? requestAnimationFrame(step) : 0; }; gRaf = requestAnimationFrame(step); }
}
/* pointer moved by the touch pad */
const ptr = document.createElement('div'); ptr.id = 'tvrPtr';
ptr.innerHTML = '<svg viewBox="0 0 24 24" width="34" height="34"><path d="M3 2l7 19 3-8 8-3z" fill="#c8102e" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
let pT = 0; function hidePtr() { TV.px = null; ptr.style.display = 'none'; }
function at(x, y) { let d = document, el = null; for (let i = 0; i < 4; i++) { el = d.elementFromPoint(x, y); if (!el || el.tagName !== 'IFRAME') break; let c = null; try { c = el.contentDocument; } catch (e) {} if (!c) break; const r = el.getBoundingClientRect(); x -= r.left + el.clientLeft; y -= r.top + el.clientTop; d = c; } return { el }; }
function point(dx, dy) {
  if (TV.px == null) { TV.px = innerWidth / 2; TV.py = innerHeight / 2; } if (!ptr.isConnected) document.body.appendChild(ptr);
  TV.px = Math.max(0, Math.min(innerWidth - 4, TV.px + dx)); TV.py = Math.max(0, Math.min(innerHeight - 4, TV.py + dy));
  ptr.style.display = 'block'; ptr.style.transform = `translate(${TV.px - 4}px,${TV.py - 3}px)`; clearTimeout(pT); pT = setTimeout(hidePtr, 15000);
}
function tap() {
  if (TV.px == null) { ok(inner().activeElement); return; }
  const el = at(TV.px, TV.py).el; if (!el) return;
  const f = el.closest('a[href],button,input,select,textarea,summary,label,[onclick],[tabindex]') || el;
  if (f.ownerDocument !== document) { try { f.ownerDocument.defaultView.frameElement.focus(); } catch (e) {} }
  if (f.matches('label') && f.control) { ok(f.control); return; } if (f.focus && f.matches('a,button,input,select,textarea,[tabindex]')) f.focus({ preventScroll: true });
  if (f.tagName === 'SELECT' || editable(f)) ok(f); else press(f === el || f.contains(el) && f.matches('button,a,summary,label') ? f : el);
}
function back() {
  hidePtr(); if (list()) { closeAsk(); return; }
  const d = inner(); if (d !== document) { if (key(d, 'GoBack')) return; }
  else if (textual(d.activeElement)) { d.activeElement.blur(); return; }
  if (location.hash.startsWith('#tv-')) { history.back(); return; }
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'GoBack', bubbles: true, cancelable: true }));
}
function menu() { hidePtr(); closeAsk(); const s = document.getElementById('side'); if (s && s.getBoundingClientRect().right < 10) s.classList.add('open'); const a = document.querySelector('#nav a.on') || document.querySelector('#nav a'); if (a) { window.focus(); a.focus({ preventScroll: true }); a.scrollIntoView({ block: 'nearest' }); } }
function type(v) {
  const a = inner().activeElement; if (!editable(a) || a.type === 'password') return; v = String(v).slice(0, 2000);
  if (a.isContentEditable) a.textContent = v; else { const W = a.ownerDocument.defaultView, p = a.tagName === 'TEXTAREA' ? W.HTMLTextAreaElement : W.HTMLInputElement; Object.getOwnPropertyDescriptor(p.prototype, 'value').set.call(a, v); }
  fire(a, 'input'); fire(a, 'change');
}
/* tell the phone when a text box is chosen (its name and kind – never what is in it) */
let last = '';
function state(force) {
  if (!live()) return; const a = inner().activeElement, e = !list() && editable(a), v = video();
  const s = { t: 'state', k: e ? (a.type === 'password' ? 'password' : /^(number|date|time|month|week|datetime-local|email|tel|url|search)$/.test(a.type) ? a.type : 'text') : '', l: e ? label(a) : '', h: location.hash.replace(/^#/, '').slice(0, 60), v: v ? (v.paused ? 1 : 2) : 0, z: +LS.get('bm_tvr_zoom') || 1 }, j = JSON.stringify(s);
  if (force || j !== last) { last = j; tell(s); }
}
const tell = m => { if (TV.dc && TV.dc.readyState === 'open') { try { TV.dc.send(JSON.stringify(m)); return; } catch (e) {} } if (TV.keyL) TV.keyL.send(m); };
const live = () => TV.keyL && Date.now() - TV.seen < 12000;
const num = (v, m) => Math.max(-m, Math.min(m, +v || 0));
function onCmd(m) {
  if (m.from !== 'ph') return;
  if (m.t === 'bye') { TV.seen = 0; LS.set('bm_tvr_key', ''); TV.key = ''; const L = TV.keyL; TV.keyL = null; L && L.close(); unlink(TV); hidePtr(); closeAsk(); box(); return; }
  const me = uid(); if (me && m.u !== me) { if (m.t === 'ping') tell({ t: 'deny' }); return; }
  const was = live(); TV.seen = Date.now(); if (!was) { if (!TVM.on) TVM.set(true); try { toast('Phone remote connected'); } catch (e) {} box(); }
  if (m.t === 'ping') { tell({ t: 'pong' }); state(!was); return; }
  if (m.t === 'key' && DIR[m.k]) arrow(m.k); else if (m.t === 'ok') tapOrOk(); else if (m.t === 'back') back(); else if (m.t === 'menu') menu();
  else if (m.t === 'scroll') scroll(num(m.d, 2) * innerHeight); else if (m.t === 'move') point(num(m.x, 1) * innerWidth, num(m.y, 1) * innerWidth); else if (m.t === 'tap') tap(); else if (m.t === 'text') type(m.v);
  else if (m.t === 'go') { const a = [...document.querySelectorAll('#nav a')].find(x => x.getAttribute('href') === '#' + m.h); if (a) { hidePtr(); closeAsk(); try { closeModal(); } catch (e) {} const sd = document.getElementById('side'); if (sd) sd.classList.remove('open'); location.hash = m.h; scrollTo(0, 0); } }
  else if (m.t === 'size') size(m.d); else if (m.t === 'media') media(m.a); else if (m.t === 'reload') setTimeout(() => location.reload(), 150);
  else if (m.t === 'rtc' && m.sdp) answer(m.sdp);
  setTimeout(state, 60);
}
/* text size of the page on the TV (kept on that TV) */
function size(d) { let z = +LS.get('bm_tvr_zoom') || 1; z = d ? Math.max(.7, Math.min(1.8, Math.round((z + (d > 0 ? .1 : -.1)) * 10) / 10)) : 1; LS.set('bm_tvr_zoom', z === 1 ? '' : String(z)); zoom(); state(true); }
function zoom() { const v = document.getElementById('view'); if (v) v.style.zoom = isTV() ? LS.get('bm_tvr_zoom') : ''; }
/* the video that is on the screen now */
function video() { const d = inner(), L = [...d.querySelectorAll('video')].concat(d === document ? [] : [...document.querySelectorAll('video')]); return L.find(v => vis(v) && !v.srcObject && (v.currentSrc || v.src)) || null; }
function media(a) { const v = video(); if (!v) return; if (a === 'pp') { if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => { v.muted = true; v.play().catch(() => {}); }); } else v.pause(); } else if (a === 'fwd' || a === 'rew') v.currentTime = Math.max(0, v.currentTime + (a === 'fwd' ? 10 : -10)); else if (a === 'mute') v.muted = !v.muted; else if (a === 'v+' || a === 'v-') { v.muted = false; v.volume = Math.max(0, Math.min(1, v.volume + (a === 'v+' ? .1 : -.1))); } }
/* direct link phone – TV on the same Wi-Fi */
const ICE = [{ urls: ['stun:stun.l.google.com:19302'] }];
const gathered = pc => new Promise(ok => { const t = setTimeout(ok, 1500); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } }); if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
function unlink(o) { const p = o.pc; o.pc = o.dc = null; try { p && p.close(); } catch (e) {} }
function answer(sdp) {
  if (!window.RTCPeerConnection) return; unlink(TV); const pc = TV.pc = new RTCPeerConnection({ iceServers: ICE });
  pc.ondatachannel = e => { const c = e.channel; c.onmessage = ev => { let m = null; try { m = JSON.parse(ev.data); } catch (x) {} if (m && TV.pc === pc) onCmd(m); }; c.onopen = () => { if (TV.pc === pc) TV.dc = c; }; if (c.readyState === 'open') TV.dc = c; c.onclose = () => { if (TV.dc === c) TV.dc = null; }; };
  pc.oniceconnectionstatechange = () => { if (/disconnected|failed|closed/.test(pc.iceConnectionState) && TV.pc === pc) TV.dc = null; };
  pc.setRemoteDescription({ type: 'offer', sdp: String(sdp) }).then(() => pc.createAnswer()).then(a => pc.setLocalDescription(a)).then(() => gathered(pc)).then(() => { if (TV.pc === pc && TV.keyL) TV.keyL.send({ t: 'rtc', sdp: pc.localDescription.sdp }); }).catch(() => unlink(TV));
}
const tapOrOk = () => TV.px != null ? tap() : ok(inner().activeElement);
function useKey(k) { TV.key = k; unlink(TV); if (TV.keyL) TV.keyL.close(); TV.keyL = line('bmrk-' + k, onCmd, () => TV.keyL && TV.keyL.send({ t: 'up' })); }
function newCode() {
  if (TV.codeL) TV.codeL.close(); TV.code = rnd(6, ABC); TV.codeAt = Date.now();
  const c = TV.code; TV.codeL = line('bmrc-' + c, m => {
    // Games → Connect to TV on a phone of the same account, while this TV shows the platform: go to the TV page with this same code
    if (m.t === 'tv-open' && c === TV.code) { const me = uid(); if (me && m.u === me) { TV.code = ''; location.href = 'tv.html#c=' + c; } return; }
    if (m.t !== 'rc-join' || c !== TV.code || !okKey(m.key)) return;
    const me = uid(); if (me && m.u !== me) { TV.codeL.send({ t: 'rc-deny', ph: m.ph }); return; }
    TV.codeL.send({ t: 'rc-ok', ph: m.ph }); LS.set('bm_tvr_key', m.key); useKey(m.key); newCode();
  }, box); box();
}
const isTV = () => !TOUCH && !REM.on && (TVM.like ? TVM.like() : TVM.on);
let bx = null, bxT = 0, bxC = '';
const load = u => new Promise((ok, no) => { const x = document.createElement('script'); x.src = u; x.onload = ok; x.onerror = no; document.head.appendChild(x); });
const HOST = 'https://app.biomotorsports.com/';
function qr(el, code) {   // the picture is made on the TV itself
  (window.qrcode ? Promise.resolve() : load('js/vendor/qrcode.js')).then(() => { const q = window.qrcode(0, 'M'); q.addData((/^(localhost|127\.)/.test(location.hostname) || !/^http/.test(location.protocol) ? HOST : location.origin + '/') + '?remote=' + code); q.make(); el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 12, scalable: true }); }).catch(() => { el.style.display = 'none'; });
}
function box() {
  if (!bx) { bx = document.createElement('div'); bx.id = 'tvrBox'; document.body.appendChild(bx); bxT = Date.now(); }
  const s = isTV() && TV.codeL && TV.codeL.up && !live() && location.hash.indexOf('#tv-') !== 0; bx.style.display = s ? 'flex' : 'none';
  if (!s) return;
  if (bxC !== TV.code) { bxC = TV.code; bx.innerHTML = '<div class="q"></div><div>Phone remote<b>' + TV.code + '</b><span class="x">On your phone open BIOMOTOR,<br>press the TV button, then scan or type</span></div>'; qr(bx.firstChild, TV.code); }
  bx.classList.toggle('sm', Date.now() - bxT > 90000);   // small after a while, so it does not cover the page
  const f = document.getElementById('aiBtn'), r = f && f.getBoundingClientRect(); bx.style.bottom = r && r.height ? Math.max(16, innerHeight - r.top + 12) + 'px' : '16px';
}
document.addEventListener('focusin', () => setTimeout(state, 30));
setInterval(() => {
  if (isTV()) { if (!TV.codeL || Date.now() - TV.codeAt > 600000) newCode(); if (!TV.keyL && okKey(TV.key)) useKey(TV.key); }
  else { if (TV.codeL) { TV.codeL.close(); TV.codeL = null; } if (TV.keyL) { TV.keyL.close(); TV.keyL = null; } }
  box(); zoom();
}, 2500);
addEventListener('hashchange', () => setTimeout(state, 150));
['play', 'pause'].forEach(n => document.addEventListener(n, () => setTimeout(state, 50), true));

/* =============================== the phone =============================== */
const REM = { on: false, L: null, key: LS.get('bm_tvr_phone'), pong: 0, el: null, T: null, tries: [], pc: null, dc: null, st: {} };
const SET = { sp: +LS.get('bm_tvr_sp') || 1, vib: LS.get('bm_tvr_vib') !== '0' };
const direct = () => !!(REM.dc && REM.dc.readyState === 'open');
const send = (m, cloud) => { const x = Object.assign({ from: 'ph', u: uid() }, m); if (!cloud && direct()) { try { REM.dc.send(JSON.stringify(x)); return; } catch (e) {} } if (REM.L) REM.L.send(x); };
const buzz = () => { try { if (SET.vib && navigator.vibrate) navigator.vibrate(12); } catch (e) {} };
const msg = t => { const e = document.getElementById('tvrMsg'); if (e) e.textContent = t; }, msg0 = msg;
const clean = raw => { const m = String(raw || '').match(/[?&]remote=([A-Za-z0-9]{6})\b/); return (m ? m[1] : String(raw || '')).toUpperCase().replace(/[^A-Z0-9]/g, ''); };
function join(raw) {
  const code = clean(raw); if (code.length !== 6) { msg('Type the 6 letters / numbers shown on the TV.'); return; }
  if (!window.BMP || !BMP.channel) { msg('This needs the internet and a signed-in BIOMOTOR account.'); return; }
  stopTries(); const key = rnd(32, ABC + 'abcdefghjkmnpqrstuvwxyz'), ph = rnd(10, ABC); msg('Looking for the TV…'); let done = false;
  const got = m => { if (done || m.ph !== ph) return; if (m.t === 'rc-deny') { done = true; stopTries(); msg('This TV is signed in with another account. Sign in on this phone with the same account as the TV.'); return; }
    if (m.t === 'rc-ok') { done = true; stopTries(); REM.key = key; LS.set('bm_tvr_phone', key); try { closeModal(); } catch (e) {} open(); } };
  // the code can be from the box inside the platform (bmrc-) or from the /tv page (bmtv-)
  [['bmrc-', 'rc'], ['bmtv-', 'tv']].forEach(([p, ev]) => { const say = () => { if (!done) L.send({ t: 'rc-join', ph, key, u: uid() }, ev); }, L = line(p + code, got, say), t = setInterval(say, 2000); REM.tries.push(L, { close: () => clearInterval(t) }); });
  const t = setTimeout(() => { if (!done) { done = true; stopTries(); msg('TV not found. Check the code on the TV and the internet on both, then try again.'); } }, 20000); REM.tries.push({ close: () => clearTimeout(t) });
}
function stopTries() { REM.tries.splice(0).forEach(x => x.close()); }
/* read the TV's QR code with the camera (also inside the Android app) */
function scan(then, tell) {   // then(code): what to do with the code (default: phone remote); tell(text): where to show a message
  const msg = tell || msg0; if (document.getElementById('tvrCam')) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg('No camera here. Type the code.'); return; }
  const o = document.createElement('div'); o.id = 'tvrCam'; o.innerHTML = '<video muted playsinline autoplay></video><div></div><p>Point the camera at the QR code on the TV</p><button type="button">Cancel</button>'; document.body.appendChild(o);
  const v = o.querySelector('video'), c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true }); let st = null, off = false;
  const stop = () => { off = true; if (st) st.getTracks().forEach(t => t.stop()); o.remove(); }; o.querySelector('button').onclick = stop;
  (window.jsQR ? Promise.resolve() : load('js/vendor/jsqr.js')).then(() => navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } })).then(s => { if (off) { s.getTracks().forEach(t => t.stop()); return; } st = s; v.srcObject = s; v.play().catch(() => {});
    const look = () => { if (off) return; const w = v.videoWidth, h = v.videoHeight; if (w) { const k = Math.min(1, 800 / Math.max(w, h)); c.width = w * k; c.height = h * k; x.drawImage(v, 0, 0, c.width, c.height); const q = window.jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' });
      if (q && /^https:\/\/([\w-]+\.)*biomotorsports\.com\/\?remote=[A-Z0-9]{6}$/.test(q.data)) { buzz(); stop(); if (then) { then(clean(q.data)); return; } const i = document.getElementById('tvrCode'); if (i) i.value = clean(q.data); join(q.data); return; } } setTimeout(look, 120); }; look(); })
    .catch(e => { stop(); msg(e && e.name === 'NotAllowedError' ? 'The camera is not allowed. Allow it in the settings, or type the code.' : 'The camera did not open. Type the code.'); });
}
const I = p => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg>`, UP = 'M5 15l7-7 7 7', DN = 'M5 9l7 7 7-7', LT = 'M15 5l-7 7 7 7', RT = 'M9 5l7 7-7 7';
const HOME = 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', MENU = 'M4 6h16M4 12h16M4 18h16', BACK = 'M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10';
const TABS = [['rem', 'Remote', 'M8 3h8v18H8zM12 7v0M11 11h2M11 15h2'], ['pad', 'Touch pad', 'M4 4h16v13H4zM9 21h6'], ['pages', 'Pages', 'M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z'], ['more', 'More', 'M5 12v0M12 12v0M19 12v0']];
/* the pages this account can open: read from the phone's own menu (same account as the TV) */
const pages = () => { const G = []; document.querySelectorAll('#nav .grp,#nav a[href^="#"]').forEach(e => { if (e.matches('.grp')) G.push([e.textContent.trim(), []]); else { if (!G.length) G.push(['', []]); const sp = e.querySelectorAll('span'), t = (sp.length > 1 ? sp[sp.length - 1] : e).textContent.replace(/^[^A-Za-z0-9]+/, '').trim(); G[G.length - 1][1].push([e.getAttribute('href').slice(1), t || e.title]); } }); return G.filter(g => g[1].length); };
const home = () => { const g = pages()[0]; return g ? g[1][0][0] : 'dashboard'; };
function drawPages() {
  const e = REM.el; if (!e) return; const q = e.querySelector('#tvrQ').value.trim().toLowerCase(), ls = e.querySelector('.ls'); let n = 0; ls.textContent = '';
  pages().forEach(([g, L]) => { const M = L.filter(x => !q || (x[1] + ' ' + g).toLowerCase().includes(q)); if (!M.length) return; if (g) { const h = document.createElement('h4'); h.textContent = g; ls.appendChild(h); }
    M.forEach(([h, t]) => { n++; const b = document.createElement('button'); b.type = 'button'; b.textContent = t; if (h === REM.st.h) { b.className = 'cur'; b.setAttribute('aria-current', 'page'); } b.onclick = () => { buzz(); send({ t: 'go', h }); REM.st.h = h; title(); tab('rem'); }; ls.appendChild(b); }); });
  if (!n) ls.textContent = 'No page with this name.';
}
function title() { const e = REM.el; if (!e) return; let t = ''; pages().forEach(g => g[1].forEach(x => { if (x[0] === REM.st.h) t = x[1]; })); e.querySelector('.hd b').textContent = t || 'BIOMOTOR TV'; }
function tab(k) { const e = REM.el; e.dataset.tab = k; e.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.t === k))); if (k === 'pages') { e.querySelector('#tvrQ').value = ''; drawPages(); const c = e.querySelector('.cur'); if (c) c.scrollIntoView({ block: 'center' }); } }
const status = t => { const s = REM.el && REM.el.querySelector('#tvrSt'); if (s) s.textContent = t; };
const okText = () => direct() ? 'Connected – direct link' : 'Connected';
function open() {
  if (!okKey(REM.key)) return; close(); REM.on = true; REM.pong = 0; REM.st = {}; box();
  const e = REM.el = document.createElement('div'); e.id = 'tvr'; e.setAttribute('role', 'dialog'); e.setAttribute('aria-label', 'TV remote');
  const nav = `<div class="rw"><button data-c="back">${I(BACK)}Back</button><button data-c="home">${I(HOME)}Home</button><button data-c="menu">${I(MENU)}Menu</button></div>`;
  e.innerHTML = `<div class="hd"><div><b>BIOMOTOR TV</b><small><i class="dot"></i><span id="tvrSt" role="status">Connecting to the TV…</span></small></div><button data-x="close">Close</button></div>
  <div class="ty"><input id="tvrIn" autocomplete="off" autocapitalize="off"><button data-x="send">Send</button></div><div class="pw">Password box: type the password with the TV's own keyboard. It is never sent from the phone.</div>
  <div class="pane rm"><div class="mid"><div class="pad4"><i></i><button data-k="ArrowUp" aria-label="Up">${I(UP)}</button><i></i><button data-k="ArrowLeft" aria-label="Left">${I(LT)}</button><button class="ok" data-c="ok">OK</button><button data-k="ArrowRight" aria-label="Right">${I(RT)}</button><i></i><button data-k="ArrowDown" aria-label="Down">${I(DN)}</button><i></i></div>
   <div class="scr"><button data-s="-1" aria-label="Scroll up">${I(UP)}Scroll</button><button data-s="1" aria-label="Scroll down">Scroll${I(DN)}</button></div></div>
   ${nav}<div class="rw vid"><button data-m="rew">−10 s</button><button data-m="pp" id="tvrPP">Play</button><button data-m="fwd">+10 s</button><button data-m="v-">Vol −</button><button data-m="v+">Vol +</button></div>
   <div class="tp" id="tvrTp">Slide here to move the pointer. Tap to click.</div></div>
  <div class="pane pd"><div class="tp" id="tvrTp2">1 finger moves the pointer<br>Tap = click<br>2 fingers = scroll</div>${nav}</div>
  <div class="pane pg"><input id="tvrQ" type="search" placeholder="Search a page" aria-label="Search a page" autocomplete="off"><div class="ls"></div></div>
  <div class="pane mo"><div class="it"><span>Text size on the TV <span id="tvrZ">100%</span></span><button data-z="-1" aria-label="Smaller text">A−</button><button data-z="0">Reset</button><button data-z="1" aria-label="Bigger text">A+</button></div>
   <div class="it"><span>Pointer speed</span><input type="range" id="tvrSp" min="0.5" max="2.5" step="0.1" value="${SET.sp}" aria-label="Pointer speed"></div>
   ${navigator.vibrate ? '<div class="it"><span>Vibrate on press</span><button data-x="vib"></button></div>' : ''}
   <button data-x="reload">Reload BIOMOTOR on the TV</button><button data-x="off">Disconnect this TV</button>
   <p>The TV's volume, power and inputs stay on the TV's own remote. The camera question, full screen and choosing a file also need it.</p></div>
  <div class="tabs" role="tablist">${TABS.map(t => `<button role="tab" data-t="${t[0]}">${I(t[2])}${t[1]}</button>`).join('')}</div>`;
  document.body.appendChild(e); tab('rem'); pad(e.querySelector('#tvrTp')); pad(e.querySelector('#tvrTp2'));
  e.querySelectorAll('.tabs button').forEach(b => { b.onclick = () => tab(b.dataset.t); }); e.querySelector('#tvrQ').oninput = drawPages;
  e.querySelectorAll('[data-k],[data-s],[data-c],[data-m]').forEach(b => {
    let t = 0; const D = b.dataset, rep = D.k || D.s, go = () => D.k ? send({ t: 'key', k: D.k }) : D.s ? send({ t: 'scroll', d: +D.s * (direct() ? .16 : .3) }) : D.m ? send({ t: 'media', a: D.m }) : D.c === 'home' ? send({ t: 'go', h: home() }) : send({ t: D.c });
    const up = () => { clearTimeout(t); clearInterval(t); b.classList.remove('dn'); };
    b.addEventListener('pointerdown', ev => { ev.preventDefault(); up(); b.classList.add('dn'); buzz(); try { b.setPointerCapture(ev.pointerId); } catch (x) {} go(); if (rep) t = setTimeout(() => { t = setInterval(go, D.k ? (direct() ? 130 : 260) : direct() ? 100 : 200); }, 400); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => b.addEventListener(n, up)); b.addEventListener('click', ev => { if (ev.detail === 0) go(); });   // keyboard / screen reader
  });
  const X = k => e.querySelector('[data-x=' + k + ']'), inp = e.querySelector('#tvrIn'), snd = () => { send({ t: 'text', v: inp.value }); inp.blur(); };
  inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') snd(); });
  X('send').onclick = snd; X('close').onclick = close; X('reload').onclick = () => { send({ t: 'reload' }); status('The TV is reloading…'); REM.pong = 0; };
  X('off').onclick = () => { send({ t: 'bye' }, true); LS.set('bm_tvr_phone', ''); REM.key = ''; close(); };
  e.querySelectorAll('[data-z]').forEach(b => { b.onclick = () => { buzz(); send({ t: 'size', d: +b.dataset.z }); }; });
  e.querySelector('#tvrSp').oninput = ev => { SET.sp = +ev.target.value; LS.set('bm_tvr_sp', String(SET.sp)); };
  const vb = X('vib'); if (vb) { const w = () => { vb.textContent = SET.vib ? 'On' : 'Off'; }; w(); vb.onclick = () => { SET.vib = !SET.vib; LS.set('bm_tvr_vib', SET.vib ? '' : '0'); w(); buzz(); }; }
  REM.L = line('bmrk-' + REM.key, onTV, () => send({ t: 'ping' }, true)); REM.t0 = Date.now();
  REM.T = setInterval(() => { send({ t: 'ping' }, true); const on = Date.now() - REM.pong < 9000; e.classList.toggle('live', on); if (!REM.deny) status(on ? okText() : Date.now() - REM.t0 < 9000 ? 'Connecting to the TV…' : 'The TV is not answering. Open BIOMOTOR on it.'); if (on && !direct() && Date.now() - (REM.rt || 0) > 30000) link(); }, 3500);
  try { navigator.wakeLock && navigator.wakeLock.request('screen').then(l => { if (REM.el === e) REM.lock = l; else l.release(); }, () => {}); } catch (x) {}
}
/* offer the direct link; if the two cannot reach each other the cloud keeps working */
function link() {
  REM.rt = Date.now(); if (!window.RTCPeerConnection) return; unlink(REM); const pc = REM.pc = new RTCPeerConnection({ iceServers: ICE }), c = pc.createDataChannel('remote');
  c.onopen = () => { if (REM.pc === pc) { REM.dc = c; if (REM.pong) status(okText()); } }; c.onclose = () => { if (REM.dc === c) REM.dc = null; }; c.onmessage = ev => { let m = null; try { m = JSON.parse(ev.data); } catch (x) {} if (m) onTV(m); };
  pc.oniceconnectionstatechange = () => { if (/disconnected|failed|closed/.test(pc.iceConnectionState) && REM.pc === pc) REM.dc = null; };
  pc.createOffer().then(o => pc.setLocalDescription(o)).then(() => gathered(pc)).then(() => { if (REM.pc === pc) send({ t: 'rtc', sdp: pc.localDescription.sdp }, true); }).catch(() => unlink(REM));
}
function onTV(m) {
  const e = REM.el; if (!e) return;
  if (m.t === 'up') { unlink(REM); REM.rt = 0; send({ t: 'ping' }, true); return; }   // the TV opened the page again
  if (m.t === 'rtc' && m.sdp) { const pc = REM.pc; if (pc && pc.signalingState === 'have-local-offer') pc.setRemoteDescription({ type: 'answer', sdp: String(m.sdp) }).catch(() => unlink(REM)); return; }
  if (m.t === 'deny') { REM.deny = true; REM.pong = 0; e.classList.remove('live'); status('The TV uses another account. Use the same one on both.'); return; }
  if (m.t === 'pong') { const first = !REM.pong; REM.deny = false; REM.pong = Date.now(); e.classList.add('live'); status(okText()); if (first && !direct()) link(); }
  if (m.t === 'state') { const i = e.querySelector('#tvrIn'), txt = !!m.k && m.k !== 'password', same = REM.st.k === m.k && REM.st.l === m.l; REM.st = m; e.querySelector('.ty').classList.toggle('on', txt); e.querySelector('.pw').classList.toggle('on', m.k === 'password');
    e.classList.toggle('hasvid', !!m.v); e.querySelector('#tvrPP').textContent = m.v === 2 ? 'Pause' : 'Play'; e.querySelector('#tvrZ').textContent = Math.round((+m.z || 1) * 100) + '%'; title();
    if (!same) { i.value = ''; if (txt) { i.type = /^(number|date|time|month|week|datetime-local|email|tel|url|search|text)$/.test(m.k) ? m.k : 'text'; if (i.type === 'number') i.step = 'any'; i.placeholder = String(m.l || 'Type for the TV').slice(0, 60); i.setAttribute('aria-label', i.placeholder); } } }
}
function close() { clearInterval(REM.T); unlink(REM); if (REM.L) REM.L.close(); if (REM.el) REM.el.remove(); try { REM.lock && REM.lock.release(); } catch (e) {} Object.assign(REM, { on: false, L: null, el: null, lock: null, deny: false, rt: 0 }); }
/* touch pad: small moves are added up and sent about 9 times a second, or 30 times on the direct link */
function pad(p) {
  const F = new Map(); let ax = 0, ay = 0, sy = 0, t = 0, moved = 0, t0 = 0, two = false;
  const flush = () => { t = 0; if (ax || ay) send({ t: 'move', x: ax, y: ay }); if (sy) send({ t: 'scroll', d: sy }); ax = ay = sy = 0; };
  p.addEventListener('pointerdown', e => { e.preventDefault(); try { p.setPointerCapture(e.pointerId); } catch (x) {} if (!F.size) { moved = 0; t0 = Date.now(); two = false; } F.set(e.pointerId, [e.clientX, e.clientY]); if (F.size > 1) two = true; });
  p.addEventListener('pointermove', e => { const q = F.get(e.pointerId); if (!q) return; const dx = e.clientX - q[0], dy = e.clientY - q[1]; q[0] = e.clientX; q[1] = e.clientY; moved += Math.abs(dx) + Math.abs(dy); if (moved < 6) return;
    if (two) sy -= dy / F.size / 220; else { const g = SET.sp * (1 + Math.min(1.5, Math.hypot(dx, dy) / 14)) / 520; ax += dx * g; ay += dy * g; } if (!t) t = setTimeout(flush, direct() ? 33 : 110); });
  const end = e => { if (!F.delete(e.pointerId) || F.size) return; if (t) { clearTimeout(t); flush(); } if (e.type === 'pointerup' && !two && moved < 8 && Date.now() - t0 < 500) { buzz(); send({ t: 'tap' }); } };
  p.addEventListener('pointerup', end); p.addEventListener('pointercancel', end);
}
/* first card of the 📺 window */
let asked = '';
TVM.remoteCard = () => `<div class="card" style="margin:0 0 10px;border:2px solid var(--accent,#f26a1b)"><b>📱 Phone remote</b> <span class="pill p-ok" style="font-size:11px">No mouse needed</span>
 <div class="muted" style="font-size:13px;margin:4px 0 8px">Control BIOMOTOR on any TV from this phone. Open BIOMOTOR on the TV, then scan the QR code it shows or type its code. Use the same account on both.</div>
 ${okKey(REM.key) ? '<button class="btn pri" style="width:100%;margin-bottom:8px" onclick="closeModal();BMTVR.open()">Open the remote (TV already paired)</button>' : ''}
 <button class="btn${okKey(REM.key) || asked ? '' : ' pri'}" style="width:100%;margin-bottom:8px" onclick="BMTVR.scan()">Scan the QR code on the TV</button>
 <div style="display:flex;gap:8px;flex-wrap:wrap"><input id="tvrCode" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="TV code" aria-label="Code on the TV" value="${E(asked)}" style="flex:1;min-width:140px;font-size:18px;letter-spacing:3px;text-transform:uppercase;font-weight:800" onkeydown="if(event.key==='Enter')BMTVR.join(this.value)">
 <button class="btn pri" onclick="BMTVR.join(document.getElementById('tvrCode').value)">Connect</button></div><div id="tvrMsg" role="status" style="font-size:13px;margin-top:6px;font-weight:600"></div></div>`;
/* opened from the QR code with the phone's own camera: the code is filled in, the person presses Connect */
(function () {
  let c = ''; try { const m = location.search.match(/[?&]remote=([A-Za-z0-9]{6})\b/); if (m) { sessionStorage.setItem('bm_tvr_ask', m[1].toUpperCase()); history.replaceState(null, '', location.pathname + location.hash); } c = sessionStorage.getItem('bm_tvr_ask') || ''; } catch (e) {}
  if (!c || isTV()) return; let n = 0;
  const t = setInterval(() => { if (++n > 600) { clearInterval(t); return; } if (!uid() || !window.tvPlatformOpen) return; clearInterval(t); try { sessionStorage.removeItem('bm_tvr_ask'); } catch (e) {} setTimeout(() => { asked = c; tvPlatformOpen(); asked = ''; msg('Press Connect to use this phone as the TV remote.'); }, 900); }, 500);
})();
/* ask a TV that shows the platform to open its TV page (the game picture is shown there); returns a function that ends the asking */
function openPage(code) { const say = () => L.send({ t: 'tv-open', u: uid() }), L = line('bmrc-' + code, () => {}, say), t = setInterval(say, 2000); let on = true; const end = () => { if (!on) return; on = false; clearInterval(t); L.close(); }; setTimeout(end, 20000); return end; }
window.BMTVR = { join, open, close, scan, isTV, openPage };
})();
