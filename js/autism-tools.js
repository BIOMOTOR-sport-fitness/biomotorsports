/* BIOMOTOR – Autism folder in the sidebar (EX.PX Clinical → Autism): the guide, the five calm hand games and Count With Me.
   Each activity has its own page and opens the same files as the Games page (games/). Results stay on this device. */
(() => {
'use strict';
if (typeof P === 'undefined' || typeof NAV === 'undefined' || !P['expx-autism']) return;
const T = [ // page, name, address, icon, short text
 ['autism-lotus', 'Lotus’s Pluck', 'games/?g=lotus', '<path d="M12 19c-5 0-8-3-9-7 3 0 5 1 6 3-1-4 0-8 3-11 3 3 4 7 3 11 1-2 3-3 6-3-1 4-4 7-9 7z"/>', 'Pinch the petals, pull them off and drop them on the lily pad. Practises pinch grip and finger control.'],
 ['autism-blocks', 'Block Match', 'games/?g=blocks', '<rect x="3" y="12" width="8" height="8" rx="1"/><circle cx="17" cy="16" r="4"/><path d="M12 3l4 7H8z"/>', 'Carry each coloured shape to the outline that looks the same. Practises matching and attention.'],
 ['autism-feelings', 'Feelings Match', 'games/?g=feel', '<circle cx="12" cy="12" r="9"/><path d="M8.500 14.500q3.500 3 7 0M9 9.500v.5M15 9.500v.5"/>', 'Look at Bio’s face and choose the same feeling. Practises recognising and naming feelings.'],
 ['autism-copy', 'Copy My Hand', 'games/?g=copy', '<path d="M8 13V5a1.500 1.500 0 0 1 3 0v6M11 11V4a1.500 1.500 0 0 1 3 0v7M14 11V6a1.500 1.500 0 0 1 3 0v8c0 4-2 6-5 6-2.500 0-4-1-5.500-3.500L4.500 13a1.400 1.400 0 0 1 2.300-1.500L8 13"/>', 'My turn, your turn: copy Bio’s hand shape and hold it. Practises imitation and turn-taking.'],
 ['autism-breathe', 'Breathe with Bio', 'games/?g=breathe', '<path d="M3 9h10a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h6"/>', 'Open and close the hand slowly with each breath. Practises slow breathing and calming down.'],
 ['autism-count', 'Count With Me', 'games/count.html', '<path d="M5 7l2-1.500V18M11 8a2.500 2.500 0 1 1 4.500 1.500L11 18h5M19 6v12"/>', 'For a child who skips a number because the adult has already said it. An adult taps what the child says.']];
const byKey = k => T.find(t => t[0] === k);
try {
 T.forEach(([k, n, , ic]) => { TITLES[k] = n + ' (Autism)'; if (typeof SKI !== 'undefined') { SKI[k] = ic; SKMAP[k] = k; } });
 NAV.forEach(([, L]) => { const i = L.findIndex(x => x[0] === 'expx-autism'); if (i >= 0) L.splice(i + 1, 0, ...T.filter(t => !L.some(x => x[0] === t[0])).map(t => [t[0], t[1]])); });
 // two levels: EX.PX Clinical holds Autism, and Autism opens to its own items
 const g = NAVG.find(x => x.id === 'expx'); if (g) T.forEach(t => g.items.push([t[0], t[1]]));
 NAVG.push({ id: 'autism', label: 'Autism', ico: (typeof SKMAP !== 'undefined' && SKMAP['expx-autism']) || 'clin', items: [['expx-autism', 'Autism guide']].concat(T.map(t => [t[0], t[1]])) });
 const st = document.createElement('style'); st.textContent = '#nav .nav-sub .nav-sub a{padding-left:46px!important}'; document.head.appendChild(st);
} catch (e) { console.warn('autism tools nav', e); }
T.forEach(([k, n, u, , d]) => { P[k] = () => head('Autism', n, d) +
 `<iframe id="autismFrame" src="${u}" class="vbt-frame" allow="camera *; fullscreen *; screen-wake-lock *; autoplay *; web-share *" allowfullscreen title="${n}"></iframe>` +
 `<p class="muted" style="font-size:12px">For practice and play, not a treatment or a test. A qualified therapist should set the goals. An adult stays with the child; stop if the child is upset. ${k === 'autism-count' ? '' : 'Video and '}results stay on this device${k === 'autism-count' ? '' : ' unless you download the video'}.</p>`; });
/* a data refresh from the cloud must not restart an activity the child is in the middle of */
let was = '';
const _r = render;
render = function () {
 const h = location.hash, same = h === was; was = h;
 if (same && byKey(h.slice(1)) && document.getElementById('autismFrame') && authUser()) { try { drawNav(h.slice(1)); } catch (e) {} return; }
 return _r.apply(this, arguments);
};
// this file loads after the first drawing: show the new items, and draw a page that was opened directly
try { const nv = document.getElementById('nav'); if (byKey(location.hash.slice(1))) render(); else if (nv && nv.children.length) drawNav(location.hash.slice(1)); } catch (e) {}
})();
