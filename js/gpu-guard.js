/* BIOMOTOR – BIOMOTOR GPU guard (v242)
   Rules added on top of the 3D Motion Lab GPU & Billing system (app.js mc* / mcs* functions):
   1. Leaving the platform switches the GPU off. When the person who switched it on closes the tab or app, switches to another
      app or another browser tab, or logs out, their running server session is stopped. Choosing a video file is not counted
      as leaving (3-minute grace). They must press ON again when they come back.
   2. A small "BIOMOTOR GPU ON" chip with a live timer sits next to the bell on every page while a server runs.
   3. Monthly limits (₹500 / ₹1000 quick choices or any amount, also for the owner): when the limit is reached the GPU is
      switched off and a message tells the person to contact the owner.
   4. Extension requests: the person asks for +₹500 or +₹1000; only the owner can approve. Approved extensions count for the
      current month only.
   5. While the GPU runs, the platform sends a heartbeat to the GPU server (/beat). The server switches its own machine off when
      no heartbeat arrives (see server/motion-lab-gpu, IDLE_STOP_MINUTES) – the safety net when a phone dies or loses network. */
(function () {
'use strict';
if (typeof mcCfg !== 'function') return;
const E = esc, GG = window.GG = { pick: 0, stopping: {}, seen: {}, beatAt: 0 };
const srv = () => typeof mcSrv === 'function' && mcSrv();
const me = () => { try { return authUser(); } catch (e) { return null; } };
const staff = u => !!u && !(typeof portalUser === 'function' && portalUser(u));
const myId = () => { const u = me(); return u ? (srv() ? u.id : mcUid(u)) : ''; };
const open = mode => mcCfg().sessions.find(x => x.mode === mode && !x.end);
const mineOpen = () => ['gpu', 'cpu'].filter(m => { const s = open(m); return mcCfg()[m].on && s && s.byUid && s.byUid === myId() && s.how !== 'schedule'; });
const mk = () => mcMonthKey(Date.now());
const ownerContact = () => { const o = (typeof db !== 'undefined' && db.org) || {}; return [o.owner || o.ownerName || '', o.phone || '', o.email || ''].filter(Boolean).join(' · '); };
const LS = { get: k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };

/* ---------- 1. leaving the platform = GPU off ---------- */
document.addEventListener('click', e => { const t = e.target; if (t && t.closest && t.closest('input[type=file],label')) { const f = t.closest('input[type=file]') || (t.closest('label') && t.closest('label').querySelector('input[type=file]')); if (f) GG.pick = Date.now(); } }, true);
document.addEventListener('change', e => { if (e.target && e.target.type === 'file') GG.pick = 0; }, true);
function leave(why) { const L = mineOpen(); if (!L.length) return; if (Date.now() - GG.pick < 180000) return; L.forEach(m => { GG.stopping[m] = 1; try { mcStop(m, 'left the platform'); } catch (e) {} }); LS.set('bm_gpu_left', { at: Date.now(), modes: L, why }); }
document.addEventListener('visibilitychange', () => { if (document.hidden) leave('hidden'); else showLeft(); });
// Android app (Capacitor) sends pause/resume; with a Bluetooth device connected the app keeps the page running in the
// background, so the page may still look "visible" – these events and the focus check below catch that.
['pause', 'appPause'].forEach(ev => { document.addEventListener(ev, () => leave('background')); window.addEventListener(ev, () => leave('background')); });
document.addEventListener('resume', () => setTimeout(showLeft, 300));
try { const A = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.App; if (A && A.addListener) A.addListener('appStateChange', st => { if (st && st.isActive === false) leave('background'); else setTimeout(showLeft, 300); }); } catch (e) {}
GG.away = 0;
setInterval(() => { if (!mineOpen().length) { GG.away = 0; return; } const out = document.hidden || !document.hasFocus(); if (!out) { if (GG.away) { GG.away = 0; } return; } if (!GG.away) GG.away = Date.now(); if (Date.now() - GG.away >= 20000) { GG.away = 0; leave('in the background'); if (!document.hidden) showLeftWhenBack(); } }, 2000);
function showLeftWhenBack() { const f = () => { if (document.hasFocus() && !document.hidden) { removeEventListener('focus', f); showLeft(); } }; addEventListener('focus', f); }
addEventListener('pagehide', () => leave('closed'));
function showLeft() { const l = LS.get('bm_gpu_left'); if (!l) return; LS.set('bm_gpu_left', null); const u = me(); if (!staff(u)) return;
 setTimeout(() => modal(`<h3 style="margin-top:0">⏹ BIOMOTOR GPU switched off</h3><p>You left the platform at ${E(new Date(l.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }))}, so the ${l.modes.map(mcName).join(' and ')} server was switched off automatically (platform rule – no charge while you are away).</p><p class="muted" style="font-size:13px">To use it again, press <b>ON</b> again.</p><div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn" onclick="closeModal()">OK</button><button class="btn pri" onclick="closeModal();go('motion-access')">Go to the GPU switch</button></div>`), 400); }
if (typeof signOut === 'function') { const _so = signOut; window.signOut = signOut = function () { try { mineOpen().forEach(m => mcStop(m, 'logged out')); } catch (e) {} return _so.apply(this, arguments); }; }
setTimeout(showLeft, 2500);

/* ---------- 2. "GPU ON" chip next to the bell, on every page ---------- */
function chip() { let el = document.getElementById('gpuChip'); const bell = document.getElementById('bellBtn'); if (!el && bell) { el = document.createElement('button'); el.id = 'gpuChip'; el.className = 'btn sm'; el.style.cssText = 'display:none;gap:6px;align-items:center;font-weight:700;white-space:nowrap;flex:none'; el.onclick = () => go(me() && me().owner ? 'motion-billing' : 'motion-access'); bell.parentNode.parentNode.insertBefore(el, bell.parentNode); const st = document.createElement('style'); st.textContent = '@keyframes ggp{0%,100%{opacity:1;box-shadow:0 0 0 0 rgba(118,185,0,.6)}50%{opacity:.5;box-shadow:0 0 0 5px rgba(118,185,0,0)}}#gpuChip{border-color:var(--line);color:var(--muted,#64748b);background:var(--card,#fff)}#gpuChip .d{width:9px;height:9px;border-radius:50%;background:#94a3b8;display:inline-block}#gpuChip.on{border-color:#76b900;color:#3f6212;background:#ecfccb}#gpuChip.on .d{background:#76b900;animation:ggp 1.4s infinite}@media(max-width:600px){#gpuChip{padding:6px 8px}#gpuChip .t1,#gpuChip .t2{display:none}}'; document.head.appendChild(st); }
 return el; }
function chipTick() { const el = chip(); if (!el) return; const u = me(); if (!staff(u)) { el.style.display = 'none'; return; } const c = mcCfg(), on = !!c.gpu.on, s = on ? open('gpu') : null;
 const req = u.owner ? (c.extReq || []).filter(r => r.status === 'pending').length : 0;
 el.style.display = 'inline-flex'; el.classList.toggle('on', on);
 el.title = on ? `BIOMOTOR GPU is ON${s && s.by ? ' – switched on by ' + s.by : ''}. Tap to open the switch.` : 'BIOMOTOR GPU is OFF. Tap to open the switch and press ON.';
 el.innerHTML = `<span class="d"></span><span class="t1">BIOMOTOR </span>GPU ${on ? 'ON' : 'OFF'}${on && s ? `<span class="t2"> · ${mcDur(Date.now() - s.start).replace(/^0h /, '')}</span>` : ''}` + (req ? ` <span class="pill p-warn" style="font-size:11px">${req}</span>` : ''); }

/* ---------- 3. limits: stop at the limit and tell the person to contact the owner ---------- */
function limOf(uid) { if (srv()) { const st = mcSt(); if (uid === (me() || {}).id && st.me) return { lim: st.me.limit == null ? null : st.me.limit / 100, spent: (+st.me.spent_month || 0) / 100 }; const m = (st.members || []).find(x => x.user_id === uid); return m ? { lim: m.limit == null ? null : m.limit / 100, spent: (+m.spent_month || 0) / 100 } : null; }
 const a = (db.motionAccess || {})[uid] || {}, s2 = mcUserState(uid, a.role); return { lim: s2.lim > 0 ? s2.lim : null, spent: s2.spent, inc: true }; }
function limitTick() { if (!srv()) return; const c = mcCfg(); ['gpu', 'cpu'].forEach(mode => { const s = open(mode); if (!c[mode].on || !s || s.byOwner || !s.byUid || GG.stopping[mode]) return; const L = limOf(s.byUid); if (!L || L.lim == null || !(L.lim > 0)) return;
  const run = mcSessCost(s) * (1 + (+s.markup || 0) / 100); if (L.spent + run >= L.lim) { const mine = s.byUid === myId(), u = me() || {}; if (mine || u.owner) { GG.stopping[mode] = 1; mcStop(mode, 'monthly limit reached'); if (mine) limitMsg(L.lim); setTimeout(() => { GG.stopping[mode] = 0; }, 30000); } } }); }
{ const _stop = mcStop; window.mcStop = mcStop = function (mode, why) { const s = open(mode), mine = s && s.byUid === myId(); const r = _stop.apply(this, arguments); if (mine && /limit reached|budget used|deposit used/i.test(why || '') && !srv()) { const L = limOf(myId()); limitMsg(L && L.lim); } if (s && /limit|budget/i.test(why || '')) try { notify(`BIOMOTOR GPU stopped – ${why} (${s.by || 'user'})`, 'motion-access'); } catch (e) {} return r; }; }
window.ggLimitMsg = limitMsg;
function limitMsg(lim) { const u = me() || {}, oc = ownerContact(); GG.limitShown = Date.now();
 modal(`<h3 style="margin-top:0">🛑 BIOMOTOR GPU stopped – limit reached</h3><p>Your monthly BIOMOTOR GPU limit${lim ? ' of <b>' + mcINR(lim) + '</b>' : ''} is used up, so the GPU was switched off.</p>
 ${u.owner ? `<p>You can raise your own limit in <b>GPU & Billing</b>.</p><div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" onclick="closeModal()">Close</button><button class="btn pri" onclick="closeModal();go('motion-billing')">Open GPU & Billing</button></div>`
 : `<div style="padding:10px 12px;border-radius:10px;background:rgba(230,168,23,.12);margin:8px 0"><b>📞 Please contact the owner</b> to continue${oc ? ': ' + E(oc) : '.'}<br><span class="muted" style="font-size:13px">The owner must approve an extra ₹500 or ₹1000 before you can use the GPU again this month.</span></div>
 <div class="row" style="gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:10px"><button class="btn" onclick="closeModal()">Close</button><button class="btn" onclick="ggReq(500)">Request +₹500</button><button class="btn pri" onclick="ggReq(1000)">Request +₹1000</button></div>`}`); }

/* ---------- 4. extension requests (owner approval) ---------- */
const reqs = () => { const c = mcCfg(); c.extReq = c.extReq || []; return c.extReq; };
window.ggReq = amt => { const u = me(); if (!staff(u) || u.owner) return; const id = myId(); if (reqs().some(r => r.uid === id && r.status === 'pending')) { closeModal(); return toast('Your request is already waiting for the owner'); }
 reqs().unshift({ id: uid('gx'), uid: id, name: u.name || u.email || 'Staff', role: u.role || '', amt, mk: mk(), at: Date.now(), status: 'pending' }); save(); closeModal(); toast('Request sent to the owner'); try { render(); } catch (e) {} };
window.ggDecide = (rid, ok) => { const u = me(); if (!(u && u.owner)) return; const r = reqs().find(x => x.id === rid); if (!r || r.status !== 'pending') return;
 const done = () => { r.status = ok ? 'approved' : 'rejected'; r.by = u.name || 'Owner'; r.dec = Date.now(); r.mk = mk(); save(); toast(ok ? `Approved +${mcINR(r.amt)} for ${r.name}` : 'Request rejected'); try { render(); } catch (e) {} };
 if (!ok) return done();
 if (srv()) { const m = (mcSt().members || []).find(x => x.user_id === r.uid); const base = m && m.limit != null ? m.limit / 100 : null; if (base == null) return toast('This person has no limit – nothing to extend'); r.base = base; BMT.mcLimit(r.uid, base + r.amt).then(() => { BMT.mcLoad().then(() => render(), () => {}); done(); }, e => toast('Not approved: ' + bmErr(e))); return; }
 const b = mcCfg().budget, k = mk(); b.ext[k] = b.ext[k] || {}; b.ext[k][r.uid] = (+b.ext[k][r.uid] || 0) + r.amt; done(); };
function reqTick() { const u = me(); if (!staff(u)) return; const L = reqs(), seen = LS.get('bm_gx_seen') || {};
 if (u.owner) L.filter(r => r.status === 'pending' && !seen[r.id]).forEach(r => { seen[r.id] = 1; try { notify(`GPU extension request: ${r.name} asks for +${mcINR(r.amt)}`, 'motion-billing'); } catch (e) {} toast(`⚡ ${r.name} asks for +${mcINR(r.amt)} BIOMOTOR GPU – approve in GPU & Billing`); });
 else L.filter(r => r.uid === myId() && r.status !== 'pending' && !seen[r.id]).forEach(r => { seen[r.id] = 1; const t = r.status === 'approved' ? `✅ The owner approved +${mcINR(r.amt)} – you can switch the BIOMOTOR GPU on again` : `The owner did not approve your +${mcINR(r.amt)} request`; try { notify(t, 'motion-access'); } catch (e) {} toast(t); });
 LS.set('bm_gx_seen', seen);
 // an extension counts for its month only: on the owner's device, put server-mode limits back on the 1st
 if (u.owner && srv()) { const cur = mk(); L.filter(r => r.status === 'approved' && r.base != null && r.mk < cur && !r.back).forEach(r => { const later = L.filter(x => x.uid === r.uid && x.status === 'approved' && x.base != null && x.mk < cur && !x.back), base = Math.min(...later.map(x => x.base)); later.forEach(x => { x.back = 1; }); save(); BMT.mcLimit(r.uid, base).catch(() => {}); }); } }
function reqCardOwner() { const L = reqs(), P2 = L.filter(r => r.status === 'pending'), H = L.filter(r => r.status !== 'pending').slice(0, 8);
 return `<div class="card" style="border-left:4px solid #76b900"><h3 style="margin-top:0">⚡ BIOMOTOR GPU extension requests (${P2.length})</h3><p class="muted" style="font-size:13px;margin:0 0 10px">When a person reaches their monthly limit the GPU stops. They can ask for +₹500 or +₹1000; nothing is added until you approve. An approved extension counts for this month only.</p>
 ${P2.length ? `<div class="tbl" style="overflow:auto"><table><tr><th>Person</th><th>Asks for</th><th>Used / limit</th><th>Sent</th><th></th></tr>${P2.map(r => { const l = limOf(r.uid); return `<tr><td><b>${E(r.name)}</b><div class="muted" style="font-size:12px">${E(r.role)}</div></td><td><b>+${mcINR(r.amt)}</b></td><td>${l ? mcINR(l.spent) + ' / ' + (l.lim != null ? mcINR(l.lim) : 'no limit') : '—'}</td><td>${E(new Date(r.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</td><td style="white-space:nowrap"><button class="btn sm pri" onclick="ggDecide('${E(r.id)}',true)">Approve</button> <button class="btn sm" onclick="ggDecide('${E(r.id)}',false)">Reject</button></td></tr>`; }).join('')}</table></div>` : '<p class="muted" style="margin:0">No request waiting.</p>'}
 ${H.length ? `<details style="margin-top:10px"><summary class="muted" style="cursor:pointer">Recent decisions</summary>${H.map(r => `<div style="font-size:13px;margin:4px 0">${r.status === 'approved' ? '✅' : '✗'} ${E(r.name)} +${mcINR(r.amt)} · ${E(new Date(r.dec || r.at).toLocaleDateString('en-IN'))}</div>`).join('')}</details>` : ''}</div>`; }
function reqCardMe() { const u = me(); if (!staff(u) || u.owner) return ''; const al = mcAllowed(u), id = myId(), L = reqs().filter(r => r.uid === id).slice(0, 4), pend = L.find(r => r.status === 'pending'), atLim = /limit/i.test(al.why || '') || /limit/i.test(al.startWhy || ''), oc = ownerContact();
 if (!atLim && !pend) return '';
 return `<div class="card" style="border-left:4px solid ${pend ? '#e6a817' : '#e5322d'}"><h3 style="margin-top:0">${pend ? '⏳ Waiting for the owner' : '🛑 BIOMOTOR GPU stopped – monthly limit reached'}</h3>
 ${pend ? `<p style="margin:0">You asked for <b>+${mcINR(pend.amt)}</b> on ${E(new Date(pend.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}. The GPU can be used again as soon as the owner approves.</p>` : `<p style="margin:0 0 8px">📞 <b>Please contact the owner</b>${oc ? ' (' + E(oc) + ')' : ''} to continue. The owner must approve an extension before you can use the GPU again this month.</p><div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" onclick="ggReq(500)">Request +₹500</button><button class="btn pri" onclick="ggReq(1000)">Request +₹1000</button></div>`}</div>`; }
function rule() { return `<div class="card" style="background:var(--card2,#f8fafc)"><b>BIOMOTOR GPU rules</b><ul style="margin:6px 0 0;padding-left:18px;font-size:13px;line-height:1.6"><li>Leaving the platform (closing it, switching to another app or tab, or logging out) switches your GPU off. Press <b>ON</b> again when you come back. Choosing a video file does not count.</li><li>While the GPU is on, a green <b>BIOMOTOR GPU ON</b> chip shows next to the bell on every page.</li><li>At your monthly limit the GPU stops; contact the owner, who can approve +₹500 or +₹1000.</li></ul></div>`; }
{ const _b = P['motion-billing'], _a = P['motion-access'];
 P['motion-billing'] = function () { const h = _b.apply(this, arguments), u = me(); if (!(u && u.owner)) return h; const i = h.indexOf('<div class="card'); return i < 0 ? h + reqCardOwner() : h.slice(0, i) + reqCardOwner() + h.slice(i); };
 P['motion-access'] = function () { const h = _a.apply(this, arguments), x = reqCardMe() + rule(); const i = h.indexOf('<div class="card'); return i < 0 ? h + x : h.slice(0, i) + x + h.slice(i); }; }

/* ---------- 5. heartbeat to the GPU server (its idle safety switch) ---------- */
function beat() { const c = mcCfg(); if (!c.gpu.on || !c.gpu.url || document.hidden || Date.now() - GG.beatAt < 60000) return; GG.beatAt = Date.now(); const s = open('gpu'); if (!s || s.byUid !== myId()) return;
 (window.BMP && BMP.token ? BMP.token() : Promise.resolve('')).catch(() => '').then(t => fetch(c.gpu.url.replace(/\/+$/, '') + '/beat', { method: 'POST', headers: t ? { Authorization: 'Bearer ' + t } : {}, keepalive: true }).catch(() => {})); }

setInterval(() => { try { chipTick(); limitTick(); beat(); } catch (e) {} }, 1000);
setInterval(() => { try { reqTick(); } catch (e) {} }, 5000);
})();
