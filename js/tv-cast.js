/* BIOMOTOR – Games on a TV (v251)
   The phone, tablet or laptop keeps the camera and runs the game. The TV only shows the picture.
   1. TV with a browser (Android TV, Google TV, Fire TV, smart TV, laptop on HDMI): the TV opens app.biomotorsports.com/tv and shows
      a 6-character code. The player types the code here. The game screen (the 1280×720 game canvas) goes to the TV as a live video
      (WebRTC, straight between the two devices on the same Wi-Fi). The pairing messages go through a Supabase broadcast channel
      named after the code; nothing is written to the database and no video passes through the cloud.
   2. Screen mirroring (Chromecast / Smart View / AirPlay / Miracast): the phone's own screen goes to the TV; shown as steps.
   3. TV or laptop that has its own camera: the TV opens /tv and presses "Play on this TV" (games in TV layout, remote-control keys).
   Works for every account that can open Games: staff, athletes and parents. Sound stays on the phone. */
(function () {
'use strict';
if (typeof P === 'undefined' || !P['games']) return;
const E = typeof esc === 'function' ? esc : s => String(s == null ? '' : s);
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const TV = window.BMTV = { src: 'game', scr: null, on: false, code: '', ph: '', ch: null, pc: null, cv: null, track: null, st: '', stAt: 0, msg: '', ok: false, joinT: null, failT: null };
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').slice(0, 6);
const rid = () => Array.from({ length: 10 }, () => ABC[Math.random() * ABC.length | 0]).join('');
const tvUrl = () => { try { return /^https?:$/.test(location.protocol) && !/^(localhost|127\.)/.test(location.hostname) ? location.origin + '/tv' : 'https://app.biomotorsports.com/tv'; } catch (e) { return 'https://app.biomotorsports.com/tv'; } };
const fdoc = () => { try { const f = document.getElementById('gamesFrame'); return f && f.contentDocument; } catch (e) { return null; } };

/* what the game screen shows now: game list, a game being played, or the result */
function gameState() {
  const d = fdoc(); if (!d) return { s: 'menu' };
  const vis = id => { const e = d.getElementById(id); return !!e && e.style.display === 'block'; };
  const tx = id => { const e = d.getElementById(id); return e ? String(e.textContent || '').trim() : ''; };
  if (vis('res')) {
    const ru = d.getElementById('ru'), sp = ru && ru.querySelector('span'), dim = sp && sp.querySelector('span');
    const stars = sp ? (sp.textContent.match(/★/g) || []).length - (dim ? (dim.textContent.match(/★/g) || []).length : 0) : 0;
    const unit = ru ? String(ru.textContent || '').replace(/★/g, '').trim() : '';
    return { s: 'result', title: tx('rt').slice(0, 80), score: tx('rs').slice(0, 20), unit: unit.slice(0, 120), stars: Math.max(0, Math.min(3, stars)) };
  }
  if (vis('stage')) return { s: 'play' };
  return { s: 'menu' };
}
function send(m) { try { if (TV.ch) TV.ch.send({ type: 'broadcast', event: 'tv', payload: Object.assign({ ph: TV.ph }, m) }); } catch (e) {} }
function stream() {
  if (TV.src === 'screen') { const t = TV.scr && TV.scr.getVideoTracks()[0]; TV.track = t || null; return t ? TV.scr : null; }
  const d = fdoc(), cv = d && d.getElementById('cv');
  if (!cv || !cv.captureStream) return null;
  const s = cv.captureStream(30), t = s.getVideoTracks()[0];
  if (t) { try { t.contentHint = 'motion'; } catch (e) {} }
  TV.cv = cv; TV.track = t; return s;
}
function say(msg, ok) { TV.msg = msg; TV.ok = !!ok; tvBarDraw(); const m = document.getElementById('tvMsg'); if (m) { m.textContent = msg; m.style.color = ok ? 'var(--green,#16a34a)' : ''; } }

const endAsk = () => { if (TV.ask) TV.ask(); TV.ask = null; };
/* v290: read the QR code on the TV with this device's camera and connect at once */
function tvScan() { if (!window.BMTVR) return; BMTVR.scan(c => { const i = document.getElementById('tvCode'); if (i) i.value = c; tvConnect(c); }, say); }
async function tvConnect(raw, src) {
  const code = cleanCode(raw);
  if (code.length !== 6) return say('Type the 6 letters / numbers shown on the TV.');
  if (TV.on) tvStop(true);
  if (src === 'screen') {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) return say('This device cannot share its screen from the browser. Use screen mirroring (Cast / Smart View / AirPlay).');
    try { TV.scr = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }, audio: true }); }
    catch (e) { return say('Screen sharing was not allowed. Press Share again and choose this tab, window or screen.'); }
    const vt = TV.scr.getVideoTracks()[0]; if (vt) { try { vt.contentHint = 'detail'; } catch (e) {} vt.onended = () => { if (TV.on) tvStop(true); }; }
  }
  /* v282: stop a screen share that was picked when the cast cannot start, so the browser does not keep sharing */
  const drop = () => { try { TV.scr && TV.scr.getTracks().forEach(t => t.stop()); } catch (e) {} TV.scr = null; };
  if (!window.RTCPeerConnection) return drop(), say('This browser cannot send video to a TV. Use Chrome, Edge or Safari, or use screen mirroring.');
  const ch = window.BMP && BMP.channel ? BMP.channel('bmtv-' + code) : null;
  if (!ch) return drop(), say('Playing on a TV needs the internet and a signed-in BIOMOTOR account. Or use screen mirroring.');
  Object.assign(TV, { on: true, src: src === 'screen' ? 'screen' : 'game', code, ph: rid(), ch, pc: null, st: '', stAt: 0 });
  try { localStorage.setItem('bm_tv_code', code); } catch (e) {}
  say('Looking for the TV…');
  endAsk(); if (src !== 'screen' && window.BMTVR && BMTVR.openPage) TV.ask = BMTVR.openPage(code);   // v290: the code can also come from the box on the TV's platform page
  ch.on('broadcast', { event: 'tv' }, ({ payload: m }) => onMsg(m || {})).subscribe(st => {
    if (st === 'SUBSCRIBED') { send({ t: 'join' }); clearInterval(TV.joinT); TV.joinT = setInterval(() => { if (!TV.pc) send({ t: 'join' }); }, 2000); }
    else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') say('Could not reach the BIOMOTOR cloud. Check the internet and try again.');
  });
  clearTimeout(TV.failT);
  TV.failT = setTimeout(() => { if (TV.on && !TV.pc) { tvStop(false); say('TV not found. Check the code on the TV (it changes each time the TV page opens) and try again.'); } }, 25000);
}
async function onMsg(m) {
  if (!TV.on || m.from !== 'tv' || m.to !== TV.ph) return;
  try {
    if (m.t === 'ready' && !TV.pc) return startPeer();
    if (m.t === 'busy') { tvStop(false); return say('This TV is already showing another phone. Disconnect it on the TV first.'); }
    if (!TV.pc) return;
    if (m.t === 'answer' && m.sdp) await TV.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
    else if (m.t === 'ice' && m.c) await TV.pc.addIceCandidate(m.c).catch(() => {});
    else if (m.t === 'bye') { tvStop(false); say('The TV closed the connection.'); }
  } catch (e) { say('TV connection problem: ' + String(e && e.message || e).slice(0, 120)); }
}
async function startPeer() {
  clearInterval(TV.joinT); endAsk();
  const s = stream();
  if (!s || !TV.track) { tvStop(true); return say(TV.src === 'screen' ? 'Screen sharing stopped – press Share again.' : 'Open the Games page first, then connect the TV.'); }
  const pc = TV.pc = new RTCPeerConnection({ iceServers: ICE });
  const snd = pc.addTrack(TV.track, s);
  if (TV.src === 'screen') s.getAudioTracks().forEach(a => pc.addTrack(a, s));
  try { const p = snd.getParameters(); p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}]; p.encodings[0].maxBitrate = 4000000; p.encodings[0].maxFramerate = 30; p.encodings[0].scaleResolutionDownBy = 1; p.degradationPreference = 'maintain-resolution'; await snd.setParameters(p); } catch (e) {}
  TV.snd = snd;
  pc.onicecandidate = e => { if (e.candidate) send({ t: 'ice', c: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    const c = pc.connectionState;
    if (c === 'connected') { clearTimeout(TV.failT); say(TV.src === 'screen' ? '📺 TV connected – this screen shows on the TV.' : '📺 TV connected – the game shows on the TV. Sound stays on this device.', true); sendState(true); }
    else if (c === 'failed') { tvStop(true); say('The video could not reach the TV. Put this device and the TV on the same Wi-Fi and try again, or use screen mirroring.'); }
    else if (c === 'disconnected') say('TV connection lost – trying again…');
  };
  say('TV found – connecting…');
  const o = await pc.createOffer(); await pc.setLocalDescription(o);
  send({ t: 'offer', sdp: pc.localDescription.sdp });
  clearTimeout(TV.failT);
  TV.failT = setTimeout(() => { if (TV.on && pc.connectionState !== 'connected') { tvStop(true); say('The video could not reach the TV. Put this device and the TV on the same Wi-Fi and try again, or use screen mirroring.'); } }, 30000);
}
function sendState(force) {
  const g = TV.src === 'screen' ? { s: 'play' } : gameState(), k = JSON.stringify(g);
  if (force || k !== TV.st || Date.now() - TV.stAt > 5000) { TV.st = k; TV.stAt = Date.now(); send(Object.assign({ t: 'state' }, g)); }
}
function tvStop(tell) {
  if (tell && TV.ch) send({ t: 'bye' });
  clearInterval(TV.joinT); clearTimeout(TV.failT); endAsk();
  try { TV.pc && TV.pc.close(); } catch (e) {}
  try { TV.track && TV.track.stop(); } catch (e) {}
  try { TV.scr && TV.scr.getTracks().forEach(t => t.stop()); } catch (e) {}
  const ch = TV.ch; if (ch) setTimeout(() => { try { ch.unsubscribe(); } catch (e) {} }, tell ? 400 : 0);
  Object.assign(TV, { on: false, pc: null, ch: null, cv: null, track: null, snd: null, scr: null });
  say(''); tvBarDraw();
}
/* keep the TV in step: new game screen after the page redraws, the game state, leaving the Games page */
setInterval(() => {
  if (!TV.on) return;
  if (TV.src === 'screen') { if (TV.pc) sendState(false); return; }
  if (location.hash !== '#games') { tvStop(true); return; }
  if (!TV.pc) return;
  const d = fdoc(), cv = d && d.getElementById('cv');
  if (cv && cv !== TV.cv && TV.snd) { const old = TV.track, s = stream(); if (s && TV.track) { TV.snd.replaceTrack(TV.track).catch(() => {}); try { if (old && old !== TV.track) old.stop(); } catch (e) {} } }
  sendState(false);
}, 700);
addEventListener('pagehide', () => { if (TV.on) tvStop(true); });

/* ---------- the bar above the games and the "Play on TV" window ---------- */
function tvBarHtml() {
  if (TV.src === 'screen' && TV.on) return `<span style="font-size:22px" aria-hidden="true">📺</span><div style="flex:1;min-width:180px"><b>This screen is on the TV</b><div class="muted" style="font-size:12.5px">Stop sharing to show the game alone</div></div><button class="btn" onclick="tvStop(true)">Stop sharing</button>`;
  const live = TV.on && TV.pc && TV.pc.connectionState === 'connected';
  return `<span style="font-size:22px" aria-hidden="true">📺</span><div style="flex:1;min-width:180px"><b>${live ? 'Playing on the TV' : 'Play on a TV'}</b><div class="muted" style="font-size:12.5px">${live ? 'Code ' + E(TV.code) + ' · stand 2–3 m from this device and watch the TV' : TV.on ? E(TV.msg) : 'Show the game on a big screen – the camera stays on this device'}</div></div>` +
    (TV.on ? `<button class="btn" onclick="tvStop(true)">Disconnect TV</button>` : `<button class="btn pri" onclick="tvOpen()">Connect to TV</button>`);
}
function tvBarDraw() { const b = document.getElementById('tvBar'); if (b) b.innerHTML = tvBarHtml(); }
function tvOpen() {
  let last = ''; try { last = localStorage.getItem('bm_tv_code') || ''; } catch (e) {}
  const u = E(tvUrl().replace(/^https?:\/\//, ''));
  modal(`<h3 style="margin-top:0">📺 Play BIOMOTOR Games on a TV</h3>
  <p class="muted" style="margin-top:0">This phone, tablet or laptop keeps the camera and runs the game – put it at waist height just below the TV, facing you, and step back 2–3 m. The TV only shows the game.</p>
  <div class="card" style="margin:0 0 10px"><b>1. TV with a browser</b> <span class="pill p-ok" style="font-size:11px">Recommended</span>
   <div class="muted" style="font-size:13px;margin:4px 0 8px">Android TV, Google TV, Fire TV, Samsung / LG smart TV, or a laptop connected to the TV. On the TV open <b>${u}</b>. It shows a QR code and a 6-character code. Same Wi-Fi as this device.</div>
   ${window.BMTVR ? '<button class="btn pri" id="tvScanBtn" style="width:100%;min-height:46px;margin-bottom:8px" onclick="tvScan()">Scan QR code</button><div class="muted" style="font-size:13px;margin-bottom:6px">or type the code:</div>' : ''}
   <div style="display:flex;gap:8px;flex-wrap:wrap"><input id="tvCode" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="TV code" aria-label="Code on the TV" value="${E(last)}" style="flex:1;min-width:150px;font-size:20px;letter-spacing:4px;text-transform:uppercase;font-weight:800" onkeydown="if(event.key==='Enter')tvConnect(this.value)">
   <button class="btn pri" onclick="tvConnect(document.getElementById('tvCode').value)">Connect</button></div>
   <div id="tvMsg" style="font-size:13px;margin-top:6px;font-weight:600">${E(TV.msg)}</div></div>
  <div class="card" style="margin:0 0 10px"><b>2. Screen mirroring</b><div class="muted" style="font-size:13px;margin-top:4px">
   <b>Android:</b> swipe down → <i>Cast</i> / <i>Screen cast</i> / <i>Smart View</i> → choose the TV (Chromecast or smart TV).<br>
   <b>iPhone / iPad:</b> Control Centre → <i>Screen Mirroring</i> → Apple TV or AirPlay TV.<br>
   <b>Windows laptop:</b> press <i>Windows + K</i> → choose the TV.<br>Then start a game and press <i>⛶ Full screen</i>; turn the phone sideways.</div></div>
  <div class="card" style="margin:0"><b>3. TV or laptop with its own camera</b><div class="muted" style="font-size:13px;margin-top:4px">Open <b>${u}</b> on the TV and press <i>Play on this TV</i>. Use the remote's arrow keys and OK to choose a game.</div></div>
  <div style="text-align:right;margin-top:12px"><button class="btn" onclick="closeModal()">Close</button></div>`);
  setTimeout(() => { const i = document.getElementById('tvCode'); if (i && !last && !(navigator.maxTouchPoints > 0)) i.focus(); }, 50);   // on a phone the keyboard would cover the Scan button
}
Object.assign(window, { tvConnect, tvScan, tvStop, tvOpen });
// close the window once the TV is showing the game
const _say = say;
say = function (m, ok) { _say(m, ok); if (ok) setTimeout(() => { try { if (document.getElementById('tvCode')) closeModal(); } catch (e) {} }, 1200); };

const _g = P['games'];
P['games'] = function () {
  const h = _g.apply(this, arguments);
  return String(h).replace('<iframe id="gamesFrame"', barBox() + '<iframe id="gamesFrame"');
};
function barBox() { return `<div class="card" id="tvBar" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;margin-bottom:10px">${tvBarHtml()}</div>`; }
// the first page may be drawn before this file loads: add the bar without reloading the games
function addBar() { const f = document.getElementById('gamesFrame'); if (f && !document.getElementById('tvBar')) f.insertAdjacentHTML('beforebegin', barBox()); }
addBar(); addEventListener('load', addBar); setTimeout(addBar, 1500);
})();
