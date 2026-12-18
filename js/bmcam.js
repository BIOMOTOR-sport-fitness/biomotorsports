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

   BMCam.open({ facing, purpose, fps, onStatus, retest }) -> { stream, info }
   purpose: 'track' (live measuring), 'record' (film now, analyse after), 'pose' (live body tracking), 'game' */
(function (G) {
  'use strict';
  if (G.BMCam) return;
  const KEY = 'bm_cam_best_v1';
  const LADDER = [[3840, 2160], [2560, 1440], [1920, 1080], [1280, 720], [960, 540], [640, 480]];
  // the biggest long side each kind of screen uses, by device strength (bigger frames cost time on every frame)
  const CAP = { track: { high: 3840, mid: 1920, low: 1920 }, record: { high: 3840, mid: 1920, low: 1920 },
    pose: { high: 1920, mid: 1280, low: 1280 }, game: { high: 1920, mid: 1280, low: 1280 } };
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
  async function measure(v, tr) {
    await sleep(450); await frame(v); // let focus and exposure settle
    const fps = await realFps(v, 650), s = tr.getSettings ? tr.getSettings() : {};
    let sh = 0; for (let i = 0; i < 3; i++) { await frame(v); sh += sharpness(v); }
    return { width: s.width || v.videoWidth, height: s.height || v.videoHeight, fps: fps || s.frameRate || 0, set: s.frameRate || 0, sharp: sh / 3 };
  }
  async function setMode(tr, W, H, F, rn) {
    const c = { width: { ideal: W }, height: { ideal: H }, frameRate: { ideal: F } }; if (rn) c.resizeMode = 'none';
    await tr.applyConstraints(c);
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

  // one camera opening at a time: a newer request stops an older one that is still testing
  let busy = null;
  async function open(o = {}) {
    if (busy) { busy.dead = true; await busy.done.catch(() => {}); }
    const job = { dead: false }; let end; job.done = new Promise(r => { end = r; }); busy = job;
    try { return await openOne(o, job); } finally { end(); if (busy === job) busy = null; }
  }
  const gone = () => { const e = new Error('A newer camera request replaced this one'); e.superseded = true; return e; };
  async function openOne(o, job) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser does not expose the camera here.');
    const facing = o.facing || 'environment', purpose = CAP[o.purpose] ? o.purpose : 'track', say = o.onStatus || (() => {}), dev = device();
    const st = await first(facing), tr = st.getVideoTracks()[0];
    const quit = () => { if (job.dead) { st.getTracks().forEach(t => t.stop()); throw gone(); } };
    await sharpen(tr);
    const c = (tr.getCapabilities && safe(() => tr.getCapabilities())) || {};
    // 4K only on Apple devices: on Android and PCs a 4K frame costs about three times the work of Full HD on every frame
    // (the page then scrolls slowly) and adds little to the measuring
    const cap = dev.apple ? CAP[purpose][dev.tier] : Math.min(1920, CAP[purpose][dev.tier]), maxL = c.width && c.height ? Math.max(c.width.max, c.height.max) : cap, maxS = c.width && c.height ? Math.min(c.width.max, c.height.max) : 2160;
    const maxF = (c.frameRate && c.frameRate.max) || 60, rn = !!(c.resizeMode && c.resizeMode.includes && c.resizeMode.includes('none'));
    const target = Math.min(o.fps || 60, maxF >= 59 ? 60 : Math.max(24, Math.round(maxF))), need = o.minFps || Math.round(target * 0.83);
    const ladder = LADDER.filter(([w, h]) => w <= cap && w <= maxL + 8 && h <= maxS + 8);
    const key = [dev.kind, tr.label || 'camera', facing, purpose, cap, target].join('|');
    const finish = async (m, how) => {
      quit(); try { await setMode(tr, m.w, m.h, m.f, rn); } catch (e) {}
      await sharpen(tr);
      const s = tr.getSettings ? tr.getSettings() : {}, got = { width: s.width || m.w, height: s.height || m.h }, fps = Math.round(s.frameRate || m.f || 30);
      if (how === 'auto' && got.width && L(got) < m.w * 0.85) safe(() => { const x = mem(); delete x[key]; localStorage.setItem(KEY, JSON.stringify(x)); }); // not really given: test again next time
      else if (how === 'auto') remember(key, { w: m.w, h: m.h, f: m.f });
      const info = { device: dev, purpose, width: got.width, height: got.height, fps, mode: how, res: resName(got),
        label: `${dev.kind} · ${resName(got)} ${got.width}×${got.height} · ${fps} fps · ${how === 'manual' ? 'Manual' : 'Auto best'}` };
      return { stream: st, info };
    };
    if (o.manual) return finish({ w: o.manual.w, h: o.manual.h, f: o.manual.f }, 'manual');
    if (!ladder.length) return finish({ w: 1280, h: 720, f: target }, 'auto');

    // remembered best mode for this device and camera
    const m0 = !o.retest && mem()[key];
    if (m0 && Date.now() - m0.at < 30 * 864e5) {
      try { await setMode(tr, m0.w, m0.h, m0.f, rn); const s = tr.getSettings ? tr.getSettings() : {}; if (!s.width || L(s) >= m0.w * 0.9) return finish(m0, 'auto'); } catch (e) {}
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
  // recording bitrate from the real picture: about 0.1 bit per pixel per frame, 4 to 24 Mbps
  function bitrate(stream) {
    const s = safe(() => stream.getVideoTracks()[0].getSettings()) || {};
    return Math.round(Math.min(24e6, Math.max(4e6, (s.width || 1280) * (s.height || 720) * (s.frameRate || 30) * 0.1)));
  }
  const forget = () => safe(() => localStorage.removeItem(KEY));
  const cancel = () => { if (busy) busy.dead = true; };
  G.BMCam = { open, cancel, device, bitrate, sharpen, forget, resName };
})(window);
