/* BIOMOTOR – the whole platform on a TV (v252)
   A. Run the platform inside the TV: open app.biomotorsports.com on the TV browser (Android TV / Google TV, Fire TV, Samsung Tizen,
      LG webOS, Sony …) or on a laptop / mini PC connected by HDMI. TV mode switches on by itself on TV browsers, or with ?tv=1
      (the /tv page has a button), or with the 📺 button → "TV mode on this device". TV mode = remote-control use:
      arrow keys move between links, buttons and cards (nearest one in that direction), OK / Enter presses, Back closes a window or
      goes back a page; a large focus ring shows where you are. Sign in once with the TV's on-screen keyboard; it stays signed in.
   B. Show the platform from another device: phone / tablet → screen mirroring (Cast, Smart View, AirPlay); computer → share this
      screen to the TV page by its code (tv-cast.js, WebRTC device to device).
   The full-screen leaderboard pages (#tv-…) keep their own arrow keys. */
(function () {
'use strict';
const UA = navigator.userAgent || '';
const TV_UA = /Android TV|GoogleTV|Google TV|\bAFT[A-Z]|SMART-TV|SmartTV|Tizen|Web0S|webOS|NetCast|BRAVIA|HbbTV|CrKey|AppleTV|\bTV Safari|; ?TV\b|VIDAA|Viera|PhilipsTV|NETTV|Roku|MiTV|MIBOX|SHIELD|Vewd|OMI\/|Opera TV|SRAF|TV Bro|Puffin\/[\d.]+T|SonyCEBrowser|SonyDTV|LG Browser|Maple|TSBNetTV|Sharp.?TV|AQUOS|TPM\d/i.test(UA);
const LS = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };
if (/[?&]tv=1\b/.test(location.search)) LS.set('bm_tv_mode', '1');
if (/[?&]tv=0\b/.test(location.search)) LS.set('bm_tv_mode', '0');
const TVM = window.BMTVM = { on: LS.get('bm_tv_mode') === '1' || (LS.get('bm_tv_mode') !== '0' && TV_UA), tvBrowser: TV_UA };
const st = document.createElement('style');
st.textContent = `html.bm-tv :focus{outline:4px solid var(--accent,#f26a1b)!important;outline-offset:3px!important;box-shadow:0 0 0 7px color-mix(in srgb,var(--accent,#f26a1b) 25%,transparent)!important}
html.bm-tv .nav a:focus{background:color-mix(in srgb,var(--accent,#f26a1b) 18%,transparent)}
html.bm-tv [data-tvf]{cursor:pointer}
html.bm-tv #tvModeTag{display:inline-flex!important}
#tvModeTag{display:none;align-items:center;gap:6px;font-size:12px;font-weight:800;padding:3px 10px;border-radius:99px;background:color-mix(in srgb,var(--accent,#f26a1b) 15%,transparent);color:var(--accent,#f26a1b)}`;
document.head.appendChild(st);
function apply() { document.documentElement.classList.toggle('bm-tv', !!TVM.on); }
apply();
TVM.set = v => { TVM.on = !!v; LS.set('bm_tv_mode', v ? '1' : '0'); apply(); mark(); try { toast(v ? '📺 TV mode on – use the arrow keys, OK and Back' : 'TV mode off'); } catch (e) {} };

/* ---------- remote control: arrow keys, OK, Back ---------- */
const FOC = 'a[href],button,input:not([type=hidden]),select,textarea,iframe,[tabindex]:not([tabindex="-1"])';
const shown = e => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const cs = getComputedStyle(e); return cs.visibility !== 'hidden' && cs.display !== 'none'; };
const modalOpen = () => { const m = document.getElementById('modal'); return m && m.classList.contains('open') ? m : null; };
function items() {
  const root = modalOpen() || document;
  return [...root.querySelectorAll(FOC)].filter(e => !e.disabled && shown(e) && !e.closest('[aria-hidden="true"]'));
}
// cards and rows that open something when clicked get a stop for the remote (they are plain <div onclick>)
function mark() {
  if (!TVM.on) return;
  document.querySelectorAll('#view [onclick],#modalBody [onclick],#nav [onclick]').forEach(e => {
    if (e.matches('a,button,input,select,textarea,label,[tabindex]')) return;
    e.setAttribute('tabindex', '0'); e.setAttribute('data-tvf', '1');
  });
}
let mT = null;
new MutationObserver(() => { if (!TVM.on) return; clearTimeout(mT); mT = setTimeout(mark, 120); }).observe(document.documentElement, { childList: true, subtree: true });
const BACK = new Set(['Escape', 'GoBack', 'BrowserBack', 'XF86Back']);
// TV remotes that send only a key number, or the old key names
const KEYN = { 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown', 29460: 'ArrowUp', 29461: 'ArrowDown', 4: 'ArrowLeft', 5: 'ArrowRight', 29443: 'Enter', 13: 'Enter', 27: 'Escape', 166: 'GoBack', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Select: 'Enter', Esc: 'Escape' };
const keyName = e => !e.key || e.key === 'Unidentified' || e.key === 'Soft Left' ? KEYN[e.keyCode] || '' : KEYN[e.key] && isNaN(e.key) ? KEYN[e.key] : e.key;
document.addEventListener('keydown', e => {
  if (!TVM.on || e.defaultPrevented) return;
  if ((location.hash || '').startsWith('#tv-')) return;            // leaderboard screens use their own keys
  const k = keyName(e), a = document.activeElement, kc = e.keyCode;
  const typing = a && (a.isContentEditable || /^(TEXTAREA|SELECT)$/.test(a.tagName) || (a.tagName === 'INPUT' && !/^(button|submit|checkbox|radio|range|color|file|reset)$/.test(a.type)));
  if (BACK.has(k) || kc === 10009 || kc === 461) {                  // 10009 Samsung, 461 LG back button
    if (typing && k === 'Escape') { a.blur(); e.preventDefault(); return; }
    const m = modalOpen(); if (m) { try { closeModal(); } catch (x) {} e.preventDefault(); return; }
    const side = document.getElementById('side'); if (side && side.classList.contains('open')) { side.classList.remove('open'); e.preventDefault(); return; }
    if (kc === 10009 || kc === 461 || k === 'GoBack' || k === 'BrowserBack') { history.back(); e.preventDefault(); }
    return;
  }
  if ((k === 'Enter' || k === ' ') && a && a !== document.body && (a.hasAttribute('data-tvf') || (e.key !== 'Enter' && e.key !== ' ' && !typing))) { a.click(); e.preventDefault(); return; }
  const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[k];
  if (!d) return;
  if (typing && (d[0] !== 0 || (a.tagName === 'TEXTAREA') || a.tagName === 'SELECT')) return;  // left/right move the cursor in a text box
  const L = items(); if (!L.length) return;
  e.preventDefault();
  if (!a || a === document.body || !L.includes(a)) {
    const first = (modalOpen() && L[0]) || document.querySelector('#nav a.on') || L.find(x => x.closest('#view')) || L[0];
    first.focus(); return;
  }
  move(a, d, L);
}, true);
function move(a, d, L) {
  L = L || items();
  const r = a.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = null, bs = Infinity;
  for (const x of L) {
    if (x === a || x.contains(a) || a.contains(x)) continue;
    const q = x.getBoundingClientRect();
    // distance between the edges in the direction of travel, plus a penalty for being off to the side
    const along = d[0] ? (d[0] > 0 ? q.left - r.right : r.left - q.right) : (d[1] > 0 ? q.top - r.bottom : r.top - q.bottom);
    const ca = d[0] ? (q.left + q.width / 2 - cx) * d[0] : (q.top + q.height / 2 - cy) * d[1];
    if (ca <= 2 || along < -Math.min(r[d[0] ? 'width' : 'height'], q[d[0] ? 'width' : 'height']) / 2) continue;
    const side = d[0] ? Math.max(0, Math.max(q.top - r.bottom, r.top - q.bottom)) : Math.max(0, Math.max(q.left - r.right, r.left - q.right));
    const sc = Math.max(0, along) + side * 3 + Math.abs(d[0] ? q.top - r.top : q.left - r.left) * 0.15;
    if (sc < bs) { bs = sc; best = x; }
  }
  if (best) { best.focus({ preventScroll: true }); best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); }
  else if (d[1]) window.scrollBy({ top: d[1] * innerHeight * 0.6, behavior: 'smooth' });
}
// the games screen hands the remote back when there is nothing more in that direction inside it
addEventListener('message', e => {
  if (e.origin !== location.origin || !e.data || e.data.type !== 'bm-tv-exit') return;
  const f = [...document.querySelectorAll('iframe')].find(x => { try { return x.contentWindow === e.source; } catch (z) { return false; } });
  const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.data.key];
  if (f && d) { window.focus(); move(f, d); }
});

/* ---------- ▲ ▼ on the sidebar (v286) ----------
   Some TV browsers (Sony / Android TV) use the remote's arrow keys to move a mouse pointer. The page never receives those keys, and
   the browser only scrolls the page itself, so the lower part of the sidebar could not be reached. Two large buttons stay at the
   bottom of the sidebar: resting the pointer on one scrolls continuously, OK / click jumps one step. Shown in TV mode, and also on
   a device that has opened the /tv page or is Android without a touch screen – these are TVs even when the browser hides it. */
const tvLike = () => TVM.on || (LS.get('bm_tv_mode') !== '0' && (LS.get('bm_tv_seen') === '1' || (/Android/i.test(UA) && navigator.maxTouchPoints === 0)));
st.textContent += `
#sideScroll{display:none;position:sticky;bottom:0;z-index:3;gap:8px;padding:8px 10px 10px}
#sideScroll.show{display:flex}
.side .nav a{scroll-margin:12px 0 76px}
.side #sideScroll button{flex:1;min-width:0;height:48px;border-radius:14px;border:2px solid var(--accent,#f26a1b);background:#fff;color:var(--accent,#f26a1b);font-size:20px;font-weight:800;line-height:1;cursor:pointer;box-shadow:0 6px 18px -4px rgba(0,0,0,.55)}
.side #sideScroll button:hover{background:var(--accent,#f26a1b);color:#fff}
.side #sideScroll button:disabled{background:#ead9dc;color:#a98a90;border-color:#a98a90;cursor:default}`;
TVM.like = tvLike; TVM.move = move;   // used by the phone remote (tv-remote.js)
function sideScroll() {
  const side = document.getElementById('side'); if (!side || document.getElementById('sideScroll')) return;
  const bar = document.createElement('div'); bar.id = 'sideScroll'; bar.setAttribute('aria-hidden', 'true');   // the arrow-key remote does not need it
  const mk = (txt, title, dir) => {
    const b = document.createElement('button'); b.type = 'button'; b.tabIndex = -1; b.textContent = txt; b.title = title;
    let wait = 0, raf = 0;
    const stop = () => { clearTimeout(wait); cancelAnimationFrame(raf); wait = raf = 0; };
    const run = t0 => { let last = t0; const step = t => { side.scrollTop += dir * Math.max(1, Math.round((t - last) * 0.45)); last = t; if (!b.disabled && bar.classList.contains('show')) raf = requestAnimationFrame(step); }; raf = requestAnimationFrame(step); };
    b.addEventListener('mouseenter', () => { stop(); wait = setTimeout(() => run(performance.now()), 400); });
    b.addEventListener('mouseleave', stop);
    b.addEventListener('click', () => { stop(); side.scrollBy({ top: dir * side.clientHeight * 0.6, behavior: 'smooth' }); });
    bar.appendChild(b); return b;
  };
  const up = mk('▲', 'Scroll the menu up', -1), dn = mk('▼', 'Scroll the menu down', 1);
  side.appendChild(bar);
  const upd = () => {
    const max = side.scrollHeight - side.clientHeight;
    bar.classList.toggle('show', tvLike() && max > 4);
    up.disabled = side.scrollTop <= 1; dn.disabled = side.scrollTop >= max - 1;
  };
  side.addEventListener('scroll', upd, { passive: true }); addEventListener('resize', upd);
  const nav = document.getElementById('nav');
  if (nav) new MutationObserver(upd).observe(nav, { childList: true, subtree: true });
  if (window.ResizeObserver) { const ro = new ResizeObserver(upd); ro.observe(side); if (nav) ro.observe(nav); }
  new MutationObserver(upd).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });   // TV mode on / off
  upd();
}
sideScroll();

/* ---------- 📺 button next to the bell: every way to use BIOMOTOR on a TV ---------- */
function btn() {
  const bell = document.getElementById('bellBtn'); if (!bell || document.getElementById('tvTopBtn')) return;
  const b = document.createElement('button'); b.id = 'tvTopBtn'; b.className = 'btn sm'; b.title = 'BIOMOTOR on a TV'; b.setAttribute('aria-label', 'BIOMOTOR on a TV');
  b.innerHTML = '📺 <span id="tvModeTag">TV mode</span>'; b.style.cssText = 'display:inline-flex;align-items:center;gap:6px;margin-right:6px';
  b.onclick = tvPlatformOpen;
  const host = bell.parentNode; host.parentNode.insertBefore(b, host);
}
btn(); addEventListener('load', btn); setTimeout(btn, 1500);
const E = typeof esc === 'function' ? esc : s => String(s == null ? '' : s);
const tvUrl = () => { try { return /^https?:$/.test(location.protocol) && !/^(localhost|127\.)/.test(location.hostname) ? location.host + '/tv' : 'app.biomotorsports.com/tv'; } catch (e) { return 'app.biomotorsports.com/tv'; } };
function tvPlatformOpen() {
  const share = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !/Android|iPhone|iPad|iPod/i.test(UA);
  let last = ''; try { last = localStorage.getItem('bm_tv_code') || ''; } catch (e) {}
  const u = E(tvUrl());
  modal(`<h3 style="margin-top:0">📺 BIOMOTOR on a TV</h3>
  ${TVM.remoteCard && !(window.BMTVR && BMTVR.isTV()) ? TVM.remoteCard() : ''}
  <div class="card" style="margin:0 0 10px"><b>1. Run BIOMOTOR inside the TV</b> <span class="pill p-ok" style="font-size:11px">Whole platform</span>
   <div class="muted" style="font-size:13px;margin-top:4px">Android TV / Google TV, Fire TV, Samsung, LG or Sony smart TV – or a laptop / mini PC on HDMI. On the TV browser open <b>${u}</b> → <i>Open the full BIOMOTOR platform</i>. Sign in once with the TV keyboard; it stays signed in.<br>Remote: <b>arrow keys</b> move, <b>OK</b> opens, <b>Back</b> closes a window or goes back.</div>
   <div style="margin-top:8px"><button class="btn sm" onclick="BMTVM.set(!BMTVM.on);tvPlatformOpen()">${TVM.on ? '✓ TV mode is on here – turn off' : 'Turn on TV mode on this device'}</button></div></div>
  <div class="card" style="margin:0 0 10px"><b>2. Mirror this phone or tablet</b><div class="muted" style="font-size:13px;margin-top:4px">
   <b>Android:</b> swipe down → <i>Cast</i> / <i>Screen cast</i> / <i>Smart View</i> → choose the TV.<br><b>iPhone / iPad:</b> Control Centre → <i>Screen Mirroring</i> → Apple TV / AirPlay TV.<br>Turn the phone sideways for a bigger picture.</div></div>
  <div class="card" style="margin:0 0 10px"><b>3. Show this computer's screen on the TV</b>
   <div class="muted" style="font-size:13px;margin:4px 0 8px">${share ? `Open <b>${u}</b> on the TV, type its code here, then choose this tab or screen. Same Wi-Fi. Laptop with Windows: <i>Windows + K</i> also works.` : 'Screen sharing to the TV page works from Chrome or Edge on a computer. On this device use option 2.'}</div>
   ${share ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><input id="tvCode" maxlength="8" autocomplete="off" spellcheck="false" placeholder="TV code" value="${E(last)}" style="flex:1;min-width:140px;font-size:18px;letter-spacing:3px;text-transform:uppercase;font-weight:800">
   <button class="btn pri" onclick="tvConnect(document.getElementById('tvCode').value,'screen')">Share to TV</button>${window.BMTV && BMTV.on && BMTV.src === 'screen' ? '<button class="btn" onclick="tvStop(true);closeModal()">Stop sharing</button>' : ''}</div><div id="tvMsg" style="font-size:13px;margin-top:6px;font-weight:600"></div>` : ''}</div>
  <div class="card" style="margin:0"><b>4. Games on the TV</b><div class="muted" style="font-size:13px;margin-top:4px">Games → <i>Connect to TV</i>: the phone keeps the camera, the TV shows the game.</div></div>
  <div style="text-align:right;margin-top:12px"><button class="btn" onclick="closeModal()">Close</button></div>`);
}
window.tvPlatformOpen = tvPlatformOpen;
})();
