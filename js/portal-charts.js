/* BIOMOTOR – charts on the athlete and parent dashboard (My Dashboard), v266.
     Progress over time    any test, sprint, bar-speed 1RM, body mass or height: line with the personal best
     Training load         each of the last 28 days (minutes × RPE)
     Load balance          ACWR line with the 0.8–1.3 band, only after 21 days of logs
     Wellness trend        daily check-in total (5–25), last 28 days
     How I feel            the five check-in answers of the latest day beside the average of the 7 days before
     Active days           12 weeks: every day with a check-in, session, test, sprint or bar-speed set
     Close to my best      latest result of each test as % of the own best
     What I trained        minutes by session type, last 28 days
     Food target           energy from protein, carbohydrate and fat, when a nutrition plan is active
   Only the athlete's own records are drawn. Nothing is made up: a chart without data says what fills it. Each chart also has a table. */
(() => {
'use strict';
if (typeof P === 'undefined' || !P['my-portal'] || typeof lmData !== 'function') return;
const V = window.AXV = { m: '', aid: '', draw: [] };
const e = t => esc(String(t == null ? '' : t)), NS = n => +(+n).toFixed(2), short = d => { const x = new Date(d + 'T00:00'); return x.getDate() + ' ' + x.toLocaleString('en-IN', { month: 'short' }); };
const back = n => [...Array(n)].map((_, i) => addD(today(), i - n + 1));
const st = document.createElement('style'); st.textContent = `
.axv{--s1:#338ced;--s2:#e76624;--s3:#00a888;--gd:#0aac23;--h1:#0f4a96;--h2:#2370cd;--h3:#6aabf1;position:relative}.pal-light .axv,body.light .axv{--s1:#257de0;--s2:#f47230;--s3:#00b894;--h1:#b6d5f8;--h2:#519ced;--h3:#1757ac}
.axv svg{display:block;width:100%;overflow:visible;touch-action:pan-y}.axv svg text{fill:var(--muted);font:500 12px Inter,system-ui,sans-serif}.axv svg text.v{fill:var(--text);font-weight:700}.axv .gl{stroke:var(--line);stroke-width:1}
.axv-tip{position:absolute;z-index:3;pointer-events:none;background:var(--card);color:var(--text);border:1px solid var(--line);border-radius:10px;padding:7px 10px;font-size:12.5px;line-height:1.35;box-shadow:0 8px 22px -10px rgba(0,0,0,.5);white-space:nowrap;display:none}.axv-tip b{font-size:14px}
.axv-no{position:absolute;inset:0;display:grid;place-content:center;text-align:center;gap:2px;padding:0 24px;font-size:13.5px;color:var(--muted)}.axv-no>*{background:var(--card);padding:1px 10px}.axv-e svg{opacity:.5}.axv-e svg text{display:none}.axv-no b{color:var(--text);font-size:15px}
.axv-t{margin-top:8px;font-size:12.5px;color:var(--muted)}.axv-t summary{cursor:pointer;padding:6px 0;width:max-content}.axv-t table{width:100%;font-size:12.5px}.axv-t div{max-height:220px;overflow:auto}
.axv-m{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 8px}.axv-m select{width:auto;max-width:100%}.axv-big{font-size:26px;font-weight:800;line-height:1.1}.axv-n{font-size:13px;color:var(--muted);margin:8px 0 0}
.axv-r{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;margin:11px 0;font-size:14px}.axv-r>i{grid-column:1/-1;position:relative;height:12px;border-radius:4px;background:color-mix(in srgb,var(--text) 9%,transparent);display:block}.axv-r>i>u{position:absolute;left:0;top:0;bottom:0;border-radius:4px;background:var(--c,var(--s1))}.axv-r>i>s{position:absolute;top:-3px;bottom:-3px;width:3px;margin-left:-1px;border-radius:2px;background:var(--text);box-shadow:0 0 0 2px var(--card)}.axv-r b{text-align:right}
.axv-k{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12.5px;color:var(--muted);margin-top:8px;align-items:center}.axv-k i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-2px}
.axv-st{display:flex;height:26px;gap:2px;margin:6px 0 4px}.axv-st i{border-radius:4px;min-width:3px}`; document.head.appendChild(st);

/* ---------- collect ---------- */
function metrics(a) { const M = [], by = {};
 axdTests(a.id).forEach(o => M.push({ k: 'r:' + o.t.id, g: 'Tests', n: o.t.name, u: o.t.unit || '', lo: o.lo, L: o.L.map(x => ({ d: x.d, v: x.v })) }));
 try { db.speed.filter(s => s.athlete === a.id && spSpeed(s) > 0 && s.date).forEach(s => { const k = spKey(s), tm = +s.time > 0; (by[k + tm] = by[k + tm] || { k: 's:' + k + tm, g: 'Sprint', n: keyLbl(k), u: tm ? 's' : 'km/h', lo: tm, L: [] }).L.push({ d: s.date, v: tm ? NS(s.time) : NS(spSpeed(s) * 3.6) }); }); } catch (x) {}
 (db.vbtLog || []).filter(r => r.aid === a.id && +r.e1rm > 0 && r.date).forEach(r => (by['v' + r.ex] = by['v' + r.ex] || { k: 'v:' + r.ex, g: 'Strength', n: r.ex + ' 1RM from bar speed', u: 'kg', lo: false, L: [] }).L.push({ d: r.date, v: NS(r.e1rm) }));
 Object.values(by).forEach(m => M.push(m));
 const w = db.weighins.filter(x => x.athlete === a.id && +x.weight > 0 && x.date).map(x => ({ d: x.date, v: NS(x.weight) })); if (w.length) M.push({ k: 'w', g: 'Body', n: 'Body mass', u: 'kg', lo: null, L: w });
 try { const h = ltGrowth(a.id).filter(x => +x.height > 0 && x.date).map(x => ({ d: x.date, v: NS(x.height) })); if (h.length) M.push({ k: 'h', g: 'Body', n: 'Height', u: 'cm', lo: null, L: h }); } catch (x) {}
 /* one point a day: the best of the day (the last one for body mass and height) */
 M.forEach(m => { const d = {}; m.L.forEach(x => { if (!x.d) return; const o = d[x.d]; d[x.d] = o == null || m.lo == null ? x.v : m.lo ? Math.min(o, x.v) : Math.max(o, x.v); }); m.L = Object.keys(d).sort().map(k => ({ d: k, v: d[k] })); });
 return M.filter(m => m.L.length); }

/* ---------- drawing ---------- */
const table = (h, R) => R.length ? `<details class="axv-t"><summary>Show as table</summary><div><table><tr>${h.map(x => `<th>${e(x)}</th>`).join('')}</tr>${R.map(r => `<tr>${r.map(x => `<td>${e(x)}</td>`).join('')}</tr>`).join('')}</table></div></details>` : '';
const chart = (h, f, no, label) => { const i = V.draw.push({ f, no }) - 1; return `<div class="axv" data-i="${i}" style="min-height:${h}px" role="img" aria-label="${e(label)}"></div>`; };
function ticks(lo, hi, n = 4) { const r = hi - lo || 1, p = Math.pow(10, Math.floor(Math.log10(r / n))), s = [1, 2, 2.5, 5, 10].map(x => x * p).find(x => r / x <= n) || p * 10, o = []; for (let v = Math.ceil(lo / s - 1e-9) * s; v <= hi + s * 1e-6; v += s) o.push(+v.toFixed(6)); return o; }
/* line or columns over dates: P = [{d, v, tip}] (v null = no entry) */
function plot(W, H, o) { const L = 40, R = 14, T = 14, B = 26, w = W - L - R, h = H - T - B, n = o.P.length, x = o.time ? (() => { const a = +new Date(o.P[0].d), b = +new Date(o.P[n - 1].d); return i => L + 8 + (w - 16) * (b > a ? (+new Date(o.P[i].d) - a) / (b - a) : .5); })() : i => L + (i + .5) * w / n;
 const tk = ticks(o.lo, o.hi), lo = o.lo, hi = Math.max(o.hi, tk[tk.length - 1]), y = v => T + h * (1 - (v - lo) / (hi - lo || 1)); let s = '';
 if (o.band) s += `<rect x="${L}" y="${y(Math.min(hi, o.band[1]))}" width="${w}" height="${y(o.band[0]) - y(Math.min(hi, o.band[1]))}" fill="var(--gd)" opacity=".14"/>`;
 tk.forEach(v => { s += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 7}" y="${y(v) + 4}" text-anchor="end">${v}</text>`; });
 const ix = n < 2 ? [0] : W < 420 ? [0, n - 1 >> 1, n - 1] : [0, Math.round((n - 1) / 3), Math.round((n - 1) * 2 / 3), n - 1]; let px = -99;
 [...new Set(ix)].forEach((i, q, A) => { const X = x(i); if (X - px < 58) return; px = X; s += `<text x="${X}" y="${H - 6}" text-anchor="${n > 1 && q === 0 && !o.bars ? 'start' : n > 1 && q === A.length - 1 ? 'end' : 'middle'}">${short(o.P[i].d)}</text>`; });
 if (o.bars) { const bw = Math.min(24, Math.max(3, w / n - 2)); o.P.forEach((p, i) => { if (!(p.v > 0)) return; const t = y(p.v), b = y(0), r = Math.min(4, bw / 2, b - t); s += `<path d="M${x(i) - bw / 2} ${b}V${t + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${b}z" fill="${esc(o.c)}"/>`; }); }
 else { let d = '', pen = false; o.P.forEach((p, i) => { if (p.v == null) { if (!o.join) pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.v).toFixed(1); pen = true; }); s += `<path d="${d}" fill="none" stroke="${esc(o.c)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  if (o.dots) o.P.forEach((p, i) => { if (p.v != null) s += `<circle cx="${x(i)}" cy="${y(p.v)}" r="4.5" fill="${esc(o.c)}" stroke="var(--card)" stroke-width="2"/>`; }); }
 if (o.ref) { const Y = y(o.ref.v); s += `<line x1="${L}" x2="${W - R}" y1="${Y}" y2="${Y}" stroke="var(--text)" stroke-width="1.5" stroke-dasharray="5 4" opacity=".55"/><text class="v" x="${L + 4}" y="${Y < T + 16 ? Y + 15 : Y - 6}" paint-order="stroke" stroke="var(--card)" stroke-width="4" stroke-linejoin="round">${e(o.ref.t)}</text>`; }
 s += `<line class="ch" y1="${T}" y2="${T + h}" stroke="var(--text)" opacity="0"/><circle class="cd" r="6" fill="${esc(o.c)}" stroke="var(--card)" stroke-width="2" opacity="0"/>`;
 return { s, x, y, hit: X => { let b = -1, m = 1e9; o.P.forEach((p, i) => { if (p.v == null) return; const q = Math.abs(x(i) - X); if (q < m) { m = q; b = i; } }); return b < 0 ? null : { x: x(b), y: y(o.P[b].v), t: o.P[b].tip }; } }; }
function paint() { document.querySelectorAll('.d3-ath .axv[data-i]').forEach(el => { const c = V.draw[+el.dataset.i], W = Math.round(el.clientWidth), H = parseInt(el.style.minHeight, 10); if (!c || W < 60 || el._w === W) return; el._w = W;
  if (c.no) el.classList.add('axv-e'); const r = c.f(W, H); el.innerHTML = `<svg viewBox="0 0 ${W} ${r.H || H}" height="${r.H || H}" aria-hidden="true">${r.s}</svg>${c.no ? `<div class="axv-no"><b>${c.no[0]}</b><span>${c.no[1]}</span></div>` : ''}<div class="axv-tip"></div>`; if (!r.hit || c.no) return;
  const tip = el.lastElementChild, ch = el.querySelector('.ch'), cd = el.querySelector('.cd'), off = () => { tip.style.display = 'none'; if (ch) { ch.setAttribute('opacity', 0); cd.setAttribute('opacity', 0); } };
  const mv = v => { const b = el.getBoundingClientRect(), k = r.hit(v.clientX - b.left, v.clientY - b.top); if (!k) return off(); if (ch) { ch.setAttribute('x1', k.x); ch.setAttribute('x2', k.x); ch.setAttribute('opacity', .3); cd.setAttribute('cx', k.x); cd.setAttribute('cy', k.y); cd.setAttribute('opacity', 1); }
   tip.innerHTML = k.t; tip.style.display = 'block'; const w = tip.offsetWidth, h = tip.offsetHeight; tip.style.left = Math.max(0, Math.min(W - w, k.x - w / 2)) + 'px'; tip.style.top = (k.y - h - 12 < -10 ? k.y + 14 : k.y - h - 12) + 'px'; };
  el.onpointermove = mv; el.onpointerdown = mv; el.onpointerleave = v => { if (v.pointerType === 'mouse') off(); }; }); }
let rz = 0; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(paint, 120); });

const frame = o => (W, H) => plot(W, H, Object.assign({ P: back(28).map(d => ({ d, v: null })), c: 'var(--s1)' }, o));
const pick = V.pick = k => { V.m = k; render(); };

window.axCharts = (a, par) => { if (V.aid !== a.id) { V.aid = a.id; V.m = ''; } V.draw = []; const O = {}, first = String(a.name || '').split(' ')[0], own = par ? e(first) + '’s ' : 'my ';
 /* progress over time */
 const M = metrics(a), m = M.find(x => x.k === V.m) || [...M].sort((x, y) => (y.L.length > 1) - (x.L.length > 1) || (x.k === 'w' || x.k === 'h') - (y.k === 'w' || y.k === 'h') || String(y.L[y.L.length - 1].d).localeCompare(x.L[x.L.length - 1].d))[0];
 if (m) { const vs = m.L.map(x => x.v), best = m.lo == null ? null : m.lo ? Math.min(...vs) : Math.max(...vs), mn = Math.min(...vs), mx = Math.max(...vs), pad = (mx - mn) * .25 || Math.abs(mx) * .05 || 1, last = vs[vs.length - 1], ch = NS(last - vs[0]), good = m.lo == null ? null : m.lo ? ch < 0 : ch > 0;
  const gs = [...new Set(M.map(x => x.g))];
  O.progress = `<div class="axv-m"><select data-ro-ok aria-label="Choose what to show" onchange="AXV.pick(this.value)">${gs.map(g => `<optgroup label="${g}">${M.filter(x => x.g === g).map(x => `<option value="${e(x.k)}" ${x === m ? 'selected' : ''}>${e(x.n)}</option>`).join('')}</optgroup>`).join('')}</select><span class="axv-big">${last} <small style="font-size:14px;font-weight:600">${e(m.u)}</small></span>${vs.length > 1 && ch ? `<span class="pill ${good == null ? 'p-blue' : good ? 'p-ok' : 'p-warn'}">${ch > 0 ? '▲' : '▼'} ${Math.abs(ch)} ${e(m.u)} since ${short(m.L[0].d)}${good == null ? '' : good ? ', better' : ''}</span>` : ''}</div>` +
   chart(240, (W, H) => plot(W, H, { P: m.L.map(x => ({ d: x.d, v: x.v, tip: `<b>${x.v} ${e(m.u)}</b><br>${fmtDate(x.d)}${best != null && x.v === best ? ' · best' : ''}` })), lo: Math.max(0, mn - pad), hi: mx + pad, c: 'var(--s1)', dots: 1, time: 1, ref: best != null && vs.length > 1 ? { v: best, t: 'Best ' + best + ' ' + m.u } : null }), null, m.n + ' over time') +
   `<p class="axv-n">${vs.length < 2 ? 'One result so far. The line starts with the next one.' : m.lo ? 'Lower is better here.' : m.lo === false ? 'Higher is better here.' : ''}</p>` + table(['Date', m.n + ' (' + m.u + ')'], [...m.L].reverse().map(x => [fmtDate(x.d), x.v])); }
 else O.progress = chart(220, frame({ lo: 0, hi: 10 }), ['No results yet', 'The line starts after the first test, sprint or weigh-in.'], 'No results yet');

 /* training load, load balance, session types */
 const D = lmData(a.id), S = D.S.filter(s => s.date), d28 = back(28), by = {}; S.forEach(s => { const o = by[s.date] = by[s.date] || { l: 0, m: 0, n: 0 }; o.l += s.min * s.rpe; o.m += s.min; o.n++; });
 const LD = d28.map(d => ({ d, v: by[d] ? by[d].l : 0, o: by[d] })), S28 = S.filter(s => s.date >= d28[0]), any = S28.length;
 const wk = d28.slice(21).reduce((s, d) => s + (by[d] ? by[d].l : 0), 0), pw = d28.slice(14, 21).reduce((s, d) => s + (by[d] ? by[d].l : 0), 0);
 O.load = any ? `<div class="axv-m"><span class="axv-big">${Math.round(wk)} <small style="font-size:14px;font-weight:600">AU this week</small></span><span class="pill p-blue">${Math.round(pw)} AU the week before</span></div>` + chart(200, (W, H) => plot(W, H, { bars: 1, P: LD.map(x => ({ d: x.d, v: x.v, tip: x.o ? `<b>${Math.round(x.v)} AU</b><br>${fmtDate(x.d)} · ${x.o.m} min · ${x.o.n} session${x.o.n > 1 ? 's' : ''}` : `<b>No session</b><br>${fmtDate(x.d)}` })), lo: 0, hi: Math.max(100, ...LD.map(x => x.v)), c: 'var(--s1)' }), null, 'Training load of the last 28 days') + '<p class="axv-n">AU = minutes × how hard it felt (RPE 0–10).</p>' + table(['Date', 'Load (AU)', 'Minutes'], LD.filter(x => x.o).reverse().map(x => [fmtDate(x.d), Math.round(x.v), x.o.m]))
  : chart(200, frame({ bars: 1, lo: 0, hi: 600 }), ['No sessions logged', par ? 'Fills when a session RPE is logged.' : 'Log your session RPE after training.'], 'No sessions logged');
 let H = []; try { H = lmMetrics(a).hist.filter(x => isFinite(x.acwr)).slice(-28); } catch (x) {}
 if (H.length > 1) { const v = H.map(x => NS(x.acwr)), z = v[v.length - 1], q = z > 1.3 ? ['p-warn', 'Load has gone up fast'] : z < .8 ? ['p-blue', 'Less than usual'] : ['p-ok', 'In the steady range'];
  O.acwr = `<div class="axv-m"><span class="axv-big">${z.toFixed(2)}</span><span class="pill ${esc(q[0])}">${q[1]}</span></div>` + chart(200, (W, h) => plot(W, h, { P: H.map((x, i) => ({ d: x.d, v: v[i], tip: `<b>${v[i].toFixed(2)}</b><br>${fmtDate(x.d)}` })), lo: 0, hi: Math.max(2, ...v), c: 'var(--s1)', band: [.8, 1.3] }), null, 'Load balance over time') + '<p class="axv-n">This week compared with the last 4 weeks (ACWR). The green area is 0.8 to 1.3. It is a guide for the coach, it does not predict an injury.</p>' + table(['Date', 'ACWR'], [...H].reverse().map(x => [fmtDate(x.d), x.acwr.toFixed(2)])); }
 const ty = {}; S28.forEach(s => { const k = s.type || 'Other'; ty[k] = (ty[k] || 0) + s.min; }); const TY = Object.entries(ty).filter(x => x[1] > 0).sort((x, y) => y[1] - x[1]).slice(0, 7);
 const row = (n, v, p, tick, c) => `<div class="axv-r"><span>${e(n)}</span><b>${e(v)}</b><i><u style="width:${Math.max(0, Math.min(100, p))}%${c ? ';--c:' + c : ''}"></u>${tick != null ? `<s style="left:${Math.max(0, Math.min(100, tick))}%"></s>` : ''}</i></div>`;
 if (TY.length) O.types = `<div class="axv">${TY.map(([k, v]) => row(k, v >= 60 ? NS(v / 60).toFixed(1) + ' h' : v + ' min', v / TY[0][1] * 100)).join('')}</div>`;

 /* wellness */
 const wl = d => D.W[d] ? lmWellTot(D.W[d]) : null, WD = d28.map(d => ({ d, v: wl(d) })), wn = WD.filter(x => x.v), lastD = Object.keys(D.W).filter(d => d <= today() && wl(d) > 0).sort().pop();
 O.well = wn.length ? `<div class="axv-m"><span class="axv-big">${wn[wn.length - 1].v}<small style="font-size:14px;font-weight:600"> / 25 on ${short(wn[wn.length - 1].d)}</small></span><span class="pill p-blue">${wn.length} check-in${wn.length > 1 ? 's' : ''} in 28 days</span></div>` + chart(200, (W, h) => plot(W, h, { P: WD.map(x => ({ d: x.d, v: x.v || null, tip: `<b>${x.v} / 25</b><br>${fmtDate(x.d)}` })), lo: 5, hi: 25, c: 'var(--s3)', dots: 1, join: 1 }), null, 'Wellness of the last 28 days') + '<p class="axv-n">Higher is better.</p>' + table(['Date', 'Wellness (5–25)'], [...wn].reverse().map(x => [fmtDate(x.d), x.v]))
  : chart(200, frame({ lo: 5, hi: 25 }), ['No check-ins yet', par ? 'Fills when the daily check-in is done.' : 'Do your daily check-in to start this line.'], 'No check-ins yet');
 if (lastD) { const w = D.W[lastD], p7 = back(60).filter(d => d < lastD && d >= addD(lastD, -7) && D.W[d]); O.feel = `<div class="axv">${LM_WELL.map(([k, n, , hi]) => { const A = p7.map(d => +D.W[d][k]).filter(x => x > 0), av = A.length ? A.reduce((s, x) => s + x, 0) / A.length : null, v = +w[k] || 0; return row(k === 'fat' ? 'Freshness' : k === 'sor' ? 'Muscles' : k === 'str' ? 'Calm' : n, v + ' / 5', v * 20, av == null ? null : av * 20, 'var(--s3)'); }).join('')}</div><p class="axv-n">Longer is better.${p7.length ? ' The thin line is the average of the 7 days before.' : ''}${+w.sleepH > 0 ? ' Sleep: ' + (+w.sleepH) + ' h.' : ''}</p>`; O.feelD = fmtDate(lastD); }

 /* active days: 12 weeks, Monday first */
 const N = {}, put = (d, t) => { if (d) (N[String(d).slice(0, 10)] = N[String(d).slice(0, 10)] || new Set()).add(t); };
 Object.keys(D.W).forEach(d => put(d, 'Check-in')); S.forEach(s => put(s.date, 'Training')); db.results.filter(r => r.athlete === a.id && r.value !== '' && r.value != null).forEach(r => put(r.date, 'Test')); db.speed.filter(s => s.athlete === a.id).forEach(s => put(s.date, 'Sprint')); (db.vbtLog || []).filter(r => r.aid === a.id).forEach(r => put(r.date, 'Bar speed')); (db.workouts || []).filter(w => w.athlete === a.id).forEach(w => put(w.date, 'Training')); (db.sportTests || []).filter(x => x.athlete === a.id).forEach(x => put(x.date, 'Test'));
 const t = today(), dow = (new Date(t + 'T00:00').getDay() + 6) % 7, s0 = addD(t, -dow - 77), days = [...Array(84)].map((_, i) => addD(s0, i)).filter(d => d <= t), act = days.filter(d => N[d]).length; let run = 0; for (let d = N[t] ? t : addD(t, -1); N[d]; d = addD(d, -1)) run++;
 O.active = `<div class="axv-m"><span class="axv-big">${act} <small style="font-size:14px;font-weight:600">active day${act === 1 ? '' : 's'} in 12 weeks</small></span>${run > 1 ? `<span class="pill p-ok">🔥 ${run} days in a row</span>` : ''}</div>` +
  chart(190, W => { const L = 34, g = 3, c = Math.min(26, (W - L) / 12 - g), k = c + g, T = 18, xy = i => [L + (i / 7 | 0) * k, T + i % 7 * k]; let s = ''; ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].forEach((n, i) => { if (n) s += `<text x="0" y="${T + i * k + c * .72}">${n}</text>`; }); let mo = '', lx = -99;
   days.forEach((d, i) => { const [x, y] = xy(i), n = N[d] ? N[d].size : 0, q = new Date(d + 'T00:00').toLocaleString('en-IN', { month: 'short' }); if (i % 7 === 0 && q !== mo) { mo = q; if (x - lx > 30) { s += `<text x="${x}" y="11">${q}</text>`; lx = x; } } s += `<rect x="${x}" y="${y}" width="${c}" height="${c}" rx="4" fill="${n ? `var(--h${Math.min(3, n)})` : 'color-mix(in srgb,var(--text) 8%,transparent)'}"${d === t ? ' stroke="var(--text)" stroke-width="1.5"' : ''}/>`; });
   return { s, H: T + 7 * k, hit: (X, Y) => { const i = Math.floor((X - L) / k) * 7 + Math.floor((Y - T) / k); if (X < L || Y < T || Y >= T + 7 * k || !days[i]) return null; const [x, y] = xy(i), d = days[i]; return { x: x + c / 2, y, t: `<b>${N[d] ? [...N[d]].join(', ') : 'Nothing logged'}</b><br>${fmtDate(d)}` }; } }; }, null, act + ' active days in the last 12 weeks') +
  '<div class="axv axv-k"><span><i style="background:color-mix(in srgb,var(--text) 8%,transparent)"></i>None</span><span><i style="background:var(--h1)"></i>1 kind</span><span><i style="background:var(--h2)"></i>2 kinds</span><span><i style="background:var(--h3)"></i>3 or more</span></div>' + table(['Date', 'Logged'], days.filter(d => N[d]).reverse().map(d => [fmtDate(d), [...N[d]].join(', ')]));

 /* how close to the own best */
 const T2 = axdTests(a.id).filter(o => o.L.length > 1 && o.best > 0 && o.last.v > 0).slice(0, 8); if (T2.length) O.best = `<div class="axv">${T2.map(o => { const p = Math.round((o.lo ? o.best / o.last.v : o.last.v / o.best) * 100); return row(o.t.name, p >= 100 ? '🏅 Best' : p + ' %', p, null, p >= 100 ? 'var(--gd)' : ''); }).join('')}</div><p class="axv-n">Latest result compared with ${own}best (100 %).</p>`;
 /* food */
 try { const n = nutDayTarget(a.id, t); if (n && isFinite(n.kcal)) { const Z = [['Carbohydrate', n.c, 4, 'var(--s1)'], ['Protein', n.p, 4, 'var(--s2)'], ['Fat', n.f, 9, 'var(--s3)']], tt = Z.reduce((s, z) => s + z[1] * z[2], 0); O.food = `<div class="axv"><span class="axv-big">${Math.round(n.kcal)} <small style="font-size:14px;font-weight:600">kcal today</small></span><div class="axv-st">${Z.map(z => `<i style="flex:${z[1] * z[2]};background:${esc(z[3])}" title="${esc(z[0])}"></i>`).join('')}</div><div class="axv-k">${Z.map(z => `<span><i style="background:${esc(z[3])}"></i>${z[0]} <b style="color:var(--text)">${Math.round(z[1])} g</b> · ${Math.round(z[1] * z[2] / tt * 100)} %</span>`).join('')}</div></div><p class="axv-n">Target set by the nutrition plan.</p>`; } } catch (x) {}
 setTimeout(paint, 0); return O; };
if (location.hash === '#my-portal') { try { render(); } catch (x) {} }
})();
