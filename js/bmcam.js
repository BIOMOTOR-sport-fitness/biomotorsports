/* BIOMOTOR smart camera: one place that opens the camera for every screen
   (Live VBT, Live Speed, Video Jump, live body tracking, Games, 3D Motion Lab).

   1. Finds out which device this is (iPhone, iPad, Android phone or tablet, Windows, Mac, Linux, Chromebook)
      and roughly how much work it can handle.
   2. Opens the camera and reads the sizes and frame rates this camera really offers in the browser or app.
   3. Tries the best modes, starting with the biggest. It keeps the highest resolution that still runs at full speed
      (50+ fps) and is not a "soft" mode (some cameras reach 60 fps by blurring the picture, which shows up when the
      picture sharpness is measured against the same size at 30 fps).
   4. Remembers the winner for this device and camera, so next time the camera opens at once in that mode.
   5. Turns on continuous focus, exposure and white balance where the camera allows it.

   Live VBT and recordings for Speed and Video Jump put the FRAME RATE first (BIOMOTOR VBT V1 spec: 120 fps, 1080p,
   shutter about 1/1000 s depending on light): the highest frame rate the camera really delivers, at Full HD if it
   can, else 720p; then, where the camera allows it (Android), a fast shutter so the moving bar is not smeared.

   BMCam.open({ facing, purpose, fps, onStatus, retest, shutter }) -> { stream, info }
   purpose: 'track' (live measuring), 'record' (film now, analyse after), 'pose' (live body tracking), 'game' */
(function (G) {
  'use strict';
  if (G.BMCam) return;
  const KEY = 'bm_cam_best_v2'; // v2: new rules (Full HD first, gentler shutter) – every device is tested again once
  const LADDER = [[3840, 2160], [2560, 1440], [1920, 1080], [1280, 720], [960, 540], [640, 480]];
  // the biggest long side each kind of screen uses, by device strength (bigger frames cost time on every frame)
  const CAP = { track: { high: 3840, mid: 1920, low: 1920 }, record: { high: 3840, mid: 1920, low: 1920 },
    pose: { high: 1920, mid: 1280, low: 1280 }, game: { high: 1920, mid: 1920, low: 1280 } };
  const ua = navigator.userAgent || '';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const L = s => Math.max(s.width || 0, s.height || 0), S = s => Math.min(s.width || 0, s.height || 0);
  const safe = f => { try { return f(); } catch (e) { return null; } };
  const top = () => safe(() => G.parent && G.parent !== G && G.parent.document ? G.parent : G) || G;

  function device() {
    const tp = navigator.maxTouchPoints || 0, mac = /Macintosh/.test(ua);
    const iPad = /iPad/.test(ua) || (mac && tp > 1), iPhone = /iPhone|iPod/.test(ua), android = /Android/i.test(ua);
    const kind = iPad ? 'iPad' : iPhone ? 'iPhone' : android ? (/Mobile/i.test(ua) ? 'Android phone' : 'Android tablet')
      : /CrOS/.test(ua) ? 'Chromebook' : /Windows/.test(ua) ? 'Windows PC' : mac ? 'Mac' : /Linux/.test(ua) ? 'Linux PC' : 'Device';
    const cap = safe(() => top().Capacitor);
    const shell = (cap && cap.isNativePlatform && safe(() => cap.isNativePlatform())) || /BIOMOTOR-App/.test(ua) ? 'app' : /Electron/.test(ua) ? 'desktop app' : 'browser';
    const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 0;
    // Apple phones, tablets and Macs handle big frames well; elsewhere go by processor cores and memory
    const tier = iPad || iPhone || mac ? 'high' : (cores >= 8 && (mem === 0 || mem >= 6)) ? 'high' : (cores >= 6 && (mem === 0 || mem >= 4)) ? 'mid' : 'low';
    return { kind, shell, cores, mem, tier, apple: iPad || iPhone || mac, ios: iPad || iPhone, android, mobile: iPad || iPhone || android };
  }
  const resName = s => { const k = S(s); return k >= 2100 ? '4K' : k >= 1400 ? '1440p' : k >= 1060 ? 'Full HD' : k >= 700 ? 'HD' : k + 'p'; };

  /* IMPORTANT: a settings change REPLACES all earlier settings of the camera (that is how browsers work). Setting focus or
     exposure, or zooming, without repeating the size and speed sent the camera back to its default (30 fps, sometimes a
     small picture). guard() makes every later change on this camera keep the chosen mode and the earlier focus /
     exposure / zoom settings. */
  const modeC = m => Object.assign({ width: { ideal: m.W }, height: { ideal: m.H }, frameRate: m.strict ? { ideal: m.F, min: Math.floor(m.F * 0.9) } : { ideal: m.F } }, m.rn ? { resizeMode: 'none' } : {});
  function guard(tr) {
    if (!tr || tr._bmG) return tr; const orig = tr.applyConstraints.bind(tr); tr._bmG = true; tr._raw = orig; tr._adv = {};
    tr.applyConstraints = async (c = {}) => {
      const out = Object.assign({}, c); const isMode = 'width' in c || 'height' in c || 'frameRate' in c;
      if (!isMode && tr._bm) Object.assign(out, modeC(tr._bm));
      if (c.advanced && c.advanced.length) { const a = Object.assign({}, tr._adv, ...c.advanced);
        if (a.exposureMode === 'continuous') { delete a.exposureTime; delete a.iso; }
        out.advanced = [a]; await orig(out); tr._adv = a; return; }
      if (Object.keys(tr._adv).length) out.advanced = [tr._adv];
      try { await orig(out); } catch (e) { if (!out.advanced) throw e; delete out.advanced; await orig(out); }
    };
    return tr;
  }
  async function sharpen(tr) {
    try { const c = tr && tr.getCapabilities ? tr.getCapabilities() : {}, a = {};
      ['focusMode', 'exposureMode', 'whiteBalanceMode'].forEach(k => { if (c[k] && c[k].includes && c[k].includes('continuous')) a[k] = 'continuous'; });
      if (Object.keys(a).length) await tr.applyConstraints({ advanced: [a] }); } catch (e) {}
  }
  function hiddenVideo(stream) {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
    v.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1';
    document.body.appendChild(v); v.srcObject = stream; return v;
  }
  const frame = (v, ms = 300) => new Promise(r => { let d = false; const go = () => { if (!d) { d = true; r(); } };
    try { if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(go); } catch (e) {} setTimeout(go, ms); });
  // frames really delivered per second (the settings only say what was agreed)
  function realFps(v, ms) {
    if (!v.requestVideoFrameCallback) return Promise.resolve(0);
    return new Promise(res => { let n = 0, t0 = 0, last = 0, stop = false;
      const cb = (now, m) => { if (stop) return; const t = m && m.mediaTime != null ? m.mediaTime * 1000 : now; if (!t0) t0 = t; last = t; n++; v.requestVideoFrameCallback(cb); };
      v.requestVideoFrameCallback(cb); setTimeout(() => { stop = true; res(n > 3 && last > t0 ? (n - 1) * 1000 / (last - t0) : 0); }, ms); });
  }
  // picture sharpness: five small windows covering the same share of the scene in every mode, compared at the same size
  const SC = document.createElement('canvas'); SC.width = SC.height = 192;
  const sx = SC.getContext('2d', { willReadFrequently: true });
  function sharpness(v) {
    const w = v.videoWidth, h = v.videoHeight; if (!w || !h) return 0; const N = 192, side = Math.max(w, h) * 0.06; let best = 0;
    for (const [fx, fy] of [[.5, .5], [.3, .35], [.7, .35], [.3, .65], [.7, .65]]) {
      try { sx.drawImage(v, fx * w - side / 2, fy * h - side / 2, side, side, 0, 0, N, N); } catch (e) { return 0; }
      const d = sx.getImageData(0, 0, N, N).data, g = new Float32Array(N * N);
      for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
      let s = 0; for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) { const i = y * N + x; s += Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - N] - g[i + N]); }
      best = Math.max(best, s / ((N - 2) * (N - 2)));
    }
    return best;
  }
  // average brightness 0–255 of the whole picture
  const LC = document.createElement('canvas'); LC.width = 48; LC.height = 27; const lx = LC.getContext('2d', { willReadFrequently: true });
  function luma(v) { try { lx.drawImage(v, 0, 0, 48, 27); const d = lx.getImageData(0, 0, 48, 27).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; return s / (d.length / 4); } catch (e) { return 128; } }
  // screen refresh rate: a page sees at most one video frame per screen refresh, so a 120 fps camera on a 60 Hz
  // screen shows 60 here even when it really delivers 120 (the agreed setting then decides)
  let HZ = 0;
  function screenHz() { if (HZ) return Promise.resolve(HZ); return new Promise(r => { let n = 0, t0 = 0; const f = t => { if (!t0) t0 = t; if (++n < 20) requestAnimationFrame(f); else { HZ = Math.max(30, Math.round(19000 / (t - t0))); r(HZ); } }; requestAnimationFrame(f); setTimeout(() => { if (!HZ) { HZ = 60; r(60); } }, 1500); }); }
  async function quick(v, tr) { await sleep(300); await frame(v); const fps = await realFps(v, 550), s = tr.getSettings ? tr.getSettings() : {}; await frame(v);
    return { width: s.width || v.videoWidth, height: s.height || v.videoHeight, fps: fps || s.frameRate || 0, set: s.frameRate || 0, luma: luma(v) }; }
  /* fast shutter (Android cameras that allow manual exposure): shortest exposure from about 1/1000 s that still gives a
     usable picture, raising ISO before lengthening the exposure; never longer than one frame. Returns null when the
     camera does not allow it or the light is too low (the camera then keeps its own automatic exposure). */
  async function tuneShutter(tr, v, fps, hint) {
    const c = safe(() => tr.getCapabilities()) || {};
    if (!c.exposureTime || !(c.exposureMode && c.exposureMode.includes && c.exposureMode.includes('manual'))) return null;
    const unit = 1e4 / Math.max(24, fps || 60); // exposureTime is counted in 100 µs steps; one frame lasts 1e4 / fps of them
    const T = [10, 20, 40].filter(t => t <= unit + 0.5 && t >= (c.exposureTime.min || 0) && t <= (c.exposureTime.max || 1e9));
    if (!T.length) return null;
    // ISO at most 800: higher ISO makes the picture grainy, which hurts tracking more than a slightly longer shutter
    const I = c.iso ? [...new Set([200, 400, 800].map(i => Math.min(c.iso.max, Math.max(c.iso.min, i))))] : [null];
    const tries = []; for (const t of T) for (const i of I) tries.push([t, i]);
    if (hint) tries.unshift([hint.t, hint.iso]);
    for (const [t, i] of tries.slice(0, 9)) {
      try { await tr.applyConstraints({ advanced: [Object.assign({ exposureMode: 'manual', exposureTime: t }, i ? { iso: i } : {})] }); } catch (e) { return null; }
      await sleep(260); await frame(v); const l = luma(v);
      if (l >= 95) return { t, iso: i, luma: Math.round(l), text: '1/' + Math.round(1e4 / t) + ' s' + (i ? ' · ISO ' + i : '') };
    }
    try { await tr.applyConstraints({ advanced: [{ exposureMode: 'continuous' }] }); } catch (e) {}
    return null;
  }
  async function sharpOnly(v) { await sleep(450); let sh = 0; for (let i = 0; i < 3; i++) { await frame(v); sh += sharpness(v); } return sh / 3; }
  async function measure(v, tr) {
    await sleep(450); await frame(v); // let focus and exposure settle
    const fps = await realFps(v, 650), s = tr.getSettings ? tr.getSettings() : {};
    let sh = 0; for (let i = 0; i < 3; i++) { await frame(v); sh += sharpness(v); }
    return { width: s.width || v.videoWidth, height: s.height || v.videoHeight, fps: fps || s.frameRate || 0, set: s.frameRate || 0, sharp: sh / 3 };
  }
  async function setMode(tr, W, H, F, rn, strict) {
    // strict: insist on the frame rate (some browsers, e.g. Safari, otherwise stay at 30 fps when 60 is asked)
    guard(tr);
    if (strict) { const m = { W, H, F, rn, strict: true }; try { await tr.applyConstraints(modeC(m)); tr._bm = m; return; } catch (e) {} }
    const m = { W, H, F, rn, strict: false }; await tr.applyConstraints(modeC(m)); tr._bm = m;
  }
  const mem = () => safe(() => JSON.parse(localStorage.getItem(KEY) || '{}')) || {};
  const remember = (k, m) => safe(() => { const o = mem(); o[k] = Object.assign({ at: Date.now() }, m); localStorage.setItem(KEY, JSON.stringify(o)); });

  async function first(facing) {
    const fac = { ideal: facing }, tries = [{ facingMode: fac, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
      { facingMode: fac, width: { ideal: 1280 }, height: { ideal: 720 } }, { facingMode: fac }, true];
    let last; for (const video of tries) { try { return await navigator.mediaDevices.getUserMedia({ audio: false, video }); }
      catch (e) { last = e; if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) throw e; } }
    throw last;
  }

  let lastKey = ''; // the camera mode opened last, so a recording that turned out slower can correct it
  /* v303: the file of a recording shows what the browser really kept. The next Auto start then uses that rate. Returns the new rate */
  function learn(fps) { const o = mem(), m = o[lastKey], f = [240, 120, 90, 60, 30].find(q => q <= fps * 1.08); if (!m || !f || f >= m.f) return 0; m.f = f; m.at = Date.now(); m.learned = true; safe(() => localStorage.setItem(KEY, JSON.stringify(o))); return f; }

  // one camera opening at a time: a newer request stops an older one that is still testing
  let busy = null;
  async function open(o = {}) {
    if (busy) { busy.dead = true; await Promise.race([busy.done.catch(() => {}), new Promise(r => setTimeout(r, 3000))]); } // v287: an opening the browser never answers must not block the next one
    const job = { dead: false }; let end; job.done = new Promise(r => { end = r; }); busy = job;
    try { return await openOne(o, job); } finally { end(); if (busy === job) busy = null; }
  }
  const gone = () => { const e = new Error('A newer camera request replaced this one'); e.superseded = true; return e; };
  async function openOne(o, job) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser does not expose the camera here.');
    const facing = o.facing || 'environment', purpose = CAP[o.purpose] ? o.purpose : 'track', say = o.onStatus || (() => {}), dev = device();
    // Manual: open the camera straight away with the chosen size and speed (on iPhone / iPad the speed is fixed when the
    // camera opens – changing it afterwards can leave it at 30 fps)
    let st = null;
    if (o.manual) { const M = o.manual; for (const fr of [{ ideal: M.f, min: Math.floor(M.f * 0.9) }, { ideal: M.f }]) {
      try { st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: M.w }, height: { ideal: M.h }, frameRate: fr } }); break; }
      catch (e) { if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) throw e; } } }
    if (!st) st = await first(facing);
    let tr = guard(st.getVideoTracks()[0]); if (o.manual) { const s0 = tr.getSettings ? tr.getSettings() : {}; tr._bm = { W: o.manual.w, H: o.manual.h, F: o.manual.f, strict: (s0.frameRate || 0) >= o.manual.f * 0.9 }; }
    const quit = () => { if (job.dead) { st.getTracks().forEach(t => t.stop()); throw gone(); } };
    await sharpen(tr);
    const c = (tr.getCapabilities && safe(() => tr.getCapabilities())) || {};
    // 4K only on Apple devices: on Android and PCs a 4K frame costs about three times the work of Full HD on every frame
    // (the page then scrolls slowly) and adds little to the measuring
    const cap = dev.apple ? CAP[purpose][dev.tier] : Math.min(1920, CAP[purpose][dev.tier]), maxL = c.width && c.height ? Math.max(c.width.max, c.height.max) : cap, maxS = c.width && c.height ? Math.min(c.width.max, c.height.max) : 2160;
    const maxF = (c.frameRate && c.frameRate.max) || 60, rn = !!(c.resizeMode && c.resizeMode.includes && c.resizeMode.includes('none'));
    const target = Math.min(o.fps || 60, maxF >= 59 ? 60 : Math.max(24, Math.round(maxF))), need = o.minFps || Math.round(target * 0.83);
    const ladder = LADDER.filter(([w, h]) => w <= cap && w <= maxL + 8 && h <= maxS + 8);
    const fpsFirst = (purpose === 'track' || purpose === 'record') && !o.fps;
    const key = [dev.kind, tr.label || 'camera', facing, purpose, cap, fpsFirst ? 'fps-first' + (o.floor || '') : target].join('|'); lastKey = key;
    const floor = fpsFirst && o.floor && maxF >= o.floor * 0.95 ? o.floor : 0; // never slower than this when the camera can do it
    let shut = null, hid = null;
    // iPhone and iPad fix the speed when the camera opens: there every speed is tried with a fresh opening
    const apply = async (W, H, F) => {
      if (!(dev.ios && o.floor)) return setMode(tr, W, H, F, rn);
      const s0 = tr.getSettings ? tr.getSettings() : {}; if (tr.readyState === 'live' && L(s0) >= W * 0.9 && L(s0) <= W * 1.1 && Math.abs((s0.frameRate || 0) - F) < F * 0.1) return;
      st.getTracks().forEach(t => t.stop()); await sleep(150); let e1 = null;
      try { st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: W }, height: { ideal: H }, frameRate: { ideal: F, min: Math.floor(F * 0.9) } } }); } catch (e) { e1 = e; st = await first(facing); }
      tr = guard(st.getVideoTracks()[0]); if (!e1) tr._bm = { W, H, F, strict: true }; await sharpen(tr); if (hid) { hid.srcObject = st; try { await hid.play(); } catch (e) {} } if (job.dead) { st.getTracks().forEach(t => t.stop()); throw gone(); } if (e1) throw e1;
    };
    const finish = async (m, how) => {
      quit();
      // already in this mode (size and speed)? then leave it alone: asking again can drop some cameras back to 30 fps
      const s0 = tr.getSettings ? tr.getSettings() : {}, same = s0.width && L(s0) >= m.w * 0.9 && L(s0) <= m.w * 1.1 && (s0.frameRate || 0) >= m.f * 0.9;
      if (!same) { try { if (dev.ios && o.floor && !o.manual) await apply(m.w, m.h, m.f); else await setMode(tr, m.w, m.h, m.f, rn, true); } catch (e) { if (e && e.superseded) throw e; } }
      await sharpen(tr);
      const s = tr.getSettings ? tr.getSettings() : {}, got = { width: s.width || m.w, height: s.height || m.h }, fps = Math.round(s.frameRate || m.f || 30);
      if (o.shutter !== false && (fpsFirst || o.shutter)) {
        const hv = hiddenVideo(st); try { await hv.play(); } catch (e) {}
        say('Setting a fast shutter for sharp bar movement…');
        try { shut = await tuneShutter(tr, hv, fps, m.sh); } finally { try { hv.pause(); hv.srcObject = null; hv.remove(); } catch (e) {} }
        quit();
      }
      if (how === 'auto' && got.width && L(got) < m.w * 0.85) safe(() => { const x = mem(); delete x[key]; localStorage.setItem(KEY, JSON.stringify(x)); }); // not really given: test again next time
      else if (how === 'auto') remember(key, { w: m.w, h: m.h, f: m.f, sh: shut ? { t: shut.t, iso: shut.iso } : null, soft: m.soft || false, ratio: m.ratio, wasSoft: m.wasSoft });
      const info = { device: dev, purpose, width: got.width, height: got.height, fps, mode: how, res: resName(got), shutter: shut, maxFps: Math.round(maxF), soft: m.soft, sharpRatio: m.ratio, wasSoft: m.wasSoft,
        label: `${dev.kind} · ${resName(got)} ${got.width}×${got.height} · ${fps} fps${shut ? ' · shutter ' + shut.text : ''} · ${how === 'manual' ? 'Manual' : 'Auto best'}` };
      return { stream: st, info };
    };
    if (o.manual) {
      // exactly the size and frame rate chosen, opened the same way as Auto; then check whether this camera's fast picture
      // is soft (some cameras reach 60 fps by blurring), so the screen can say so instead of just looking blurred
      const m = { w: o.manual.w, h: o.manual.h, f: o.manual.f };
      // the camera stays slower than chosen although it offers that speed: open it again asking for the speed outright
      const ensure = async () => {
        let s1 = tr.getSettings ? tr.getSettings() : {};
        if ((s1.frameRate || 0) < m.f * 0.9) { try { await setMode(tr, m.w, m.h, m.f, rn, true); } catch (e) {} s1 = tr.getSettings ? tr.getSettings() : {}; }
        if ((s1.frameRate || 0) >= m.f * 0.9 || maxF < m.f * 0.9) return;
        try { quit(); st.getTracks().forEach(t => t.stop()); await sleep(150); // free the camera first: a second request on a running camera keeps its old speed
          const st2 = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: m.w }, height: { ideal: m.h }, frameRate: { ideal: m.f, min: Math.floor(m.f * 0.9) } } });
          st = st2; tr = guard(st.getVideoTracks()[0]); tr._bm = { W: m.w, H: m.h, F: m.f, strict: true }; await sharpen(tr); } catch (e) { if (e && e.superseded) throw e; if (tr.readyState === 'ended') { st = await first(facing); tr = guard(st.getVideoTracks()[0]); } } };
      await ensure();
      const r = await finish(m, 'manual');
      // iPhone / iPad: switching the speed down and up again can leave Safari at 30 fps, so the sharpness check is skipped there
      if (m.f >= 50 && o.checkSoft !== false && !dev.ios) {
        const hv = hiddenVideo(st); try { await hv.play(); } catch (e) {}
        try { say('Checking the picture sharpness…');
          const a = await sharpOnly(hv); quit(); await setMode(tr, m.w, m.h, 30, rn); const b = await sharpOnly(hv); quit(); await setMode(tr, m.w, m.h, m.f, rn);
          if (a && b) { r.info.sharpRatio = +(a / b).toFixed(2); r.info.soft = a < b * 0.65; }
        } catch (e) { if (e && e.superseded) throw e; } finally { try { hv.pause(); hv.srcObject = null; hv.remove(); } catch (e) {} }
        await ensure(); r.stream = st;
      }
      const s2 = tr.getSettings ? tr.getSettings() : {}; r.info.fps = Math.round(s2.frameRate || r.info.fps);
      r.info.label = r.info.label.replace(/· \d+ fps/, '· ' + r.info.fps + ' fps');
      return r;
    }
    if (!ladder.length) return finish({ w: 1280, h: 720, f: target }, 'auto');

    // remembered best mode for this device and camera
    const m0 = !o.retest && mem()[key];
    if (m0 && Date.now() - m0.at < 30 * 864e5) {
      try { await apply(m0.w, m0.h, m0.f); const s = tr.getSettings ? tr.getSettings() : {}; if ((!s.width || L(s) >= m0.w * 0.9) && (!floor || !s.frameRate || s.frameRate >= m0.f * 0.9)) return finish(m0, 'auto'); } catch (e) { if (e && e.superseded) throw e; }
    }

    // frame rate first: the highest frame rate the camera really delivers, at Full HD if possible, else 720p
    if (fpsFirst) {
      // 1) Full HD at the highest frame rate it really keeps; 2) only if Full HD cannot reach 60 fps, 720p at a higher rate
      const F = [240, 120, 90, 60, 50, 30].filter(f => f <= maxF + 1 && f >= floor); if (!F.length) F.push(Math.max(15, Math.round(maxF)));
      const R = [[1920, 1080], [1280, 720], ...(floor ? [[960, 540], [640, 480]] : [])].filter(([w, h]) => w <= maxL + 8 && h <= maxS + 8); if (!R.length) R.push(ladder[ladder.length - 1]);
      const v = hid = hiddenVideo(st); try { await v.play(); } catch (e) {}
      let dark = null, k = 0; const n = F.length * R.length; const hz = await screenHz();
      const best = async ([W, H], above) => {
        for (const f of F) { if (f <= above) break; quit(); k++;
          say(`Finding the fastest camera mode for this ${dev.kind}… ${f} fps (${k}/${n})`);
          try { await apply(W, H, f); } catch (e) { if (e && e.superseded) throw e; continue; }
          const a = await quick(v, tr); quit(); if (o.debug) o.debug(W, f, a);
          if (L(a) < W * 0.9 || (a.set || f) < f * 0.83 || a.fps < Math.min(f, hz) * 0.83) continue; // this size cannot keep this frame rate
          if (a.luma < 28) { if (!dark) dark = { w: W, h: H, f }; continue; }                      // far too dark at this rate: try a slower one
          return { w: W, h: H, f }; }
        return null; };
      let pick = null;
      try {
        pick = await best(R[0], 0);
        for (let i = 1; i < R.length && (!pick || pick.f < 60 || (floor && i === 1)); i++) { const p2 = await best(R[i], pick ? pick.f : 0); if (p2 && p2.f >= 60) pick = p2; }
        // is the fast picture soft? (some cameras combine pixels to reach 60+ fps) – badly soft: take the sharp 30 fps
        // picture of the same size instead; a little soft: keep the speed and say so
        if (pick && pick.f >= 50 && !(dev.ios && o.floor)) { say('Checking the picture sharpness…');
          const a = await sharpOnly(v); quit(); await setMode(tr, pick.w, pick.h, 30, rn); const b = await sharpOnly(v); quit();
          if (a && b) { pick.ratio = +(a / b).toFixed(2); if (a < b * 0.4 && !floor) pick = { w: pick.w, h: pick.h, f: 30, ratio: 1, wasSoft: pick.f }; else pick.soft = a < b * 0.65; } }
      } finally { hid = null; try { v.pause(); v.srcObject = null; v.remove(); } catch (e) {} }
      return finish(pick || dark || { w: R[0][0], h: R[0][1], f: Math.min(60, F[F.length - 1]) }, 'auto');
    }

    // test the modes, biggest first
    const v = hiddenVideo(st); try { await v.play(); } catch (e) {}
    let pick = null, slow = null; const n = ladder.length;
    try {
      for (let i = 0; i < n && !pick; i++) {
        quit(); const [W, H] = ladder[i];
        // below Full HD, a sharp Full HD-or-better picture at 30 fps beats a small 60 fps one
        if (W < 1920 && slow && slow.w >= 1920 && purpose !== 'game') break;
        say(`Finding the best camera mode for this ${dev.kind}… ${i + 1}/${n}`);
        try { await setMode(tr, W, H, target, rn); } catch (e) { continue; }
        const a = await measure(v, tr); quit(); if (o.debug) o.debug(W, target, a);
        if (L(a) < W * 0.9) continue;                                   // this size is not really offered
        if (a.fps < need) { if (!slow || a.sharp > slow.sharp) slow = { w: W, h: H, f: target >= 50 ? 30 : target, sharp: a.sharp }; continue; } // cannot keep full speed at this size: a steady 30 fps is better
        if (target < 50) { pick = { w: W, h: H, f: target }; break; }  // camera has no 60 fps: biggest size wins
        // is the 60 fps picture soft? compare with the same size at 30 fps
        let b = null; try { await setMode(tr, W, H, 30, rn); b = await measure(v, tr); if (o.debug) o.debug(W, 30, b); } catch (e) {}
        if (!b || L(b) < W * 0.9 || a.sharp >= b.sharp * 0.65) pick = { w: W, h: H, f: target };
        else if (!slow || b.sharp > slow.sharp) slow = { w: W, h: H, f: 30, sharp: b.sharp };
      }
    } finally { try { v.pause(); v.srcObject = null; v.remove(); } catch (e) {} }
    const best = pick || slow || { w: 1280, h: 720, f: target };
    return finish(best, 'auto');
  }
  // recording bitrate from the real picture: about 0.15 bit per pixel per frame, 8 to 30 Mbps
  function bitrate(stream) {
    const s = safe(() => stream.getVideoTracks()[0].getSettings()) || {};
    return Math.round(Math.min(30e6, Math.max(8e6, (s.width || 1280) * (s.height || 720) * (s.frameRate || 30) * 0.15)));
  }
  const forget = () => safe(() => localStorage.removeItem(KEY));
  const cancel = () => { if (busy) busy.dead = true; };
  G.BMCam = { open, learn, cancel, guard, device, bitrate, sharpen, forget, resName, tuneShutter, luma };
})(window);
