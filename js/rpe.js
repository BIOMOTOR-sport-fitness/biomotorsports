/* BIOMOTOR – RPE scale picker (platform-wide, add-on only).
   Tap any RPE box and the right scale opens; tap a number and it is written into the box.
   It never changes how a module saves or calculates – it only fills the box the user tapped
   and fires the box's normal input / change events.
   Scale choice:
   • Borg RPE 6–20  – exercise intensity / perceived exertion (boxes labelled 6–20, or exercise-level RPE in Periodisation)
   • Borg CR-10 0–10 – session-RPE and internal training load (sRPE × minutes), set RPE and every box limited to 0–10 */
(function () {
  if (window.BM_RPE) return; window.BM_RPE = 1;
  const BORG = [[6, 'No exertion at all'], [7, 'Extremely light'], [8, ''], [9, 'Very light'], [10, ''], [11, 'Light'], [12, ''], [13, 'Somewhat hard'], [14, ''], [15, 'Hard (heavy)'], [16, ''], [17, 'Very hard'], [18, ''], [19, 'Extremely hard'], [20, 'Maximal exertion']];
  const CR10 = [[0, 'Rest'], [1, 'Very, very easy'], [2, 'Easy'], [3, 'Moderate'], [4, 'Somewhat hard'], [5, 'Hard'], [6, ''], [7, 'Very hard'], [8, ''], [9, ''], [10, 'Maximal']];
  const SC = { borg: { t: 'Borg RPE Scale 6–20', s: 'Exercise intensity · perceived exertion (Borg 1982)', L: BORG, lo: 6, hi: 20 },
    cr10: { t: 'Borg CR-10 Scale 0–10', s: 'Session-RPE · internal training load = RPE × minutes (Foster 2001)', L: CR10, lo: 0, hi: 10 } };
  // colour band: green → amber → red along the scale (text stays in text colours)
  const band = (v, lo, hi) => { const f = (v - lo) / (hi - lo); return f < .34 ? '#15803d' : f < .6 ? '#ca8a04' : f < .8 ? '#ea580c' : '#c8102e'; };
  const labelOf = el => { let t = ''; const l = el.closest('label'); if (l) t += ' ' + l.textContent; const p = el.parentElement; if (p) { const ll = p.querySelector(':scope > label'); if (ll && ll !== l) t += ' ' + ll.textContent; let s = el.previousElementSibling; while (s && !t.trim()) { if (s.tagName === 'LABEL') t += ' ' + s.textContent; s = s.previousElementSibling; } } return t; };
  function kind(el) {
    if (!el || el.tagName !== 'INPUT' || el.readOnly || el.disabled || el.dataset.noRpe != null) return null;
    if (!/^(number|text|)$/.test(el.type || '')) return null;
    const key = [el.name, el.id, el.dataset.k].filter(Boolean).join(' '), ph = el.placeholder || '', ti = el.title || '', lab = labelOf(el);
    const keyHit = /(^|[\s._-])rpe(\b|$)|^lmR$|^lmRPE_/i.test(key) || /(^|\s)lmR(\s|$)/.test(key);
    const labHit = /\bRPE\b/.test(lab) && !/\bRIR\b/.test(lab) && lab.length < 90;
    const phHit = /^\s*RPE\s*$/i.test(ph);
    if (!keyHit && !labHit && !phHit) return null;
    if (el.type === 'text' && /e\.g\./i.test(ph) && !keyHit) return null;          // free-text intensity boxes ("e.g. RPE 6, 60% 1RM")
    if (/\bRIR\b/i.test(key)) return null;
    const all = lab + ' ' + ph + ' ' + ti;
    if (/6\s*[–-]\s*20/.test(all) || el.max === '20') return { sc: 'borg', fixed: true };
    if (/\b[01]\s*[–-]\s*10\b/.test(all) || el.max === '10') return { sc: 'cr10', fixed: true };
    if (el.type === 'number') return { sc: 'cr10', fixed: true };
    if (/\.ex\.\d+\.rpe$/.test(el.dataset.k || '') || /xe\.e\.rpe/.test(el.getAttribute('oninput') || '')) return { sc: 'borg', fixed: false };   // exercise-level RPE (text)
    return { sc: 'cr10', fixed: false };
  }
  let box = null, cur = null;
  const css = `#bmRpe{position:fixed;z-index:99999;width:min(340px,calc(100vw - 16px));max-height:min(70vh,520px);overflow:auto;background:var(--card,#fff);color:var(--text,#1d1d22);border:1px solid var(--line,#e5e7eb);border-radius:14px;box-shadow:0 12px 32px rgba(0,0,0,.28);padding:10px;font-size:13px}
  #bmRpe .h{display:flex;justify-content:space-between;align-items:flex-start;gap:8px}#bmRpe .h b{font-size:14px}#bmRpe .s{color:var(--muted,#646873);font-size:11.5px;margin:2px 0 8px}
  #bmRpe .tabs{display:flex;gap:6px;margin-bottom:8px}#bmRpe .tabs button{flex:1;border:1px solid var(--line,#e5e7eb);background:transparent;color:inherit;border-radius:9px;padding:6px 4px;font-size:12px;font-weight:700;cursor:pointer}#bmRpe .tabs button.on{background:#c8102e;color:#fff;border-color:#c8102e}
  #bmRpe .r{display:flex;align-items:center;gap:10px;width:100%;border:0;background:transparent;color:inherit;padding:7px 8px;border-radius:9px;cursor:pointer;text-align:left;font-size:13px}#bmRpe .r:hover,#bmRpe .r.on{background:rgba(127,127,127,.14)}
  #bmRpe .n{min-width:30px;height:26px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;font-weight:800;color:#fff}#bmRpe .x{border:0;background:transparent;color:inherit;font-size:18px;cursor:pointer;line-height:1;padding:0 4px}
  #bmRpe .f{color:var(--muted,#646873);font-size:11px;margin-top:6px}`;
  function close() { if (box) box.remove(); box = null; cur = null; }
  function put(el, v) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
  function draw(el, k, sc) {
    const S = SC[sc], v = parseFloat(String(el.value).replace(',', '.')), r = el.getBoundingClientRect();
    if (!box) { box = document.createElement('div'); box.id = 'bmRpe'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'RPE scale'); document.body.appendChild(box); if (!document.getElementById('bmRpeCss')) { const st = document.createElement('style'); st.id = 'bmRpeCss'; st.textContent = css; document.head.appendChild(st); } }
    box.innerHTML = `<div class="h"><div><b>${S.t}</b><div class="s">${S.s}</div></div><button type="button" class="x" aria-label="Close" data-x>×</button></div>
     ${k.fixed ? '' : `<div class="tabs"><button type="button" class="${sc === 'borg' ? 'on' : ''}" data-sc="borg">Borg 6–20</button><button type="button" class="${sc === 'cr10' ? 'on' : ''}" data-sc="cr10">CR-10 (0–10)</button></div>`}
     ${S.L.map(([n, d]) => `<button type="button" class="r ${v === n ? 'on' : ''}" data-v="${n}"><span class="n" style="background:${band(n, S.lo, S.hi)}">${n}</span><span>${d || '<span style="opacity:.45">–</span>'}</span></button>`).join('')}
     <div class="f">Tap a number to fill the box. You can still type a value (e.g. ${sc === 'cr10' ? '6.5' : '13'}).</div>`;
    const W = Math.min(340, innerWidth - 16), below = innerHeight - r.bottom, H = Math.min(innerHeight * .7, 520);
    box.style.left = Math.max(8, Math.min(r.left, innerWidth - W - 8)) + 'px';
    box.style.top = (below > 260 || below > r.top ? Math.min(r.bottom + 6, innerHeight - 120) : Math.max(8, r.top - Math.min(H, r.top - 14) - 6)) + 'px';
    box.style.maxHeight = (below > 260 || below > r.top ? Math.max(200, Math.min(H, innerHeight - r.bottom - 14)) : Math.min(H, r.top - 14)) + 'px';
    cur = { el, k, sc };
  }
  function open(el) { const k = kind(el); if (!k) return; draw(el, k, el.dataset.rpeSc || k.sc); }
  document.addEventListener('focusin', e => { const t = e.target; if (box && box.contains(t)) return; if (t && t.tagName === 'INPUT' && kind(t)) open(t); else if (cur && t !== cur.el) close(); });
  document.addEventListener('click', e => { const t = e.target;
    if (box && box.contains(t)) { const b = t.closest('button'); if (!b || !cur) return; e.preventDefault();
      if (b.dataset.x != null) { close(); return; }
      if (b.dataset.sc) { cur.el.dataset.rpeSc = b.dataset.sc; draw(cur.el, cur.k, b.dataset.sc); return; }
      if (b.dataset.v != null) { const el = cur.el, val = b.dataset.v; close(); put(el, val); } return; }
    if (t && t.tagName === 'INPUT' && kind(t)) { if (!box) open(t); return; }
    if (box) close(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && box) close(); });
  addEventListener('resize', () => { if (cur && document.body.contains(cur.el)) draw(cur.el, cur.k, cur.sc); else close(); });
  addEventListener('scroll', () => { if (cur && !document.body.contains(cur.el)) close(); }, true);
  window.BM_RPE_kind = kind;
})();
