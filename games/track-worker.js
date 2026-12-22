/* BIOMOTOR Games – body and hand tracking in the background (its own thread), so the game picture never waits for it.
   A classic worker on purpose: the tracking library loads its WASM file with importScripts, which module workers do not have.
   in : {init:{kind:'hand'|'pose', n, tries:[[bundle,wasm,model],…], delegate}}   {frame:ImageBitmap, ts, at, box, cut}
   out: {ready, delegate, ms}   {res:{landmarks, handednesses}, ms}   {fail}                                             */
'use strict';
let L = null, busy = false, bad = 0, last = 0;
const med = a => a.sort((x, y) => x - y)[a.length >> 1];
async function make(o, del) {
  let err = null;
  for (const [b, w, m] of o.tries) {
    try {
      const v = await import(b), fs = await v.FilesetResolver.forVisionTasks(w), base = { baseOptions: { modelAssetPath: m, delegate: del }, runningMode: 'VIDEO' };
      return o.kind === 'hand' ? await v.HandLandmarker.createFromOptions(fs, Object.assign(base, { numHands: o.n, minHandDetectionConfidence: .45, minHandPresenceConfidence: .3, minTrackingConfidence: .3 }))
        : await v.PoseLandmarker.createFromOptions(fs, Object.assign(base, { numPoses: o.n }));
    } catch (e) { err = e; }
  }
  throw err || new Error('no tracking files');
}
/* a few runs on an empty picture: is the graphics chip or the processor faster on this device? */
function speed(l) { const c = new OffscreenCanvas(256, 192), q = c.getContext('2d'), T = []; for (let i = 0; i < 7; i++) { q.fillStyle = i % 2 ? '#765' : '#876'; q.fillRect(0, 0, 256, 192); const t = performance.now(); last += 40; l.detectForVideo(c, last); if (i > 1) T.push(performance.now() - t); } return med(T); }
async function init(o) {
  const order = o.delegate ? [o.delegate, o.delegate === 'GPU' ? 'CPU' : 'GPU'] : ['GPU', 'CPU']; let best = null;
  for (const d of order) {
    let l = null; try { l = await make(o, d); const ms = speed(l); if (!best || ms < best.ms * .85) { if (best) best.l.close(); best = { l, d, ms }; } else l.close(); } catch (e) { if (l) try { l.close(); } catch (_) {} if (d === order[1] && !best) throw e; }
    if (best && (o.delegate || best.ms < 22)) break;                    // known choice, or already fast: no second try
  }
  if (!best) throw new Error('tracking did not start'); L = best.l; postMessage({ ready: 1, delegate: best.d, ms: Math.round(best.ms) });
}
onmessage = async e => {
  const m = e.data;
  if (m.init) { try { await init(m.init); } catch (x) { postMessage({ fail: String(x && x.message || x) }); } return; }
  if (m.n && L) { try { await L.setOptions({ numPoses: m.n }); } catch (x) {} return; }
  if (!m.frame) return;
  if (!L || busy) { m.frame.close(); return; }
  busy = true; const t = performance.now();
  try { last = Math.max(last + 1, Math.round(m.ts));   /* whole milliseconds only: fractions make the library stop with a time error */ let r = L.detectForVideo(m.frame, last); if (m.cut && !(r.landmarks || []).length) { last += 1; r = L.detectForVideo(m.frame, last); }   // the cut-out jumped: the library still looks at the old place, the second run searches anew
    bad = 0; postMessage({ res: { landmarks: r.landmarks || [], handednesses: r.handednesses || r.handedness || [] }, ms: performance.now() - t, ts: m.ts, at: m.at, box: m.box }); }
  catch (x) { if (++bad >= 10) postMessage({ fail: String(x && x.message || x) }); else postMessage({ res: null }); }
  m.frame.close(); busy = false;
};
