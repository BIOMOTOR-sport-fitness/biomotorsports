/* Biomotor biomechanics engine — single-camera kinematics + kinetics.
   Works in the browser (window.BioEngine) and in Node (module.exports).
   Coordinate system of every output: OpenSim ground — X forward, Y up, Z right, metres, floor at Y = 0.

   Pipeline
   1  MediaPipe world landmarks (metric, hip-centred, camera axes) scaled to the athlete's height
   2  Global position + depth per frame: pinhole reprojection fit of the 3D pose to the 2D keypoints
   3  Floor plane + gravity from foot contacts, heading aligned to the athlete's forward direction
   4  Foot contact detection, foot-slide removal, feet on the floor
   5  Activity-specific zero-phase Butterworth filter (OpenCap Monocular paper, Table S1)
   6  Segment model with LaiUhlrich2022 body names, scaled per athlete (for visualizer.opencap.ai)
   7  Ground reaction force from centre-of-mass acceleration, split between feet
   8  Joint moments (ankle, knee, hip, knee adduction) by bottom-up inverse dynamics
*/
(function (root) {
'use strict';
const ok = v => v != null && isFinite(v);
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a) || 1e-9; return [a[0] / l, a[1] / l, a[2] / l]; };
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const orth = (v, ax) => sub(v, mul(ax, dot(v, ax)));
const vang = (u, v) => Math.acos(Math.max(-1, Math.min(1, dot(u, v) / ((len(u) * len(v)) || 1e-9)))) * 180 / Math.PI;
const ang = (a, b, c) => vang(sub(a, b), sub(c, b));
const app = (R, v) => add(add(mul(R[0], v[0]), mul(R[1], v[1])), mul(R[2], v[2])); // R = [xAxis, yAxis, zAxis] in ground
const med = a => { const s = a.filter(ok).sort((p, q) => p - q); return s.length ? s[s.length >> 1] : null; };
const mx = a => { const v = a.filter(ok); return v.length ? Math.max(...v) : 0; };
const G0 = 9.81;
const FEET = [29, 31, 30, 32];

/* ---------- filtering ---------- */
function interp(a) {
  const o = a.slice(); let last = -1;
  for (let i = 0; i < o.length; i++) {
    if (!ok(o[i])) continue;
    if (last < 0) for (let j = 0; j < i; j++) o[j] = o[i];
    else for (let j = last + 1; j < i; j++) o[j] = o[last] + (o[i] - o[last]) * (j - last) / (i - last);
    last = i;
  }
  if (last < 0) return null;
  for (let j = last + 1; j < o.length; j++) o[j] = o[last];
  return o;
}
function lp(a, fc, fs) { // 2nd-order Butterworth, forward + backward
  const x = interp(a); if (!x) return a.map(() => null);
  if (fc >= fs * 0.45) return a.map((v, i) => ok(v) ? x[i] : null);
  const K = Math.tan(Math.PI * fc / fs), q = Math.SQRT2, n = 1 / (1 + K * q + K * K);
  const b0 = K * K * n, b1 = 2 * b0, b2 = b0, a1 = 2 * (K * K - 1) * n, a2 = (1 - K * q + K * K) * n;
  const run = s => { const y = new Array(s.length); let x1 = s[0], x2 = s[0], y1 = s[0], y2 = s[0];
    for (let i = 0; i < s.length; i++) { const v = b0 * s[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = s[i]; y2 = y1; y1 = v; y[i] = v; } return y; };
  const L = x.length, pad = Math.min(L - 1, Math.round(1.5 * fs / fc));
  const ext = [...x.slice(1, pad + 1).reverse().map(v => 2 * x[0] - v), ...x, ...x.slice(L - 1 - pad, L - 1).reverse().map(v => 2 * x[L - 1] - v)];
  const y = run(run(ext).reverse()).reverse().slice(pad, pad + L);
  return a.map((v, i) => ok(v) ? y[i] : null);
}
function lpPts(G, fc, fs) { // filter every coordinate of a (frames x 33 x 3) array
  const N = G.length, out = G.map(f => f ? f.map(p => p.slice()) : null);
  for (let j = 0; j < 33; j++) for (let a = 0; a < 3; a++) {
    const s = lp(G.map(f => f ? f[j][a] : null), fc, fs);
    for (let t = 0; t < N; t++) if (out[t]) out[t][j][a] = s[t];
  }
  return out;
}
function lpVec(V, fc, fs) { const c = [0, 1, 2].map(a => lp(V.map(v => v ? v[a] : null), fc, fs)); return V.map((v, t) => v ? [c[0][t], c[1][t], c[2][t]] : null); }
function deriv(V, fs) { // central first difference
  return V.map((v, t) => { const p = V[t - 1], n = V[t + 1]; if (!v) return null; if (p && n) return mul(sub(n, p), fs / 2); if (n) return mul(sub(n, v), fs); if (p) return mul(sub(v, p), fs); return [0, 0, 0]; });
}
function accel(V, fs) { // central second difference
  return V.map((v, t) => { const p = V[t - 1], n = V[t + 1]; if (!v || !p || !n) return v ? [0, 0, 0] : null; return mul(add(sub(n, mul(v, 2)), p), fs * fs); });
}

/* ---------- small linear algebra ---------- */
function solve3(A, b) {
  const d = A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
  if (Math.abs(d) < 1e-12) return null;
  const r = [];
  for (let k = 0; k < 3; k++) { const M = A.map((row, i) => row.map((v, j) => j === k ? b[i] : v));
    r.push((M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0])) / d); }
  return r;
}
function rotBetween(a, b) { // rotation matrix (as row-major 3x3) taking unit a to unit b
  const v = cross(a, b), c = dot(a, b), s = len(v);
  if (s < 1e-9) return c > 0 ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : [[1, 0, 0], [0, -1, 0], [0, 0, -1]];
  const k = mul(v, 1 / s), K = [[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]], t = 1 - c;
  const R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let kk = 0; for (let m = 0; m < 3; m++) kk += K[i][m] * K[m][j]; R[i][j] += s * K[i][j] + t * kk; }
  return R;
}
const mv = (R, p) => [R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2], R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2], R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2]];

/* ---------- step 2: depth by reprojection ---------- */
const FIT_IDS = [0, 11, 12, 13, 14, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
function solveRoot(w, n, sf, asp, f) {
  const cx = asp / 2, cy = 0.5, A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const i of FIT_IDS) {
    const X = w[i][0] * sf, Y = w[i][1] * sf, Z = w[i][2] * sf, u = n[i][0] * asp, v = n[i][1], wt = Math.max(0.05, ok(w[i][3]) ? w[i][3] : 1);
    for (const [r, rhs] of [[[f, 0, cx - u], -(f * X + (cx - u) * Z)], [[0, f, cy - v], -(f * Y + (cy - v) * Z)]])
      for (let p = 0; p < 3; p++) { b[p] += wt * r[p] * rhs; for (let q = 0; q < 3; q++) A[p][q] += wt * r[p] * r[q]; }
  }
  const T = solve3(A, b);
  return T && T[2] > 0.3 ? T : null;
}

/* ---------- kinematic angles (Y up) ---------- */
function angleSeries(G) {
  const o = { knee_L: [], knee_R: [], hip_L: [], hip_R: [], ankle_L: [], ankle_R: [], trunk: [], pelvis: [] };
  let y0 = null, leg = 1;
  for (const w of G) {
    if (!w) { for (const k in o) o[k].push(null); continue; }
    o.knee_L.push(180 - ang(w[23], w[25], w[27])); o.knee_R.push(180 - ang(w[24], w[26], w[28]));
    o.hip_L.push(180 - ang(w[11], w[23], w[25])); o.hip_R.push(180 - ang(w[12], w[24], w[26]));
    o.ankle_L.push(90 - vang(sub(w[25], w[27]), sub(w[31], w[29]))); o.ankle_R.push(90 - vang(sub(w[26], w[28]), sub(w[32], w[30])));
    o.trunk.push(vang(sub(mid(w[11], w[12]), mid(w[23], w[24])), [0, 1, 0]));
    const hy = (w[23][1] + w[24][1]) / 2;
    if (y0 == null) { y0 = hy; leg = Math.abs(hy - (w[27][1] + w[28][1]) / 2) || 0.9; }
    o.pelvis.push((y0 - hy) / leg * 100);
  }
  return o;
}
function corr(a, b) {
  const p = []; a.forEach((v, i) => { if (ok(v) && ok(b[i])) p.push([v, b[i]]); }); if (p.length < 10) return 1;
  const ma = p.reduce((s, q) => s + q[0], 0) / p.length, mb = p.reduce((s, q) => s + q[1], 0) / p.length; let sab = 0, sa = 0, sb = 0;
  for (const [x, y] of p) { sab += (x - ma) * (y - mb); sa += (x - ma) ** 2; sb += (y - mb) ** 2; }
  return sab / (Math.sqrt(sa * sb) || 1);
}
const ACT = { walking: { fc: 6, l: 'Walking' }, squat: { fc: 4, l: 'Squat' }, sts: { fc: 4, l: 'Sit-to-stand' }, jump: { fc: 10, l: 'Jump' }, other: { fc: 8, l: 'Other' } };
function classify(R, fs) {
  const kL = lp(R.knee_L, 3, fs), kR = lp(R.knee_R, 3, fs), km = Math.max(mx(kL), mx(kR)), pd = mx(R.pelvis);
  if (corr(kL, kR) < 0.3 && km < 85) return 'walking';
  if (km > 60 && pd > 12) return mx(R.trunk) > 35 && km < 110 ? 'sts' : 'squat';
  return 'other';
}

/* ---------- step 3: floor plane, gravity, heading ---------- */
function alignGround(P, fs) {
  const S = lpPts(P, 2, fs), cand = [];
  S.forEach((f, t) => { const g = S[t - 1]; if (!f || !g) return;
    for (const i of FEET) if (len(sub(f[i], g[i])) * fs < 0.3) cand.push(f[i]); });
  let up = null, spread = 0;
  if (cand.length >= 30) { // horizontal spread of contact points: plane is only trustworthy if they span an area
    const mx0 = cand.reduce((s, p) => s + p[0], 0) / cand.length, mz0 = cand.reduce((s, p) => s + p[2], 0) / cand.length;
    let a = 0, b = 0, c = 0; for (const p of cand) { const dx = p[0] - mx0, dz = p[2] - mz0; a += dx * dx; b += dx * dz; c += dz * dz; }
    a /= cand.length; b /= cand.length; c /= cand.length; spread = Math.sqrt(Math.max(0, (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b)));
  }
  if (spread > 0.04) { // least-squares plane y = a x + b z + c
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    for (const p of cand) { const r = [p[0], p[2], 1]; for (let i = 0; i < 3; i++) { b[i] += r[i] * p[1]; for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; } }
    const s = solve3(A, b); if (s) up = unit([-s[0], 1, -s[1]]);
  }
  const bodyUp = unit(S.filter(Boolean).slice(0, 15).reduce((acc, f) => add(acc, unit(sub(mid(f[11], f[12]), mid(f[27], f[28])))), [0, 0, 0]));
  if (!up || vang(up, bodyUp) > 25) up = bodyUp; // plane fit unreliable (few contacts) -> standing posture
  const Ru = rotBetween(up, [0, 1, 0]);
  let fw = [0, 0, 0];
  S.forEach(f => { if (!f) return; const r = mv(Ru, sub(f[24], f[23])); fw = add(fw, unit(cross([0, 1, 0], [r[0], 0, r[2]]))); });
  const psi = Math.atan2(fw[2], fw[0]), c = Math.cos(psi), s = Math.sin(psi);
  const Rh = [[c, 0, s], [0, 1, 0], [-s, 0, c]];
  let o = null; const out = P.map(f => f ? f.map(p => mv(Rh, mv(Ru, p))) : null);
  const f0 = out.find(Boolean); if (f0) o = mid(f0[23], f0[24]);
  return { G: out.map(f => f ? f.map(p => [p[0] - o[0], p[1], p[2] - o[2]]) : null), tilt: vang(up, [0, 1, 0]) };
}

/* ---------- step 4: contacts, slide removal, floor ---------- */
/* feet stay on the floor while the camera image says they do: single-camera depth errors move the whole body up or down (feet sinking
   into the floor in a squat, or a "jump" that never happened). In each frame we compare the lowest foot point in the image with the
   ground level the feet had nearby in time; if the feet are not lifted in the image (< 3 cm), the body is shifted so the lowest foot touches
   the floor (ground level = the lower of the levels just before and just after, as the athlete may land at another spot). Between such frames (real flight) the shift is interpolated, so real jumps keep their shape. */
function imageShare(F, asp) { // right-foot share of the body weight from where the 2D centre of mass lies between the feet (front or back view)
  const P = (n, a, b, k) => [n[a][0] + (n[b][0] - n[a][0]) * k, n[a][1] + (n[b][1] - n[a][1]) * k];
  return F.map(f => { const n = f && f.n; if (!n) return null; const hip = mid(n[23], n[24]), sh = mid(n[11], n[12]);
    const parts = [[0.578, [hip[0] + (sh[0] - hip[0]) * 0.6]], [0.1, P(n, 23, 25, 0.433)], [0.1, P(n, 24, 26, 0.433)], [0.0465, P(n, 25, 27, 0.433)], [0.0465, P(n, 26, 28, 0.433)],
      [0.0145, P(n, 29, 31, 0.5)], [0.0145, P(n, 30, 32, 0.5)], [0.028, P(n, 11, 13, 0.436)], [0.028, P(n, 12, 14, 0.436)], [0.022, P(n, 13, 15, 0.68)], [0.022, P(n, 14, 16, 0.68)]];
    const cx = parts.reduce((s, [m, p]) => s + m * p[0], 0) / parts.reduce((s, [m]) => s + m, 0), xr = (n[30][0] + n[32][0]) / 2, xl = (n[29][0] + n[31][0]) / 2;
    return Math.abs(xr - xl) * asp > 0.02 ? Math.max(0, Math.min(1, (cx - xl) / (xr - xl))) : null; });
}
function groundPin(G, F, fs, asp) {
  const N = G.length, img = F.map(f => f && f.n ? Math.max(...FEET.map(i => f.n[i][1])) : null), W = Math.max(3, Math.round(0.6 * fs));
  const m2 = med(G.map((g, t) => { const f = F[t]; if (!g || !f || !f.n) return null; const a = mid(g[23], g[24]), b = mid(g[27], g[28]), na = mid(f.n[23], f.n[24]), nb = mid(f.n[27], f.n[28]);
    const d2 = Math.hypot((na[0] - nb[0]) * asp, na[1] - nb[1]); return d2 > 0.02 ? len(sub(a, b)) / d2 : null; }).filter(ok));
  if (!m2) return { G, pinned: 0, still: null };
  const off = new Array(N).fill(null), still = new Array(N).fill(false); let pinned = 0;
  const down = { r: new Array(N).fill(null), l: new Array(N).fill(null) }; // each foot on the floor according to the image (null = no image)
  for (const [k, ids] of [['r', [30, 32]], ['l', [29, 31]]]) { const im = F.map(f => f && f.n ? Math.max(...ids.map(i => f.n[i][1])) : null);
    for (let t = 0; t < N; t++) { if (!ok(im[t])) continue; let lb = -Infinity, la = -Infinity;
      for (let q = Math.max(0, t - W); q <= t; q++) if (ok(im[q])) lb = Math.max(lb, im[q]); for (let q = t; q <= Math.min(N - 1, t + W); q++) if (ok(im[q])) la = Math.max(la, im[q]);
      down[k][t] = (Math.min(lb, la) - im[t]) * m2 < 0.03; } }
  const nS = lpPts(F.map(f => f && f.n ? f.n.map(q => [q[0] * asp, q[1], 0]) : null), 8, fs); // image points, smoothed
  /* planted feet: on the floor in the image and still within 5 cm of where that foot was put down (a real step moves the anchor).
     img: foot position in the image in metres, used to match take-off and landing spots */
  const plant = { r: new Array(N).fill(false), l: new Array(N).fill(false) }, img2 = { r: new Array(N).fill(null), l: new Array(N).fill(null) };
  for (const [k, ids] of [['r', [28, 30, 32]], ['l', [27, 29, 31]]]) { let anc = null;
    for (let t = 0; t < N; t++) { const a = nS[t]; if (!a || !down[k][t]) { anc = null; continue; }
      const q = [ids.reduce((s, i) => s + a[i][0], 0) / 3 * m2, ids.reduce((s, i) => s + a[i][1], 0) / 3 * m2]; img2[k][t] = q;
      if (!anc || Math.hypot(q[0] - anc[0], q[1] - anc[1]) > 0.05) anc = q; plant[k][t] = true; } }
  for (let t = 0; t < N; t++) { if (!G[t] || !ok(img[t])) continue; let lb = -Infinity, la = -Infinity; for (let k = Math.max(0, t - W); k <= t; k++) if (ok(img[k])) lb = Math.max(lb, img[k]);
    for (let k = t; k <= Math.min(N - 1, t + W); k++) if (ok(img[k])) la = Math.max(la, img[k]);
    const lv = Math.min(lb, la); // ground level on both sides (the athlete may land closer to or further from the camera)
    if ((lv - img[t]) * m2 < 0.03) { off[t] = -Math.min(...FEET.map(i => G[t][i][1])); pinned++;
      const a = nS[t], b = nS[t - 1] || nS[t + 1]; still[t] = !!(a && b) && Math.max(...FEET.map(i => Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]))) * m2 * fs < 0.25; } }
  const idx = off.map((v, t) => v != null ? t : -1).filter(t => t >= 0); if (idx.length < 3) return { G, pinned: 0, still: null };
  for (let t = 0; t < N; t++) if (off[t] == null && G[t]) { let a = -1, b = -1; for (const k of idx) { if (k < t) a = k; else { b = k; break; } }
    off[t] = a < 0 ? off[b] : b < 0 ? off[a] : off[a] + (off[b] - off[a]) * (t - a) / (b - a); }
  const offS = lp(off, Math.min(8, fs / 4), fs);
  return { G: G.map((g, t) => g && ok(offS[t]) ? g.map(p => [p[0], p[1] + offS[t], p[2]]) : g), pinned: pinned / Math.max(1, G.filter(Boolean).length), still, down, plant, img: img2 };
}
function refineFeet(G, fs, still, plant, img) { // still[t]: the camera image shows the feet planted (fixed camera) -> no sliding allowed, however fast the 3D drift
  const N = G.length, S = lpPts(G, 8, fs), ys = [], side = i => i % 2 ? 'l' : 'r';
  S.forEach(f => f && FEET.forEach(i => ys.push(f[i][1]))); ys.sort((a, b) => a - b);
  const floor = ys.length ? ys[Math.floor(ys.length * 0.1)] : 0;
  const con = S.map((f, t) => { const g = S[t - 1]; if (!f) return FEET.map(() => false);
    if (plant && t > 0) { const lo = { r: Math.min(...FEET.filter(i => side(i) === 'r').map(i => f[i][1])), l: Math.min(...FEET.filter(i => side(i) === 'l').map(i => f[i][1])) };
      return FEET.map(i => plant[side(i)][t] && plant[side(i)][t - 1] && f[i][1] - lo[side(i)] < 0.05); }
    if (still && still[t] && still[t - 1]) { const lo = Math.min(...FEET.map(i => f[i][1])); return FEET.map(i => f[i][1] - lo < 0.06); }
    return FEET.map(i => f[i][1] - floor < 0.05 && (!g || Math.hypot(f[i][0] - g[i][0], f[i][2] - g[i][2]) * fs < 0.35)); });
  let ox = 0, oz = 0, oy = -floor, rawS = 0, refS = 0, nS = 0; const out = new Array(N).fill(null), offs = new Array(N).fill(null);
  let lastOn = -1, lastPos = null, lastImg = null; // last frame with a planted foot, that foot's world and image spot
  const onAt = t => FEET.some((i, k) => con[t][k]);
  for (let t = 0; t < N; t++) {
    const f = S[t]; if (!f) continue; const g = S[t - 1], cs = [];
    if (plant && img && onAt(t) && lastOn >= 0 && t - lastOn > 2) { // landing after a jump / lift: same spot in the image -> same spot in 3D
      const k = con[t].findIndex(Boolean), sd = side(FEET[k]), q = img[sd][t], q0 = lastImg && lastImg[sd];
      if (q && q0 && Math.hypot(q[0] - q0[0], q[1] - q0[1]) < 0.08 && lastPos[sd]) {
        const fi = FEET.filter(i => side(i) === sd), now = [fi.reduce((s, i) => s + f[i][0], 0) / fi.length + ox, fi.reduce((s, i) => s + f[i][2], 0) / fi.length + oz];
        const dx = lastPos[sd][0] - now[0], dz = lastPos[sd][1] - now[1];
        for (let u = lastOn + 1; u < t; u++) if (out[u]) { const w = (u - lastOn) / (t - lastOn); out[u] = out[u].map(p => [p[0] + dx * w, p[1], p[2] + dz * w]); }
        ox += dx; oz += dz; } }
    if (g) FEET.forEach((i, k) => { if (con[t][k] && con[t - 1][k]) cs.push([f[i][0] - g[i][0], f[i][2] - g[i][2]]); });
    if (cs.length) { const mdx = cs.reduce((s, c) => s + c[0], 0) / cs.length, mdz = cs.reduce((s, c) => s + c[1], 0) / cs.length;
      for (const c of cs) { rawS += Math.hypot(c[0], c[1]); refS += Math.hypot(c[0] - mdx, c[1] - mdz); nS++; } ox -= mdx; oz -= mdz; }
    const cy = FEET.filter((i, k) => con[t][k]).map(i => f[i][1]);
    if (cy.length) oy = oy * 0.8 + (-Math.min(...cy)) * 0.2;
    out[t] = G[t].map(p => [p[0] + ox, p[1] + oy, p[2] + oz]);
    if (onAt(t)) { lastOn = t; lastPos = lastPos || {}; lastImg = lastImg || {};
      for (const sd of ['r', 'l']) { const fi = FEET.filter(i => side(i) === sd); if (!fi.some(i => con[t][FEET.indexOf(i)])) continue;
        lastPos[sd] = [fi.reduce((s, i) => s + out[t][i][0], 0) / fi.length, fi.reduce((s, i) => s + out[t][i][2], 0) / fi.length]; if (img) lastImg[sd] = img[sd][t]; } }
  }
  return { G: out, raw: nS ? rawS / nS * fs * 100 : 0, after: nS ? refS / nS * fs * 100 : 0 };
}

/* ---------- step 6: segment model (LaiUhlrich2022 names, OpenCap visualizer) ---------- */
const HAND = ['pisiform', 'lunate', 'scaphoid', 'triquetrum', 'hamate', 'capitate', 'trapezoid', 'trapezium', 'metacarpal2', 'index_proximal', 'index_medial', 'index_distal', 'metacarpal3', 'middle_proximal', 'middle_medial', 'middle_distal', 'metacarpal4', 'ring_proximal', 'ring_medial', 'ring_distal', 'metacarpal5', 'little_proximal', 'little_medial', 'little_distal', 'metacarpal1', 'thumb_proximal', 'thumb_distal'];
const BODY = { // mass (kg, model), mass centre (m, body frame), geometry
  pelvis: [11.777, [-0.0707, 0, 0], ['r_pelvis.vtp', 'l_pelvis.vtp', 'sacrum.vtp']],
  torso: [26.8266, [-0.03, 0.32, 0], ['hat_spine.vtp', 'hat_jaw.vtp', 'hat_skull.vtp', 'hat_ribs_scap.vtp']],
};
for (const s of ['r', 'l']) {
  const z = s === 'r' ? 1 : -1;
  Object.assign(BODY, {
    ['femur_' + s]: [9.3014, [0, -0.17, 0], ['femur_' + s + '.vtp']],
    ['tibia_' + s]: [3.7075 + 0.0862, [0, -0.1867, 0], ['tibia_' + s + '.vtp', s + '_fibula.vtp']],
    ['talus_' + s]: [0.1, [0, 0, 0], [s + '_talus.vtp']],
    ['calcn_' + s]: [1.25, [0.1, 0.03, 0], [s + '_foot.vtp']],
    ['toes_' + s]: [0.2166, [0.0346, 0.006, -0.0175 * z], [s + '_bofoot.vtp']],
    ['humerus_' + s]: [2.0325, [0, -0.164502, 0], ['humerus_' + s + 'v.vtp']],
    ['ulna_' + s]: [0.6075, [0, -0.120525, 0], ['ulna_' + s + 'v.vtp']],
    ['radius_' + s]: [0.6075, [0, -0.120525, 0], ['radius_' + s + 'v.vtp']],
    ['hand_' + s]: [0.4575, [0, -0.068095, 0], HAND.map(h => h + '_' + s + 'vs.vtp')],
  });
}
const MODEL_MASS = Object.values(BODY).reduce((s, b) => s + b[0], 0);
const LM = { r: { sh: 12, el: 14, wr: 16, hip: 24, kn: 26, an: 28, he: 30, to: 32 }, l: { sh: 11, el: 13, wr: 15, hip: 23, kn: 25, an: 27, he: 29, to: 31 } };

/* forearm: the radius sits pronated on the ulna (mean offset from the OpenCap LaiUhlrich2022 reference trial); the palm direction
   (index and little-finger knuckles, from the model's metacarpal geometry) then sets the pronation angle */
const ROFF = { r: [[-0.0564, 0.0577, 0.9922], [0.0616, 0.9966, -0.054], [-0.9919, 0.0581, -0.0598]], l: [[-0.0773, 0.0589, -0.9888], [0.0628, 0.9966, 0.0537], [0.9885, -0.058, -0.0807]] };
const KNUCK = { r: { idx: [0.00598, -0.10004, 0.01779], lit: [-0.00042, -0.08418, -0.0372] }, l: { idx: [0.00598, -0.10004, -0.01779], lit: [-0.00042, -0.08418, 0.0372] } };
const rotAx = (v, a, c, s) => add(add(mul(v, c), mul(cross(a, v), s)), mul(a, dot(a, v) * (1 - c)));
function forearmFrames(Ru, p, k) {
  const M = ROFF[k]; let Rr = [0, 1, 2].map(j => add(add(mul(Ru[0], M[0][j]), mul(Ru[1], M[1][j])), mul(Ru[2], M[2][j])));
  Rr = frameFrom(Rr[1], Rr[2]);
  const ix = p[k === 'r' ? 20 : 19], lt = p[k === 'r' ? 18 : 17], a = Ru[1];
  if (ix && lt) { const o = orth(sub(ix, lt), a), w = orth(app(Rr, sub(KNUCK[k].idx, KNUCK[k].lit)), a);
    if (len(o) > 0.012 && len(w) > 1e-6) { const on = unit(o), wn = unit(w), ph = Math.atan2(dot(a, cross(wn, on)), dot(wn, on)), c = Math.cos(ph), s = Math.sin(ph);
      Rr = frameFrom(rotAx(Rr[1], a, c, s), rotAx(Rr[2], a, c, s)); } }
  return Rr;
}
function frameFrom(y, zHint) { // y exact, z from hint made orthogonal, x = y × z
  y = unit(y); let z = orth(zHint, y); if (len(z) < 1e-6) z = orth([0, 0, 1], y); z = unit(z); const x = cross(y, z); return [x, y, z];
}
function blendAxis(base, extra, w) { return unit(add(mul(base, 1 - w), mul(extra, w))); }
function segmentScales(G) {
  const L = (a, b) => med(G.filter(Boolean).map(f => len(sub(f[a], f[b]))));
  const s = { pelvis: Math.min(1.3, Math.max(0.8, (L(23, 24) || 0.155) / 0.15452)) };
  for (const k of ['r', 'l']) { const m = LM[k];
    s['femur_' + k] = (L(m.hip, m.kn) || 0.41) / 0.4096; s['tibia_' + k] = (L(m.kn, m.an) || 0.4) / 0.40;
    s['foot_' + k] = (L(m.he, m.to) || 0.24) / 0.24; s['humerus_' + k] = (L(m.sh, m.el) || 0.286) / 0.2863;
    s['forearm_' + k] = (L(m.el, m.wr) || 0.236) / 0.2358; }
  /* pelvis size: video hip points sit outside the true hip joint centres, so the hip width over-sizes the pelvis; the leg bones give a steadier body scale */
  const leg = med([s.femur_r, s.femur_l, s.tibia_r, s.tibia_l].filter(v => v > 0.5 && v < 2));
  if (leg) s.pelvis = Math.min(1.3, Math.max(0.8, 0.7 * leg + 0.3 * s.pelvis));
  return s;
}
/* small fixed rotations that line the landmark-built frames up with the model's own body frames (measured on the OpenCap reference trial:
   tibia ≈ 8° axial, pelvis ≈ 4° tilt, ulna ≈ 5°); C[i][j] = our axis i · model axis j */
const FIX = {
  pelvis: [[0.9973, -0.0739, 0.0006], [0.0739, 0.9972, 0.0054], [-0.001, -0.0053, 1]],
  tibia_r: [[0.9907, -0.0248, 0.1339], [0.025, 0.9997, 0], [-0.1339, 0.0033, 0.991]], tibia_l: [[0.9902, -0.0248, -0.1372], [0.025, 0.9997, 0], [0.1371, -0.0034, 0.9905]],
  ulna_r: [[0.9996, -0.0245, 0.0107], [0.0253, 0.9964, -0.0811], [-0.0086, 0.0813, 0.9967]], ulna_l: [[0.999, -0.0228, -0.0397], [0.0259, 0.9965, 0.0799], [0.0377, -0.0809, 0.996]],
  /* foot bones: the same heel-to-toe line, pitched like the model's talus, calcaneus and toe bones (symmetric part of the reference-trial offset) */
  ...Object.fromEntries([['talus', 0.051], ['calcn', 0.076], ['toes', 0.169]].flatMap(([n, sn]) => { const c = Math.sqrt(1 - sn * sn), M = [[c, -sn, 0], [sn, c, 0], [0, 0, 1]]; return [[n + '_r', M], [n + '_l', M]]; })) };
const fixR = (R, C) => { const X = [0, 1, 2].map(j => add(add(mul(R[0], C[0][j]), mul(R[1], C[1][j])), mul(R[2], C[2][j]))); return frameFrom(X[1], X[2]); };
const TORSO_TH = -Math.atan2(0.017, 0.3515);
/* joint centres of the LaiUhlrich2022 model (parent body frame, metres) */
const JL = { back: [-0.1007, 0.0815, 0], hip: z => [-0.056276, -0.07849, 0.07726 * z], acrom: z => [-0.017, 0.3515, 0.17 * z], elbow: z => [0.013144, -0.286273, -0.009595 * z], radio: z => [-0.006727, -0.013007, 0.026083 * z], wrist: z => [-0.008797, -0.235841, 0.01361 * z] };
function bodiesAt(p, S, torsoScale) {
  const B = {}, Rp = frameFrom(sub(mid(p[11], p[12]), mid(p[23], p[24])), sub(p[24], p[23]));
  const Op = sub(mid(p[23], p[24]), app(Rp, mul([-0.056276, -0.07849, 0], S.pelvis)));
  B.pelvis = { O: Op, R: Rp, s: S.pelvis };
  const Ot = add(Op, app(Rp, mul([-0.1007, 0.0815, 0], S.pelvis)));
  const Rt0 = frameFrom(sub(mid(p[11], p[12]), Ot), sub(p[12], p[11])), ca = Math.cos(TORSO_TH), sa = Math.sin(TORSO_TH);
  const Rt = frameFrom(add(mul(Rt0[0], -sa), mul(Rt0[1], ca)), Rt0[2]); // model shoulder centre (-0.017, 0.3515) now points at the real shoulder centre
  B.torso = { O: Ot, R: Rt, s: torsoScale };
  for (const k of ['r', 'l']) {
    const m = LM[k], zs = k === 'r' ? 1 : -1;
    const a = unit(sub(p[m.hip], p[m.kn])), b = unit(sub(p[m.kn], p[m.an])), kc = cross(b, a);
    const kAx = blendAxis(unit(orth(Rp[2], a)), unit(kc), Math.min(1, len(kc) / 0.34));
    const Rf = frameFrom(a, kAx); B['femur_' + k] = { O: p[m.hip], R: Rf, s: S['femur_' + k] };
    const Rtb = frameFrom(b, Rf[2]); B['tibia_' + k] = { O: p[m.kn], R: Rtb, s: S['tibia_' + k] };
    const fx = unit(sub(p[m.to], p[m.he])), fz = unit(orth(Rtb[2], fx)), Rft = [fx, cross(fz, fx), fz], sf = S['foot_' + k];
    B['talus_' + k] = { O: p[m.an], R: Rft, s: sf };
    const Oc = add(p[m.an], app(Rft, mul([-0.04877, -0.04195, 0.00792 * zs], sf)));
    B['calcn_' + k] = { O: Oc, R: Rft, s: sf };
    B['toes_' + k] = { O: add(Oc, app(Rft, mul([0.1788, -0.002, 0.00108 * zs], sf))), R: Rft, s: sf };
    const ua = unit(sub(p[m.sh], p[m.el])), fa = unit(sub(p[m.el], p[m.wr])), ec = cross(ua, fa);
    const eAx = blendAxis(unit(orth(Rt[2], ua)), unit(ec), Math.min(1, len(ec) / 0.34));
    const Rh = frameFrom(ua, eAx); B['humerus_' + k] = { O: p[m.sh], R: Rh, s: S['humerus_' + k] };
    const Ru = frameFrom(fa, Rh[2]), sfa = S['forearm_' + k];
    B['ulna_' + k] = { O: p[m.el], R: Ru, s: sfa };
    const Rr = forearmFrames(Ru, p, k);
    B['radius_' + k] = { O: add(p[m.el], app(Ru, mul([-0.006727, -0.013007, 0.026083 * zs], sfa))), R: Rr, s: sfa };
    B['hand_' + k] = { O: p[m.wr], R: Rr, s: sfa };
  }
  for (const n in FIX) B[n].Rv = fixR(B[n].R, FIX[n]); // display / export frames only; kinetics keep R
  { // display / export positions (Ov): a connected chain like OpenSim, so the spine sits on the sacrum and the arms sit in the shoulder sockets
    const at = (b, v, sc) => add(b.Ov || b.O, app(b.Rv || b.R, mul(v, sc ?? b.s))), P = B.pelvis;
    B.torso.Ov = at(P, JL.back, S.pelvis);
    for (const k of ['r', 'l']) { const z = k === 'r' ? 1 : -1;
      const F = B['femur_' + k]; F.Ov = at(P, JL.hip(z), S.pelvis);
      F.Rv = frameFrom(sub(F.Ov, p[LM[k].kn]), F.R[2]); // thigh drawn from the model hip centre to the knee, so it meets the shin
      B['humerus_' + k].Ov = at(B.torso, JL.acrom(z));
      B['ulna_' + k].Ov = at(B['humerus_' + k], JL.elbow(z));
      B['radius_' + k].Ov = at(B['ulna_' + k], JL.radio(z), B['ulna_' + k].s);
      B['hand_' + k].Ov = at(B['radius_' + k], JL.wrist(z), B['radius_' + k].s); } }
  for (const k of ['r', 'l']) { // patella (display): position and tilt follow knee flexion, fitted to the OpenCap reference trial
    const F = B['femur_' + k].R, Tb = B['tibia_' + k].Rv, th = Math.max(0, Math.atan2(dot(Tb[1], F[0]), dot(Tb[1], F[1]))), sf = B['femur_' + k].s;
    const ph = -0.109 + 0.625 * th + 0.154 * th * th, c = Math.cos(ph), sn = Math.sin(ph);
    const R = [sub(mul(F[0], c), mul(F[1], sn)), add(mul(F[1], c), mul(F[0], sn)), F[2]];
    B['patella_' + k] = { O: add(B['femur_' + k].Ov || B['femur_' + k].O, app(F, mul([0.0476 - 0.0347 * th - 0.0038 * th * th, -0.4179 - 0.0554 * th + 0.0251 * th * th, 0], sf))), R, s: sf }; }
  for (const n in B) if (BODY[n]) B[n].com = add(B[n].O, app(B[n].R, mul(BODY[n][1], B[n].s)));
  return B;
}
const eulerXYZ = R => { // body-fixed XYZ (Simbody / THREE 'XYZ'); R columns = body axes
  const r02 = R[2][0], r12 = R[2][1], r22 = R[2][2], r01 = R[1][0], r00 = R[0][0];
  return [Math.atan2(-r12, r22), Math.asin(Math.max(-1, Math.min(1, r02))), Math.atan2(-r01, r00)]; };
const relZXY = (Rp, Rc) => { // child in parent, body-fixed Z-X-Y (OpenSim CustomJoint order)
  const M = [0, 1, 2].map(i => [0, 1, 2].map(j => dot(Rp[i], Rc[j]))); // M[i][j] = parent_i · child_j
  return [Math.atan2(-M[0][1], M[1][1]), Math.asin(Math.max(-1, Math.min(1, M[2][1]))), Math.atan2(-M[2][0], M[2][2])]; };

/* ---------- step 7-8: kinetics ---------- */
function kinetics(G, B, fs, fc, massKg, heightM, fl, still, down, shareImg, view) {
  const N = G.length, k = massKg / MODEL_MASS, names = Object.keys(BODY);
  const segCom = (Bt, list) => { if (!Bt) return null; let m = 0, c = [0, 0, 0]; for (const n of list) { m += BODY[n][0]; c = add(c, mul(Bt[n].com, BODY[n][0])); } return mul(c, 1 / m); };
  const segMass = list => list.reduce((s, n) => s + BODY[n][0], 0) * k;
  const groups = {}; for (const s of ['r', 'l']) { groups['foot_' + s] = ['talus_' + s, 'calcn_' + s, 'toes_' + s]; groups['shank_' + s] = ['tibia_' + s]; groups['thigh_' + s] = ['femur_' + s]; }
  groups.all = names;
  const acc = {}, pos = {};
  /* accelerations come from a double derivative of video positions, so they are filtered at 6 Hz; only the first 0.15 s after a landing
     keeps the activity cut-off, so short landing peaks are not flattened */
  const fLo = Math.min(fc, 6), hiW = new Array(N).fill(0);
  if (fl && fc > fLo) for (let t = 1; t < N; t++) if (fl[t - 1] && !fl[t]) for (let k = 0; k < Math.round(0.15 * fs) && t + k < N; k++) hiW[t + k] = 1;
  const hiS = lp(hiW, 4, fs).map(v => Math.max(0, Math.min(1, v || 0)));
  const accOf = (P, c) => lpVec(accel(lpVec(P, c, fs), fs), c, fs);
  for (const g in groups) { pos[g] = B.map(Bt => segCom(Bt, groups[g])); const lo = accOf(pos[g], fLo), hi = fc > fLo ? accOf(pos[g], fc) : lo;
    acc[g] = lo.map((a, t) => a && hi[t] ? add(mul(a, 1 - hiS[t]), mul(hi[t], hiS[t])) : a); }
  /* the camera's depth axis: positions there are a model guess, so their second derivative is mostly noise; keep only slow (1.5 Hz) acceleration on it */
  const dA = view === 'front' ? 0 : view === 'side' ? 2 : -1;
  if (dA >= 0) for (const g in groups) { const sl = accOf(pos[g], 1.5); acc[g] = acc[g].map((a, t) => { if (!a || !sl[t]) return a; const b = a.slice(); b[dA] = sl[t][dA]; return b; }); }
  const W = massKg * G0, out = { grf: { r: [], l: [] }, cop: { r: [], l: [] } };
  const footC = (f, s) => { const m = LM[s]; return mid(f[m.he], f[m.to]); };
  const inC = (f, g, s) => { const m = LM[s]; const lo = Math.min(f[m.he][1], f[m.to][1]); const v = g ? Math.hypot(...sub(mid(f[m.he], f[m.to]), mid(g[m.he], g[m.to])).filter((_, i) => i !== 1)) * fs : 0; return lo < 0.06 && v < 0.6; };
  const wR = [], cR = [], cL = [], Ftot = [];
  for (let t = 0; t < N; t++) {
    const f = G[t]; if (!f || !acc.all[t]) { wR.push(null); Ftot.push(null); cR.push(false); cL.push(false); continue; }
    let F = mul(add(acc.all[t], [0, G0, 0]), massKg); F[1] = Math.max(0, F[1]);
    const h = Math.hypot(F[0], F[2]), lim = 0.8 * F[1]; if (h > lim) { F[0] *= lim / h; F[2] *= lim / h; }
    let r = inC(f, G[t - 1], 'r'), l = inC(f, G[t - 1], 'l');
    if (down && down.r[t] != null && down.l[t] != null) { r = down.r[t]; l = down.l[t]; } // the camera image shows which feet are on the floor
    if (still && still[t]) { r = true; l = true; }
    if (!r && !l && F[1] > 0.3 * W) { if (Math.min(f[30][1], f[32][1]) < Math.min(f[29][1], f[31][1])) r = true; else l = true; }
    const com = pos.all[t];
    const dR = Math.hypot(com[0] - footC(f, 'r')[0], com[2] - footC(f, 'r')[2]), dL = Math.hypot(com[0] - footC(f, 'l')[0], com[2] - footC(f, 'l')[2]);
    wR.push(r && l ? dL / ((dL + dR) || 1) : r ? 1 : l ? 0 : 0.5); Ftot.push(r || l ? F : [0, 0, 0]); cR.push(r); cL.push(l);
  }
  /* centre of pressure from the body's own motion (zero-moment point): the ground force must pass under the COM, shifted by the COM acceleration
     (x_cop = x_com - h * a_x / (g + a_y)); it is then kept inside each foot that is on the ground, and the left/right split follows from where it lies */
  const FW = 0.045; // half foot width, m
  const footCop = (f, s, z) => { const m = LM[s], he = [f[m.he][0], 0, f[m.he][2]], to = [f[m.to][0], 0, f[m.to][2]], ax = sub(to, he), L = len(ax) || 0.2, u = mul(ax, 1 / L), lat = [-u[2], 0, u[0]];
    const hd = f[m.he][1] < 0.05, td = f[m.to][1] < 0.05, lo = hd || !td ? -0.12 : 0.62, hi = td || !hd ? 1.0 : 0.38; // heel-only / toe-only contact
    const d = sub(z, he), a = Math.max(lo * L, Math.min(hi * L, dot(d, u))), b = Math.max(-FW, Math.min(FW, dot(d, lat)));
    return add(add(he, mul(u, a)), mul(lat, b)); };
  /* one camera measures depth worst: from the front (or back) the forward/back position is a guess, from the side the sideways position is.
     On that axis the COP follows a slow (1.5 Hz) COM and ignores its noisy acceleration */
  const slow = lpVec(pos.all, 1.5, fs), apOK = view !== 'front', mlOK = view !== 'side';
  const zmp = [], wZ = [];
  for (let t = 0; t < N; t++) {
    const f = G[t], c0 = pos.all[t], a = acc.all[t]; if (!f || !c0 || !a || !Ftot[t] || !(cR[t] || cL[t])) { zmp.push(null); wZ.push(wR[t]); continue; }
    const c = [apOK ? c0[0] : slow[t][0], c0[1], mlOK ? c0[2] : slow[t][2]];
    const den = Math.max(0.3 * G0, G0 + a[1]), z = [c[0] - (apOK ? c[1] * a[0] / den : 0), 0, c[2] - (mlOK ? c[1] * a[2] / den : 0)]; zmp.push(z);
    if (cR[t] && cL[t] && shareImg && ok(shareImg[t])) wZ.push(wR[t]); // front/back view: the image share already set in wR
    else if (cR[t] && cL[t]) { // left/right share from where the (slow) COM lies between the two feet; the noisier ZMP only moves the COP along each foot
      const pr = footCop(f, 'r', [c[0], 0, c[2]]), pl = footCop(f, 'l', [c[0], 0, c[2]]), d = sub(pr, pl), dd = dot(d, d);
      wZ.push(shareImg && ok(shareImg[t]) ? shareImg[t] : dd > 1e-6 ? Math.max(0, Math.min(1, dot(sub([c[0], 0, c[2]], pl), d) / dd)) : 0.5); }
    else wZ.push(cR[t] ? 1 : 0);
  }
  const wS = lp(wZ, fc, fs).map(v => ok(v) ? Math.max(0, Math.min(1, v)) : v), zS = lpVec(zmp, fc, fs);
  for (let t = 0; t < N; t++) {
    const f = G[t];
    for (const s of ['r', 'l']) {
      if (!f || !Ftot[t]) { out.grf[s].push(null); out.cop[s].push(null); continue; }
      const w = s === 'r' ? wS[t] : 1 - wS[t], con = s === 'r' ? cR[t] : cL[t], m = LM[s];
      const c = zS[t] ? footCop(f, s, zS[t]) : footCop(f, s, mid([f[m.he][0], 0, f[m.he][2]], [f[m.to][0], 0, f[m.to][2]]));
      out.grf[s].push(con ? mul(Ftot[t], w) : [0, 0, 0]); out.cop[s].push(c);
    }
  }
  /* balance: COM height, forward position of the COM and of the extrapolated COM (Hof 2005: XcoM = COM + v / sqrt(g / l)) along the feet, margin of stability */
  const vel = lpVec(deriv(lpVec(pos.all, fc, fs), fs), fc, fs), l0 = med(pos.all.filter(Boolean).map(c => c[1])) * 1.2 || 1.1, w0 = Math.sqrt(G0 / l0);
  const bal = { com_h: [], com_ap: [], xcom_ap: [], mos: [], com_ml: [], xcom_ml: [], mos_ml: [] };
  for (let t = 0; t < N; t++) {
    const f = G[t], c = pos.all[t], v = vel[t]; if (!f || !c) { for (const k in bal) bal[k].push(null); continue; }
    if (!(cR[t] || cL[t])) { bal.com_h.push(c[1] * 100); for (const k in bal) if (k !== 'com_h') bal[k].push(null); continue; } // in the air: no base of support
    const air = k => k >= 0 && k < N && G[k] && (!(cR[k] || cL[k]) || !Ftot[k] || Ftot[k][1] < 0.5 * W), edge = Array.from({ length: Math.max(4, Math.round(0.12 * fs)) }, (_, i) => i + 1).some(d => air(t - d) || air(t + d)); // take-off / landing: speed is not settled
    const he = mid(f[29], f[30]), to = mid(f[31], f[32]), ax = [to[0] - he[0], 0, to[2] - he[2]], L = len(ax) || 0.2, u = mul(ax, 1 / L);
    const fr = q => (dot(sub([q[0], 0, q[2]], [he[0], 0, he[2]]), u) / L) * 100, x = v ? add(c, mul(v, 1 / w0)) : c, xa = fr(x);
    bal.com_h.push(c[1] * 100); bal.com_ap.push(apOK ? fr(c) : null); bal.xcom_ap.push(edge || !apOK ? null : xa); bal.mos.push(edge || !apOK ? null : Math.min(xa, 100 - xa) * L / 100 * 100);
    /* side to side: 0 = outer edge of the left foot, 100 = outer edge of the right foot (both feet on the ground) */
    /* side to side: % from the left foot centre (0) to the right foot centre (100); 50 = weight shared evenly */
    const zl = (f[27][2] + f[29][2] + f[31][2]) / 3, zr = (f[28][2] + f[30][2] + f[32][2]) / 3, wd = zr - zl;
    if (mlOK && cR[t] && cL[t] && wd > 0.06) { const sI = shareImg && ok(shareImg[t]) ? shareImg[t] * 100 : null; bal.com_ml.push(sI ?? (c[2] - zl) / wd * 100); bal._wd = bal._wd || []; bal._wd[t] = wd; bal.xcom_ml.push(edge ? null : 'v'); bal.mos_ml.push(edge ? null : 'v'); }
    else { bal.com_ml.push(null); bal.xcom_ml.push(null); bal.mos_ml.push(null); }
  }
  // inverse dynamics (segment angular inertia neglected)
  const mom = {};
  for (const s of ['r', 'l']) {
    const m = LM[s], chain = { ankle: ['foot_' + s], knee: ['foot_' + s, 'shank_' + s], hip: ['foot_' + s, 'shank_' + s, 'thigh_' + s] };
    const J = { ankle: m.an, knee: m.kn, hip: m.hip };
    for (const j in chain) {
      mom[j + '_' + s] = G.map((f, t) => {
        if (!f || !out.grf[s][t] || !B[t]) return null;
        const Jp = f[J[j]]; let M = mul(cross(sub(out.cop[s][t], Jp), out.grf[s][t]), -1);
        for (const g of chain[j]) M = add(M, cross(sub(pos[g][t], Jp), mul(add(acc[g][t], [0, G0, 0]), segMass(groups[g]))));
        return M;
      });
    }
  }
  // projection axes from slowly-varying (2 Hz) segment axes, so small orientation noise does not leak sagittal moments into the frontal plane
  const axis = (name, i) => lpVec(B.map(b => b ? b[name].R[i] : null), 2, fs).map(v => v ? unit(v) : null);
  const pick = (arr, ax, fn) => arr.map((M, t) => M && ax[t] ? fn(M, ax[t]) : null);
  const K = {}, zP = axis('pelvis', 2);
  for (const [s, S] of [['r', 'R'], ['l', 'L']]) {
    const zT = axis('tibia_' + s, 2), xT = axis('tibia_' + s, 0);
    K['grf_' + S] = out.grf[s].map(F => F ? F[1] / W : null);
    K['ankle_mom_' + S] = pick(mom['ankle_' + s], zT, (M, a) => -dot(M, a) / massKg);
    K['knee_mom_' + S] = pick(mom['knee_' + s], zT, (M, a) => dot(M, a) / massKg);
    K['hip_mom_' + S] = pick(mom['hip_' + s], zP, (M, a) => -dot(M, a) / massKg);
    K['kam_' + S] = pick(mom['knee_' + s], xT, (M, a) => (s === 'r' ? -1 : 1) * dot(M, a) / (W * heightM) * 100);
  }
  for (const k in K) if (k.includes('mom') || k.includes('kam')) K[k] = lp(K[k], Math.min(fc, 4), fs); // inverse dynamics amplifies noise
  { // extrapolated side-to-side COM from the speed of the side-to-side position (same % units), margin to the outer foot edge in cm
    const mS = lp(bal.com_ml, 4, fs); bal.com_ml = bal.com_ml.map((x, t) => x == null || !ok(mS[t]) ? x : mS[t]); // image foot points jitter: 4 Hz
    const v = deriv(bal.com_ml.map(x => x == null ? null : [x, 0, 0]), fs).map(q => q ? q[0] : null), vS = lp(v, 4, fs);
    for (let t = 0; t < N; t++) { if (bal.xcom_ml[t] !== 'v') continue; const xm = bal.com_ml[t] + (ok(vS[t]) ? vS[t] : 0) / w0, wd = bal._wd[t];
      bal.xcom_ml[t] = xm; bal.mos_ml[t] = (Math.min(xm, 100 - xm) / 100 * wd + FW) * 100; }
    delete bal._wd; }
  Object.assign(K, bal);
  return { K, grf: out.grf, cop: out.cop, com: pos.all, zmp: zS };
}

/* ---------- v4: biomechanically constrained skeleton (constant segment lengths, like an OpenSim model) ---------- */
const BONES_C = [[23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [27, 31], [28, 30], [28, 32], [11, 13], [13, 15], [12, 14], [14, 16]];
function boneLengths(W) {
  const L = {}, cv = [];
  const all = [...BONES_C, [23, 24], [11, 12]];
  for (const [a, b] of all) { const v = W.filter(Boolean).map(w => len(sub(w[a], w[b]))); const m = med(v) || 0; L[a + '-' + b] = m;
    if (m && v.length > 3) { const sd = Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length); cv.push(sd / m); } }
  L.torso = med(W.filter(Boolean).map(w => len(sub(mid(w[11], w[12]), mid(w[23], w[24]))))) || 0.5;
  return { L, cv: cv.length ? cv.reduce((s, x) => s + x, 0) / cv.length : 0 };
}
function constrain(w, L) {
  const o = w.map(p => p.slice()), setLen = (a, b, l) => { const d = unit(sub(w[b], w[a])); const np = add(o[a], mul(d, l)); const sh = sub(np, o[b]); return sh; };
  const shiftIdx = (ids, sh) => { for (const i of ids) for (let k = 0; k < 3; k++) o[i][k] += sh[k]; };
  const mH = mid(w[23], w[24]), hv = mul(unit(sub(w[24], w[23])), L['23-24'] / 2);
  o[23] = [...sub(mH, hv), w[23][3]]; o[24] = [...add(mH, hv), w[24][3]];
  const mS = mid(w[11], w[12]), nS = add(mH, mul(unit(sub(mS, mH)), L.torso)), shT = sub(nS, mS);
  shiftIdx([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22], shT);
  const sv = mul(unit(sub(w[12], w[11])), L['11-12'] / 2);
  const s11 = sub(sub(nS, sv), o[11]), s12 = sub(add(nS, sv), o[12]);
  shiftIdx([11, 13, 15, 17, 19, 21], s11); shiftIdx([12, 14, 16, 18, 20, 22], s12);
  const chain = [[23, 25, [25, 27, 29, 31]], [25, 27, [27, 29, 31]], [27, 29, [29]], [27, 31, [31]], [24, 26, [26, 28, 30, 32]], [26, 28, [28, 30, 32]], [28, 30, [30]], [28, 32, [32]],
    [11, 13, [13, 15, 17, 19, 21]], [13, 15, [15, 17, 19, 21]], [12, 14, [14, 16, 18, 20, 22]], [14, 16, [16, 18, 20, 22]]];
  for (const [a, b, ids] of chain) { const l = L[a + '-' + b]; if (l) shiftIdx(ids, setLen(a, b, l)); }
  return o;
}

/* ---------- v4: estimated muscle–tendon forces (single-muscle moment-arm model) ---------- */
function ptArm(kneeDeg) { // patellar tendon moment arm (m) vs knee flexion, adult average
  const T = [[0, 0.040], [30, 0.048], [60, 0.044], [90, 0.037], [120, 0.032], [150, 0.030]], k = Math.max(0, Math.min(150, kneeDeg || 0));
  for (let i = 1; i < T.length; i++) if (k <= T[i][0]) { const [a, b] = [T[i - 1], T[i]]; return a[1] + (b[1] - a[1]) * (k - a[0]) / (b[0] - a[0]); }
  return 0.030;
}
function muscleForces(K, massKg, heightM) {
  const W = massKg * G0, hs = heightM / 1.75, o = {};
  for (const S of ['L', 'R']) {
    o['quad_' + S] = K['knee_mom_' + S].map((m, i) => ok(m) ? Math.max(0, m * massKg) / (ptArm(K['knee_' + S][i]) * hs) / W : null);
    o['achilles_' + S] = K['ankle_mom_' + S].map(m => ok(m) ? Math.max(0, m * massKg) / (0.05 * hs) / W : null);
    o['hipext_' + S] = K['hip_mom_' + S].map(m => ok(m) ? Math.max(0, m * massKg) / (0.065 * hs) / W : null);
  }
  return o;
}

/* ---------- v4: jumps (flight phase from foot height) ---------- */
function flightFrames(G, fs) { // a run counts when both feet are clearly up (> 5 cm), then its edges extend to where the lowest foot point leaves / reaches ~1.5 cm
  const S = lpPts(G, 8, fs), lo = S.map(f => f ? Math.min(...FEET.map(i => f[i][1])) : null), fl = lo.map(v => ok(v) && v > 0.05);
  const out = fl.slice();
  for (let i = 0; i < fl.length; i++) if (fl[i]) { let a = i; while (a > 0 && ok(lo[a - 1]) && lo[a - 1] > 0.015 && !out[a - 1]) { out[a - 1] = true; a--; }
    let b = i; while (b < fl.length - 1 && ok(lo[b + 1]) && lo[b + 1] > 0.015 && !out[b + 1]) { out[b + 1] = true; b++; } }
  return out;
}
function jumpMetrics(G, K, fl, fs) {
  const runs = []; let st = -1;
  fl.forEach((v, i) => { if (v && st < 0) st = i; if ((!v || i === fl.length - 1) && st >= 0) { const e = v ? i : i - 1; if (e - st + 1 >= Math.max(3, Math.round(0.1 * fs))) runs.push([st, e]); st = -1; } });
  const com = G.map(f => f ? (f[23][1] + f[24][1]) / 2 : null), base = med(com.slice(0, Math.max(5, Math.round(fs * 0.5)))) || 0;
  const tot = K.grf_L.map((v, i) => ok(v) && ok(K.grf_R[i]) ? v + K.grf_R[i] : null);
  return runs.map(([a, b], n) => {
    const ft = (b - a + 1) / fs, hFt = G0 * ft * ft / 8, pk = Math.max(...com.slice(a, b + 1).filter(ok));
    let c0 = a - 1; while (c0 > 0 && !fl[c0 - 1] && a - c0 < fs * 1.5) c0--;
    const prevFlight = n > 0 && (a - runs[n - 1][1]) / fs < 1.0, ct = prevFlight ? (a - runs[n - 1][1] - 1) / fs : null;
    const land = tot.slice(b + 1, b + 1 + Math.round(0.35 * fs)).filter(ok);
    return { takeoff: +(a / fs).toFixed(3), flight: +ft.toFixed(3), heightFT: +(hFt * 100).toFixed(1), heightCOM: +((pk - base) * 100).toFixed(1),
      contact: ct != null ? +ct.toFixed(3) : null, rsi: ct ? +((hFt) / ct).toFixed(2) : null, landingGRF: land.length ? +Math.max(...land).toFixed(2) : null };
  });
}

/* front or back view: the camera sees side-to-side lean directly. A level camera's vertical is gravity, so the sideways lean of the
   hips over the feet in the image corrects the small sideways tilt that the 3D up-direction picks up from the pose model */
function rollFix(G, F, asp) {
  const d = [];
  G.forEach((g, t) => { const n = F[t] && F[t].n; if (!g || !n) return;
    const s = n[24][0] < n[23][0] ? -1 : 1; // facing the camera: the right hip is on the image's left
    const hi = mid(n[23], n[24]), an = mid(n[27], n[28]), dy = an[1] - hi[1]; if (dy < 0.05) return;
    const a2 = Math.atan2(s * (hi[0] - an[0]) * asp, dy), h3 = mid(g[23], g[24]), a3d = mid(g[27], g[28]), a3 = Math.atan2(h3[2] - a3d[2], h3[1] - a3d[1]);
    d.push(a2 - a3); });
  const th = med(d); if (th == null || Math.abs(th) > 0.35) return { G, roll: 0 };
  const c = Math.cos(th), sn = Math.sin(th);
  return { G: G.map(g => g ? g.map(p => [p[0], -p[2] * sn + p[1] * c, p[2] * c + p[1] * sn]) : null), roll: th * 180 / Math.PI };
}

/* ---------- main ---------- */
function camStage(d, opt = {}) { // per-camera: scaled, length-constrained pose + smoothed root (camera frame, metres, y down)
  const heightM = opt.heightM || 1.75, fovDeg = opt.fovDeg || d.fovDeg || 64, fov = fovDeg * Math.PI / 180; // manual override > detected from the video > phone main camera
  const F = d.frames, fs = d.fps || 30, asp = d.aspect || 1;
  const footY = f => Math.max(...FEET.map(i => f[i][1]));
  const first = F.filter(f => f.w).slice(0, 15);
  const estW = med(first.map(f => footY(f.w) - f.w[0][1])) || 1.5, sf = heightM / (estW + 0.11);
  const fpx = Math.max(asp, 1) / 2 / Math.tan(fov / 2);
  // 1 scaled world pose -> constant segment lengths
  const Wsc = F.map(f => f.w ? f.w.map(p => [p[0] * sf, p[1] * sf, p[2] * sf, ok(p[3]) ? p[3] : 1]) : null);
  const bl = boneLengths(Wsc), Wc = Wsc.map(w => w ? constrain(w, bl.L) : null);
  // 2 depth per frame, outlier rejection, temporal smoothing (depth changes slowly)
  let Ts = F.map((f, t) => Wc[t] && f.n ? solveRoot(Wc[t].map(p => [p[0] / sf, p[1] / sf, p[2] / sf, p[3]]), f.n, sf, asp, fpx) : null);
  const depthOK = Ts.filter(Boolean).length; let rejected = 0;
  const z = Ts.map(T => T ? T[2] : null), h = Math.round(fs / 2);
  Ts = Ts.map((T, i) => { if (!T) return null; const m = med(z.slice(Math.max(0, i - h), i + h + 1)); if (m != null && Math.abs(T[2] - m) > 0.4) { rejected++; return null; } return T; });
  const Tx = lp(Ts.map(T => T ? T[0] : null), 8, fs), Ty = lp(Ts.map(T => T ? T[1] : null), 8, fs), Tz = lp(Ts.map(T => T ? T[2] : null), 2, fs);
  const X = Wc.map((w, t) => w && ok(Tx[t]) ? w.map(p => [p[0] + Tx[t], p[1] + Ty[t], p[2] + Tz[t], p[3]]) : null);
  return { F, fs, asp, fpx, sf, bl, Wc, Tx, Ty, Tz, X, depthOK, rejected, fovDeg };
}
function analyse(d, opt = {}) {
  const heightM = opt.heightM || 1.75, massKg = opt.massKg || 70;
  const cs = camStage(d, opt), { F, fs, sf, bl, Wc, Tx, Ty, Tz, depthOK, rejected } = cs, N = F.length;
  const P = Wc.map((w, t) => { if (!w) return null; const T = ok(Tx[t]) ? [Tx[t], Ty[t], Tz[t]] : [0, 0, 3];
    return w.map(p => [p[0] + T[0], -(p[1] + T[1]), -(p[2] + T[2])]); }); // camera -> Y up
  const al = alignGround(P, fs);
  let G = al.G;
  let act = opt.act || 'auto'; const auto = act === 'auto'; if (auto) act = classify(angleSeries(G), fs);
  const gp = F.some(f => f && f.n) && !d.multi ? groundPin(G, F, fs, d.aspect || 1) : { G, pinned: 0, still: null }; G = gp.G;
  const vd0 = d.multi ? null : med(Wc.filter(Boolean).map(w => { const l = sub(w[24], w[23]); return Math.atan2(Math.abs(l[2]), Math.abs(l[0])) * 180 / Math.PI; }));
  let roll = 0; if (vd0 != null && vd0 < 20) { const rf = rollFix(G, F, d.aspect || 1); G = rf.G; roll = rf.roll; }
  const ref = refineFeet(G, fs, gp.still, gp.plant, gp.img);
  const fl = flightFrames(ref.G, fs), nFlight = fl.filter(Boolean).length; // includes extended edges
  if (auto && nFlight >= Math.max(3, Math.round(0.1 * fs))) act = 'jump';
  const fc = ACT[act].fc;
  G = lpPts(ref.G, fc, fs);
  /* the axis a single camera sees as depth carries most of the noise: smooth it at 3 Hz (front/back view: forward-back; side view: sideways) */
  const dAx = d.multi || vd0 == null ? -1 : vd0 < 20 ? 0 : vd0 > 70 ? 2 : -1;
  if (dAx >= 0) { const Sd = lpPts(ref.G, Math.min(fc, 3), fs); G = G.map((f, t) => f && Sd[t] ? f.map((p, i) => { const q = p.slice(); q[dAx] = Sd[t][i][dAx]; return q; }) : f); }
  const S = segmentScales(G);
  const torsoScale = med(G.filter(Boolean).map(p => { const b = bodiesAt(p, S, 1); return len(sub(mid(p[11], p[12]), b.torso.O)) / 0.352; })) || 1;
  const B = G.map(p => p ? bodiesAt(p, S, torsoScale) : null);
  /* camera view: angle between the camera and the athlete's facing direction (0° = front or back, 90° = side). A single camera
     measures depth worst, so a straight front view loses forward/back motion (squat, jump, sprint) and a straight side view loses sideways motion */
  const viewDeg = vd0, view = viewDeg == null ? null : viewDeg < 20 ? 'front' : viewDeg > 70 ? 'side' : 'angled';
  const kin = kinetics(G, B, fs, fc, massKg, heightM, fl, gp.still, gp.down, vd0 != null && vd0 < 25 ? imageShare(F, d.aspect || 1) : null, d.multi ? 'multi' : view);
  const K = { time: F.map(f => f.t), ...angleSeries(G), ...kin.K };
  /* standing calibration (front/back view only): the depth axis is a model guess, and it often gives straight legs 10-20° of flexion.
     If the athlete stands still for the first 0.5 s, those standing knee/hip/ankle angles are taken as neutral (0°), like a lab static trial */
  let calib = null;
  if (view === 'front' && act !== 'walking') { const n0 = Math.round(0.5 * fs), c0 = kin.com.slice(0, n0).filter(Boolean);
    if (c0.length >= n0 * 0.8 && Math.max(...c0.map(c => c[1])) - Math.min(...c0.map(c => c[1])) < 0.02) {
      calib = {}; for (const k of ['knee_L', 'knee_R', 'hip_L', 'hip_R', 'ankle_L', 'ankle_R']) { const m = med(K[k].slice(0, n0).filter(ok)); if (m != null && Math.abs(m) > 2 && Math.abs(m) < 25) calib[k] = +m.toFixed(1); }
      for (const k in calib) { K[k + '_raw'] = K[k]; K[k] = K[k].map(v => ok(v) ? v - calib[k] : v); }
      if (!Object.keys(calib).length) calib = null; } }
  Object.assign(K, muscleForces(K, massKg, heightM));
  const jumps = jumpMetrics(G, K, fl, fs);
  const roots = G.filter(Boolean).map(p => mid(p[23], p[24]));
  const travel = roots.length ? len(sub(roots[roots.length - 1], roots[0])) : 0;
  // data quality 0-100: depth solved, landmark visibility, raw segment-length stability, residual foot slide, frame rate
  const vis = med(F.filter(f => f.w).map(f => [23, 24, 25, 26, 27, 28, 29, 30, 31, 32].reduce((s, i) => s + (ok(f.w[i][3]) ? f.w[i][3] : 1), 0) / 10)) || 0;
  const qc = { depth: Math.min(1, (depthOK - rejected) / Math.max(1, F.filter(f => f.w).length)), vis: Math.min(1, vis), bones: Math.max(0, 1 - bl.cv / 0.15), slide: Math.max(0, 1 - ref.after / 25), fps: Math.min(1, fs / 60) };
  if (d.multi) qc.depth = Math.min(1, qc.depth * (0.8 + 0.1 * d.multi.views)); // triangulated depth
  qc.view = viewDeg == null ? 1 : Math.max(0.4, 1 - Math.max(0, Math.abs(viewDeg - 45) - 15) / 30 * 0.6);
  const quality = Math.round(100 * (0.25 * qc.depth + 0.25 * qc.vis + 0.2 * qc.bones + 0.15 * qc.slide + 0.15 * qc.fps) * (0.55 + 0.45 * qc.view));
  const comH0 = med(kin.com.filter(Boolean).map(c => c[1])) || 1;
  return { K, G, B, com: kin.com, grf: kin.grf, cop: kin.cop, zmp: kin.zmp, comH0, view, roll, calib, act, auto, fc, sf, fs, heightM, massKg, slideRaw: ref.raw, slideRef: ref.after,
    depthPct: N ? depthOK / N * 100 : 0, depthRejected: rejected, tilt: al.tilt, travel, jumps, boneCV: bl.cv, quality, qc,
    viewDeg, view, groundPinned: gp.pinned,
    qualityLabel: quality >= 75 ? 'Good' : quality >= 50 ? 'Fair' : 'Poor', multi: d.multi || null, fovDeg: cs.fovDeg, fovHow: opt.fovDeg ? 'manual' : d.fovHow || (d.fovDeg ? 'video' : 'default') };
}
/* ---------- multi-camera: 2-4 phones filming the same trial ----------
   1 each video -> camera-frame 3D pose (camStage)
   2 time sync: cross-correlation of a view-independent signal (knee + hip flexion angles)
   3 camera positions: rigid alignment (Kabsch) of each view's 3D skeleton to the reference view
   4 triangulation of every joint from the 2D keypoints of all views (weighted DLT)
   5 output = one pose sequence in the reference camera, analysed like a single video */
function sampleAt(arr, times, t) { // linear interpolation of a per-frame value array at time t
  if (t < times[0] || t > times[times.length - 1]) return null; let i = Math.min(times.length - 2, Math.max(0, Math.floor((t - times[0]) / ((times[times.length - 1] - times[0]) / (times.length - 1) || 1))));
  while (i > 0 && times[i] > t) i--; while (i < times.length - 2 && times[i + 1] < t) i++;
  const a = arr[i], b = arr[i + 1], u = (t - times[i]) / ((times[i + 1] - times[i]) || 1); if (a == null || b == null) return u < 0.5 ? a : b; return [a, b, u];
}
function lerpPose(arr, times, t) { const r = sampleAt(arr, times, t); if (!r) return null; if (!Array.isArray(r) || r.length !== 3 || !Array.isArray(r[0])) return r; const [a, b, u] = r;
  return a.map((p, j) => p.map((v, k) => v + (b[j][k] - v) * u)); }
function syncSignal(cs) { const A = angleSeries(cs.Wc.map(w => w ? w.map(p => [p[0], -p[1], -p[2]]) : null)); return A.knee_L.map((v, i) => ok(v) && ok(A.knee_R[i]) ? v + A.knee_R[i] + 0.5 * ((A.hip_L[i] || 0) + (A.hip_R[i] || 0)) : null); }
function findLag(sRef, tRef, s, t, maxLag) { // seconds to add to reference time to get this view's time
  const dt = (tRef[1] - tRef[0]) || 1 / 30, a = interp(sRef), b = interp(s); if (!a || !b) return { lag: 0, r: 0 };
  const mA = a.reduce((x, y) => x + y, 0) / a.length; let best = { lag: 0, r: -2 };
  for (let L = -maxLag; L <= maxLag + 1e-9; L += dt) { let sab = 0, sa = 0, sb = 0, n = 0, mb = 0, vals = [];
    for (let i = 0; i < tRef.length; i++) { const r = sampleAt(b, t, tRef[i] + L); if (r == null) continue; const v = Array.isArray(r) ? r[0] + (r[1] - r[0]) * r[2] : r; vals.push([a[i] - mA, v]); }
    if (vals.length < Math.max(10, tRef.length * 0.4)) continue; mb = vals.reduce((x, y) => x + y[1], 0) / vals.length;
    for (const [x, y] of vals) { sab += x * (y - mb); sa += x * x; sb += (y - mb) ** 2; n++; }
    const r = sab / (Math.sqrt(sa * sb) || 1); if (r > best.r) best = { lag: L, r }; }
  return best;
}
function kabsch(Pa, Pb) { // R, t with R*Pb + t ≈ Pa
  const n = Pa.length, ca = [0, 0, 0], cb = [0, 0, 0]; Pa.forEach(p => { for (let k = 0; k < 3; k++) ca[k] += p[k] / n; }); Pb.forEach(p => { for (let k = 0; k < 3; k++) cb[k] += p[k] / n; });
  const H = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) H[r][c] += (Pb[i][r] - cb[r]) * (Pa[i][c] - ca[c]);
  // polar decomposition by iteration: R = closest rotation to H^T
  let R = [[H[0][0], H[1][0], H[2][0]], [H[0][1], H[1][1], H[2][1]], [H[0][2], H[1][2], H[2][2]]];
  const det = M => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  const inv = M => { const d = det(M) || 1e-12; return [[(M[1][1] * M[2][2] - M[1][2] * M[2][1]) / d, (M[0][2] * M[2][1] - M[0][1] * M[2][2]) / d, (M[0][1] * M[1][2] - M[0][2] * M[1][1]) / d],
    [(M[1][2] * M[2][0] - M[1][0] * M[2][2]) / d, (M[0][0] * M[2][2] - M[0][2] * M[2][0]) / d, (M[0][2] * M[1][0] - M[0][0] * M[1][2]) / d],
    [(M[1][0] * M[2][1] - M[1][1] * M[2][0]) / d, (M[0][1] * M[2][0] - M[0][0] * M[2][1]) / d, (M[0][0] * M[1][1] - M[0][1] * M[1][0]) / d]]; };
  const sc = Math.cbrt(Math.abs(det(R))) || 1; R = R.map(r => r.map(v => v / sc));
  for (let it = 0; it < 60; it++) { const Ri = inv(R); const RiT = [[Ri[0][0], Ri[1][0], Ri[2][0]], [Ri[0][1], Ri[1][1], Ri[2][1]], [Ri[0][2], Ri[1][2], Ri[2][2]]]; R = R.map((r, i) => r.map((v, j) => (v + RiT[i][j]) / 2)); }
  if (det(R) < 0) { R = R.map((r, i) => i === 2 ? r.map(v => -v) : r); } // reflection guard (rare)
  const t = [0, 1, 2].map(k => ca[k] - (R[k][0] * cb[0] + R[k][1] * cb[1] + R[k][2] * cb[2]));
  return { R, t };
}
const mul3 = (R, p) => [R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2], R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2], R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2]];
const tr3 = R => [[R[0][0], R[1][0], R[2][0]], [R[0][1], R[1][1], R[2][1]], [R[0][2], R[1][2], R[2][2]]];
const FUSE_IDS = [11, 12, 23, 24, 25, 26, 27, 28];
function fuseViews(views, opt = {}) {
  if (!views || views.length < 2) return views && views[0];
  const CS = views.map(v => camStage(v, opt)), ref = CS[0], tRef = ref.F.map(f => f.t), fs = ref.fs;
  const T = CS.map(c => c.F.map(f => f.t)), S = CS.map(syncSignal);
  const dur = tRef[tRef.length - 1] - tRef[0], maxLag = Math.min(opt.maxLag || 3, dur * 0.45);
  /* live cameras share one clock: when the movement signal is too flat to match (athlete standing still), trust the clock (lag 0) */
  const sync = CS.map((c, v) => { if (!v) return { lag: 0, r: 1 }; const f = findLag(S[0], tRef, S[v], T[v], maxLag); return opt.clockSynced && !(f.r > 0.5) ? { lag: 0, r: 0.51, clock: true } : f; });
  // camera positions
  const ext = CS.map((c, v) => { if (!v) return { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };
    const A = [], B = [];
    for (let i = 0; i < tRef.length; i += Math.max(1, Math.round(fs / 15))) { const xa = ref.X[i], xb = lerpPose(c.X, T[v], tRef[i] + sync[v].lag); if (!xa || !xb) continue;
      for (const j of FUSE_IDS) if (xa[j][3] > 0.5 && xb[j][3] > 0.5) { A.push(xa[j]); B.push(xb[j]); } }
    if (A.length < 20) return null;
    let e = kabsch(A, B); const err = B.map((p, i) => len(sub(add(mul3(e.R, p), e.t), A[i]))), cut = err.slice().sort((x, y) => x - y)[Math.floor(err.length * 0.8)];
    const A2 = A.filter((_, i) => err[i] <= cut), B2 = B.filter((_, i) => err[i] <= cut); e = kabsch(A2, B2);
    e.err = med(B2.map((p, i) => len(sub(add(mul3(e.R, p), e.t), A2[i])))); return e; });
  const used = CS.map((c, v) => !!ext[v] && (v === 0 || sync[v].r > 0.5));
  // triangulation in the reference camera
  let reproj = [], tri = 0, fall = 0;
  const frames = tRef.map((tt, i) => {
    const obs = []; CS.forEach((c, v) => { if (!used[v]) return; const tv = tt + sync[v].lag;
      const r = sampleAt(c.F.map(f => f.n), T[v], tv), w = sampleAt(c.F.map(f => f.w), T[v], tv), X3 = lerpPose(c.X, T[v], tv);
      const pick = q => !q ? null : (Array.isArray(q) && q.length === 3 && Array.isArray(q[0]) ? q[2] < 0.5 ? q[0] : q[1] : q);
      const n = pick(r), wv = pick(w); if (!n || !wv || !X3) return; obs.push({ v, n, vis: wv.map(p => ok(p[3]) ? p[3] : 1), X3, c }); });
    if (!obs.length || !obs.some(o => o.v === 0)) return { t: tt, w: null, n: null };
    const X = [];
    for (let j = 0; j < 33; j++) {
      const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0]; let nv = 0; const pts = [];
      for (const o of obs) { const e = ext[o.v], Rt = tr3(e.R), cvec = mul3(Rt, e.t).map(x => -x), wgt = Math.max(0.05, o.vis[j]); pts.push([add(mul3(e.R, o.X3[j]), e.t), wgt]);
        if (o.vis[j] < 0.3) continue; nv++; const f = o.c.fpx, cx = o.c.asp / 2, u = o.n[j][0] * o.c.asp - cx, vv = o.n[j][1] - 0.5;
        for (const [rowA, d] of [[sub(mul(Rt[2], u), mul(Rt[0], f)), f * cvec[0] - u * cvec[2]], [sub(mul(Rt[2], vv), mul(Rt[1], f)), f * cvec[1] - vv * cvec[2]]])
          for (let p = 0; p < 3; p++) { b[p] += wgt * rowA[p] * d; for (let q = 0; q < 3; q++) A[p][q] += wgt * rowA[p] * rowA[q]; } }
      const avg = (() => { const sw = pts.reduce((s2, p) => s2 + p[1], 0); return pts.reduce((s2, p) => add(s2, mul(p[0], p[1] / sw)), [0, 0, 0]); })();
      let P3 = nv >= 2 ? solve3(A, b) : null; if (P3 && len(sub(P3, avg)) > 0.3) P3 = null; if (P3) tri++; else { P3 = avg; fall++; }
      X.push([...P3, Math.max(...obs.map(o => o.vis[j]))]);
    }
    const r0 = obs.find(o => o.v === 0); for (const j of FUSE_IDS) { const p = X[j]; if (p[2] > 0.1) reproj.push(Math.hypot((ref.fpx * p[0] / p[2] + ref.asp / 2) / ref.asp - r0.n[j][0], ref.fpx * p[1] / p[2] + 0.5 - r0.n[j][1])); }
    const h = mid(X[23], X[24]);
    return { t: tt, w: X.map(p => [p[0] - h[0], p[1] - h[1], p[2] - h[2], p[3]]), n: X.map(p => [(ref.fpx * p[0] / p[2] + ref.asp / 2) / ref.asp, ref.fpx * p[1] / p[2] + 0.5]) };
  });
  const deg = R => Math.acos(Math.max(-1, Math.min(1, (R[0][0] + R[1][1] + R[2][2] - 1) / 2))) * 180 / Math.PI;
  // each camera's own 2D pose, kept so the viewer can show every camera's view (as a pose view when there is no video)
  const views2d = views.map(v => ({ source: v.source || '', fps: v.fps || fs, aspect: v.aspect || 1, n: v.frames.map(f => f.n ? f.n.map(p => [+p[0].toFixed(4), +p[1].toFixed(4)]) : null) }));
  return { source: views.map(v => v.source || 'video').join(' + '), fps: fs, aspect: ref.asp, fovDeg: ref.fovDeg, fovHow: views[0].fovHow, frames, views2d,
    multi: { views: used.filter(Boolean).length, cameras: views.length, triangulated: tri / Math.max(1, tri + fall),
      reprojPx: med(reproj) != null ? +(med(reproj) * 1080).toFixed(1) : null,
      cams: CS.map((c, v) => ({ name: views[v].source || 'camera ' + (v + 1), used: used[v], lagMs: Math.round(sync[v].lag * 1000), syncR: +(+sync[v].r).toFixed(2), clock: !!sync[v].clock,
        angleDeg: ext[v] ? Math.round(deg(ext[v].R)) : null, distM: ext[v] ? +len(ext[v].t).toFixed(2) : null, alignCm: ext[v] && ext[v].err != null ? +(ext[v].err * 100).toFixed(1) : null })) } };
}

/* compact series for reports (~n points) */
function seriesFor(A, keys, n = 120) {
  const N = A.K.time.length, step = Math.max(1, Math.ceil(N / n)), o = { t: [] };
  for (let i = 0; i < N; i += step) o.t.push(+A.K.time[i].toFixed(2));
  for (const k of keys) { o[k] = []; for (let i = 0; i < N; i += step) { let best = null; for (let j = i; j < Math.min(N, i + step); j++) { const v = A.K[k][j]; if (ok(v) && (best == null || Math.abs(v) > Math.abs(best))) best = v; } o[k].push(best == null ? null : +best.toFixed(2)); } } // keeps peaks
  return o;
}

/* ---------- exports ---------- */
const TRC_M = { 0: 'Nose', 11: 'LShoulder', 12: 'RShoulder', 13: 'LElbow', 14: 'RElbow', 15: 'LWrist', 16: 'RWrist', 23: 'LHip', 24: 'RHip', 25: 'LKnee', 26: 'RKnee', 27: 'LAnkle', 28: 'RAnkle', 29: 'LHeel', 30: 'RHeel', 31: 'LBigToe', 32: 'RBigToe' };
function toTRC(A) {
  const ids = Object.keys(TRC_M).map(Number), fs = A.fs, rows = []; let last = null;
  for (const g of A.G) { if (g) last = g; if (last) rows.push(ids.map(i => last[i].map(v => v * 1000))); }
  const n = rows.length, m = ids.length;
  let s = `PathFileType\t4\t(X/Y/Z)\tbiomotor.trc\nDataRate\tCameraRate\tNumFrames\tNumMarkers\tUnits\tOrigDataRate\tOrigDataStartFrame\tOrigNumFrames\n${fs.toFixed(2)}\t${fs.toFixed(2)}\t${n}\t${m}\tmm\t${fs.toFixed(2)}\t1\t${n}\n`;
  s += 'Frame#\tTime\t' + ids.map(i => TRC_M[i]).join('\t\t\t') + '\t\t\n\t\t' + ids.map((_, k) => `X${k + 1}\tY${k + 1}\tZ${k + 1}`).join('\t') + '\n\n';
  rows.forEach((r, i) => { s += `${i + 1}\t${(i / fs).toFixed(4)}\t` + r.flat().map(v => v.toFixed(3)).join('\t') + '\n'; });
  return s;
}
function toVisualizerJSON(A) {
  const idx = A.B.map((b, t) => b ? t : -1).filter(t => t >= 0), out = { time: idx.map(t => A.K.time[t]), bodies: {} };
  for (const n of Object.keys(BODY).concat(['patella_r', 'patella_l'])) {
    const geoms = BODY[n] ? BODY[n][2] : [n.slice(-1) + '_patella.vtp'];
    const sc = A.B[idx[0]][n].s * (n.startsWith('hand') ? 0.85 : 1);
    out.bodies[n] = { attachedGeometries: geoms, scaleFactors: [sc, sc, sc],
      rotation: idx.map(t => eulerXYZ(A.B[t][n].Rv || A.B[t][n].R).map(v => +v.toFixed(5))), translation: idx.map(t => (A.B[t][n].Ov || A.B[t][n].O).map(v => +v.toFixed(5))) };
  }
  return JSON.stringify(out);
}
function motText(name, cols, rows, inDeg) {
  return `${name}\nversion=1\nnRows=${rows.length}\nnColumns=${cols.length}\ninDegrees=${inDeg ? 'yes' : 'no'}\nendheader\n` + cols.join('\t') + '\n' + rows.map(r => r.map(v => (ok(v) ? v : 0).toFixed(6)).join('\t')).join('\n') + '\n';
}
function toGRFmot(A) {
  const cols = ['time']; for (const s of ['right', 'left']) cols.push(...['vx', 'vy', 'vz', 'px', 'py', 'pz'].map(c => `ground_force_${s}_${c}`), ...['x', 'y', 'z'].map(c => `ground_torque_${s}_${c}`));
  const rows = A.K.time.map((t, i) => { const r = [t]; for (const s of ['r', 'l']) { const F = A.grf[s][i] || [0, 0, 0], C = A.cop[s][i] || [0, 0, 0]; r.push(...F, ...C, 0, 0, 0); } return r; });
  return motText('GRF_biomotor', cols, rows, false);
}
function toIKmot(A) {
  const D = 180 / Math.PI, cols = ['time', 'pelvis_tilt', 'pelvis_list', 'pelvis_rotation', 'pelvis_tx', 'pelvis_ty', 'pelvis_tz', 'hip_flexion_r', 'hip_adduction_r', 'hip_rotation_r', 'knee_angle_r', 'ankle_angle_r', 'subtalar_angle_r', 'mtp_angle_r', 'hip_flexion_l', 'hip_adduction_l', 'hip_rotation_l', 'knee_angle_l', 'ankle_angle_l', 'subtalar_angle_l', 'mtp_angle_l', 'lumbar_extension', 'lumbar_bending', 'lumbar_rotation', 'arm_flex_r', 'arm_add_r', 'arm_rot_r', 'elbow_flex_r', 'pro_sup_r', 'arm_flex_l', 'arm_add_l', 'arm_rot_l', 'elbow_flex_l', 'pro_sup_l'];
  const I3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], rows = [];
  A.B.forEach((b, t) => {
    if (!b) return; const K = A.K, p = relZXY(I3, b.pelvis.R), r = [K.time[t], p[0] * D, p[1] * D, p[2] * D, ...b.pelvis.O];
    for (const s of ['r', 'l']) { const h = relZXY(b.pelvis.R, b['femur_' + s].R), sg = s === 'r' ? 1 : -1, S = s === 'r' ? 'R' : 'L';
      r.push(h[0] * D, sg * h[1] * D, sg * h[2] * D, K['knee_' + S][t], K['ankle_' + S][t], 0, 0); }
    const l = relZXY(b.pelvis.R, b.torso.R); r.push(l[0] * D, l[1] * D, l[2] * D);
    for (const s of ['r', 'l']) { const a = relZXY(b.torso.R, b['humerus_' + s].R), sg = s === 'r' ? 1 : -1;
      r.push(a[0] * D, sg * a[1] * D, sg * a[2] * D, vang(b['humerus_' + s].R[1], b['ulna_' + s].R[1]), 90); }
    rows.push(r);
  });
  return motText('Coordinates', cols, rows, true);
}
function toCSV(K) { const ks = Object.keys(K); return ks.join(',') + '\n' + K.time.map((_, i) => ks.map(k => ok(K[k][i]) ? (+K[k][i]).toFixed(k === 'time' ? 3 : 3) : '').join(',')).join('\n'); }

/* ---------- synthetic sample (pinhole camera at 45°, 4 m) ---------- */
function demo(o = {}) {
  const fps = o.fps || 30, T = o.seconds || 7, reps = o.reps ?? 3, asp = 1080 / 1920, fov = 64 * Math.PI / 180, f = Math.max(asp, 1) / 2 / Math.tan(fov / 2);
  let seed = o.seed || 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 2; };
  const yaw = (o.yawDeg ?? 45) * Math.PI / 180, Fw = [-Math.sin(yaw), 0, -Math.cos(yaw)], Rt = cross(Fw, [0, -1, 0]), D = [0, 1, 0], base = [o.camX || 0, o.camY || 0, o.dist || 4], t0 = o.delay || 0;
  const toCam = q => add(base, add(add(mul(Fw, q[0]), mul(D, q[1])), mul(Rt, q[2])));
  const frames = [];
  for (let i = 0; i < fps * T; i++) {
    const t = i / fps - t0; let dep = reps && t > 0.5 && t < 0.5 + reps * 2 ? Math.pow(Math.abs(Math.sin(Math.PI * (t - 0.5) / 2)), 1.4) : 0, lift = 0;
    if (o.jump) { // countermovement jumps every 2.5 s: dip 0.5 s, push 0.3 s, flight o.flight s, landing absorb 0.4 s
      const ft = o.flight || 0.5, c = (t - 1) % 2.5, k = Math.floor((t - 1) / 2.5); dep = 0;
      if (t >= 1 && k < (o.jumps || 2)) { if (c < 0.5) dep = 0.45 * Math.sin(Math.PI / 2 * c / 0.5); else if (c < 0.8) dep = 0.45 * Math.cos(Math.PI / 2 * (c - 0.5) / 0.3);
        else if (c < 0.8 + ft) { const tt = c - 0.8, v0 = 9.81 * ft / 2; lift = v0 * tt - 9.81 * tt * tt / 2; }
        else if (c < 1.2 + ft) dep = 0.35 * Math.sin(Math.PI * (c - 0.8 - ft) / 0.8); }
    }
    const leg = (z, kf, sh) => { const A = [0.02, 0.95, z], K = [A[0] + 0.43 * Math.sin(sh), A[1] - 0.43 * Math.cos(sh), z], th = kf - sh, H = [K[0] - 0.45 * Math.sin(th), K[1] - 0.45 * Math.cos(th), z];
      return { A, K, H, He: [A[0] - 0.05, A[1] + 0.05, z], To: [A[0] + 0.17, A[1] + 0.06, z] }; };
    const l = leg(-0.11, dep * 115 * Math.PI / 180 + 0.05, dep * 0.62), r = leg(0.11, dep * 104 * Math.PI / 180 + 0.05, dep * 0.55);
    const hip = mid(l.H, r.H), tl = dep * 0.75 + 0.05, S = [hip[0] + 0.5 * Math.sin(tl), hip[1] - 0.5 * Math.cos(tl), 0];
    const Q = []; Q[11] = [S[0], S[1], -0.18]; Q[12] = [S[0], S[1], 0.18]; Q[0] = [S[0] + 0.06, S[1] - 0.2, 0];
    for (let j = 1; j < 11; j++) Q[j] = Q[0];
    Q[13] = [Q[11][0] + 0.2 + dep * 0.1, Q[11][1] + 0.2 - dep * 0.15, -0.2]; Q[14] = [Q[12][0] + 0.2 + dep * 0.1, Q[12][1] + 0.2 - dep * 0.15, 0.2];
    Q[15] = [Q[13][0] + 0.25, Q[13][1] - 0.02, -0.15]; Q[16] = [Q[14][0] + 0.25, Q[14][1] - 0.02, 0.15];
    for (const j of [17, 19, 21]) Q[j] = Q[15]; for (const j of [18, 20, 22]) Q[j] = Q[16];
    Q[23] = l.H; Q[24] = r.H; Q[25] = l.K; Q[26] = r.K; Q[27] = l.A; Q[28] = r.A; Q[29] = l.He; Q[30] = r.He; Q[31] = l.To; Q[32] = r.To;
    for (let j = 0; j < 33; j++) Q[j] = [Q[j][0], Q[j][1] - lift, Q[j][2]];
    const C = Q.map(toCam), hc = mid(C[23], C[24]), nz = o.noise ?? 0.006;
    frames.push({ t, w: C.map(p => [p[0] - hc[0] + rnd() * nz, p[1] - hc[1] + rnd() * nz, p[2] - hc[2] + rnd() * nz * 2, 1]),
      n: C.map(p => [(f * p[0] / p[2] + asp / 2) / asp + rnd() * nz * 0.1, f * p[1] / p[2] + 0.5 + rnd() * nz * 0.1]) });
    frames[frames.length - 1].t = i / fps;
  }
  return { source: o.jump ? 'sample (synthetic jump)' : 'sample (synthetic squat)', fps, aspect: asp, frames };
}

const BODY_GEOMS = Object.fromEntries(Object.keys(BODY).map(n => [n, BODY[n][2].map(g => g.replace(/\.vtp$/, ''))]).concat([['patella_r', ['r_patella']], ['patella_l', ['l_patella']]]));
const api = { analyse, fuseViews, seriesFor, demo, toTRC, toVisualizerJSON, toGRFmot, toIKmot, toCSV, ACT, lp, MODEL_MASS, BODY_GEOMS, _bodiesAt: bodiesAt };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BioEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
