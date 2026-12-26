/* BIOMOTOR – SPRINT ANALYSIS (part of Live Biomechanics, for every running skill)
   From one side-on video with the phone standing still: time over a marked distance, speed, step rate, step length, ground contact and
   air time for each step, shin and trunk angles at landing and push-off, a picture of every landing, and two runs side by side.
   Distance: the coach taps two cones (known distance apart, on the line the athlete runs). An optional middle cone corrects the
             perspective when the phone is not exactly square to the lane.
   Contact:  the toe stands still on the ground while the body moves on. A contact lasts from the moment the toe becomes slower than
             CUT × running speed and is within UP (part of the hip height, about 6 cm) of the
             ground, until it leaves again (interpolated between frames).
   These are video estimates. One frame is the smallest step in time: the page shows what that means for the video used.
   The phone must not move or turn while filming. Numbers only are saved, never the video. */
(function () {
'use strict';
const LB = window.BMBIO; if (!LB || !LB._ui) return;
const E = s => esc(String(s == null ? '' : s)), ok = v => v != null && isFinite(v), U = LB._ui;
const CUT = .4, UP = .07, FC = 22, L_ = '#0284c7', R_ = '#ea580c', KP = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32];
const BONES = [[11, 12], [23, 24], [11, 23], [12, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32]];
const mean = a => { const b = a.filter(ok); return b.length ? b.reduce((x, y) => x + y, 0) / b.length : null; }, med = a => { const b = a.filter(ok).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };
const SP = window.BMSprint = { runs: [], cmp: '', raceT: 0, D: 10 };

/* ---------- the sums (no screen, so they can be tested) ----------
   frames: n = 33 points [x, y] as parts of the picture; asp = width / height; cal = { a: [x, y], b: [x, y], c: [x, y] | null, D: metres } or null */
// from the side the tracker mixes up the left and right leg in some frames: keep every leg on its own path
function legs(F, asp, fs) {
  const I = [25, 27, 29, 31], k = Math.max(1, Math.round(fs / 80)), N = F.length, swap = f => { const g = f.slice(); for (const i of I) { g[i] = f[i + 1]; g[i + 1] = f[i]; } return g; };
  const pt = (f, s) => { const o = []; for (const i of I) for (const z of [0, 1]) { const q = f[i + (z ^ s)]; o.push(q[0] * asp, q[1]); } return o; };
  // the choice for every k-th frame that gives the smoothest paths (least change of speed) over the whole run
  const T = []; for (let t = 0; t < N; t += k) T.push(t); const V = T.map(t => F[t] ? [pt(F[t], 0), pt(F[t], 1)] : null), n = V.length, best = new Array(n).fill(0); if (n < 4) return F;
  let C = [[0, 0], [0, 0]]; const B = []; // C[a][b] = cost with choice a at j-1 and b at j
  for (let j = 2; j < n; j++) { const D = [[1e18, 1e18], [1e18, 1e18]], P = [[0, 0], [0, 0]]; for (const a of [0, 1]) for (const b of [0, 1]) for (const c of [0, 1]) { let e = C[a][b]; const x = V[j - 2], y = V[j - 1], z = V[j]; if (x && y && z) for (let q = 0; q < 16; q++) e += Math.abs(z[c][q] - 2 * y[b][q] + x[a][q]); else e += b !== c ? 1e-6 : 0; if (e < D[b][c]) { D[b][c] = e; P[b][c] = a; } } C = D; B[j] = P; }
  let a = 0, b = 0, m = 1e18; for (const p of [0, 1]) for (const q of [0, 1]) if (C[p][q] < m) { m = C[p][q]; a = p; b = q; } best[n - 1] = b; best[n - 2] = a; for (let j = n - 1; j >= 2; j--) { const p = B[j][best[j - 1]][best[j]]; best[j - 2] = p; }
  if (best.reduce((x, y) => x + y, 0) > n / 2) best.forEach((v, j) => { best[j] = 1 - v; });
  // the frames in between: closest to the line between their neighbours
  return F.map((f, t) => { if (!f) return f; const j = Math.floor(t / k), u = (t - j * k) / k; let s = best[j]; if (u && j + 1 < n && V[j] && V[j + 1]) { const A = V[j][best[j]], Z = V[j + 1][best[j + 1]], d = c => pt(f, c).reduce((e, v, q) => e + Math.abs(v - A[q] - (Z[q] - A[q]) * u), 0); s = d(1) < d(0) ? 1 : 0; } return s ? swap(f) : f; });
}
function compute(frames, fs, asp, cal, lp) {
  frames = legs(frames, asp, fs);
  const N = frames.length, get = (i, k) => frames.map(f => f ? f[i][k] * (k ? 1 : asp) : null), fc = Math.min(FC, fs * .3);
  const X = {}, Y = {}; for (const i of KP) { X[i] = lp(get(i, 0), fc, fs); Y[i] = lp(get(i, 1), fc, fs); }
  const avg = (o, L) => o[L[0]].map((v, t) => L.every(i => ok(o[i][t])) ? L.reduce((s, i) => s + o[i][t], 0) / L.length : null);
  const tx = avg(X, [11, 12, 23, 24]), seen = tx.map((v, t) => ok(v) ? t : -1).filter(t => t >= 0); if (seen.length < 8) return { err: 'The body was not found long enough.' };
  const dir = tx[seen[seen.length - 1]] >= tx[seen[0]] ? 1 : -1;
  // picture → metres along the lane, growing in the running direction. Without cones: any unit, only used to compare speeds
  let toM, D = null;
  if (cal) {
    D = cal.D; const a = dir > 0 === cal.a[0] <= cal.b[0] ? cal.a : cal.b, b = a === cal.a ? cal.b : cal.a, w = (b[0] - a[0]) * asp; if (Math.abs(w) < .05) return { err: 'The two cones are too close together in the picture.' };
    let k = 1; if (cal.c) { const s = (cal.c[0] - a[0]) * asp / w; if (s < .2 || s > .8) return { err: 'The middle cone is not between the two cones.' }; k = s / (1 - s); }
    toM = x => { const s = (x - a[0] * asp) / w, q = s + k * (1 - s); return q > .15 ? D * s / q : null; };
  } else toM = x => dir * x;
  const M = a => a.map(v => ok(v) ? toM(v) : null), body = M(tx), vel = a => a.map((v, i) => i && i < N - 1 && ok(a[i - 1]) && ok(a[i + 1]) ? (a[i + 1] - a[i - 1]) * fs / 2 : null);
  const vb = vel(lp(body, Math.min(3, fs * .2), fs)), run = med(vb); if (!(run > 0)) return { err: 'No running from one side to the other was found.' };
  // the ground: a straight line through the lowest places where a toe stands still (hh = height of the hips above it)
  let gl = null; const pts = []; [31, 32].forEach(i => { const v = vel(M(X[i])); v.forEach((q, t) => { if (ok(q) && Math.abs(q) < run * CUT) pts.push([X[i][t], Y[i][t]]); }); });
  const hy = med(Y[23]); let hh = null;
  if (pts.length > 3) { const ys = pts.map(p => p[1]).sort((p, q) => p - q), top = ys[Math.floor(ys.length * .8)]; hh = top - hy; let use = pts.filter(p => Math.abs(p[1] - top) < hh * .1); const xs = pts.map(p => p[0]), wide = Math.max(...xs) - Math.min(...xs);
    for (let j = 0; j < 4 && use.length > 2; j++) { const mx = mean(use.map(p => p[0])), my = mean(use.map(p => p[1])), sxx = use.reduce((e, p) => e + (p[0] - mx) ** 2, 0), sl = sxx > (wide * .2) ** 2 * use.length ? use.reduce((e, p) => e + (p[0] - mx) * (p[1] - my), 0) / sxx : 0; gl = [my - sl * mx, sl]; use = pts.filter(p => { const d = p[1] - gl[0] - gl[1] * p[0]; return d > -hh * .05 && d < hh * .1; }); } }
  const ground = x => gl && ok(x) ? gl[0] + gl[1] * x : null;
  // contacts of one foot
  const find = o => {
    const m = M(X[31 + o]), v = vel(m), y0 = Y[31 + o], sp = v.map((q, t) => ok(q) ? q / Math.max(run * .5, ok(vb[t]) ? vb[t] : run) : null), out = []; let s = null;
    const r = sp.map((q, t) => ok(q) && ok(ground(X[31 + o][t])) ? Math.max(q, (ground(X[31 + o][t]) - y0[t]) / (hh * UP) * CUT) : q);
    for (let t = 1; t < N; t++) { const p = r[t - 1], q = r[t];
      if (!ok(p) || !ok(q)) { if (s) { s.cut = 1; s.off = t - 1; out.push(s); s = null; } if (ok(q) && q < CUT) s = { o, on: t, cutA: 1 }; continue; }
      if (p >= CUT && q < CUT) s = { o, on: t - 1 + (p - CUT) / (p - q) }; else if (p < CUT && q >= CUT && s) { s.off = t - 1 + (CUT - p) / (q - p); out.push(s); s = null; } }
    if (s) { s.cut = 1; s.off = N - 1; out.push(s); }
    // one landing broken in two by a shaky frame is one landing: a foot cannot leave and come back within 0.07 s
    for (let i = 1; i < out.length; i++) if (out[i].on - out[i - 1].off < .07 * fs && !out[i - 1].cut) { out[i - 1].off = out[i].off; if (out[i].cut) out[i - 1].cut = 1; out.splice(i--, 1); }
    return out.filter(c => { const a = Math.ceil(c.on), b = Math.floor(c.off), ms = (c.off - c.on) / fs; if (b - a < 1 || ms > .45 || (ms < .05 && !c.cut && !c.cutA)) return false;
      const y = mean(Y[31 + o].slice(a, b + 1)), z = mean(Y[32 - o].slice(a, b + 1)); if (!ok(y) || (ok(z) && z > y + .004)) return false; c.x = mean(m.slice(a, b + 1)); c.xs = mean(X[31 + o].slice(a, b + 1)); c.y = y; return ok(c.x); });
  };
  let C = [...find(0), ...find(1)].sort((p, q) => p.on - q.on);
  // the tracker sometimes sees one landing with both feet: keep the longer one
  C = C.filter((c, i) => !C.some((d, k) => k !== i && Math.min(c.off, d.off) - Math.max(c.on, d.on) > .4 * Math.min(c.off - c.on, d.off - d.on) && (d.off - d.on > c.off - c.on || (d.off - d.on === c.off - c.on && k < i))));
  // left and right can be swapped from the side: feet alternate, so take the order that fits most landings (only when no step is missing)
  const gaps = C.slice(1).map((c, i) => c.on - C[i].on), g0 = med(gaps), full = C.length > 1 && gaps.every(g => g < g0 * 1.6);
  const fit = p => C.filter((c, i) => c.o === (i + p) % 2).length, par = fit(0) >= fit(1) ? 0 : 1; C.forEach((c, i) => { c.side = full ? (i + par) % 2 : c.o; });
  const sideSure = full && Math.max(fit(0), fit(1)) >= C.length * .7;
  const at = (a, t) => a[Math.max(0, Math.min(N - 1, Math.round(t)))], shin = (o, t) => { const kx = at(X[25 + o], t), ky = at(Y[25 + o], t), ax = at(X[27 + o], t), ay = at(Y[27 + o], t); return [kx, ky, ax, ay].every(ok) ? Math.atan2((kx - ax) * dir, ay - ky) * 180 / Math.PI : null; };
  const lean = t => { const sx = at(X[11], t) + at(X[12], t), sy = at(Y[11], t) + at(Y[12], t), hx = at(X[23], t) + at(X[24], t), hy = at(Y[23], t) + at(Y[24], t); const v = Math.atan2((sx - hx) * dir, hy - sy) * 180 / Math.PI; return isFinite(v) ? v : null; };
  const hip = M(avg(X, [23, 24])), slow = fs < 50;
  const steps = C.map((c, i) => { const n = C[i + 1], next = n && n.on - c.on < (g0 || 1e9) * 1.6 ? n : null, stepT = next && !c.cutA ? (next.on - c.on) / fs : null, len = next && D ? next.x - c.x : null;
    return { side: c.side ? 'R' : 'L', on: c.on, off: c.off, fr: Math.max(0, Math.min(N - 1, Math.round(c.on))), fo: Math.max(0, Math.min(N - 1, Math.round(c.off))), x: D ? c.x : null, xs: c.xs / asp, y: c.y, gct: c.cut || c.cutA || slow ? null : (c.off - c.on) / fs * 1000, air: next && !c.cut && !slow ? (next.on - c.off) / fs * 1000 : null, stepT, len, v: len != null && stepT ? len / stepT : null,
      land: c.cutA ? null : shin(c.o, c.on), push: c.cut ? null : shin(c.o, c.off), trunk: lean(c.on), ahead: D && !c.cutA && ok(at(hip, c.on)) ? (c.x - at(hip, c.on)) * 100 : null }; });
  const R = { fs, dir, D, steps, sideSure, frame: 1000 / fs, slow, rate: null, len: null, gct: mean(steps.map(s => s.gct)), air: mean(steps.map(s => s.air)) };
  const T = steps.map(s => s.stepT).filter(ok); if (T.length) R.rate = 1 / mean(T); ['L', 'R'].forEach(s => { R['gct' + s] = mean(steps.filter(q => q.side === s).map(q => q.gct)); });
  R.land = mean(steps.map(s => s.land)); R.push = mean(steps.map(s => s.push)); R.trunk = mean(steps.map(s => s.trunk));
  if (D) {
    const cross = d => { for (let t = 1; t < N; t++) if (ok(body[t - 1]) && ok(body[t]) && body[t - 1] < d && body[t] >= d) return t - 1 + (d - body[t - 1]) / (body[t] - body[t - 1]); return null; };
    R.t0 = cross(0); R.t1 = cross(D); const h = cross(D / 2); R.len = mean(steps.map(s => s.len)); R.body = body; R.pos = { X, Y, toM };
    if (ok(R.t0) && ok(R.t1)) { R.time = (R.t1 - R.t0) / fs; R.v = D / R.time; if (ok(h)) { R.v1 = D / 2 / ((h - R.t0) / fs); R.v2 = D / 2 / ((R.t1 - h) / fs); } }
  }
  return R;
}
SP.compute = compute;

/* ---------- state of the open result ---------- */
const S = R => R.sprint || (R.sprint = { cal: null, tap: '', r: null });
function calc(R) { const s = S(R), c = s.cal, full = c && c.a && c.b; s.r = compute(R.d.frames.map(f => f.n || null), R.fs, R.d.aspect || 1, full ? c : null, window.BioEngine.lp); if (s.flip && s.r.steps) flip(s.r); return s.r; }
function flip(r) { r.steps.forEach(q => { q.side = q.side === 'L' ? 'R' : 'L'; }); [r.gctL, r.gctR] = [r.gctR, r.gctL]; r.sideSure = true; }
const f = (v, n = 0, u = '') => ok(v) ? v.toFixed(n) + u : '–', deg = v => ok(v) ? Math.abs(Math.round(v)) + '°' + (Math.round(v) > 0 ? ' forward' : Math.round(v) < 0 ? ' back' : '') : '–';
const kpi = (v, l, n) => `<div><b>${v}</b><span>${l}${n ? `<br><small>${n}</small>` : ''}</span></div>`;

function card(R) {
  if (R.demo) return '';
  const s = S(R), c = s.cal || {}, r = s.r || calc(R), marking = !!s.tap, cone = { a: 'first', b: 'second', c: 'middle' };
  const mark = marking ? `<div class="lb-note sp-mark" role="status"><b>Tap the ${cone[s.tap]} cone</b> in the video, where it touches the ground. Tap again to move it.<div class="lb-act"><button class="btn sm" data-sp="nl" aria-label="Move left">◀</button><button class="btn sm" data-sp="nr" aria-label="Move right">▶</button>${s.tap === 'a' ? `<button class="btn sm pri" data-sp="b" ${c.a ? '' : 'disabled'}>Next: second cone</button>` : `<button class="btn sm pri" data-sp="ok" ${c[s.tap] ? '' : 'disabled'}>Done</button>`}<button class="btn sm" data-sp="clear">Remove cones</button></div></div>` : '';
  const set = `<div class="lb-form" style="max-width:520px"><label>Distance between the cones (m)<input id="spD" type="number" min="1" max="60" step="0.5" value="${E(SP.D)}"></label><div class="lb-act" style="margin:0"><button class="btn ${c.b ? '' : 'pri'}" data-sp="a">${c.b ? 'Move the cones' : 'Mark the cones'}</button>${c.b && !marking ? `<button class="btn" data-sp="c">${c.c ? 'Move middle cone' : 'Add middle cone'}</button>` : ''}${!c.a && !marking && SP.last && Math.abs(SP.last.asp - (R.d.aspect || 1)) < .01 ? '<button class="btn" data-sp="same">Phone not moved: use the last cones</button>' : ''}</div></div>`;
  if (r.err) return `<div class="card"><h3>Sprint analysis</h3>${set}${mark}<p class="lb-note" style="margin-top:10px">${E(r.err)}</p></div>`;
  const D = r.D, half = D ? f(D / 2, D % 2 ? 1 : 0) : '', tE = Math.round(r.frame), why = [];
  if (r.slow) why.push(`Contact and air time need at least 50 fps; this video has ${Math.round(R.fs)} fps. 120 or 240 fps is best.`); else if (r.frame > 5) why.push(`One frame is ${tE} ms, so a single contact time can be about ${tE} ms off. Film at 240 fps for finer numbers.`);
  if (!r.steps.length) why.push('No landings were found. Film from the side with both feet in the picture.'); if (D && !ok(r.time)) why.push('The athlete must run past both cones in the video to get a time.'); if (r.steps.length && !r.sideSure) why.push('Left and right cannot be told apart for certain from the side. Check the first picture; if it is the other foot, press “Swap left and right”.');
  const kp = [ok(r.time) ? kpi(f(r.time, 2) + ' s', `Flying ${D} m`) + kpi(f(r.v, 2), 'm/s average speed') : '', ok(r.v1) && ok(r.v2) ? kpi(f(Math.max(r.v1, r.v2), 2), `m/s fastest ${half} m`, r.v2 > r.v1 * 1.01 ? 'second half, still rising' : r.v1 > r.v2 * 1.01 ? 'first half, then slower' : 'speed steady') : '', kpi(f(r.rate, 2), 'steps a second'), D ? kpi(f(r.len, 2) + ' m', 'step length') : '', r.slow ? '' : kpi(f(r.gct) + ' ms', 'ground contact', ok(r.gctL) && ok(r.gctR) && r.sideSure ? `L ${f(r.gctL)} · R ${f(r.gctR)}` : '') + kpi(f(r.air) + ' ms', 'air time')].join('');
  const col = q => q.side === 'L' ? L_ : R_;
  const gal = r.steps.length ? `<h3 style="margin-top:14px">Every landing <span class="muted">tap a picture to open that frame</span></h3><div class="sp-gal">${r.steps.map((q, i) => `<button data-sp="go" data-i="${q.fr}"><canvas data-th="${i}" width="150" height="200"></canvas><b style="color:${col(q)}">${i + 1} ${q.side}</b><span>shin ${deg(q.land)}</span></button>`).join('')}</div>` : '';
  const tab = r.steps.length ? `<div class="sp-tab"><table><tr><th>Step</th><th>Contact</th><th>Air</th>${D ? '<th>Length</th><th>Speed</th><th>Foot ahead of hips</th>' : ''}<th>Shin at landing</th><th>Shin at push-off</th><th>Trunk</th></tr>${r.steps.map((q, i) => `<tr><td><b style="color:${col(q)}">${i + 1} ${q.side}</b></td><td>${f(q.gct, 0, ' ms')}</td><td>${f(q.air, 0, ' ms')}</td>${D ? `<td>${f(q.len, 2, ' m')}</td><td>${f(q.v, 1, ' m/s')}</td><td>${f(q.ahead, 0, ' cm')}</td>` : ''}<td>${deg(q.land)}</td><td>${deg(q.push)}</td><td>${deg(q.trunk)}</td></tr>`).join('')}</table></div>` : '';
  const sv = ok(r.time) && !marking ? `<div class="lb-act"><button class="btn" data-sp="speed" ${s.sent ? 'disabled' : ''}>${s.sent ? 'Added to Live Speed Track' : 'Add time to Live Speed Track'}</button></div>` : '';
  return CSS + `<div class="card"><h3>Sprint analysis <span class="muted">phone on a tripod, side view, not moving</span></h3>${set}${mark}${D ? '' : '<p class="muted" style="margin:10px 0 0;font-size:14px">Mark two cones to get time, speed and step length. Put the cones on the line the athlete runs on: cones nearer to the phone or further away give a wrong time.</p>'}<div class="lb-kpi sp-k" style="margin-top:12px">${kp}</div>${why.length ? `<p class="lb-note">${why.map(E).join(' ')}</p>` : ''}${gal}${tab}${r.steps.length && !marking ? '<div class="lb-act"><button class="btn sm" data-sp="flip">Swap left and right</button></div>' : ''}${sv}</div>${compareCard(R, r)}`;
}
const CSS = `<style>.lb{grid-template-columns:minmax(0,1fr)}.sp-mark{margin-bottom:10px}.sp-k b{font-size:20px;white-space:nowrap}.sp-gal{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px}.sp-gal button{flex:0 0 auto;width:112px;border:1px solid var(--line);background:var(--card2);color:inherit;border-radius:12px;padding:6px;cursor:pointer;display:grid;gap:2px;text-align:center;font:inherit;font-size:13px}.sp-gal canvas{width:100%;border-radius:8px;background:#0b0f16;display:block}.sp-tab{overflow-x:auto;margin-top:10px}.sp-tab table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}.sp-tab th,.sp-tab td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}.sp-tab th{font-size:12.5px;color:var(--muted);font-weight:600}#spRace{width:100%;height:220px;border-radius:12px;background:#0b0f16;display:block;margin-top:10px}</style>`;

/* ---------- two runs side by side ---------- */
const ROW = [['time', 'Time', 2, ' s', -1], ['v', 'Average speed', 2, ' m/s', 1], ['rate', 'Steps a second', 2, '', 0], ['len', 'Step length', 2, ' m', 0], ['gct', 'Ground contact', 0, ' ms', 0], ['air', 'Air time', 0, ' ms', 0], ['land', 'Shin at landing', 0, '°', 0], ['trunk', 'Trunk lean', 0, '°', 0]];
const pack = r => { const o = { D: r.D }; ROW.forEach(([k, , n]) => { o[k] = ok(r[k]) ? +r[k].toFixed(k === 'time' ? 3 : n) : null; }); o.gL = ok(r.gctL) ? Math.round(r.gctL) : null; o.gR = ok(r.gctR) ? Math.round(r.gctR) : null; o.n = r.steps.length; return o; };
function saved(R) { return ((db.coach || {}).bio || []).filter(x => x.run && x.id !== R.savedId && (!R.aid || x.aid === R.aid)).slice(-30).reverse(); }
function others(R) { const L = SP.runs.filter(x => x.R !== R).map(x => ({ id: 'm' + x.no, n: `Run ${x.no}, this visit`, run: x.run, mem: x })); saved(R).forEach(x => { const a = (db.athletes || []).find(q => q.id === x.aid); L.push({ id: x.id, n: `${x.d}${a ? ' · ' + a.name : ''}${x.run.time ? ` · ${x.run.D} m in ${(+x.run.time).toFixed(2)} s` : ''}`, run: x.run }); }); return L; }
function compareCard(R, r) {
  const L = others(R); if (!L.length) return ''; const o = L.find(x => x.id === SP.cmp) || L[0]; SP.cmp = o.id; const a = pack(r), b = o.run, sameD = a.D && a.D === b.D, race = o.mem && sameD && ok(r.t0) && ok(o.mem.r.t0);
  return `<div class="card"><h3>Compare two runs</h3><div class="lb-form" style="max-width:420px"><label>Compare this run with<select id="spCmp">${L.map(x => `<option value="${E(x.id)}"${x.id === o.id ? ' selected' : ''}>${E(x.n)}</option>`).join('')}</select></label></div>${race ? `<canvas id="spRace" role="img" aria-label="Both runs from the first cone"></canvas><div class="lb-act"><button class="btn" data-sp="race">Play both runs</button><span class="muted">White: this run · Blue: the other run. Both start at the first cone, ¼ speed.</span></div>` : ''}
   <div class="sp-tab"><table><tr><th></th><th>This run</th><th>Other run</th><th>Difference</th></tr>${ROW.map(([k, n, d, u, better]) => { if (k === 'time' && !sameD) return ''; const x = a[k], y = b[k]; if (!ok(x) && !ok(y)) return ''; const q = ok(x) && ok(y) ? x - y : null, c = q && better ? (q * better > 0 ? 'var(--ok)' : 'var(--bad)') : ''; return `<tr><td>${n}</td><td><b>${f(x, d, u)}</b></td><td>${f(y, d, u)}</td><td style="${c ? 'color:' + c : ''}">${q == null ? '–' : (q > 0 ? '+' : '') + q.toFixed(d) + u}</td></tr>`; }).join('')}</table></div></div>`;
}
function remember(R) { const r = S(R).r; if (!r || r.err || !r.steps.length) return; let x = SP.runs.find(q => q.R === R); if (!x) { x = { R, no: (SP.no = (SP.no || 0) + 1) }; SP.runs.push(x); if (SP.runs.length > 6) SP.runs.shift(); } x.r = r; x.run = pack(r); }
// one frame as points in metres: x along the lane, y above the ground
function metres(r, cal, asp, t) {
  const { X, Y, toM } = r.pos, i = Math.max(0, Math.min(X[23].length - 1, Math.round(t))), c = X[23][i]; if (!ok(c)) return null; const ppm = 1 / Math.abs((toM(c + .01) - toM(c - .01)) / .02), w = (cal.b[0] - cal.a[0]) * asp, gy = cal.a[1] + (cal.b[1] - cal.a[1]) * (c - cal.a[0] * asp) / w, m0 = toM(c), o = {};
  if (!isFinite(ppm) || !ok(m0)) return null; for (const k of KP) { if (!ok(X[k][i])) return null; o[k] = [m0 + (X[k][i] - c) * r.dir / ppm, (gy - Y[k][i]) / ppm]; } return o;
}
function drawRace(R, sec) {
  const cv = LB.el.querySelector('#spRace'), o = SP.runs.find(x => 'm' + x.no === SP.cmp); if (!cv || !o) return false; const r = S(R).r, D = r.D, W = cv.clientWidth, H = cv.clientHeight, d = Math.min(2, devicePixelRatio || 1); cv.width = W * d; cv.height = H * d;
  const g = cv.getContext('2d'); g.scale(d, d); const k = Math.min(W / (D + 2.5), (H - 44) / 2.2), ox = (W - D * k) / 2, gy = H - 30; g.font = '600 13px Inter,system-ui,sans-serif'; g.fillStyle = '#7f1d1d'; g.fillRect(0, gy, W, H - gy);
  g.strokeStyle = 'rgba(255,255,255,.6)'; g.fillStyle = '#fff'; g.textAlign = 'center'; for (const q of [0, D / 2, D]) { g.beginPath(); g.moveTo(ox + q * k, gy - 6); g.lineTo(ox + q * k, gy + 8); g.stroke(); g.fillText(q + ' m', ox + q * k, H - 6); }
  let more = false; [[o.r, S(o.R).cal, o.R, '#7dd3fc'], [r, S(R).cal, R, '#fff']].forEach(([q, c, X, col], n) => { const end = ok(q.t1) ? q.t1 : q.body.length - 1, t = q.t0 + sec * q.fs; if (t < end) more = true; const p = metres(q, c, X.d.aspect || 1, Math.min(t, end)); g.fillStyle = col; g.textAlign = n ? 'left' : 'right'; g.fillText(Math.min(sec, (end - q.t0) / q.fs).toFixed(2) + ' s', n ? 12 : W - 12, 20); if (!p) return; g.strokeStyle = col; g.lineCap = 'round'; g.lineWidth = Math.max(2.5, k * .07); for (const [a, b] of BONES) { g.beginPath(); g.moveTo(ox + p[a][0] * k, gy - p[a][1] * k); g.lineTo(ox + p[b][0] * k, gy - p[b][1] * k); g.stroke(); } g.beginPath(); g.arc(ox + p[0][0] * k, gy - p[0][1] * k, Math.max(4, k * .11), 0, 7); g.fill(); });
  return more;
}
function race(R) { cancelAnimationFrame(SP.raceT); const t0 = performance.now(); const go = () => { if (LB.res !== R || !LB.el.isConnected) return; if (drawRace(R, (performance.now() - t0) / 4000)) SP.raceT = requestAnimationFrame(go); }; go(); }

/* ---------- on the video: cones and landings ---------- */
function geo(cv, R) { const W = cv.clientWidth, H = cv.clientHeight, a = R.d.aspect || 1, w = Math.min(W, H * a), h = w / a; return { w, h, ox: (W - w) / 2, oy: (H - h) / 2 }; }
function over(cv, R, i) {
  if (R.sk.kind !== 'r' || R.demo || !R.sprint) return; const s = R.sprint, c = s.cal || {}, G = geo(cv, R), g = cv.getContext('2d'), P = p => [G.ox + p[0] * G.w, G.oy + p[1] * G.h]; if (!G.w) return;
  if (c.a && c.b) { g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = 2; g.beginPath(); g.moveTo(...P(c.a)); g.lineTo(...P(c.b)); g.stroke(); }
  ['a', 'b', 'c'].forEach(k => { if (!c[k]) return; const [x, y] = P(c[k]), on = s.tap === k; g.strokeStyle = on ? '#facc15' : '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - G.h * .3); g.stroke(); g.fillStyle = on ? '#facc15' : '#fff'; g.beginPath(); g.moveTo(x, y - 12); g.lineTo(x - 7, y + 2); g.lineTo(x + 7, y + 2); g.fill(); });
  const r = s.r; if (r && r.steps && !s.tap) r.steps.forEach(q => { if (i < q.on - .5) return; const [x, y] = P([q.xs, q.y]), on = i <= q.off + .5; g.strokeStyle = q.side === 'L' ? '#38bdf8' : '#fb923c'; g.lineWidth = on ? 4 : 2; g.beginPath(); g.ellipse(x, y + 3, on ? 18 : 9, on ? 6 : 3, 0, 0, 7); g.stroke(); if (on && ok(q.gct)) { g.font = '700 14px Inter,system-ui,sans-serif'; g.textAlign = 'center'; g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.75)'; const t = Math.round(q.gct) + ' ms'; g.strokeText(t, x, y + 24); g.fillStyle = '#fff'; g.fillText(t, x, y + 24); g.textAlign = 'start'; } });
}
// pictures of the landings, from a second copy of the video so the player is not disturbed
async function thumbs(R) {
  const s = S(R), r = s.r; if (!r || r.err || !r.steps.length || !R.src || !LB.url || s.busy) return; s.busy = 1;
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; s.img = s.img || {};
  try {
    const need = r.steps.filter(q => !s.img[q.fr]); if (need.length) { await new Promise((a, b) => { v.onloadeddata = a; v.onerror = b; setTimeout(b, 15000); v.src = LB.url; v.load(); }); for (const q of need) { if (LB.res !== R) return; await U.seek(v, (q.fr + .5) / R.src.ff); const p = R.view[q.fr]; if (!p) continue; const W = v.videoWidth, H = v.videoHeight, ys = KP.map(k => p[k][1] * H), xs = KP.map(k => p[k][0] * W), h = Math.max(...ys) - Math.min(...ys), hh = Math.max(h * 1.35, 20), ww = hh * .75, cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2, c = document.createElement('canvas'); c.width = 150; c.height = 200; const g = c.getContext('2d'), k = 200 / hh; g.drawImage(v, cx - ww / 2, cy - hh / 2, ww, hh, 0, 0, 150, 200);
      g.lineWidth = 2; g.lineCap = 'round'; for (const [a, b] of BONES) { g.strokeStyle = a % 2 === b % 2 ? (a % 2 ? '#38bdf8' : '#fb923c') : '#fff'; g.beginPath(); g.moveTo((p[a][0] * W - cx) * k + 75, (p[a][1] * H - cy) * k + 100); g.lineTo((p[b][0] * W - cx) * k + 75, (p[b][1] * H - cy) * k + 100); g.stroke(); } s.img[q.fr] = c; } }
  } catch (e) { /* the numbers stay without pictures */ } finally { v.removeAttribute('src'); try { v.load(); } catch (e) {} s.busy = 0; if (LB.res === R) paste(R); }
}
function paste(R) { const s = S(R); LB.el.querySelectorAll('canvas[data-th]').forEach(c => { const q = s.r.steps[+c.dataset.th], i = q && s.img && s.img[q.fr]; if (i) c.getContext('2d').drawImage(i, 0, 0); }); }

/* ---------- buttons ---------- */
function place(R, x, y) { const s = S(R); if (!s.tap) return; s.cal = s.cal || {}; s.cal.D = SP.D; s.cal[s.tap] = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))]; if (s.tap !== 'a') calc(R); }
let wired = null;
function wire() {
  const R = LB.res, el = LB.el; if (!el) return;
  if (wired !== el) { wired = el;
    el.addEventListener('click', ev => {
      const R = LB.res; if (!R || LB.tab !== 'res') return; const s = S(R);
      if (ev.target.id === 'lbRC' && s.tap) { const c = ev.target, b = c.getBoundingClientRect(), G = geo(c, R); place(R, (ev.clientX - b.left - G.ox) / G.w, (ev.clientY - b.top - G.oy) / G.h); return U.paint(); }
      const b = ev.target.closest('[data-sp]'); if (!b) return; const a = b.dataset.sp;
      if (a === 'a' || a === 'b' || a === 'c') { U.stopPlay(); s.tap = a; U.paint(); const c = el.querySelector('.sp-mark'); if (c) c.scrollIntoView({ block: 'center' }); }
      else if (a === 'nl' || a === 'nr') { const p = s.cal && s.cal[s.tap]; if (!p) return toast('Tap the cone first'); place(R, p[0] + (a === 'nl' ? -.001 : .001), p[1]); U.showFrame(); }
      else if (a === 'same') { s.cal = Object.assign({}, SP.last.cal); SP.D = s.cal.D; calc(R); U.paint(); } else if (a === 'ok') { s.tap = ''; if (s.cal && s.cal.a && s.cal.b) SP.last = { cal: Object.assign({}, s.cal), asp: R.d.aspect || 1 }; calc(R); U.paint(); } else if (a === 'clear') { s.tap = ''; s.cal = null; calc(R); U.paint(); }
      else if (a === 'go') { U.stopPlay(); LB.cur = +b.dataset.i; U.showFrame(); const c = el.querySelector('#lbRC'); if (c) c.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      else if (a === 'flip') { s.flip = !s.flip; calc(R); U.paint(); } else if (a === 'race') race(R); else if (a === 'speed') toSpeed(R);
    });
    el.addEventListener('change', ev => { const R = LB.res, t = ev.target; if (t.id === 'spD') { const v = +t.value; if (!(v >= 1 && v <= 60)) { t.value = SP.D; return toast('Type a distance from 1 to 60 m'); } SP.D = v; const s = R && S(R); if (s && s.cal) { s.cal.D = v; calc(R); } U.paint(); } else if (t.id === 'spCmp') { SP.cmp = t.value; U.paint(); } });
  }
  if (LB.tab !== 'res' || !R || R.demo || R.sk.kind !== 'r') return; remember(R); const mk = el.querySelector('.sp-mark'), st = el.querySelector('#lbRS'); if (mk && st) st.before(mk); // the instructions stand right above the video
  const c = el.querySelector('#lbRC'); if (c) c.style.cursor = S(R).tap ? 'crosshair' : ''; paste(R); if (S(R).r && el.querySelector('#spRace')) drawRace(R, 0); if (!S(R).tap) thumbs(R);
}
function toSpeed(R) {
  const s = S(R), r = s.r; if (s.sent || !r || !ok(r.time)) return; if (!R.aid) return toast('Choose the athlete on the Live tab before recording'); db.speed = db.speed || [];
  db.speed.push({ id: uid('sp'), athlete: R.aid, date: today(), drill: 'Flying Sprint', distance: r.D, time: +r.time.toFixed(2), method: 'Live AI video', steps: r.steps.length, type: 'Flying', t: Date.now() }); s.sent = true; save(); toast('Added to Live Speed Track'); U.paint();
}
/* ---------- saved runs: progress of one athlete ---------- */
function progress(aid) {
  const L = ((db.coach || {}).bio || []).filter(x => x.run && x.aid === aid).slice(-12); if (!aid || !L.length) return '';
  return CSS + `<div class="card"><h3>Sprint progress <span class="muted">newest first</span></h3><div class="sp-tab"><table><tr><th>Date</th><th>Distance</th><th>Time</th><th>Speed</th><th>Steps / s</th><th>Step length</th><th>Contact</th><th>L / R</th></tr>${L.reverse().map(x => { const r = x.run; return `<tr><td>${E(x.d)}</td><td>${f(r.D, 0, ' m')}</td><td>${f(r.time, 2, ' s')}</td><td>${f(r.v, 2, ' m/s')}</td><td>${f(r.rate, 2)}</td><td>${f(r.len, 2, ' m')}</td><td>${f(r.gct, 0, ' ms')}</td><td>${f(r.gL)} / ${f(r.gR)}</td></tr>`; }).join('')}</table></div></div>`;
}
Object.assign(SP, { card, wire, over, progress, pack: R => R.sprint && R.sprint.r && !R.sprint.r.err && R.sprint.r.steps.length ? pack(R.sprint.r) : null, S, calc });
if (LB.el && LB.res) U.paint();
})();
