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
/* what is drawn on the video. The coach chooses; the choice is remembered on this device */
const FEAT = [['gates', 'Gates and splits'], ['speed', 'Speed'], ['len', 'Step length'], ['foot', 'Foot contacts'], ['cad', 'Cadence'], ['dist', 'Distance covered'], ['skel', 'Skeleton'], ['graph', 'Speed graph']];
const O = SP.O = { gates: true, speed: true, len: true, foot: true, skel: true, graph: true, cad: true, dist: true, follow: true, zoom: 1, rate: .5, every: 5 };
try { const q = JSON.parse(localStorage.getItem('bm_sprint_view2') || '{}'); Object.keys(O).forEach(k => { if (typeof q[k] === typeof O[k]) O[k] = q[k]; }); } catch (e) {}
const keepO = () => { try { localStorage.setItem('bm_sprint_view2', JSON.stringify(O)); } catch (e) {} };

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
/* ---------- filmed from the front, from behind, or a course in two directions ----------
   The place of the athlete on the floor comes from the point under the body: the hips sideways, the lowest foot downwards.
   'line' : two cones on a lane that runs towards or away from the phone. The perspective comes from the middle cone, or else from how
            the size of the athlete changes between the cones.
   'box'  : four cones on the corners of a box with known sides (T-Test, L-Drill) give the whole floor.
   'free' : no cones. The size of the athlete gives the distance to the phone (a usual phone lens is assumed). An estimate. */
const Y5 = 4.572, BOX = { t: { a: [-Y5, 0], b: [Y5, 0], c: [Y5, 2 * Y5], d: [-Y5, 2 * Y5], start: [0, 0], via: { mid: [0, 2 * Y5], l: [-Y5, 2 * Y5], r: [Y5, 2 * Y5] } }, l: { a: [0, 0], b: [0, Y5], c: [Y5, Y5], d: [Y5, 0], start: [0, 0] } };
// picture → floor from four points (and back)
function homog(P, Q) {
  const A = []; P.forEach(([x, y], i) => { const [u, v] = Q[i]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]); });
  for (let c = 0; c < 8; c++) { let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r; if (Math.abs(A[p][c]) < 1e-9) return null; [A[c], A[p]] = [A[p], A[c]]; for (let r = 0; r < 8; r++) if (r !== c) { const k = A[r][c] / A[c][c]; for (let q = c; q < 9; q++) A[r][q] -= k * A[c][q]; } }
  const h = A.map((r, i) => r[8] / r[i]), w0 = Math.sign(h[6] * P[0][0] + h[7] * P[0][1] + 1); return (x, y) => { const w = h[6] * x + h[7] * y + 1; return w * w0 > .02 ? [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w] : null; };
}
function floorTrack(mode, X, Y, N, fs, asp, cal, lp, opt) {
  const w = Math.max(1, Math.round(.15 * fs));
  const hx = lp(X[23].map((v, t) => ok(v) && ok(X[24][t]) ? (v + X[24][t]) / 2 : null), Math.min(3, fs * .2), fs), hy = Y[23].map((v, t) => ok(v) && ok(Y[24][t]) ? (v + Y[24][t]) / 2 : null);
  const low = Y[31].map((v, t) => { const q = [v, Y[32][t], Y[27][t], Y[28][t]].filter(ok); return q.length ? Math.max(...q) : null; }), tr = lp(low, Math.min(1.5, fs * .2), fs);
  // the ground under the athlete: the lowest foot within 0.15 s, corrected for the way the athlete moves meanwhile
  const env = lp(low.map((v, t) => { if (!ok(v) || !ok(tr[t])) return null; let m = -1; for (let q = Math.max(0, t - w); q <= Math.min(N - 1, t + w); q++) if (ok(low[q]) && ok(tr[q])) m = Math.max(m, low[q] - tr[q]); return m > -1 ? m + tr[t] : null; }), Math.min(3, fs * .2), fs);
  // the size of the athlete in the picture: hips above the ground (0.53 of the body height, Drillis & Contini)
  const hA = lp(env.map((v, t) => ok(v) && ok(hy[t]) ? Math.max(.01, v - hy[t]) : null), Math.min(1.5, fs * .2), fs), size = hA, T = Array.from({ length: N }, (_, t) => t);
  let pos, D = null, atM = null, at = null, body = null, est = false;
  if (mode === 'line') {
    D = cal.D; const A = [cal.a[0] * asp, cal.a[1]], B = [cal.b[0] * asp, cal.b[1]], dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy, S1 = (x, y) => ((x - A[0]) * dx + (y - A[1]) * dy) / L2, sT = T.map(t => ok(hx[t]) && ok(env[t]) ? S1(hx[t], env[t]) : null);
    let k = null; if (cal.c) { const s = S1(cal.c[0] * asp, cal.c[1]); if (s < .06 || s > .94) return { err: 'The middle cone is not between the two cones.' }; k = s / (1 - s); }
    else { const q = T.filter(t => ok(sT[t]) && ok(size[t]) && sT[t] > -.4 && sT[t] < 1.6); if (q.length > 5) { const mx = mean(q.map(t => sT[t])), my = mean(q.map(t => size[t])), v = q.reduce((e, t) => e + (sT[t] - mx) ** 2, 0), b = v > .02 ? q.reduce((e, t) => e + (sT[t] - mx) * (size[t] - my), 0) / v : 0, s0 = my - b * mx, s1 = s0 + b; if (s0 > 0 && s1 > 0) k = s0 / s1; } if (!(k > .02 && k < 50)) return { err: 'The perspective could not be found. Add the middle cone.' }; est = true; }
    const m1 = s => { const q = s + k * (1 - s); return q > .02 ? D * s / q : null; }; body = sT.map(s => ok(s) ? m1(s) : null);
    let flip = false; if (!opt.course) { const q = body.filter(ok); flip = q.length > 1 && mean(q.slice(-5)) < mean(q.slice(0, 5)); if (flip) body = body.map(v => ok(v) ? D - v : null); }
    atM = m => { const q = (flip ? D - m : m) / D, s = q * k / (1 - q + q * k); return [cal.a[0] + s * (cal.b[0] - cal.a[0]), cal.a[1] + s * (cal.b[1] - cal.a[1])]; }; pos = body.map(v => ok(v) ? [v, 0] : null);
  } else if (mode === 'box') {
    const G = BOX[opt.course], K = ['a', 'b', 'c', 'd'], I = K.map(k => [cal[k][0] * asp, cal[k][1]]), F = K.map(k => G[k]), H = homog(I, F), Hi = homog(F, I); if (!H || !Hi) return { err: 'The four cones do not make a box in the picture. Mark them again in the order shown.' };
    D = opt.course === 't' ? 2 * Y5 : Y5; pos = T.map(t => ok(hx[t]) && ok(env[t]) ? H(hx[t], env[t]) : null); at = p => { const q = Hi(p[0], p[1]); return q ? [q[0] / asp, q[1]] : null; };
  } else { est = true; const f = .75 * Math.max(asp, 1), H = opt.H > .8 ? opt.H : 1.7; pos = T.map(t => { if (!(size[t] > 0) || !ok(hx[t])) return null; const Z = f * .53 * H / size[t]; return [(hx[t] - asp / 2) * Z / f, Z]; }); }
  const fc = mode === 'free' ? 1.2 : 2.5, px = lp(pos.map(p => p ? p[0] : null), Math.min(fc, fs * .2), fs), py = lp(pos.map(p => p ? p[1] : null), Math.min(fc, fs * .2), fs), sp = T.map(t => t && t < N - 1 && [px[t - 1], px[t + 1], py[t - 1], py[t + 1]].every(ok) ? Math.hypot(px[t + 1] - px[t - 1], py[t + 1] - py[t - 1]) * fs / 2 : null);
  // which way the athlete moves in the picture
  const wx = lp(hx, Math.min(1.5, fs * .2), fs), wy = lp(env, Math.min(1.5, fs * .2), fs), way = T.map(t => { const a = Math.max(0, t - 2), b = Math.min(N - 1, t + 2); return [wx[a], wx[b], wy[a], wy[b]].every(ok) ? [wx[b] - wx[a], wy[b] - wy[a]] : null; });
  return { mode, D, atM, at, body, est, sp, px, py, env, hA, way };
}
// landings seen from any side: the toe is as low as the ground under the athlete
function floorSteps(F, X, Y, N, fs, lp) {
  const out = []; for (const o of [0, 1]) { const y = Y[31 + o], r = y.map((v, t) => ok(v) && ok(F.env[t]) && F.hA[t] > 0 ? (F.env[t] - v) / (F.hA[t] * UP) : null); let s = null, L = [];
    for (let t = 1; t < N; t++) { const p = r[t - 1], q = r[t]; if (!ok(p) || !ok(q)) { if (s) { s.cut = 1; s.off = t - 1; L.push(s); s = null; } if (ok(q) && q < 1) s = { o, on: t, cutA: 1 }; continue; } if (p >= 1 && q < 1) s = { o, on: t - 1 + (p - 1) / (p - q) }; else if (p < 1 && q >= 1 && s) { s.off = t - 1 + (1 - p) / (q - p); L.push(s); s = null; } }
    if (s) { s.cut = 1; s.off = N - 1; L.push(s); } for (let i = 1; i < L.length; i++) if (L[i].on - L[i - 1].off < .07 * fs) { L[i - 1].off = L[i].off; if (L[i].cut) L[i - 1].cut = 1; L.splice(i--, 1); }
    L.forEach(c => { const a = Math.ceil(c.on), b = Math.max(a, Math.floor(c.off)), ms = (c.off - c.on) / fs, v = F.sp[Math.round((c.on + c.off) / 2)]; if (ms < .05 || ms > .5 || !(v > 1.2)) return; c.xs = mean(X[31 + o].slice(a, b + 1)); c.y = mean(y.slice(a, b + 1)); if (ok(c.xs)) out.push(c); }); }
  return out.sort((a, b) => a.on - b.on);
}
function compute(frames, fs, asp, cal, lp, opt) {
  // H: height of the athlete in metres, used for the scale when no cones are marked. course: 'pro' (5-10-5) or '505', tests with turns
  opt = opt || {}; const CS = opt.course || ''; // stand: the clock starts at the first movement (standing start), every: a split every … metres
  frames = legs(frames, asp, fs);
  const N = frames.length, get = (i, k) => frames.map(f => f ? f[i][k] * (k ? 1 : asp) : null), fc = Math.min(FC, fs * .3);
  const X = {}, Y = {}; for (const i of KP) { X[i] = lp(get(i, 0), fc, fs); Y[i] = lp(get(i, 1), fc, fs); }
  const avg = (o, L) => o[L[0]].map((v, t) => L.every(i => ok(o[i][t])) ? L.reduce((s, i) => s + o[i][t], 0) / L.length : null);
  const tx = avg(X, [11, 12, 23, 24]), seen = tx.map((v, t) => ok(v) ? t : -1).filter(t => t >= 0); if (seen.length < 8) return { err: 'The body was not found long enough.' };
  const dir = CS || tx[seen[seen.length - 1]] >= tx[seen[0]] ? 1 : -1; let ws = 1, est = false;
  // picture → metres along the lane, growing in the running direction. Without cones: any unit, only used to compare speeds
  let toM, D = null, atM = null, FL = null; const box = CS === 't' || CS === 'l';
  // the lane runs more towards the phone than across the picture, or the course has two directions
  const steep = cal && Math.abs(cal.b[1] - cal.a[1]) > .45 * Math.abs(cal.b[0] - cal.a[0]) * asp, across = Math.max(...seen.map(t => tx[t])) - Math.min(...seen.map(t => tx[t]));
  if (box ? cal : steep) { FL = floorTrack(box ? 'box' : 'line', X, Y, N, fs, asp, cal, lp, opt); if (FL.err) return FL; }
  else if (!cal) { const F = floorTrack('free', X, Y, N, fs, asp, null, lp, opt), a = F.hA.filter(ok).sort((p, q) => p - q), lo = a[Math.floor(a.length * .1)], hi = a[Math.floor(a.length * .9)]; if (box || (hi > lo * 1.35 && across < 4 * hi)) FL = F; }
  if (FL) { D = FL.D; atM = FL.atM; est = FL.est && FL.mode === 'free'; toM = x => x; }
  else if (cal) {
    D = cal.D; const a = CS || dir > 0 === cal.a[0] <= cal.b[0] ? cal.a : cal.b, b = a === cal.a ? cal.b : cal.a, w = (b[0] - a[0]) * asp; if (Math.abs(w) < .05) return { err: 'The two cones are too close together in the picture.' }; if (CS) ws = Math.sign(w);
    let k = 1; if (cal.c) { const s = (cal.c[0] - a[0]) * asp / w; if (s < .2 || s > .8) return { err: 'The middle cone is not between the two cones.' }; k = s / (1 - s); }
    toM = x => { const s = (x - a[0] * asp) / w, q = s + k * (1 - s); return q > .15 ? D * s / q : null; };
    atM = m => { const q = m / D, s = q * k / (1 - q + q * k); return [a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1])]; }; // metres → place in the picture
  } else { // no cones: the length of the legs gives the scale (thigh + shank = 0.49 of the body height, Drillis & Contini). An estimate
    const Lg = []; for (let t = 0; t < N; t++) for (const o of [0, 1]) { const q = (a, b) => ok(X[a + o][t]) && ok(X[b + o][t]) ? Math.hypot(X[a + o][t] - X[b + o][t], Y[a + o][t] - Y[b + o][t]) : null, u = q(23, 25), z = q(25, 27); if (ok(u) && ok(z)) Lg.push(u + z); }
    Lg.sort((p, q) => p - q); const q9 = Lg[Math.floor(Lg.length * .85)], k = opt.H > .8 && q9 > 0 ? .49 * opt.H / q9 : 1; est = opt.H > .8 && q9 > 0; toM = x => dir * x * k; }
  const mt = !!D || est;
  const M = a => a.map(v => ok(v) ? toM(v) : null), vel = a => a.map((v, i) => i && i < N - 1 && ok(a[i - 1]) && ok(a[i + 1]) ? (a[i + 1] - a[i - 1]) * fs / 2 : null);
  // metres covered since the first frame, for tracks that are not one straight line
  const cumOf = v => { let e = 0; return v.map(q => ok(q) ? e += Math.abs(q) > .3 ? Math.abs(q) / fs : 0 : e || null); };
  const body = !FL ? M(tx) : FL.body || cumOf(FL.sp);
  const vb = FL && !FL.body ? FL.sp : vel(lp(body, Math.min(FL ? 2.5 : 3, fs * .2), fs)), sv = v => CS ? Math.abs(v) : v, top = Math.max(0, ...vb.filter(ok).map(sv)), run = med(vb.filter(ok).map(sv).filter(v => v > top * .4)); if (!(run > 0) || (mt && top < 1.2)) return { err: 'No running was found in this video.' };
  // the ground: a straight line through the lowest places where a toe stands still (hh = height of the hips above it)
  let gl = null; const pts = []; if (!FL) [31, 32].forEach(i => { const v = vel(M(X[i])); v.forEach((q, t) => { if (ok(q) && Math.abs(q) < run * CUT) pts.push([X[i][t], Y[i][t]]); }); });
  const hy = med(Y[23]); let hh = FL ? med(FL.hA) : null;
  if (pts.length > 3) { const ys = pts.map(p => p[1]).sort((p, q) => p - q), top = ys[Math.floor(ys.length * .8)]; hh = top - hy; let use = pts.filter(p => Math.abs(p[1] - top) < hh * .1); const xs = pts.map(p => p[0]), wide = Math.max(...xs) - Math.min(...xs);
    for (let j = 0; j < 4 && use.length > 2; j++) { const mx = mean(use.map(p => p[0])), my = mean(use.map(p => p[1])), sxx = use.reduce((e, p) => e + (p[0] - mx) ** 2, 0), sl = sxx > (wide * .2) ** 2 * use.length ? use.reduce((e, p) => e + (p[0] - mx) * (p[1] - my), 0) / sxx : 0; gl = [my - sl * mx, sl]; use = pts.filter(p => { const d = p[1] - gl[0] - gl[1] * p[0]; return d > -hh * .05 && d < hh * .1; }); } }
  const ground = x => gl && ok(x) ? gl[0] + gl[1] * x : null;
  // contacts of one foot
  const find = o => {
    const m = M(X[31 + o]), v = vel(m), y0 = Y[31 + o], sp = v.map((q, t) => ok(q) ? q / Math.max(run * .5, ok(vb[t]) ? vb[t] : run) : null), out = []; let s = null;
    const r0 = CS ? v.map((q, t) => ok(q) ? Math.abs(q) / Math.max(run * .5, ok(vb[t]) ? Math.abs(vb[t]) : run) : null) : sp, r = r0.map((q, t) => ok(q) && ok(ground(X[31 + o][t])) ? Math.max(q, (ground(X[31 + o][t]) - y0[t]) / (hh * UP) * CUT) : q);
    for (let t = 1; t < N; t++) { const p = r[t - 1], q = r[t];
      if (!ok(p) || !ok(q)) { if (s) { s.cut = 1; s.off = t - 1; out.push(s); s = null; } if (ok(q) && q < CUT) s = { o, on: t, cutA: 1 }; continue; }
      if (p >= CUT && q < CUT) s = { o, on: t - 1 + (p - CUT) / (p - q) }; else if (p < CUT && q >= CUT && s) { s.off = t - 1 + (CUT - p) / (q - p); out.push(s); s = null; } }
    if (s) { s.cut = 1; s.off = N - 1; out.push(s); }
    // one landing broken in two by a shaky frame is one landing: a foot cannot leave and come back within 0.07 s
    for (let i = 1; i < out.length; i++) if (out[i].on - out[i - 1].off < .07 * fs && !out[i - 1].cut) { out[i - 1].off = out[i].off; if (out[i].cut) out[i - 1].cut = 1; out.splice(i--, 1); }
    return out.filter(c => { const a = Math.ceil(c.on), b = Math.floor(c.off), ms = (c.off - c.on) / fs; if (b - a < 1 || ms > (CS ? .7 : .45) || (ms < .05 && !c.cut && !c.cutA)) return false;
      const y = mean(Y[31 + o].slice(a, b + 1)), z = mean(Y[32 - o].slice(a, b + 1)); if (!ok(y) || (ok(z) && z > y + .004)) return false; c.x = mean(m.slice(a, b + 1)); c.xs = mean(X[31 + o].slice(a, b + 1)); c.y = y; return ok(c.x); });
  };
  let C = FL ? floorSteps(FL, X, Y, N, fs, lp) : [...find(0), ...find(1)].sort((p, q) => p.on - q.on); const cum = cumOf(vb);
  // the tracker sometimes sees one landing with both feet: keep the longer one
  C = C.filter((c, i) => !C.some((d, k) => k !== i && Math.min(c.off, d.off) - Math.max(c.on, d.on) > .4 * Math.min(c.off - c.on, d.off - d.on) && (d.off - d.on > c.off - c.on || (d.off - d.on === c.off - c.on && k < i))));
  // left and right can be swapped from the side: feet alternate, so take the order that fits most landings (only when no step is missing)
  const gaps = C.slice(1).map((c, i) => c.on - C[i].on), g0 = med(gaps), full = C.length > 1 && gaps.every(g => g < g0 * 1.6);
  const fit = p => C.filter((c, i) => c.o === (i + p) % 2).length, par = fit(0) >= fit(1) ? 0 : 1; C.forEach((c, i) => { c.side = full ? (i + par) % 2 : c.o; });
  const sideSure = full && Math.max(fit(0), fit(1)) >= C.length * .7;
  const idir = t => CS ? ws * (at(vb, t) < 0 ? -1 : 1) : dir, at = (a, t) => a[Math.max(0, Math.min(N - 1, Math.round(t)))], shin = (o, t) => { const kx = at(X[25 + o], t), ky = at(Y[25 + o], t), ax = at(X[27 + o], t), ay = at(Y[27 + o], t); return [kx, ky, ax, ay].every(ok) ? Math.atan2((kx - ax) * idir(t), ay - ky) * 180 / Math.PI : null; };
  const lean = t => { const sx = at(X[11], t) + at(X[12], t), sy = at(Y[11], t) + at(Y[12], t), hx = at(X[23], t) + at(X[24], t), hy = at(Y[23], t) + at(Y[24], t); const v = Math.atan2((sx - hx) * idir(t), hy - sy) * 180 / Math.PI; return isFinite(v) ? v : null; };
  const hip = M(avg(X, [23, 24])), slow = fs < 50;
  const steps = C.map((c, i) => { const n = C[i + 1], next = n && n.on - c.on < (g0 || 1e9) * 1.6 ? n : null, stepT = next && !c.cutA ? (next.on - c.on) / fs : null, va = at(vb, c.on), vn = n ? at(vb, n.on) : null, l0 = next && mt ? (FL ? at(cum, next.on) - at(cum, c.on) : CS ? Math.abs(next.x - c.x) : next.x - c.x) : null,
      // near a turn, or when a landing in between was missed, two landings are not one running step
      len = CS && l0 != null && (va * vn <= 0 || Math.min(Math.abs(va), Math.abs(vn)) < 1.2 || l0 < .3 || c.side === n.side) || l0 > 3 || (FL && n && c.side === n.side) ? null : l0, fly = next && !c.cut && !slow ? (next.on - c.off) / fs * 1000 : null;
    return { side: c.side ? 'R' : 'L', on: c.on, off: c.off, cutA: !!c.cutA, fr: Math.max(0, Math.min(N - 1, Math.round(c.on))), fo: Math.max(0, Math.min(N - 1, Math.round(c.off))), x: mt && ok(c.x) ? c.x : null, xs: c.xs / asp, y: c.y, gct: c.cut || c.cutA || slow ? null : (c.off - c.on) / fs * 1000, air: CS && fly != null && (fly < 0 || len == null) ? null : fly, stepT, len, v: len != null && stepT ? len / stepT : null,
      land: c.cutA || FL ? null : shin(c.o, c.on), push: c.cut || FL ? null : shin(c.o, c.off), trunk: FL ? null : lean(c.on), ahead: mt && !FL && !c.cutA && ok(at(hip, c.on)) ? (c.x - at(hip, c.on)) * 100 * (CS && at(vb, c.on) < 0 ? -1 : 1) : null }; });
  const hipG = ok(hh) && hh > 0 ? hh : null, R = { fs, dir, D, est, mt, course: CS, ws, toM, tx, steps, sideSure, vb, hh: hipG, atM, cx: lp(avg(X, [11, 12, 23, 24, 23, 24]), 6, fs), cy: lp(avg(Y, [11, 12, 23, 24, 23, 24]), 6, fs), px: lp(tx, Math.min(1.2, fs * .2), fs), py: lp(avg(Y, [11, 12, 23, 24]), Math.min(.8, fs * .2), fs), frame: 1000 / fs, cum, floor: FL ? FL.mode : '', way: FL ? FL.way : null, hA: FL ? FL.hA : null, sizeK: !!(FL && FL.est && FL.mode === 'line'), slow, rate: null, len: null, gct: mean(steps.map(s => s.gct)), air: mean(steps.map(s => s.air)) };
  const T = steps.map(s => s.stepT).filter(ok); if (T.length) R.rate = 1 / mean(T); if (mt) { R.len = mean(steps.map(s => s.len)); R.peak = top; } ['L', 'R'].forEach(s => { R['gct' + s] = mean(steps.filter(q => q.side === s).map(q => q.gct)); });
  R.land = mean(steps.map(s => s.land)); R.push = mean(steps.map(s => s.push)); R.trunk = mean(steps.map(s => s.trunk));
  // tests with turns: the clock, the turns and the legs
  if (D && box) course2();
  else if (D && CS) {
    const b6 = lp(body, Math.min(6, fs * .2), fs), C2 = D / 2, L = []; R.dist = CS === 'pro' ? 20 : D * 2; R.body = body; R.gates = []; R.t0 = R.t1 = null;
    const pass = (d, from, sg) => { for (let t = Math.max(1, Math.ceil(from)); t < N; t++) if (ok(b6[t - 1]) && ok(b6[t]) && (b6[t - 1] - d) * sg < 0 && (b6[t] - d) * sg >= 0) return t - 1 + (d - b6[t - 1]) / (b6[t] - b6[t - 1]); return null; };
    // a turn: the furthest point before the body has come back by 0.5 m
    const turn = (from, sg) => { let m = null; for (let t = Math.ceil(from); t < N; t++) { if (!ok(b6[t])) continue; if (m == null || (b6[t] - b6[m]) * sg > 0) m = t; else if ((b6[m] - b6[t]) * sg > .5) return m; } return null; };
    // how close a foot came to the line at the turn, in metres (minus = over the line)
    const reach = (t, line, sg) => { let q = null; for (let i = Math.max(0, Math.round(t - .35 * fs)); i <= Math.min(N - 1, Math.round(t + .35 * fs)); i++) for (const k of [31, 32]) if (!FL && ok(X[k][i])) { const p = toM(X[k][i]); if (ok(p)) { const g = (line - p) * sg; if (q == null || g < q) q = g; } } return q; };
    if (CS === 'pro') {
      const st = begin(b6), sg = st ? Math.sign(vb[st.go]) : 0; if (!st) R.noStart = true; else { R.t0 = st.t0; const a = turn(st.go, sg), b = a != null ? turn(a, -sg) : null, e = b != null ? pass(C2, b, sg) : null, l1 = sg > 0 ? D : 0, l2 = sg > 0 ? 0 : D; L.push([a, l1, 'Turn 1', 5, a != null ? reach(a, l1, sg) : null], [b, l2, 'Turn 2', 10, b != null ? reach(b, l2, -sg) : null], [e, C2, 'Finish', 5, null]); }
    } else { const a = pass(0, 0, 1), b = a != null ? turn(a, 1) : null, e = b != null ? pass(0, b, -1) : null; R.t0 = a; L.push([b, D, 'Turn', D, b != null ? reach(b, D, 1) : null], [e, 0, 'Finish', D, null]); }
    let p = R.t0; R.legs = L.map(([t, m, n, d, g]) => { const q = { n, m, f: t, d, t: ok(t) && ok(R.t0) ? (t - R.t0) / fs : null, leg: ok(t) && ok(p) ? (t - p) / fs : null, reach: g }; p = t; return q; }); R.gates = R.legs.map(q => ({ m: q.m, f: q.f, t: q.t, lab: ok(q.t) ? q.t.toFixed(2) + ' s' : '' }));
    R.t1 = L.length ? L[L.length - 1][0] : null; if (ok(R.t0) && ok(R.t1)) { R.time = (R.t1 - R.t0) / fs; R.v = R.dist / R.time; }
  }
  // T-Test and L-Drill: the clock runs from the first movement until the athlete is back over the start line. Parts: the moment closest to each cone
  function course2() {
    const G = BOX[CS], { px, py } = FL, d2 = (t, p) => ok(px[t]) && ok(py[t]) ? Math.hypot(px[t] - p[0], py[t] - p[1]) : null, near = (p, from) => { let m = null; for (let t = Math.ceil(from); t < N; t++) { const d = d2(t, p); if (!ok(d)) continue; if (m == null ? d < 1.8 : d < d2(m, p)) m = t; else if (m != null && d > d2(m, p) + .8) break; } return m; };
    R.gates = []; R.legs = []; R.t0 = R.t1 = null; R.body = body; let go = -1, base = null;
    for (let t = 0, a = -1; t < N; t++) { const still = ok(FL.sp[t]) && FL.sp[t] < .7 && d2(t, G.start) < 2.2; if (still) { if (a < 0) a = t; continue; } if (a >= 0 && t - a >= .3 * fs) { let g = t; while (g < N && g < t + 1.5 * fs && !(FL.sp[g] > 2)) g++; if (g < N && g < t + 1.5 * fs) { go = g; base = [med(px.slice(a, t)), med(py.slice(a, t))]; } } a = -1; }
    if (go < 0) { R.noStart = true; return; } const dd = t => d2(t, base); let t = go; while (t > 0 && !(dd(t) < .3)) t--; let u = t; while (u < N - 1 && !(dd(u) >= 1.2)) u++; const p1 = (g, q) => q - 1 + (g - dd(q - 1)) / (dd(q) - dd(q - 1)), a4 = p1(.3, t + 1), a16 = p1(1.2, u); R.t0 = Math.max(0, a4 - Math.min(a16 - a4, .8 * fs)); // even acceleration: 4 × the distance takes 2 × the time
    let L; if (CS === 't') { const c1 = near(G.via.mid, R.t0), tl = c1 != null ? near(G.via.l, c1) : null, tr = c1 != null ? near(G.via.r, c1) : null, left = tl != null && (tr == null || tl < tr), A = left ? G.via.l : G.via.r, B = left ? G.via.r : G.via.l, t2 = left ? tl : tr, t3 = t2 != null ? near(B, t2) : null, t4 = t3 != null ? near(G.via.mid, t3) : null; L = [[c1, G.via.mid, 'Middle cone', 9.14], [t2, A, left ? 'Left cone' : 'Right cone', 4.57], [t3, B, left ? 'Right cone' : 'Left cone', 9.14], [t4, G.via.mid, 'Middle cone again', 4.57]]; }
    else { const seq = [[G.b, 'Cone 2', 4.57], [G.a, 'Cone 1', 4.57], [G.b, 'Cone 2 again', 4.57], [G.c, 'Cone 3', 4.57], [G.b, 'Cone 2, last time', 4.57]]; let from = R.t0; L = seq.map(([p, n, d]) => { const q = from != null ? near(p, from) : null; from = q; return [q, p, n, d]; }); }
    const last = L[L.length - 1][0]; let e = null; if (last != null) for (let q = Math.ceil(last) + 1; q < N; q++) if (ok(py[q]) && ok(py[q - 1]) && py[q] <= 0 && py[q - 1] > 0) { e = q - 1 + py[q - 1] / (py[q - 1] - py[q]); break; }
    L.push([e, G.start, 'Finish', CS === 't' ? 9.14 : 4.57]); let p = R.t0; R.legs = L.map(([f, xy, n, d]) => { const q = { n, xy, m: 0, f, d, t: ok(f) ? (f - R.t0) / fs : null, leg: ok(f) && ok(p) ? (f - p) / fs : null, reach: null }; p = f; return q; });
    R.gates = R.legs.map(q => ({ xy: q.xy, f: q.f, t: q.t, lab: ok(q.t) ? q.t.toFixed(2) + ' s' : '' })); R.t1 = e; if (ok(e)) { R.time = (e - R.t0) / fs; R.dist = cum[Math.floor(e)] - cum[Math.floor(R.t0)]; R.v = R.dist / R.time; }
    R.at = FL.at;
  }
  // the last moment the body is still at its starting place, before it runs
  function begin(b6) {
    // the athlete may walk to the cone first: take the last time they stood still at the start and then ran
    const home = CS ? D / 2 : 0, near = CS ? 1.2 : 2.5; let go = -1, base = null;
    for (let t = 0, a = -1; t < N; t++) { const still = ok(vb[t]) && ok(b6[t]) && Math.abs(vb[t]) < .6 && Math.abs(b6[t] - home) < near; if (still) { if (a < 0) a = t; continue; } if (a >= 0 && t - a >= .4 * fs) { let g = t; while (g < N && g < t + 1.5 * fs && !(ok(vb[g]) && sv(vb[g]) > 2)) g++; if (g < N && g < t + 1.5 * fs) { go = g; base = med(b6.slice(a, Math.max(a + 2, t - Math.round(.2 * fs)))); } } a = -1; }
    if (go < 0) { go = vb.findIndex(v => ok(v) && sv(v) > 2); const w = go - Math.round(.8 * fs); base = go > 0 && w >= Math.round(.15 * fs) ? med(b6.slice(0, w + 1)) : null; } if (!ok(base)) return null; const sg = CS ? Math.sign(vb[go]) : 1, dd = t => (b6[t] - base) * sg, g1 = FL ? .4 : .04, g4 = g1 * 4;
    for (let t = go; t > 0; t--) if (ok(b6[t]) && dd(t) < g1) { // 4 cm is seen a moment after the start: with even acceleration 16 cm takes twice as long, which gives the true start
      let u = t; while (u < N - 1 && !(dd(u) >= g4)) u++; const p = (g, q) => q - 1 + (g - dd(q - 1)) / (dd(q) - dd(q - 1)), t4 = p(g1, t + 1), t16 = p(g4, u); return { go, t0: Math.max(0, t4 - Math.min(t16 - t4, (FL ? .9 : .25) * fs)) }; }
    return null;
  }
  if (D && !CS) {
    const cross = d => { for (let t = 1; t < N; t++) if (ok(body[t - 1]) && ok(body[t]) && body[t - 1] < d && body[t] >= d) return t - 1 + (d - body[t - 1]) / (body[t] - body[t - 1]); return null; };
    R.t0 = cross(0);
    if (opt.stand) { R.stand = true; const st = begin(lp(body, Math.min(6, fs * .2), fs)); R.t0 = st ? st.t0 : null; if (!st) R.noStart = true; }
    R.t1 = cross(D); const h = cross(D / 2); R.body = body; R.pos = FL ? null : { X, Y, toM };
    R.gates = []; const ev = opt.every > 0 ? opt.every : D; for (let m = ev; m < D - .01; m += ev) R.gates.push(m); R.gates.push(D); R.gates = R.gates.map(m => { const c = cross(m); return { m, f: c, t: ok(c) && ok(R.t0) && c > R.t0 ? (c - R.t0) / fs : null }; });
    if (ok(R.t0) && ok(R.t1)) { R.time = (R.t1 - R.t0) / fs; R.v = D / R.time; const pv = vb.slice(Math.ceil(R.t0), Math.floor(R.t1) + 1).filter(ok); R.peak = pv.length ? Math.max(...pv) : null; if (ok(h) && !opt.stand) { R.v1 = D / 2 / ((h - R.t0) / fs); R.v2 = D / 2 / ((R.t1 - h) / fs); } }
  }
  return R;
}
SP.compute = compute;

/* ---------- state of the open result ---------- */
const S = R => R.sprint || (R.sprint = { cal: null, tap: '', r: null });
const HT = R => (+R.h || LB.h || 170) / 100;
function calc(R) { const s = S(R), c = s.cal, CT = R.test && R.test.course || '', full = c && keysOf(CT).every(k => c[k]), P = R.pan; s.r = compute(R.d.frames.map((f, i) => f.n ? P ? f.n.map(q => [q[0] - P[i], q[1], q[2]]) : f.n : null), R.fs, R.d.aspect || 1, full ? c : null, window.BioEngine.lp, { stand: !!(R.test && R.test.stand), every: O.every, H: HT(R), course: CT }); if (s.flip && s.r.steps) flip(s.r); return s.r; }
function flip(r) { r.steps.forEach(q => { q.side = q.side === 'L' ? 'R' : 'L'; }); [r.gctL, r.gctR] = [r.gctR, r.gctL]; r.sideSure = true; }
const f = (v, n = 0, u = '') => ok(v) ? v.toFixed(n) + u : '–', deg = v => ok(v) ? Math.abs(Math.round(v)) + '°' + (Math.round(v) > 0 ? ' forward' : Math.round(v) < 0 ? ' back' : '') : '–';
const kpi = (v, l, n) => `<div><b>${v}</b><span>${l}${n ? `<br><small>${n}</small>` : ''}</span></div>`;

const isBox = c => c === 't' || c === 'l', keysOf = c => isBox(c) ? ['a', 'b', 'c', 'd'] : ['a', 'b'];
// the four cones for the camera, seen from above
const plan = c => { const N = { t: [[20, 92, '1'], [100, 92, '2'], [100, 16, '3'], [20, 16, '4']], l: [[24, 92, '1'], [24, 16, '2'], [100, 16, '3'], [100, 92, '4']] }[c], path = c === 't' ? 'M60 92V16H26M20 16H94M60 22V88' : 'M24 86V22H94'; return `<svg viewBox="0 0 120 112" width="150" height="140" role="img" aria-label="Where the four cones stand, seen from above" style="flex:0 0 auto"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4 4" opacity=".6"/>${c === 't' ? '<circle cx="60" cy="92" r="4" fill="currentColor"/><circle cx="60" cy="16" r="4" fill="currentColor"/><text x="60" y="108" text-anchor="middle" font-size="9" fill="currentColor">start</text>' : '<text x="24" y="108" text-anchor="middle" font-size="9" fill="currentColor">start</text>'}${N.map(([x, y, n]) => `<circle cx="${x}" cy="${y}" r="9" fill="#c8102e"/><text x="${x}" y="${y + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${n}</text>`).join('')}</svg>`; };
const coneN = c => c === 't' ? { a: 'start line, left (1)', b: 'start line, right (2)', c: 'far right (3)', d: 'far left (4)' } : c === 'l' ? { a: 'start (1)', b: 'second (2)', c: 'third (3)', d: 'extra corner (4)' } : c === 'pro' ? { a: 'first outer', b: 'second outer', c: 'middle' } : c === '505' ? { a: 'timing line', b: 'turning line', c: 'middle' } : { a: 'first', b: 'second', c: 'middle' };
const nextK = (c, k) => { const K = keysOf(c); return K[K.indexOf(k) + 1] || 'ok'; };
// metres run between start and finish (or in the whole video)
const covered = (r, i) => { if (!r.cum || !r.cum.length) return null; const n = r.cum.length - 1, a = ok(r.t0) ? Math.floor(r.t0) : 0, b = Math.max(a, Math.min(n, i == null ? ok(r.t1) ? Math.round(r.t1) : n : i)); return ok(r.cum[b]) ? r.cum[b] - (r.cum[a] || 0) : null; };
// cadence at frame i: the last three steps, in steps a minute
const cadAt = (r, i) => { const q = (r.steps || []).filter(x => x.on <= i && ok(x.stepT) && x.on + x.stepT * r.fs <= i + 1 && i - x.on < 2 * r.fs).slice(-4), v = q.length > 1 ? 60 / med(q.map(x => x.stepT)) : null; return v > 90 && v < 330 ? v : null; }; // outside this range a landing was missed or seen twice
function card(R) {
  if (R.demo) return '';
  const s = S(R), c = s.cal || {}, r = s.r || calc(R), marking = !!s.tap, CT = R.test && R.test.course, cone = coneN(CT), lastK = isBox(CT) ? 'd' : 'b';
  const mark = marking ? `<div class="lb-note sp-mark" role="status"><b>Tap the ${cone[s.tap]} cone</b> in the video, where it touches the ground. Tap again to move it.<div class="lb-act"><button class="btn sm" data-sp="nl" aria-label="Move left">◀</button><button class="btn sm" data-sp="nr" aria-label="Move right">▶</button>${s.tap !== lastK && s.tap !== 'c' || isBox(CT) && s.tap !== 'd' ? `<button class="btn sm pri" data-sp="${nextK(CT, s.tap)}" ${c[s.tap] ? '' : 'disabled'}>Next: ${cone[nextK(CT, s.tap)]} cone</button>` : `<button class="btn sm pri" data-sp="ok" ${c[s.tap] ? '' : 'disabled'}>Done</button>`}<button class="btn sm" data-sp="clear">Remove cones</button></div></div>` : '';
  const T = R.test, set = `<div class="lb-form" style="max-width:640px">${CT ? `<p style="margin:0">${CT === 't' ? 'The four cones make a box of 9.14 × 9.14 m (10 yards).' : CT === 'l' ? 'The four cones make a box of 4.57 × 4.57 m (5 yards).' : CT === 'pro' ? 'The two outer cones are 10 m apart.' : 'Timing line to turning line: 5 m.'}</p>` : `<label>Distance from first to last cone (m)<input id="spD" type="number" min="1" max="60" step="0.01" value="${E(SP.D)}"></label><label>Split times<select id="spEv">${[[0, 'No splits'], [5, 'Every 5 m'], [10, 'Every 10 m']].map(([v, l]) => `<option value="${v}"${v === O.every ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`}<div class="lb-act" style="margin:0"><button class="btn ${c.b ? '' : 'pri'}" data-sp="a">${c.b ? 'Move the cones' : 'Mark the cones'}</button>${c.b && !marking && !isBox(CT) ? `<button class="btn" data-sp="c">${c.c ? 'Move middle cone' : 'Add middle cone'}</button>` : ''}${!c.a && !marking && SP.last && (SP.last.course || '') === (CT || '') && Math.abs(SP.last.asp - (R.d.aspect || 1)) < .01 ? '<button class="btn" data-sp="same">Phone not moved: use the last cones</button>' : ''}</div></div>`;
  if (r.err) return `<div class="card"><h3>Sprint analysis</h3>${set}${mark}<p class="lb-note" style="margin-top:10px">${E(r.err)}</p></div>`;
  const D = r.D, half = D ? f(D / 2, D % 2 ? 1 : 0) : '', tE = Math.round(r.frame), why = [];
  if (R.pan) why.push('The camera moved while filming. The movement is taken out with the help of the background, but the numbers are less exact. Best: phone on a tripod.'); if (r.floor === 'line') why.push(`Filmed along the running line: time is about 0.1 to 0.3 s less exact and speed about 10 % less exact than from the side.${r.sizeK ? ' Add the middle cone for a better result.' : ''}`); if (r.floor === 'free') why.push('Filmed from the front or from behind without cones: distance and speed come from the size of the athlete and are a rough estimate (about 10 to 15 %).'); if (r.floor === 'box') why.push('Times at the cones are the moments the body is closest to each cone.');
  if (r.slow) why.push(`Contact and air time need 60 fps or more; this video has ${Math.round(R.fs)} fps. Speed, times and step length still work.`); else if (r.frame > 5) why.push(`One frame is ${tE} ms, so a single contact time can be about ${tE} ms off; the average over all steps is closer. A higher frame rate gives finer numbers.`);
  if (!r.steps.length) why.push('No landings were found. Both feet must be in the picture.'); if (r.noStart) why.push('The start was not found. Start filming at least 1 second before the athlete moves, and let the athlete stand still first.'); else if (D && !ok(r.time)) why.push(CT ? 'The whole test was not seen in the video: start, every turn and the finish must be in the picture.' : 'The athlete must run past both cones in the video to get a time.'); if (r.est) why.push(`Speed and step length are estimated from the athlete’s height (${Math.round(HT(R) * 100)} cm). Mark the cones for measured values and for times.`); (r.legs || []).forEach(q => { if (ok(q.reach) && q.reach > .2) why.push(`${q.n}: the foot stayed about ${Math.round(q.reach * 100)} cm before the line. Check it in the video.`); }); if (r.steps.length && !r.sideSure) why.push('Left and right cannot be told apart for certain from the side. Check the first picture; if it is the other foot, press “Swap left and right”.');
  const kp = [ok(r.time) ? kpi(f(r.time, 2) + ' s', CT ? E(T.drill) : `${T ? E(T.drill) : 'Flying'} ${D} m`, r.stand || CT === 'pro' ? 'from the first movement' : '') + kpi(f(r.v, 2), 'm/s average speed') : '', r.mt ? kpi((r.est ? '≈ ' : '') + f(r.peak, r.est ? 1 : 2), 'm/s top speed', T && T.pb ? `best before ${f(T.pb, 2)}` : '') : '', ok(r.v1) && ok(r.v2) ? kpi(f(Math.max(r.v1, r.v2), 2), `m/s fastest ${half} m`, r.v2 > r.v1 * 1.01 ? 'second half, still rising' : r.v1 > r.v2 * 1.01 ? 'first half, then slower' : 'speed steady') : '', (r.mt && ok(covered(r)) ? kpi((r.est ? '≈ ' : '') + f(covered(r), 1) + ' m', 'distance covered') : '') + kpi(f(r.rate ? r.rate * 60 : null), 'cadence, steps a minute', f(r.rate, 2) + ' a second'), r.mt ? kpi((r.est ? '≈ ' : '') + f(r.len, r.est ? 1 : 2) + ' m', 'step length') : '', r.slow ? '' : kpi(f(r.gct) + ' ms', 'ground contact', ok(r.gctL) && ok(r.gctR) && r.sideSure ? `L ${f(r.gctL)} · R ${f(r.gctR)}` : '') + kpi(f(r.air) + ' ms', 'air time')].join('');
  const col = q => q.side === 'L' ? L_ : R_;
  const gal = r.steps.length ? `<h3 style="margin-top:14px">Every landing <span class="muted">tap a picture to open that frame</span></h3><div class="sp-gal">${r.steps.map((q, i) => `<button data-sp="go" data-i="${E(q.fr)}"><canvas data-th="${i}" width="150" height="200"></canvas><b style="color:${col(q)}">${i + 1} ${q.side}</b><span>shin ${deg(q.land)}</span></button>`).join('')}</div>` : '';
  const tab = r.steps.length ? `<div class="sp-tab"><table><tr><th>Step</th><th>Contact</th><th>Air</th>${r.mt ? '<th>Length</th><th>Speed</th><th>Foot ahead of hips</th>' : ''}<th>Shin at landing</th><th>Shin at push-off</th><th>Trunk</th></tr>${r.steps.map((q, i) => `<tr><td><b style="color:${col(q)}">${i + 1} ${q.side}</b></td><td>${f(q.gct, 0, ' ms')}</td><td>${f(q.air, 0, ' ms')}</td>${r.mt ? `<td>${f(q.len, 2, ' m')}</td><td>${f(q.v, 1, ' m/s')}</td><td>${f(q.ahead, 0, ' cm')}</td>` : ''}<td>${deg(q.land)}</td><td>${deg(q.push)}</td><td>${deg(q.trunk)}</td></tr>`).join('')}</table></div>` : '';
  const sv = T ? (ok(r.time) && !marking ? `<div class="lb-act"><button class="btn pri" data-sp="trial" ${s.sent ? 'disabled' : ''}>${s.sent ? 'Trial saved' : `Save ${f(r.time, 2)} s as a trial`}</button><button class="btn" data-a="new">Next trial</button></div>` : '') : ok(r.time) && !marking ? `<div class="lb-act"><button class="btn" data-sp="speed" ${s.sent ? 'disabled' : ''}>${s.sent ? 'Added to Live Speed Track' : 'Add time to Live Speed Track'}</button></div>` : '';
  return CSS + `<div class="card"><h3>Sprint analysis <span class="muted">phone on a tripod, not moving</span></h3>${set}${mark}${D ? '' : isBox(CT) ? `<div class="row" style="gap:12px;align-items:center;margin-top:10px">${plan(CT)}<p class="muted" style="margin:0;font-size:14px;flex:1;min-width:200px">Mark the four cones in this order to get the time, the parts and the distance.</p></div>` : '<p class="muted" style="margin:10px 0 0;font-size:14px">Mark two cones to get the time, the splits and measured speed and step length. Put the cones on the line the athlete runs on. Filmed from the front or from behind: also mark the middle cone.</p>'}<div class="lb-kpi sp-k" style="margin-top:12px">${kp}</div>${r.legs ? `<div class="sp-tab"><table><tr><th>Part</th><th>Distance</th><th>Time for this part</th><th>Total</th><th></th></tr>${r.legs.map((q, i) => `<tr><td><b>${i + 1}. To ${q.n[0].toLowerCase() + q.n.slice(1)}</b></td><td>${q.d} m</td><td><b>${f(q.leg, 2, ' s')}</b></td><td>${f(q.t, 2, ' s')}</td><td>${ok(q.f) ? `<button class="btn sm" data-sp="go" data-i="${Math.round(q.f)}">Show</button>` : ''}</td></tr>`).join('')}</table></div>` : ''}${r.mt && r.vb ? `<h3 style="margin-top:14px">Speed over time</h3>${U.chart([{ v: r.vb.map(v => ok(v) ? r.course ? Math.abs(v) : Math.max(0, v) : null), c: '#c8102e', n: r.est ? 'Speed (estimate)' : 'Speed' }], R.fs, 'm/s', 'sp')}` : ''}${D && !CT && (r.gates || []).length > 1 ? `<div class="sp-tab"><table><tr><th>Split</th><th>Time</th><th>This part</th><th>Speed</th></tr>${r.gates.map((q, i) => { const p = i ? r.gates[i - 1] : { m: 0, t: 0 }, d = ok(q.t) && ok(p.t) ? q.t - p.t : null; return `<tr><td><b>${+q.m.toFixed(2)} m</b></td><td><b>${f(q.t, 2, ' s')}</b></td><td>${f(d, 2, ' s')}</td><td>${f(d ? (q.m - p.m) / d : null, 2, ' m/s')}</td></tr>`; }).join('')}</table></div>` : ''}${why.length ? `<p class="lb-note">${why.map(E).join(' ')}</p>` : ''}${gal}${tab}${r.steps.length && !marking ? '<div class="lb-act"><button class="btn sm" data-sp="flip">Swap left and right</button></div>' : ''}${sv}</div>${compareCard(R, r)}`;
}
const CSS = `<style>.lb{grid-template-columns:minmax(0,1fr)}.sp-mark{margin-bottom:10px}.sp-k b{font-size:20px;white-space:nowrap}.sp-gal{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px}.sp-gal button{flex:0 0 auto;width:112px;border:1px solid var(--line);background:var(--card2);color:inherit;border-radius:12px;padding:6px;cursor:pointer;display:grid;gap:2px;text-align:center;font:inherit;font-size:13px}.sp-gal canvas{width:100%;border-radius:8px;background:#0b0f16;display:block}.sp-tab{overflow-x:auto;margin-top:10px}.sp-tab table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}.sp-tab th,.sp-tab td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}.sp-tab th{font-size:12.5px;color:var(--muted);font-weight:600}#spRace{width:100%;height:220px;border-radius:12px;background:#0b0f16;display:block;margin-top:10px}</style>`;

/* ---------- two runs side by side ---------- */
const ROW = [['time', 'Time', 2, ' s', -1], ['v', 'Average speed', 2, ' m/s', 1], ['rate', 'Steps a second', 2, '', 0], ['len', 'Step length', 2, ' m', 0], ['gct', 'Ground contact', 0, ' ms', 0], ['air', 'Air time', 0, ' ms', 0], ['land', 'Shin at landing', 0, '°', 0], ['trunk', 'Trunk lean', 0, '°', 0]];
const pack = r => { const o = { D: r.D }; if (r.course) o.c = r.course; if (r.est) o.est = 1; if (r.legs) o.legs = r.legs.map(q => ok(q.leg) ? +q.leg.toFixed(2) : null); ROW.forEach(([k, , n]) => { o[k] = ok(r[k]) ? +r[k].toFixed(k === 'time' ? 3 : n) : null; }); o.gL = ok(r.gctL) ? Math.round(r.gctL) : null; o.gR = ok(r.gctR) ? Math.round(r.gctR) : null; o.n = r.steps.length; return o; };
function saved(R) { return ((db.coach || {}).bio || []).filter(x => x.run && x.id !== R.savedId && (!R.aid || x.aid === R.aid)).slice(-30).reverse(); }
function others(R) { const L = SP.runs.filter(x => x.R !== R).map(x => ({ id: 'm' + x.no, n: `Run ${x.no}, this visit`, run: x.run, mem: x })); saved(R).forEach(x => { const a = (db.athletes || []).find(q => q.id === x.aid); L.push({ id: x.id, n: `${x.d}${a ? ' · ' + a.name : ''}${x.run.time ? ` · ${x.run.D} m in ${(+x.run.time).toFixed(2)} s` : ''}`, run: x.run }); }); return L; }
function compareCard(R, r) {
  const L = others(R); if (!L.length) return ''; const o = L.find(x => x.id === SP.cmp) || L[0]; SP.cmp = o.id; const a = pack(r), b = o.run, sameD = a.D && a.D === b.D && (a.c || '') === (b.c || ''), race = o.mem && sameD && !a.c && ok(r.t0) && ok(o.mem.r.t0);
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
const isRun = R => !!R && (R.sk.kind === 'r' || !!R.runs), run2 = R => isRun(R) && !R.demo && !!R.src;
/* one picture of the replay: the video, whole or following the athlete, and what the coach chose to see.
   The same drawing is used on the screen and for the video that is saved. m = the place of the picture on the canvas */
const panAt = (R, i) => R.pan ? R.pan[Math.max(0, Math.min(R.pan.length - 1, i))] || 0 : 0, hOf = (r, i) => r.hA ? r.hA[Math.max(0, Math.min(r.hA.length - 1, i))] || r.hh || .15 : r.hh || .15;
function place2(R, i, W, H) {
  const a = R.d.aspect || 1, r = S(R).r || {}, fit = Math.min(W / a, H), mark = !!S(R).tap, z = mark ? 1 : O.zoom, px0 = r.now ? r.now.px : r.px && r.px[i], px = ok(px0) ? px0 + panAt(R, i) * a : null, py = r.now ? r.now.py : r.py && r.py[i], on = !mark && (O.follow || z > 1) && ok(px) && ok(py);
  if (!on) return { k: fit, ox: (W - fit * a) / 2, oy: (H - fit) / 2 };
  const k = Math.max(fit, O.follow ? H / Math.min(1, hOf(r, i) * 5) : fit) * z, cl = (o, L, w) => w <= L ? (L - w) / 2 : Math.min(0, Math.max(L - w, o)); return { k, ox: cl(W / 2 - px * k, W, k * a), oy: cl(H * .5 - py * k, H, k) };
}
function pill(g, t, x, y, fs, a, used) { g.font = `700 ${fs}px Inter,system-ui,sans-serif`; const w = g.measureText(t).width + fs * 1.1, h = fs * 1.75; if (used) { if (used.some(([p, q]) => x - w / 2 < q + 3 && x + w / 2 > p - 3)) return; used.push([x - w / 2, x + w / 2]); } g.globalAlpha = a; g.fillStyle = 'rgba(12,16,24,.78)'; g.beginPath(); if (g.roundRect) g.roundRect(x - w / 2, y - h / 2, w, h, h / 2); else g.rect(x - w / 2, y - h / 2, w, h); g.fill(); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, x, y + 1); g.textAlign = 'start'; g.textBaseline = 'alphabetic'; g.globalAlpha = 1; }
function render(g, W, H, R, i, v, exp) {
  const a = R.d.aspect || 1, s = S(R), r = s.r || {}, c = s.cal || {}, gh = O.graph && !s.tap && H > 260 && (R.strip || (r.mt && r.vb)) ? Math.round(Math.min(H * .2, exp ? 220 : 110)) : 0, H1 = H - gh, m = place2(R, i, W, H1), pn = panAt(R, i), X = x => m.ox + (x + pn) * a * m.k, Xi = x => m.ox + x * a * m.k, Y = y => m.oy + y * m.k, fs = Math.max(11, Math.min(22 * (exp ? 1.4 : 1), Math.min(W, H) * .034)), lw = Math.max(2, m.k * .004);
  g.fillStyle = '#0b0f16'; g.fillRect(0, 0, W, H); g.save(); g.beginPath(); g.rect(0, 0, W, H1); g.clip(); try { g.drawImage(v, m.ox, m.oy, m.k * a, m.k); } catch (e) {}
  g.lineCap = 'round'; g.lineJoin = 'round'; const steps = r.steps || [];
  if (s.tap) { // marking the cones
    if (c.a && c.b) { g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(c.a[0]), Y(c.a[1])); g.lineTo(X(c.b[0]), Y(c.b[1])); g.stroke(); }
    ['a', 'b', 'c', 'd'].forEach(k => { if (!c[k]) return; const x = X(c[k][0]), y = Y(c[k][1]); g.strokeStyle = g.fillStyle = s.tap === k ? '#facc15' : '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - H * .2); g.stroke(); g.beginPath(); g.moveTo(x, y - 12); g.lineTo(x - 7, y + 2); g.lineTo(x + 7, y + 2); g.fill(); }); g.restore(); return; }
  if (O.gates && (r.atM || r.at) && r.gates) { const rows = []; (r.at ? r.gates.slice().reverse() : [{ m: r.course === 'pro' ? r.D / 2 : 0, f: r.t0, t: 0, s: 1 }, ...r.gates]).forEach(q => { if (!r.at && r.course && q.m === (r.course === 'pro' ? r.D / 2 : 0) && !q.s && !(ok(q.f) && i >= q.f)) return; const p = r.at ? r.at(q.xy) : r.atM(q.m); if (!p) return; const x = X(p[0]), y = Y(p[1]), hit = ok(q.f) && i >= q.f && !(q.s && r.course), h = (r.hh || .15) * m.k * .5; g.strokeStyle = hit ? '#22c55e' : '#facc15'; g.lineWidth = lw * 1.3; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - h); g.stroke(); g.fillStyle = g.strokeStyle; g.beginPath(); g.moveTo(x, y - h); g.lineTo(x + h * .35 * r.dir, y - h * .82); g.lineTo(x, y - h * .64); g.fill(); if (!q.s && hit && ok(q.t)) pill(g, q.lab || `${+q.m.toFixed(1)} m  ${q.t.toFixed(2)} s`, x, y - Math.max(h + fs * 1.3, fs * 5.8), fs, 1, rows); }); }
  const seen = steps.filter(q => i >= q.on), col = q => q.side === 'L' ? '#38bdf8' : '#fb923c', rl = [], rc = [];
  if (O.len) for (let n = seen.length - 1; n > 0; n--) { const p = seen[n - 1], q = seen[n]; if (!ok(p.len)) continue; const x0 = X(p.xs), x1 = X(q.xs), y0 = Y(p.y), y1 = Y(q.y), up = Math.min(Math.abs(x1 - x0) * .16, fs * 2.2); g.setLineDash([fs * .5, fs * .4]); g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = Math.max(1.5, lw * .7); g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo((x0 + x1) / 2, Math.min(y0, y1) - up * 2, x1, y1); g.stroke(); g.setLineDash([]); pill(g, p.len.toFixed(2) + ' m', (x0 + x1) / 2, Math.min(y0, y1) - up - fs * 1.2, fs, 1, rl); }
  if (O.foot) for (let n = seen.length - 1; n >= 0; n--) { const q = seen[n], x = X(q.xs), y = Y(q.y), on = i <= q.off; g.strokeStyle = col(q); g.lineWidth = on ? lw * 1.6 : lw; g.beginPath(); g.ellipse(x, y + 2, fs * (on ? 1.1 : .7), fs * (on ? .38 : .25), 0, 0, 7); g.stroke(); if (ok(q.gct) && !on) pill(g, `${q.side} ${Math.round(q.gct)} ms`, x, Math.min(H1 - fs, y + fs * 2.2), fs, 1, rc); }
  const n = R.view && R.view[i]; if (O.skel && n) { for (const [p, q] of BONES.concat([[27, 29], [29, 31], [28, 30], [30, 32]])) { if (n[p][2] < .35 || n[q][2] < .35) continue; g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = lw * 1.9; g.beginPath(); g.moveTo(Xi(n[p][0]), Y(n[p][1])); g.lineTo(Xi(n[q][0]), Y(n[q][1])); g.stroke(); g.strokeStyle = '#fff'; g.lineWidth = lw; g.stroke(); } g.fillStyle = '#ef4444'; for (const p of KP) { if (!p || n[p][2] < .35) continue; g.beginPath(); g.arc(Xi(n[p][0]), Y(n[p][1]), lw * 1.2, 0, 7); g.fill(); } }
  const V = r.now ? r.now.v : r.vb && r.vb[i], cx = r.now ? r.now.x : r.cx && r.cx[i], cy = r.now ? r.now.y : r.cy && r.cy[i], wv = r.way && r.way[Math.min(r.way.length - 1, i)], way = wv ? Math.sign(wv[0]) || 1 : r.course ? r.ws * Math.max(-1, Math.min(1, (V || 0) / 1.5)) : r.dir; // which way the athlete moves in the picture
  const more = []; if (r.mt && O.dist) { const q = covered(r, i); if (ok(q)) more.push((r.est ? '≈ ' : '') + q.toFixed(1) + ' m'); } if (O.cad) { const q = cadAt(r, i); if (ok(q)) more.push(Math.round(q) + ' steps/min'); }
  if (ok(cx) && ((O.speed && r.mt && ok(V)) || more.length)) { const spd = O.speed && r.mt && ok(V), x = m.ox + (cx + pn * a) * m.k, y = m.oy + cy * m.k, R0 = Math.max(6, hOf(r, i) * m.k * .14), t = spd ? (r.course || r.floor ? Math.abs(V) : Math.max(0, V)).toFixed(1) : '', lab = R.test ? R.test.drill : r.est ? 'Estimate' : 'Sprint', big = fs * 1.7, sm = `600 ${fs * .8}px Inter,system-ui,sans-serif`, tx2 = more.join('  ·  '); g.font = `700 ${fs * .9}px Inter,system-ui,sans-serif`; const w2 = tx2 ? g.measureText(tx2).width : 0; g.font = sm; const w = Math.max(big * 3.6, g.measureText(lab).width + fs * 1.4, w2 + fs * 1.4), h = (spd ? big : fs * .3) + fs * 1.7 + (tx2 ? fs * 1.35 : 0); let bx = x - (way || 1) * (w * .5 + R0 * 5) - w / 2, by = y - h - R0 * 5; bx = Math.max(6, Math.min(W - w - 6, bx)); by = Math.max(6, by); if (bx < x + R0 && bx + w > x - R0 && by + h > y - R0 * 6) { const l = x - R0 * 4 - w, rr = x + R0 * 4; if (rr + w < W - 6) bx = rr; else if (l > 6) bx = l; }
    g.setLineDash([5, 5]); g.strokeStyle = '#ef4444'; g.lineWidth = Math.max(1.5, lw * .8); g.beginPath(); g.moveTo(bx + w / 2, by + h); g.lineTo(x, y - R0); g.stroke(); g.setLineDash([]); g.lineWidth = lw * 1.2; g.beginPath(); g.arc(x, y, R0, 0, 7); g.fillStyle = 'rgba(12,16,24,.45)'; g.fill(); g.stroke(); const ang = wv ? Math.abs(V || 0) > .4 ? Math.atan2(wv[1], wv[0]) : null : Math.abs(way) > .1 ? way > 0 ? 0 : Math.PI : null; if (ang != null) { const q = R0 * .42; g.save(); g.translate(x, y); g.rotate(ang); g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(-q * .55, -R0 * .45); g.lineTo(q * .75, 0); g.lineTo(-q * .55, R0 * .45); g.stroke(); g.restore(); g.strokeStyle = '#ef4444'; }
    g.fillStyle = 'rgba(12,16,24,.82)'; g.beginPath(); if (g.roundRect) g.roundRect(bx, by, w, h, fs * .7); else g.rect(bx, by, w, h); g.fill(); g.lineWidth = 2; g.stroke(); let yy = by + (spd ? big * 1.05 : fs * .3); if (spd) { g.fillStyle = '#fff'; g.font = `800 ${big}px Inter,system-ui,sans-serif`; g.fillText(t, bx + fs * .7, yy); const tw = g.measureText(t).width; g.font = sm; g.fillText((r.est ? '≈ ' : '') + 'm/s', bx + fs * .9 + tw, yy); }
    g.font = sm; g.fillStyle = 'rgba(255,255,255,.8)'; g.fillText(lab, bx + fs * .7, yy += fs * 1.2); if (tx2) { g.fillStyle = '#fff'; g.font = `700 ${fs * .9}px Inter,system-ui,sans-serif`; g.fillText(tx2, bx + fs * .7, yy + fs * 1.35); } }
  g.restore(); if (gh && r.mt && r.vb && !(r.now && !ok(r.t0))) { const w = W - 16, h = gh - 8, x0 = 8, y0 = H1 + 4, A = Math.max(0, Math.floor(ok(r.t0) ? r.t0 : 0)), B = Math.min(r.vb.length - 1, Math.ceil(ok(r.t1) ? r.t1 : r.vb.length - 1)), sp = v => r.course ? Math.abs(v) : Math.max(0, v), top = Math.max(2, r.peak || 2) * 1.12, gx = t => x0 + 12 + (t - A) / Math.max(1, B - A) * (w - 24), gy = v => y0 + h - 8 - sp(v) / top * (h - fs * 1.7 - 8), e = Math.min(B, i);
    g.fillStyle = 'rgba(12,16,24,.8)'; g.beginPath(); if (g.roundRect) g.roundRect(x0, y0, w, h, 12); else g.rect(x0, y0, w, h); g.fill(); g.font = `600 ${fs * .8}px Inter,system-ui,sans-serif`; g.fillStyle = 'rgba(255,255,255,.75)'; g.fillText(r.est ? 'Speed, estimate' : 'Speed', x0 + 12, y0 + fs * 1.2); g.textAlign = 'right'; g.fillText(`top ${(r.peak || 0).toFixed(1)} m/s`, x0 + w - 12, y0 + fs * 1.2); g.textAlign = 'start';
    const line = (to, c, lw2) => { g.strokeStyle = c; g.lineWidth = lw2; g.beginPath(); let pen = 0; for (let t = A; t <= to; t++) { if (!ok(r.vb[t])) continue; if (pen) g.lineTo(gx(t), gy(r.vb[t])); else g.moveTo(gx(t), gy(r.vb[t])); pen = 1; } g.stroke(); }; line(B, 'rgba(255,255,255,.25)', 2); if (e > A) line(e, '#ef4444', 3); if (e >= A && ok(r.vb[e])) { g.fillStyle = '#fff'; g.beginPath(); g.arc(gx(e), gy(r.vb[e]), 4.5, 0, 7); g.fill(); } }
  if (O.gates && ok(r.t0) && ok(r.t1) && r.D) { const sec = Math.max(0, Math.min(r.t1, i) - r.t0) / r.fs; g.font = `800 ${fs * 1.5}px Inter,system-ui,sans-serif`; g.textAlign = 'right'; g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.6)'; g.strokeText(sec.toFixed(2) + ' s', W - 12, fs * 2); g.fillStyle = '#fff'; g.fillText(sec.toFixed(2) + ' s', W - 12, fs * 2); g.textAlign = 'start'; }
  if (exp) { g.font = `800 ${fs * .9}px Inter,system-ui,sans-serif`; g.textAlign = 'right'; g.fillStyle = 'rgba(255,255,255,.75)'; g.fillText('BIOMOTOR Sport & Fitness', W - 14, H1 - 14); g.textAlign = 'start'; }
}
// draws the replay on the screen; false = not a running video, the normal skeleton picture is used
function screen(cv, R, i) { if (!run2(R) || !cv.clientWidth || !LB.vid.getAttribute('src')) return false; const W = cv.clientWidth, H = cv.clientHeight, d = Math.min(2, devicePixelRatio || 1), w = Math.round(W * d), h = Math.round(H * d); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); render(g, W, H, R, i, LB.vid); return true; }

/* ---------- controls under the video ---------- */
const chips = () => FEAT.map(([k, l]) => `<button type="button" class="tab sp-f ${O[k] ? 'on' : ''}" aria-pressed="${O[k] ? 'true' : 'false'}" data-spf="${k}" onclick="BMSprint.set('${k}')">${O[k] ? '✓ ' : ''}${l}</button>`).join('');
const feat = () => `<div class="row" style="gap:6px;flex-wrap:wrap">${chips()}<button type="button" class="btn sm ghost" onclick="BMSprint.set('all')">Select all</button></div>`;
SP.set = k => { if (k === 'all') FEAT.forEach(([q]) => { O[q] = true; }); else O[k] = !O[k]; keepO(); document.querySelectorAll('[data-spf]').forEach(b => { const q = b.dataset.spf, l = (FEAT.find(x => x[0] === q) || [0, ''])[1]; b.classList.toggle('on', O[q]); b.setAttribute('aria-pressed', O[q] ? 'true' : 'false'); b.textContent = (O[q] ? '✓ ' : '') + l; }); if (LB.res && LB.tab === 'res' && LB.el && LB.el.isConnected) U.showFrame(); };
SP.pref = d => SP.canUse() && !SP.course(d) ? 'ai' : 'sw';
function player(R) {
  if (!run2(R)) return ''; const b = (a, l, on) => `<button class="btn sm ${on ? 'pri' : ''}" data-sp="${a}">${l}</button>`;
  return `<div class="lb-act">${b('pc', '◀ Foot contact')}${b('nc', 'Foot contact ▶')}<label class="row" style="gap:6px;margin:0;flex-wrap:nowrap">Speed<select id="spRate" style="width:auto">${[.125, .25, .5, 1].map(v => `<option value="${v}"${v === O.rate ? ' selected' : ''}>${v}×</option>`).join('')}</select></label></div>
   <div class="lb-act">${b('full', 'Full frame', !O.follow)}${b('follow', 'Follow athlete', O.follow)}${b('zo', 'Zoom −')}${b('zi', 'Zoom +')}<span class="muted" style="align-self:center">${O.zoom}×</span></div>
   <h3 style="margin:14px 0 8px">Show on the video</h3>${feat()}<div class="lb-act"><button class="btn" data-sp="export">${SP.exp ? 'Stop making the video' : 'Save video with these'}</button><span id="spExp" class="muted" style="align-self:center" role="status">${E(SP.expMsg || '')}</span></div><div id="spOut"></div>`;
}

/* ---------- save the video with the drawings on it ---------- */
let muxP = null; const muxer = () => window.Mp4Muxer ? Promise.resolve() : muxP || (muxP = new Promise((a, b) => { const q = document.createElement('script'); q.src = 'motion-lab/mp4-muxer.min.js'; q.onload = a; q.onerror = () => { muxP = null; b(new Error('The video maker did not load. Check the internet connection.')); }; document.head.appendChild(q); }));
const expSay = t => { SP.expMsg = t; const e = LB.el && LB.el.querySelector('#spExp'); if (e) e.textContent = t; };
async function exportVideo(R) {
  if (SP.exp) { SP.exp.stop = true; return; } if (!window.VideoEncoder || !window.VideoFrame) return expSay('This browser cannot make videos. Update it, or use Chrome, Edge or Safari 16.4 and newer.');
  U.stopPlay(); const job = SP.exp = { stop: false }, v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; let enc = null, err = null; U.paint();
  try {
    await muxer(); await new Promise((a, b) => { v.onloadeddata = a; v.onerror = b; setTimeout(b, 15000); v.src = LB.url; v.load(); });
    const W = O.follow ? 720 : 1280, H = O.follow ? 1280 : Math.max(480, Math.min(1280, Math.round(1280 / (R.d.aspect || 1) / 2) * 2)), fps = 30; let cfg = null;
    for (const codec of ['avc1.640028', 'avc1.4D0028', 'avc1.42E028', 'avc1.42001F']) { const q = { codec, width: W, height: H, bitrate: 5e6, framerate: fps, avc: { format: 'avc' } }; try { const z = await VideoEncoder.isConfigSupported(q); if (z && z.supported) { cfg = q; break; } } catch (e) {} } if (!cfg) throw new Error('This device cannot make MP4 videos.');
    const r = S(R).r || {}, N = R.d.frames.length, from = Math.max(0, Math.floor(ok(r.t0) ? r.t0 - R.fs * .5 : 0)), to = Math.min(N - 1, Math.ceil(ok(r.t1) ? r.t1 + R.fs * .5 : N - 1)), st = R.fs * O.rate / fps, M = Math.max(1, Math.floor((to - from) / st) + 1);
    const T = new Mp4Muxer.ArrayBufferTarget(), mux = new Mp4Muxer.Muxer({ target: T, video: { codec: 'avc', width: W, height: H, frameRate: fps }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' }); enc = new VideoEncoder({ output: (c, m) => mux.addVideoChunk(c, m), error: e => { err = e; } }); enc.configure(cfg);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d', { alpha: false }); let last = -1;
    for (let q = 0; q < M && !job.stop && !err; q++) { const i = Math.min(to, Math.round(from + q * st)); if (i !== last) { await U.seek(v, (i + .5) / R.src.ff); render(g, W, H, R, i, v, true); last = i; } const F = new VideoFrame(cv, { timestamp: Math.round(q * 1e6 / fps), duration: Math.round(1e6 / fps) }); enc.encode(F, { keyFrame: q % 60 === 0 }); F.close(); while (enc.encodeQueueSize > 6) await new Promise(z => setTimeout(z, 5)); if (q % 5 === 0) { expSay(`Making the video: ${Math.round(q / M * 100)} %`); await new Promise(z => setTimeout(z, 0)); } }
    if (err) throw err; if (job.stop) expSay(''); else { await enc.flush(); mux.finalize(); const a = (db.athletes || []).find(x => x.id === R.aid), name = `BIOMOTOR_sprint_${String(a ? a.name : 'athlete').replace(/[^\w]+/g, '_')}_${new Date().toLocaleDateString('en-CA')}.mp4`; SP.file = { R, name, blob: new Blob([T.buffer], { type: 'video/mp4' }) }; SP.expMsg = `Video ready (${(T.buffer.byteLength / 1048576).toFixed(1)} MB)`; }
  } catch (e) { SP.expMsg = 'The video could not be made. ' + (e && e.message || ''); } finally { try { if (enc && enc.state !== 'closed') enc.close(); } catch (e) {} v.removeAttribute('src'); try { v.load(); } catch (e) {} SP.exp = null; if (LB.res === R && LB.tab === 'res') U.paint(); }
}
async function fileOut(share) { const q = SP.file; if (!q) return; if (share) { try { await navigator.share({ files: [new File([q.blob], q.name, { type: 'video/mp4' })] }); } catch (e) {} return; } try { await dvDownload(new Uint8Array(await q.blob.arrayBuffer()), q.name, 'video/mp4'); } catch (e) { toast('The video could not be saved'); } }
function outBox(R) { const e = LB.el.querySelector('#spOut'), q = SP.file; if (!e || !q || q.R !== R) return; let sh = false; try { sh = !!(navigator.canShare && navigator.canShare({ files: [new File([q.blob], q.name, { type: 'video/mp4' })] })); } catch (x) {} e.innerHTML = `<div class="lb-act"><button class="btn pri" data-sp="dl">Download</button>${sh ? '<button class="btn" data-sp="share">Share</button>' : ''}</div>`; }

/* ---------- Live Speed Testing: the same tool inside the speed page ---------- */
SP.canUse = () => { try { return typeof xpStaff === 'function' ? xpStaff() : true; } catch (e) { return false; } };
SP.course = d => d === 'Max Velocity (GPS)'; // comes from a GPS file
const TURN = { '5-10-5 Pro Agility': 'pro', '505 Agility': '505', 'T-Test': 't', 'L-Drill': 'l' };
SP.panel = () => { if (SP.course(sl.drill)) return '<p class="lb-note">Max velocity comes from a GPS file. Import the file below, or choose Flying Sprint to measure it on video.</p>'; setTimeout(host, 0); return '<div id="spHost"></div>'; };
function host() { const h = document.getElementById('spHost'); if (!h) return; const a = byId('athletes', sl.ath), CT = TURN[sl.drill] || '', D = CT === 'pro' ? 10 : CT === 't' ? 9.14 : CT === 'l' ? 4.57 : CT ? 5 : dFrom(+sl.dist), t = SPL.mode === 'test' && SPL.test; if (!a) { h.innerHTML = '<p class="lb-note">Choose the athlete above first.</p>'; return; } if (!(D >= 1 && D <= 60)) { h.innerHTML = '<p class="lb-note">Type a timed distance from 1 to 60 m above.</p>'; return; }
  const pb = Math.max(0, ...(db.speed || []).filter(x => x.athlete === a.id && +x.peak > 0).map(x => +x.peak)), n = { aid: a.id, name: a.name, drill: sl.drill, D: +(+D).toFixed(2), course: CT, stand: sl.drill !== 'Flying Sprint' && !CT, trial: t ? t.t0 : 0, pb: pb || null }; if (!LB.busy && !LB.rec) { if (!LB.prev) LB.prev = { sp: LB.sp, sk: LB.sk }; const o = LB.test; LB.test = n; LB.sp = 'athletics'; LB.sk = n.stand || CT ? 'Acceleration' : 'Maximum speed running'; if (!o || o.aid !== n.aid) { LB.aid = n.aid; if (+a.height > 90) LB.h = Math.round(+a.height); } SP.D = n.D; if (LB.res && !LB.res.test || o && (o.aid !== n.aid || o.drill !== n.drill || o.D !== n.D)) LB.tab = 'live'; if (LB.tab === 'hist') LB.tab = 'live'; } U.attach(h); }
SP.leave = () => { if (!LB.test) return; if (LB.busy || LB.rec) return; LB.test = null; if (LB.prev) { LB.sp = LB.prev.sp; LB.sk = LB.prev.sk; LB.prev = null; } if (LB.res && LB.res.test) LB.tab = 'live'; };
SP.head = t => isBox(t.course) ? `<div class="row" style="gap:14px;align-items:center;margin:0 0 10px">${plan(t.course)}<p style="margin:0;flex:1;min-width:220px"><b>${E(t.name)}</b> · ${E(t.drill)}. ${t.course === 't' ? 'Start and far cones as usual (10 yards ahead, 5 yards to each side). For the camera put two more cones on the start line, 4.57 m (5 yards) left and right of the start.' : 'Three cones as usual (5 yards apart). For the camera put one more cone on the fourth corner of the square.'} The clock starts at the first movement and stops when the athlete is back over the start line. Phone on a tripod, as high as you can, all four numbered cones in the picture.</p></div>` : t.course ? `<p style="margin:0 0 10px"><b>${E(t.name)}</b> · ${E(t.drill)}. ${t.course === 'pro' ? 'Three cones on one line, 5 m apart. The athlete stands still at the middle cone; the clock starts at the first movement and stops when the body passes the middle cone again.' : 'Cones at the timing line and at the turning line, 5 m apart. The clock starts when the body passes the timing line and stops when it passes it again.'} Keep the phone still, side-on, with all cones in the picture.</p>` : `<p style="margin:0 0 10px"><b>${E(t.name)}</b> · ${E(t.drill)} · ${t.D} m. ${t.stand ? 'The clock starts at the first movement: start filming at least 1 second before.' : 'The clock starts at the first cone.'} Put a cone at the start and at the end, on the line the athlete runs on. Keep the phone still with both cones in the picture. From the side is most exact. Filming from the front or from behind also works: then add a cone in the middle.</p>`;
function trial(R) {
  const s = S(R), r = s.r, T = R.test; if (s.sent || !T || !r || !ok(r.time)) return; db.speed = db.speed || [];
  const rec = { id: uid('sp'), athlete: T.aid, date: today(), drill: T.drill, distance: T.course ? '' : r.D, time: +r.time.toFixed(2), method: 'Video', type: T.stand || T.course ? 'Standing' : 'Flying', fps: Math.round(r.fs), steps: r.steps.length, peak: ok(r.peak) ? +r.peak.toFixed(2) : null, legs: r.legs ? r.legs.map(q => +(q.leg || 0).toFixed(2)) : undefined, splits: T.course ? [] : (r.gates || []).filter(q => ok(q.t)).map(q => [+q.m.toFixed(2), +q.t.toFixed(2)]), an: pack(r), t: Date.now() };
  if (SPL.cur && SPL.cur.pid === T.aid && SPL.cur.drill === T.drill) { rec.pd = SPL.cur.key; rec.pex = SPL.cur.ex; rec.tgt = SPL.cur.target || null; } if (SPL.mode === 'test' && SPL.test && SPL.test.aid === T.aid && SPL.test.drill === T.drill) { rec.test = 1; if (SPL.test.st) rec.st = SPL.test.st.rid; }
  const best = Math.min(...db.speed.filter(x => x.athlete === T.aid && x.drill === T.drill && x.method === 'Video' && (T.course || Math.abs((+x.distance || 0) - r.D) < .05) && +x.time > 0).map(x => +x.time)); db.speed.push(rec); if (rec.test) try { spAfterTest(rec); } catch (e) { console.error(e); } save(); s.sent = true; toast(`${T.name}: ${rec.time.toFixed(2)} s saved${isFinite(best) ? (rec.time < best ? ' · new best' : ` · best ${best.toFixed(2)} s`) : ''}`); render0();
}
const render0 = () => { if (typeof window.render === 'function') window.render(); else U.paint(); };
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
function place(R, x, y) { const s = S(R); if (!s.tap) return; s.cal = s.cal || {}; s.cal.D = SP.D; s.cal[s.tap] = [Math.max(0, Math.min(1, x)) - panAt(R, LB.cur), Math.max(0, Math.min(1, y))]; if (s.tap !== 'a') calc(R); }
let wired = null;
function wire() {
  const R = LB.res, el = LB.el; if (!el) return;
  if (wired !== el) { wired = el; SP.liveWire(el);
    el.addEventListener('click', ev => {
      const R = LB.res; if (!R || LB.tab !== 'res') return; const s = S(R);
      if (ev.target.id === 'lbRC' && s.tap) { const c = ev.target, b = c.getBoundingClientRect(), G = geo(c, R); place(R, (ev.clientX - b.left - G.ox) / G.w, (ev.clientY - b.top - G.oy) / G.h); return U.paint(); }
      const b = ev.target.closest('[data-sp]'); if (!b) return; const a = b.dataset.sp;
      if (a === 'pc' || a === 'nc') { U.stopPlay(); const F = ((s.r || {}).steps || []).map(q => q.fr), n = a === 'nc' ? F.find(q => q > LB.cur) : F.slice().reverse().find(q => q < LB.cur); if (n != null) { LB.cur = n; U.showFrame(); } return; }
      if (a === 'full' || a === 'follow' || a === 'zi' || a === 'zo') { if (a === 'zi' || a === 'zo') O.zoom = Math.max(1, Math.min(4, a === 'zi' ? O.zoom * 1.5 > 3.9 ? 4 : +(O.zoom * 1.5).toFixed(2) : O.zoom / 1.5 < 1.1 ? 1 : +(O.zoom / 1.5).toFixed(2))); else { O.follow = a === 'follow'; O.zoom = 1; } keepO(); return U.paint(); }
      if (a === 'export') return exportVideo(R); if (a === 'dl' || a === 'share') return fileOut(a === 'share'); if (a === 'trial') return trial(R);
      if (a === 'a' || a === 'b' || a === 'c' || a === 'd') { U.stopPlay(); s.tap = a; U.paint(); const c = el.querySelector('.sp-mark'); if (c) c.scrollIntoView({ block: 'center' }); }
      else if (a === 'nl' || a === 'nr') { const p = s.cal && s.cal[s.tap]; if (!p) return toast('Tap the cone first'); place(R, p[0] + panAt(R, LB.cur) + (a === 'nl' ? -.001 : .001), p[1]); U.showFrame(); }
      else if (a === 'same') { s.cal = Object.assign({}, SP.last.cal); SP.D = s.cal.D; calc(R); U.paint(); } else if (a === 'ok') { s.tap = ''; if (s.cal && s.cal.a && s.cal.b) SP.last = { cal: Object.assign({}, s.cal), asp: R.d.aspect || 1, course: R.test && R.test.course || '' }; calc(R); U.paint(); } else if (a === 'clear') { s.tap = ''; s.cal = null; calc(R); U.paint(); }
      else if (a === 'go') { U.stopPlay(); LB.cur = +b.dataset.i; U.showFrame(); const c = el.querySelector('#lbRC'); if (c) c.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      else if (a === 'flip') { s.flip = !s.flip; calc(R); U.paint(); } else if (a === 'race') race(R); else if (a === 'speed') toSpeed(R);
    });
    el.addEventListener('change', ev => { const R = LB.res, t = ev.target; if (t.id === 'spD') { const v = +t.value; if (!(v >= 1 && v <= 60)) { t.value = SP.D; return toast('Type a distance from 1 to 60 m'); } SP.D = v; const s = R && S(R); if (s && s.cal) { s.cal.D = v; calc(R); } U.paint(); } else if (t.id === 'spEv') { O.every = +t.value; keepO(); if (R) calc(R); U.paint(); } else if (t.id === 'spRate') { O.rate = +t.value; keepO(); U.stopPlay(); } else if (t.id === 'spCmp') { SP.cmp = t.value; U.paint(); } });
  }
  if (LB.tab !== 'res' || !R || R.demo || !isRun(R)) return; remember(R); const mk = el.querySelector('.sp-mark'), st = el.querySelector('#lbRS'); if (mk && st) st.before(mk); // the instructions stand right above the video
  const c = el.querySelector('#lbRC'); if (c) c.style.cursor = S(R).tap ? 'crosshair' : ''; paste(R); outBox(R); if (S(R).r && el.querySelector('#spRace')) drawRace(R, 0); if (!S(R).tap) thumbs(R);
}
function toSpeed(R) { // from Live Biomechanics
  const s = S(R), r = s.r; if (s.sent || !r || !ok(r.time)) return; if (!R.aid) return toast('Choose the athlete on the Live tab before recording'); db.speed = db.speed || [];
  db.speed.push({ id: uid('sp'), athlete: R.aid, date: today(), drill: 'Flying Sprint', distance: r.D, time: +r.time.toFixed(2), method: 'Video', steps: r.steps.length, type: 'Flying', t: Date.now() }); s.sent = true; save(); toast('Added to Live Speed Track'); U.paint();
}
/* ---------- live camera ----------
   The athlete is followed in a square cut out of the picture, so a runner far from the phone is still found. The picture that was
   analysed and the drawings on it are shown together, so the drawings do not run behind the athlete.
   Numbers on the live picture are a preview at the speed of the tracking; the recorded trial is measured on every frame. */
const Lv = SP.live = { ok: 0, ref: null, a: null, lost: 0, k: 0, cal: null, tap: '', r: null, at: 0, hold: 0, v: [0, 0], fx: null, fy: null };
const FR = document.createElement('canvas');
SP.runMode = () => { try { return !!LB.test || U.skill().kind === 'r'; } catch (e) { return false; } };
SP.liveReset = all => { Object.assign(Lv, { ok: 0, ref: null, a: null, lost: 0, k: 0, r: null, at: 0, hold: 0, v: [0, 0], fx: null, fy: null, stop: 0 }); if (all) { Lv.cal = null; Lv.tap = ''; } };
// one camera picture → { w, n } of the athlete, n in parts of the whole picture
SP.track = async (v, pose, ts) => {
  const T = LB._test, W = v.videoWidth, H = v.videoHeight, k = Math.min(1, 1280 / Math.max(W, H)); FR.width = Math.round(W * k); FR.height = Math.round(H * k); FR.getContext('2d').drawImage(v, 0, 0, FR.width, FR.height);
  let c, look = false; const w0 = FR.width, h0 = FR.height;
  if (Lv.a) { const p = { c: [Lv.a.c[0] + Lv.v[0], Lv.a.c[1] + Lv.v[1]], s: Lv.a.s }; c = T.cropOf(p, w0, h0, Lv.lost); }
  else { look = true; const sd = Math.min(w0, h0) * .6, nx = Math.max(1, Math.ceil((w0 - sd) / (sd * .5)) + 1), ny = Math.max(1, Math.ceil((h0 - sd) / (sd * .5)) + 1), q = Lv.k++ % (nx * ny + 1); if (!q) c = [0, 0, w0, h0]; else { const j = q - 1, x = j % nx, y = ny - 1 - Math.floor(j / nx); c = [nx > 1 ? (w0 - sd) * x / (nx - 1) : 0, ny > 1 ? (h0 - sd) * y / (ny - 1) : 0, sd, sd]; } }
  if (look) { try { await pose.send(U.blank, ts); } catch (e) {} ts = Math.max(performance.now(), ts + 1); }
  const r = await pose.send(U.cropFeed(FR, c, 512), ts), n0 = U.toN(r), w = U.toW(r), n = n0 && w ? T.uncrop(n0, c, w0, h0) : null, q = n && T.pbox(n, w0, h0);
  if (q && Math.max(n[27][2], n[28][2]) > .3 && (Lv.a ? T.same1(Lv.a, q, Lv.lost + 1) : !Lv.ref || ts - Lv.ref.ts > 4000 || (Math.abs(q.c[1] - Lv.ref.c[1]) < Lv.ref.s * .8 && Math.abs(Math.log(q.s / Lv.ref.s)) < .5))) { if (Lv.a && !Lv.lost) Lv.v = [.5 * Lv.v[0] + .5 * (q.c[0] - Lv.a.c[0]), .5 * Lv.v[1] + .5 * (q.c[1] - Lv.a.c[1])]; Lv.a = q; Lv.lost = 0; if (++Lv.ok > 6) Lv.ref = { c: q.c, s: q.s, h: h0, ts }; return { w, n }; }
  if (Lv.a) { Lv.v = [Lv.v[0] * .8, Lv.v[1] * .8]; if (++Lv.lost > 12) { Lv.a = null; Lv.ok = 0; Lv.k = 0; Lv.v = [0, 0]; } } return { w: null, n: null };
};
function liveCalc(now) {
  if (now < Lv.at || !window.BioEngine) return; const B = LB.buf; if (B.length < 12) { if (!Lv.hold && (!B.length || now - B[B.length - 1].ts > 1500 || Lv.r && B[0].ts > Lv.r.ts0 + 14000)) Lv.r = null; return; } const t = performance.now();
  const hz = LB.hz.tr || 20, fps = Math.max(15, Math.min(60, Math.round(hz))), dt = 1000 / fps, t0 = B[0].ts, N = Math.floor((B[B.length - 1].ts - t0) / dt) + 1, F = []; let j = 0;
  for (let i = 0; i < N; i++) { const q = t0 + i * dt; while (j < B.length - 1 && B[j + 1].ts <= q) j++; const a = B[j], b = B[j + 1]; if (b && b.ts - a.ts < 250) { const u = Math.max(0, Math.min(1, (q - a.ts) / (b.ts - a.ts || 1))); F.push(a.n.map((p, z) => [p[0] + (b.n[z][0] - p[0]) * u, p[1] + (b.n[z][1] - p[1]) * u, p[2]])); } else F.push(Math.abs(a.ts - q) < 60 ? a.n : null); }
  const T = LB.test; let r = null; try { r = compute(F, fps, LB.asp, Lv.cal && keysOf(T && T.course).every(k => Lv.cal[k]) ? Lv.cal : null, window.BioEngine.lp, { stand: !!(T && T.stand), every: O.every, H: (LB.h || 170) / 100, course: T && T.course || '' }); } catch (e) { console.warn('live sprint', e); }
  if (r && !r.err) { r.ts0 = t0; r.dt = dt; Lv.r = r; if (ok(r.time) && !Lv.hold) { Lv.hold = now; Lv.last = { time: r.time, D: r.D, legs: r.legs, gates: r.gates, peak: r.peak }; } } else if (!Lv.hold) Lv.r = null;
  Lv.at = now + Math.max(200, Math.min(900, (performance.now() - t) * 6));
}
// draws one live picture; called after every tracked camera picture
SP.liveDraw = (cv, n, ts) => {
  const W = cv.clientWidth, H = cv.clientHeight, d = Math.min(2, devicePixelRatio || 1); if (!W || !H || !FR.width) return; if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
  // after a finished run the result stays for 6 seconds, then the next run can start
  if (Lv.hold && ts - Lv.hold > 6000 && !LB.rec) { Lv.hold = 0; Lv.r = null; LB.buf = LB.buf.slice(-3); }
  if (!Lv.hold) liveCalc(ts); let r = Lv.r;
  if (n) { const a = LB.asp, x = (n[11][0] + n[12][0] + 2 * n[23][0] + 2 * n[24][0]) / 6 * a, y = (n[11][1] + n[12][1] + 2 * n[23][1] + 2 * n[24][1]) / 6; Lv.fx = Lv.fx == null ? x : Lv.fx + (x - Lv.fx) * .35; Lv.fy = Lv.fy == null ? y : Lv.fy + (y - Lv.fy) * .15; Lv.x = x; Lv.y = y; }
  let R1 = { d: { aspect: LB.asp }, sprint: { cal: Lv.cal, tap: Lv.tap, r: r || {} }, test: LB.test, view: {} }, i = 0;
  if (r) { // speed now: straight line through the last 0.35 s
    const P = LB.buf.filter(f => f.ts > ts - 350).map(f => [f.ts / 1000, r.toM((f.n[11][0] + f.n[12][0] + f.n[23][0] + f.n[24][0]) / 4 * LB.asp)]).filter(p => ok(p[1])), mx = mean(P.map(p => p[0])), my = mean(P.map(p => p[1])), sx = P.reduce((e, p) => e + (p[0] - mx) ** 2, 0), v = r.floor ? r.vb.filter(ok).slice(-1)[0] : P.length > 3 && sx > 0 ? P.reduce((e, p) => e + (p[0] - mx) * (p[1] - my), 0) / sx : null;
    i = Math.max(0, Math.floor((ts - r.ts0) / r.dt)); R1.sprint.r = Object.assign({}, r, { now: n ? { x: Lv.x, y: Lv.y, v, px: Lv.fx, py: Lv.fy } : { px: Lv.fx, py: Lv.fy } }); }
  else if (Lv.cal && Lv.cal.a && Lv.cal.b && !isBox(LB.test && LB.test.course)) { const c = Lv.cal, D = c.D, T = LB.test, ct = T && T.course; R1.sprint.r = { D, dir: 1, course: ct || '', gates: ct ? [{ m: 0 }, { m: D }] : [{ m: D }], atM: m => [c.a[0] + (c.b[0] - c.a[0]) * m / D, c.a[1] + (c.b[1] - c.a[1]) * m / D] }; }
  R1.view[i] = n; const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); R1.strip = 1; render(g, W, H, R1, r ? i : 0, FR);
  // where we are in the test
  const T = LB.test, c = Lv.cal && Lv.cal.b; let msg = ''; if (Lv.tap) msg = ''; else if (Lv.hold && Lv.last) msg = `${Lv.last.time.toFixed(2)} s`; else if (!n && !Lv.a) msg = 'Looking for the athlete'; else if (c && r && ok(r.t0) && i > r.t0) msg = ''; else if (c && n && !(R1.sprint.r.now && Math.abs(R1.sprint.r.now.v || 0) > 1)) msg = T && (T.stand || T.course === 'pro' || isBox(T.course)) ? 'Ready. Stand still, then go' : 'Ready to run';
  if (msg) { const fz = Math.max(18, Math.min(W, H) * .07); g.font = `800 ${fz}px Inter,system-ui,sans-serif`; g.textAlign = 'center'; g.lineWidth = 5; g.strokeStyle = 'rgba(0,0,0,.6)'; g.strokeText(msg, W / 2, H * .2); g.fillStyle = '#fff'; g.fillText(msg, W / 2, H * .2); g.textAlign = 'start'; }
  // stop the recording by itself, 0.8 s after the finish
  if (LB.rec && Lv.hold && ts - Lv.hold > 800 && !Lv.stop) { Lv.stop = 1; try { LB.rec.stop(); } catch (e) {} }
};
SP.liveNums = e => {
  const r = Lv.r, l = Lv.last; e.innerHTML = CSS + `<h3>Live sprint numbers <span class="muted">preview</span></h3><div class="lb-kpi sp-k"><div><b>${r && r.mt ? (r.est ? '≈ ' : '') + f(r.peak, 1) : '–'}</b><span>m/s top speed</span></div><div><b>${r ? r.steps.length : '–'}</b><span>landings seen</span></div><div><b>${r && r.mt ? (r.est ? '≈ ' : '') + f(r.len, 2) + ' m' : '–'}</b><span>step length</span></div><div><b>${r ? f(r.rate, 1) : '–'}</b><span>steps a second</span></div><div><b>${r && r.mt && ok(covered(r)) ? (r.est ? '≈ ' : '') + covered(r).toFixed(1) + ' m' : '–'}</b><span>distance covered</span></div></div>${l ? `<div class="sp-tab"><table><tr><th>Last run</th><th>${f(l.time, 2, ' s')}</th></tr>${(l.legs ? l.legs.map(q => [q.n, q.t]) : (l.gates || []).map(q => [q.m + ' m', q.t])).map(q => `<tr><td>${E(q[0])}</td><td>${f(q[1], 2, ' s')}</td></tr>`).join('')}</table></div>` : ''}<p class="muted" style="margin:10px 0 0;font-size:14px">Tracking at ${Math.round(LB.hz.tr)} pictures a second: the live time is a preview. Contact time needs at least 50. Press Record trial to measure every frame.</p>`;
  const c = LB.el.querySelector('#lbChips'); if (c) c.innerHTML = [`Camera ${LB.hz.cam ? Math.round(LB.hz.cam) : LB.info ? LB.info.fps : '…'} fps`, `Tracking ${Math.round(LB.hz.tr)} a second`].map(x => `<span>${x}</span>`).join('');
};
// under the live picture: what to show, and the cones
SP.liveBar = () => {
  const T = LB.test, CT = T && T.course, c = Lv.cal || {}, N = coneN(CT), on = !!LB.stream, b = (a, l, p, dis) => `<button class="btn sm ${p ? 'pri' : ''}" data-spl="${a}" ${dis ? 'disabled' : ''}>${l}</button>`;
  return `<h3 style="margin:14px 0 8px">Show on the video <span class="muted">live and on the replay</span></h3>${feat()}${!on ? '<p class="muted" style="margin:8px 0 0;font-size:14px">Start the camera to mark the cones on the live picture, or choose a video and mark them on the result.</p>' : Lv.tap ? `<div class="lb-note" role="status" style="margin-top:10px"><b>Tap the ${N[Lv.tap]} cone</b> on the live picture, where it touches the ground. Tap again to move it.<div class="lb-act">${nextK(CT, Lv.tap) !== 'ok' && Lv.tap !== 'c' || isBox(CT) && Lv.tap !== 'd' ? b(nextK(CT, Lv.tap), 'Next: ' + N[nextK(CT, Lv.tap)] + ' cone', 1, !c[Lv.tap]) : b('ok', 'Done', 1, !c[Lv.tap])}${b('clear', 'Remove cones')}</div></div>` : `<div class="lb-act" style="align-items:end">${T ? '' : `<label style="font-size:13px;margin:0">Distance between the cones (m)<input id="spDL" type="number" min="1" max="60" step="0.01" value="${E(SP.D)}" style="width:110px;display:block;margin-top:4px"></label>`}${b('a', c.b ? 'Move the cones' : 'Mark the cones', !c.b)}${c.b && !isBox(CT) ? b('c', c.c ? 'Move middle cone' : 'Add middle cone') : ''}${b('new', 'New run')}</div>${c.b ? '' : '<p class="muted" style="margin:8px 0 0;font-size:14px">Without cones you see the skeleton, foot contacts, and speed and step length estimated from the athlete’s height. With cones you also get times and splits.</p>'}`}`;
};
SP.liveWire = el => {
  if (el.dataset.spl) return; el.dataset.spl = 1;
  el.addEventListener('click', ev => {
    if (ev.target.id === 'lbC' && Lv.tap && LB.stream) { const c = ev.target, q = c.getBoundingClientRect(), G = geo(c, { d: { aspect: LB.asp } }); Lv.cal = Lv.cal || {}; Lv.cal.D = SP.D; Lv.cal[Lv.tap] = [Math.max(0, Math.min(1, (ev.clientX - q.left - G.ox) / G.w)), Math.max(0, Math.min(1, (ev.clientY - q.top - G.oy) / G.h))]; return U.paint(); }
    const b = ev.target.closest('[data-spl]'); if (!b || b === el) return; const a = b.dataset.spl; if (a === 'a' || a === 'b' || a === 'c' || a === 'd') Lv.tap = a; else if (a === 'ok') { Lv.tap = ''; if (Lv.cal && Lv.cal.a && Lv.cal.b) SP.last = { cal: Object.assign({}, Lv.cal), asp: LB.asp, course: LB.test && LB.test.course || '' }; } else if (a === 'clear') { Lv.tap = ''; Lv.cal = null; } else if (a === 'new') Lv.last = null; Lv.hold = 0; Lv.r = null; LB.buf = []; U.paint();
  });
  el.addEventListener('change', ev => { if (ev.target.id !== 'spDL') return; const v = +ev.target.value; if (!(v >= 1 && v <= 60)) { ev.target.value = SP.D; return toast('Type a distance from 1 to 60 m'); } SP.D = v; if (Lv.cal) Lv.cal.D = v; Lv.r = null; });
};
// the cones marked on the live picture also belong to the trial recorded right after it
SP.liveCal = asp => Lv.cal && Lv.cal.a && Lv.cal.b ? Object.assign({}, Lv.cal, { D: SP.D }) : null;
// a clip from the “Video” way of timing → the analysis
SP.useClip = async () => { const q = window._spFile; if (!q) return toast('Record or choose a video first'); sl.mode = 'ai'; render0(); for (let i = 0; i < 40 && !(LB.test && LB.el && LB.el.isConnected); i++) await new Promise(z => setTimeout(z, 50)); if (LB.test && LB.el && LB.el.isConnected) LB._test.fromVideo(q, { slow: 1 }); };
/* ---------- saved runs: progress of one athlete ---------- */
function progress(aid) {
  const L = ((db.coach || {}).bio || []).filter(x => x.run && x.aid === aid).slice(-12); if (!aid || !L.length) return '';
  return CSS + `<div class="card"><h3>Sprint progress <span class="muted">newest first</span></h3><div class="sp-tab"><table><tr><th>Date</th><th>Distance</th><th>Time</th><th>Speed</th><th>Steps / s</th><th>Step length</th><th>Contact</th><th>L / R</th></tr>${L.reverse().map(x => { const r = x.run; return `<tr><td>${E(x.d)}</td><td>${f(r.D, 0, ' m')}</td><td>${f(r.time, 2, ' s')}</td><td>${f(r.v, 2, ' m/s')}</td><td>${f(r.rate, 2)}</td><td>${f(r.len, 2, ' m')}</td><td>${f(r.gct, 0, ' ms')}</td><td>${f(r.gL)} / ${f(r.gR)}</td></tr>`; }).join('')}</table></div></div>`;
}
Object.assign(SP, { isRun, card, wire, screen, player, render, run2, progress, pack: R => R.sprint && R.sprint.r && !R.sprint.r.err && R.sprint.r.steps.length ? pack(R.sprint.r) : null, S, calc });
if (LB.el && LB.res) U.paint();
})();
