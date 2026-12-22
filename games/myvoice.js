/* BIOMOTOR – your own voice for Bio (Count With Me). A parent, teacher or therapist records each number or letter once; Bio then
   plays that recording instead of the device voice. Kept only on this device (IndexedDB), never sent anywhere.
   BMMine.load() → Set of names   .has(name)   .play(name) → 'ok' | 'fail'   .record(name, onLevel) → 'ok' | 'quiet' | 'denied' | 'stopped'   .clear(name, or 'mr:' for a whole language) */
(() => {
let db = null, names = new Set(), ac = null, src = null, stream = null, cancel = null;
const open = () => db || (db = new Promise((ok, no) => { const r = indexedDB.open('bm_my_voice', 1); r.onupgradeneeded = () => r.result.createObjectStore('clips'); r.onsuccess = () => ok(r.result); r.onerror = () => { db = null; no(r.error); }; }));
const tx = async (mode, f) => { const d = await open(); return new Promise((ok, no) => { const t = d.transaction('clips', mode), q = f(t.objectStore('clips')); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); }); };
const ctx = () => { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state !== 'running') ac.resume().catch(() => {}); return ac; };
const session = t => { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch (e) {} };
/* keep only the spoken part, at an even loudness */
function trim(x, sr, floor) { const n = Math.round(sr * .02), lv = []; for (let i = 0; i + n <= x.length; i += n) { let s = 0; for (let j = 0; j < n; j++) s += x[i + j] * x[i + j]; lv.push(Math.sqrt(s / n)); }
  const top = Math.max(...lv), th = Math.max(floor * 1.6, top * .08), a = lv.findIndex(v => v > th); let b = lv.length - 1; while (b > a && lv[b] <= th) b--;
  const y = x.slice(Math.max(0, (a - 4) * n), Math.min(x.length, (b + 9) * n)); let p = 0; for (const v of y) p = Math.max(p, Math.abs(v)); const g = p ? Math.min(12, .9 / p) : 1, f = Math.min(y.length >> 1, Math.round(sr * .015)), o = new Int16Array(y.length);
  for (let i = 0; i < y.length; i++) o[i] = Math.max(-1, Math.min(1, y[i] * g * Math.min(1, i / f, (y.length - 1 - i) / f))) * 32767; return o; }
window.BMMine = {
 ok: !!(window.indexedDB && (window.AudioContext || window.webkitAudioContext) && navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
 has: n => names.has(n), wake() { try { ctx(); } catch (e) {} },
 async load() { try { names = new Set(await tx('readonly', s => s.getAllKeys())); } catch (e) {} return names; },
 async play(n) { this.stop(); let c; try { c = await tx('readonly', s => s.get(n)); if (!c) return 'fail'; session('playback'); const a = ctx(); if (a.state !== 'running') await Promise.race([a.resume(), new Promise(r => setTimeout(r, 400))]); if (a.state !== 'running') return 'fail';
   const b = a.createBuffer(1, c.pcm.length, c.sr), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = c.pcm[i] / 32768;
   return await new Promise(ok => { const s = src = a.createBufferSource(); s.buffer = b; s.connect(a.destination); const t = setTimeout(() => ok('ok'), b.duration * 1000 + 600); s.onended = () => { clearTimeout(t); ok('ok'); }; s.start(); }); } catch (e) { return 'fail'; } },
 stop() { if (src) { try { src.stop(); } catch (e) {} src = null; } },
 async mic() { if (stream && stream.active) return true; try { session('play-and-record'); stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); return true; } catch (e) { return false; } },
 off() { if (cancel) cancel(); if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } session('playback'); },
 async record(n, onLevel) { this.stop(); if (!(await this.mic())) return 'denied'; const a = ctx(), sr = a.sampleRate, node = a.createScriptProcessor(2048, 1, 1), inp = a.createMediaStreamSource(stream), parts = []; let floor = 0, k = 0, on = 0, quiet = 0, t = 0;
  const why = await new Promise(ok => { cancel = () => ok('stopped'); const lim = setTimeout(() => ok('end'), 6000);
   node.onaudioprocess = e => { const x = e.inputBuffer.getChannelData(0); parts.push(new Float32Array(x)); let s = 0; for (const v of x) s += v * v; const r = Math.sqrt(s / x.length), dt = x.length / sr; t += dt; if (onLevel) onLevel(Math.min(1, r * 8));
    if (t < .25) { floor = (floor * k + r) / ++k; return; } const th = Math.max(.01, floor * 3); if (r > th) { on += dt; quiet = 0; } else if (on > .08) { quiet += dt; if (quiet > .55) { clearTimeout(lim); ok('end'); } } };
   inp.connect(node); node.connect(a.destination); });
  cancel = null; node.onaudioprocess = null; try { inp.disconnect(); node.disconnect(); } catch (e) {} if (why === 'stopped') return 'stopped'; if (on < .08) return 'quiet';
  const all = new Float32Array(parts.reduce((q, p) => q + p.length, 0)); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  try { await tx('readwrite', s => s.put({ sr, pcm: trim(all, sr, Math.min(floor, .02)) }, n)); names.add(n); return 'ok'; } catch (e) { return 'fail'; } },
 async clear(pre) { for (const n of [...names]) if (n === pre || pre.endsWith(':') && n.startsWith(pre)) { await tx('readwrite', s => s.delete(n)); names.delete(n); } }
};
})();
