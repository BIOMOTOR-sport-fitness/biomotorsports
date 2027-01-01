/* BIOMOTOR – greeting of the day on the dashboard (v324)
   Shows on the staff Dashboard and on My Dashboard (athletes, parents) only on the dates listed here, by the date of the device.
   After that day it goes away by itself. To add another day, add a line: 'YYYY-MM-DD': [title, text]. */
(function () {
'use strict';
if (typeof P === 'undefined') return;
const DAYS = { '2027-01-01': ['Happy New Year 2027', 'Wishing you a healthy, strong and successful year, from all of us at BIOMOTOR Sport & Fitness.'] };
const now = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
if (!Object.keys(DAYS).some(d => d >= now())) return;
const st = document.createElement('style');
st.textContent = `.bmgr{position:relative;overflow:hidden;border-radius:18px;margin:0 0 16px;padding:26px 24px;color:#fff;background:radial-gradient(circle at 85% 20%,#e0283f 0,transparent 55%),linear-gradient(120deg,#5c0716,#a80d27 60%,#c8102e)}.bmgr h2{margin:0;font-size:clamp(25px,5vw,40px);line-height:1.1;color:#fff}.bmgr p{margin:8px 0 0;max-width:560px;font-size:15.5px;line-height:1.5;color:#fff}.bmgr .in{position:relative;z-index:1;padding-right:min(30%,240px)}.bmgr i{font-weight:700;display:block;margin-top:10px;color:#ffe08a}.bmgr svg{position:absolute;right:0;top:0;height:100%;width:min(46%,360px)}.bmgr g.b{transform-box:fill-box;transform-origin:center;animation:bmgr 3.2s ease-out infinite}.bmgr g.b:nth-of-type(2){animation-delay:1s}.bmgr g.b:nth-of-type(3){animation-delay:2s}@keyframes bmgr{0%{transform:scale(.15);opacity:0}25%{opacity:1}70%{transform:scale(1);opacity:.95}100%{transform:scale(1.08);opacity:0}}@media(max-width:560px){.bmgr{padding:20px 16px 20px}.bmgr .in{padding-right:0}.bmgr svg{opacity:.22;width:60%}}@media(prefers-reduced-motion:reduce){.bmgr g.b{animation:none}}`;
document.head.appendChild(st);
const burst = (x, y, r, c) => `<g class="b">${Array.from({ length: 14 }, (_, i) => { const a = i / 14 * Math.PI * 2, X = Math.cos(a), Y = Math.sin(a); return `<line x1="${(x + X * r * .35).toFixed(1)}" y1="${(y + Y * r * .35).toFixed(1)}" x2="${(x + X * r).toFixed(1)}" y2="${(y + Y * r).toFixed(1)}" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`; }).join('')}</g>`;
const banner = () => { const g = DAYS[now()]; if (!g) return ''; let n = ''; try { n = String((authUser() || {}).name || '').trim().split(/\s+/)[0]; } catch (e) {} return `<section class="bmgr" data-day="${now()}"><svg viewBox="0 0 300 200" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">${burst(205, 70, 52, '#ffd45e')}${burst(262, 142, 38, '#ffffff')}${burst(140, 150, 30, '#ff9d6b')}</svg><div class="in"><h2>${esc(g[0])}${n ? ', ' + esc(n) : ''}!</h2><p>${esc(g[1])}</p><i>Not done yet. Har Mushkil Se Ladenge, Har Manzil Haasil Karenge</i></div></section>`; };
['dashboard', 'my-portal'].forEach(k => { const f = P[k]; if (typeof f === 'function') P[k] = function () { const h = f.apply(this, arguments); return typeof h === 'string' ? banner() + h : h; }; });
// a dashboard left open past midnight: take the greeting away
setInterval(() => document.querySelectorAll('.bmgr').forEach(e => { if (e.dataset.day !== now()) e.remove(); }), 60000);
})();
