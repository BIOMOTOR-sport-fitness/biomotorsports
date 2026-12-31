/* BIOMOTOR – BIOMOTOR Live Session (v280: background effects (js/live-bg.js), full screen with everybody and every tool, video that comes back by itself, 🔁 Refresh; live video room, group sessions, join link, workout sheet EX.PX, Workout Design (saved sheets per athlete), timer / rest, spoken cues in a female or male voice, screen sharing, schedule and reminders)
   Load this file BEFORE js/page-access.js: that file keeps a copy of the athlete / parent pages when it loads.
   A coach (for example in Mumbai) runs a live training session with an athlete who trains at home in another city.
   Both open BIOMOTOR on their own phone. The athlete only joins and puts the phone in front of them.

   HOW IT CONNECTS
   - The coach creates a session for one athlete (server: live_create, supabase/stage3/63_live_training.sql).
   - Everyone in the session opens the PRIVATE Supabase channel live:<session id>. The server lets in only:
       coach  = staff who may change this athlete's records
       client = the athlete's own login
       parent = a parent / guardian login, only while the athlete is under 18 (they watch; no camera)
     The channel carries only the short "connect" messages (WebRTC offer / answer / network candidates).
   - The video and sound go straight between the phones (WebRTC, encrypted). Nothing is recorded or stored.
     When a mobile network blocks a direct connection, an optional relay (TURN) is asked from the
     live-ice Edge Function (supabase/functions/live-ice). Without it, STUN only.
   - Each pair of phones also opens a data channel "bm". Step 1 uses it for coach cues and a rest timer.
     It carries the coach's cues, the shared timer / stopwatch and the sets & reps count (one "state" message).
     Later steps send their commands and numbers on it (coach taps the plate → VBT tracking runs on the
     athlete's phone → only the numbers come back), so the full-quality video is analysed where it is filmed.
     window.BMLIVE.listen(type, fn) and BMLIVE.send(msg) are the hooks for those steps.
   JOIN LINK (like Google Meet): https://app.biomotorsports.com/#join-<session id>. Opening it asks to sign in if needed and then
   offers Join. It opens nothing by itself: the server still lets in only the coach, the athlete and (under 18) the parent.
   Under 18: the session can be created only when a parent login is linked; the parent sees every session of
   their child, can watch it live and sees who joined and left.
   WHEN THE VIDEO STOPS (v280): phones take the camera away when another app is opened. checkMedia() opens it again on return, heal()
   repairs the connection, watchPeers() looks every 2 s whether pictures really come and go and repairs step by step, and 🔁 Refresh
   (ltRefresh) starts camera, channel and connection anew without leaving the session. */
(function () {
'use strict';
if (typeof P === 'undefined' || typeof NAV === 'undefined') return;
const E = typeof esc === 'function' ? esc : s => String(s == null ? '' : s);
const KEY = 'live-session', NAMEP = 'BIOMOTOR Live Session', GRP = 'BIOMOTOR LIVE SESSION';
const STUN = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
// an empty picture: the Android app's video player otherwise shows a big grey "play" picture until the first frame arrives
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const hasRelay = list => (list || []).some(x => [].concat(x.urls || []).some(u => /^turns?:/i.test(String(u))));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/* ---------- sidebar: its own section for staff, and for athletes / parents ---------- */
if (!NAV.some(g => g[1].some(x => x[0] === KEY))) {
  const i = NAV.findIndex(g => g[0] === 'TRAIN');
  NAV.splice(i >= 0 ? i + 1 : 1, 0, [GRP, [[KEY, NAMEP]]]);
}
try {
  if (typeof ATH_NAV !== 'undefined' && !ATH_NAV.some(g => g[1].some(x => x[0] === KEY))) {
    const i = ATH_NAV.findIndex(g => g[0] === 'MY TRAINING');
    ATH_NAV.splice(i >= 0 ? i + 1 : ATH_NAV.length - 1, 0, [GRP, [[KEY, NAMEP]]]);
  }
  if (typeof PORTAL_PAGES !== 'undefined' && !PORTAL_PAGES.includes(KEY)) PORTAL_PAGES.push(KEY);
} catch (e) {}
TITLES[KEY] = NAMEP;

/* ---------- state ---------- */
const LT = window.BMLIVE = {
  on: false, id: '', role: '', title: '', athlete: '', minor: false, myName: '', pid: '', ch: null, local: null, ice: STUN,
  peers: {}, main: '', facing: 'user', mic: true, cam: true, st: null, tickT: null, panel: 'sheet', cueT: null, statT: null, helloT: null, wake: null,
  list: null, listAt: 0, listErr: '', busy: false, handlers: {}, joinedAt: 0, noRelay: false, n5: 0, lastBeep: 0, endBeep: 0
};
const me = () => { try { return authUser(); } catch (e) { return null; } };
const cloudOk = () => typeof CLOUD !== 'undefined' && !!CLOUD && typeof SB !== 'undefined' && !!SB && typeof BMT !== 'undefined' && !!BMT.org;
const isPortal = u => typeof portalUser === 'function' && portalUser(u);
const isViewer = u => !!u && !u.owner && u.role === 'Viewer';
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
const fmtWhen = t => { try { return new Date(t).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };
const errText = e => String((e && (e.message || e.error_description)) || e || 'Unknown problem').slice(0, 220);
const notReady = e => /PGRST202|live_list|live_create|live_join|function .* does not exist|Could not find the function/i.test(String((e && (e.code + ' ' + e.message)) || e));
function under18(a) { if (!a || !a.dob) return true; const d = new Date(a.dob), n = new Date(); n.setFullYear(n.getFullYear() - 18); return !(d <= n); }

/* ---------- styles (kept with this feature) ---------- */
if (!document.getElementById('ltCss')) {
  const s = document.createElement('style'); s.id = 'ltCss';
  s.textContent = `
.lt-grid{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:14px}@media(max-width:900px){.lt-grid{grid-template-columns:1fr}}
.lt-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 0;border-bottom:1px solid var(--line)}.lt-row:last-child{border-bottom:0}
.lt-live{display:inline-flex;align-items:center;gap:6px;color:var(--bad);font-weight:700;font-size:12px}.lt-live:before{content:'';width:8px;height:8px;border-radius:50%;background:var(--bad);animation:ltp 1.2s infinite}
@keyframes ltp{50%{opacity:.25}}
.lt-room{position:fixed;inset:0;z-index:9000;background:#05070b;color:#fff;display:flex;flex-direction:column;font-family:inherit}
.lt-top{display:flex;align-items:center;gap:10px;padding:calc(8px + env(safe-area-inset-top)) 12px 8px;background:#0c1018;border-bottom:1px solid #1d2331;flex-wrap:wrap}
.lt-top b{font-size:15px}.lt-top .lt-sub{font-size:12px;color:#9aa3b5}.lt-chip{font-size:11.5px;padding:3px 8px;border-radius:99px;background:#1a2130;color:#cfd6e4;white-space:nowrap}
.lt-chip.ok{background:#12351f;color:#5fe08f}.lt-chip.warn{background:#3a2c0c;color:#ffc94d}.lt-chip.bad{background:#3d1414;color:#ff7a7a}.lt-chip.minor{background:#2b1f45;color:#c9b3ff}
.lt-stage{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;background:#000;overflow:hidden}
.lt-stage video{width:100%;height:100%;object-fit:contain;background:#000}
.lt-wait{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;text-align:center;padding:20px;color:#c8cfdc;font-size:15px}
.lt-cue{position:absolute;left:50%;top:58%;transform:translate(-50%,-50%);z-index:6;max-width:92%;background:rgba(242,106,27,.94);color:#fff;font-size:clamp(22px,6vw,54px);font-weight:800;padding:10px 22px;border-radius:16px;text-align:center;display:none;box-shadow:0 10px 30px rgba(0,0,0,.5)}
.lt-logo{height:30px;width:auto;flex:0 0 auto}@media(max-width:600px){.lt-logo{height:22px}}
.lt-mark{position:absolute;right:10px;bottom:10px;height:26px;opacity:.55;pointer-events:none;z-index:1}
.lt-ex{font-size:clamp(16px,4.2vw,30px);font-weight:800;line-height:1.15;max-width:46vw;overflow-wrap:anywhere}
.lt-box.rest{border-color:#22c55e}.lt-box.rest small{color:#86efac}.lt-next{font-size:13px;font-weight:700;border-width:1px;opacity:.9}
@media(max-width:600px){.lt-hud{max-width:58%}.lt-box{padding:4px 10px}.lt-clk{font-size:30px}.lt-big{font-size:20px}}
.lt-coach{max-height:46vh;overflow:auto}
.lt-now{width:100%;background:#151a25;border:1px solid #343a4d;border-radius:12px;padding:8px;display:flex;flex-direction:column;gap:6px;align-items:center}.lt-now-t{font-weight:800;font-size:14px;text-align:center}
.lt-coach button.on{background:#f26a1b;border-color:#f26a1b}
.lt-sheet{width:100%;display:flex;flex-direction:column;gap:4px}.lt-sheet-h{font-weight:800;font-size:14px;color:#ffb27f;margin-top:4px}
.lt-sec{font-weight:800;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#9aa3b5;margin-top:8px}
/* c = tick, g = start, v = eye, n = name, m = exercise type, s = sets, r = reps, d = duration, l = load, t = rest, o = notes, x = delete */
.lt-r{display:grid;grid-template-columns:40px 48px 40px minmax(130px,2fr) 118px 52px 64px 196px 72px 60px minmax(90px,1.5fr) 44px;gap:4px;align-items:center}
.lt-r.lt-rh span{font-size:11px;color:#9aa3b5}.lt-r input{padding:5px 6px;font-size:13px;min-width:0}.lt-r input[type=checkbox]{width:30px;height:30px;margin:0;justify-self:center;cursor:pointer}
.lt-r.on{background:rgba(242,106,27,.18);border-radius:8px}.lt-r.done input:not([type=checkbox]){opacity:.55;text-decoration:line-through}
.lt-coach .lt-go,.lt-coach .lt-del{padding:0;width:100%;height:44px;font-size:18px}.lt-coach .lt-add{align-self:flex-start;padding:10px 18px;min-height:44px;font-size:14px}
.lt-coach .lt-r input:not([type=checkbox]){min-height:40px}.lt-wds .lt-del{padding:0;height:44px;font-size:16px}.lt-wds .lt-add{min-height:44px}
.lt-box.lt-nextb{pointer-events:auto;cursor:pointer;color:#fff;font:inherit;font-size:17px;font-weight:800;text-align:right;min-height:56px;min-width:110px;padding:8px 16px;opacity:1;background:rgba(242,106,27,.92);touch-action:manipulation}.lt-box.lt-nextb small{color:#fff}.lt-nextb:active{transform:scale(.96)}
.lt-r.wd{grid-template-columns:40px minmax(130px,2fr) 118px 58px 72px 150px 84px 66px minmax(110px,1.5fr) 44px;padding:2px 0}
@media(max-width:1240px){.lt-r>.c-c{grid-area:c}.lt-r>.c-g{grid-area:g}.lt-r>.c-v{grid-area:v}.lt-r>.c-n{grid-area:n}.lt-r>.c-m{grid-area:m}.lt-r>.c-s{grid-area:s}.lt-r>.c-r{grid-area:r}.lt-r>.c-d{grid-area:d}.lt-r>.c-l{grid-area:l}.lt-r>.c-t{grid-area:t}.lt-r>.c-o{grid-area:o}.lt-r>.c-x{grid-area:x}
 .lt-r{padding:4px 0;border-bottom:1px solid #1d2331}.lt-wds .lt-r{border-bottom-color:var(--line)}
 .lt-r:not(.wd){grid-template-columns:40px 52px 64px 200px 76px 64px minmax(60px,1fr) 44px;grid-template-areas:"c g n n n n m x" "v s r d l t o o"}
 .lt-r.wd{grid-template-columns:40px 58px 72px 160px 84px 66px minmax(40px,1fr) 44px;grid-template-areas:"v n n n m m m x" ". s r d l t o o"}
 .lt-r.lt-rh{padding:0;border:0}.lt-r.lt-rh>.c-c,.lt-r.lt-rh>.c-g,.lt-r.lt-rh>.c-n,.lt-r.lt-rh>.c-m,.lt-r.lt-rh>.c-x,.lt-r.wd.lt-rh>.c-v{display:none}
 .lt-r.lt-rh:not(.wd){grid-template-areas:"v s r d l t o o"}.lt-r.wd.lt-rh{grid-template-areas:". s r d l t o o"}}
@media(max-width:700px){.lt-r:not(.wd){grid-template-columns:40px 48px 56px minmax(0,1fr) 44px;grid-template-areas:"c g n n x" "v s r d d" "m m m l l"}
 .lt-r.lt-rh:not(.wd){grid-template-areas:"v s r d d"}.lt-r:not(.wd)>.c-t,.lt-r:not(.wd)>.c-o,.lt-r.lt-rh:not(.wd)>.c-l{display:none}
 .lt-r.wd{grid-template-columns:40px minmax(0,1fr) 50px 56px 44px;grid-template-areas:"v n n n x" ". m s r r" ". d d d d" ". l l t t" ". o o o o"}.lt-r.wd.lt-rh{display:none}}
.lt-r select{width:100%;min-width:0;min-height:40px;padding:5px 6px;font-size:14px}
.lt-mo{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;margin:0 0 4px 12px;padding:8px 10px;border-left:3px solid #f26a1b;background:rgba(242,106,27,.08);border-radius:0 10px 10px 0;font-size:13px}
.lt-mo b{flex:1 0 100%}.lt-mo-l{display:flex;flex-wrap:wrap;gap:6px;align-items:center;width:100%}.lt-mo label{display:inline-flex;align-items:center;gap:5px}
.lt-sheet .lt-mo input{flex:0 0 auto;width:62px;min-width:0;min-height:40px;padding:5px 6px}.lt-sheet .lt-mo input.ld{width:92px}.lt-mo .lt-dur{width:150px}.lt-sheet .lt-mo .lt-dur input{flex:1 1 0;width:0}
.lt-mo button{min-height:40px}.lt-gh{font-size:12.5px;font-weight:800;color:#ffb27f;border-left:3px solid #f26a1b;padding:4px 8px;margin-top:4px}.lt-wds .lt-gh{color:var(--accent)}.lt-r.lt-grp{border-left:3px solid #f26a1b;padding-left:4px}
.lt-coach .lt-tb{flex:0 0 44px;height:44px;padding:0;font-size:18px}.lt-coach .lt-tb.run{background:#f26a1b;border-color:#f26a1b}.lt-coach .lt-tb.pau{background:#16a34a;border-color:#16a34a}
.lt-part{font-size:16px;font-weight:800;color:#ffb27f}
.lt-dur{display:flex;align-items:center;gap:3px;min-width:0;max-width:260px}.lt-dur input{flex:1 1 0;min-width:0}.lt-dur span{font-size:11px;color:#9aa3b5}.lt-wds .lt-dur span{color:var(--muted,#667)}
.lt-wds .lt-sheet-h{color:var(--accent);font-size:15px}.lt-wds .lt-sec{color:var(--muted,#667)}.lt-wds .lt-r.lt-rh span{color:var(--muted,#667)}
.lt-wds .lt-r input:not([type=checkbox]),.lt-r input:not([type=checkbox]):not(.lt-vis){width:100% !important}
.lt-wdath{display:flex;gap:8px;align-items:center;width:100%;text-align:left;padding:8px 6px;border:0;border-bottom:1px solid var(--line);background:none;font:inherit;color:inherit;cursor:pointer}.lt-wdath:hover{background:var(--soft,rgba(0,0,0,.04))}
.lt-wdsh{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--line)}.lt-wdsh.on{background:rgba(242,106,27,.08);border-radius:8px;padding:8px}
.lt-wdopt{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}
.lt-sheetv{position:absolute;left:10px;top:10px;max-width:min(78%,360px);max-height:70%;overflow:auto;background:rgba(5,7,11,.88);border:1px solid #343a4d;border-radius:12px;padding:8px 10px;z-index:4;display:none;font-size:13px}
.lt-sv-h{font-weight:800;color:#ffb27f;margin-bottom:4px}.lt-sv-s{font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#9aa3b5;margin:6px 0 2px}
.lt-sv-r{display:grid;grid-template-columns:22px 1fr;column-gap:4px;padding:3px 0}.lt-sv-r i{grid-column:2;font-style:normal;color:#9aa3b5;font-size:12px}.lt-sv-r.on b{color:#ffb27f}.lt-sv-r.done b{text-decoration:line-through;opacity:.7}
.lt-athbox{max-height:210px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:4px 8px;margin-top:6px}
.lt-athrow{display:flex;gap:8px;align-items:center;padding:5px 0;margin:0;font-weight:400;cursor:pointer;border-bottom:1px solid var(--line)}.lt-athrow:last-child{border-bottom:0}
.lt-sw{display:flex;gap:10px;align-items:flex-start;margin:10px 0 0;font-weight:400;cursor:pointer}
.lt-calday{font-weight:800;font-size:12.5px;margin:10px 0 2px;color:var(--accent)}.lt-calrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:6px 0;border-bottom:1px solid var(--line)}
.lt-grid2{position:absolute;inset:0;display:none;gap:4px;padding:4px;align-content:center}.lt-isgrid .lt-grid2{display:grid}.lt-isgrid #ltMain{visibility:hidden}
.lt-gtile{position:relative;background:#111;border:2px solid #2a3142;border-radius:10px;overflow:hidden;cursor:pointer;aspect-ratio:3/4;max-height:calc((100vh - 200px) / 2)}
.lt-gtile video{width:100%;height:100%;object-fit:cover}.lt-gtile span{position:absolute;left:4px;bottom:4px;font-size:11px;background:rgba(0,0,0,.6);padding:1px 6px;border-radius:6px}
.lt-gtile.self video{transform:scaleX(-1)}.lt-gtile.self.back video{transform:none}
#ltMain{cursor:pointer}#ltMain.mirror{transform:scaleX(-1)}
.lt-chipp{align-self:flex-end;font-size:11px;background:rgba(0,0,0,.6);padding:3px 8px;border-radius:8px}
.lt-wm{position:absolute;left:50%;bottom:8px;transform:translateX(-50%);font-size:11px;color:rgba(255,255,255,.35);pointer-events:none;z-index:2;white-space:nowrap}
.lt-tap{position:absolute;left:50%;bottom:22%;transform:translateX(-50%);z-index:3;padding:14px 22px;border-radius:14px;border:0;background:#f26a1b;color:#fff;font:inherit;font-size:17px;font-weight:800;box-shadow:0 10px 30px rgba(0,0,0,.5);cursor:pointer}
.lt-diag{position:absolute;left:10px;top:10px;max-width:min(92%,420px);background:rgba(5,7,11,.9);border:1px solid #343a4d;border-radius:12px;padding:10px 12px;font-size:12.5px;line-height:1.45;color:#dfe5f0;z-index:4;display:none}
.lt-open #modal{z-index:9050}.lt-open #toast{z-index:9100}
.lt-hud{position:absolute;right:10px;top:10px;display:flex;flex-direction:column;gap:8px;align-items:flex-end;pointer-events:none;max-width:60%}
.lt-box{background:rgba(5,7,11,.78);border:2px solid #f26a1b;border-radius:14px;padding:6px 14px;text-align:right;color:#fff}
.lt-box small{display:block;font-size:11px;letter-spacing:.06em;color:#ffb27f;font-weight:700;text-transform:uppercase}
.lt-clk{font-size:clamp(28px,8vw,64px);font-weight:800;font-variant-numeric:tabular-nums;line-height:1.05}.lt-clk.end{color:#ff6b6b}
.lt-big{font-size:clamp(22px,6vw,46px);font-weight:800;font-variant-numeric:tabular-nums;line-height:1.1}.lt-big b{color:#ffb27f}
.lt-dots{font-size:12px;color:#cfd6e4;margin-top:2px}
.lt-flash{position:absolute;left:50%;top:42%;transform:translate(-50%,-50%);font-size:clamp(40px,14vw,120px);font-weight:900;color:#5fe08f;text-shadow:0 6px 30px rgba(0,0,0,.6);display:none;pointer-events:none}
.lt-tabs{display:flex;gap:6px;width:100%;justify-content:center}.lt-tabs button.on{background:#f26a1b;border-color:#f26a1b}
.lt-pane{display:flex;gap:6px;flex-wrap:wrap;justify-content:center;align-items:center;width:100%}
.lt-coach .lt-plus{font-size:20px;font-weight:800;padding:12px 22px;background:#16a34a;border-color:#16a34a}
.lt-coach .lt-num{display:inline-flex;align-items:center;gap:4px;background:#0f131c;border:1px solid #343a4d;border-radius:10px;padding:2px 4px;font-size:13px}
.lt-coach .lt-num button{padding:4px 9px}.lt-coach .lt-num b{min-width:22px;text-align:center}
.lt-coach select{padding:7px 8px;border-radius:10px;border:1px solid #343a4d;background:#0f131c;color:#fff;font:inherit}
.lt-thumbs{position:absolute;left:10px;bottom:10px;display:flex;gap:8px;flex-wrap:wrap;max-width:calc(100% - 20px)}
.lt-thumb{position:relative;width:min(28vw,150px);aspect-ratio:3/4;background:#111;border:2px solid #2a3142;border-radius:12px;overflow:hidden;cursor:pointer}
.lt-thumb.on{border-color:#f26a1b}.lt-thumb video{width:100%;height:100%;object-fit:cover}.lt-thumb span{position:absolute;left:4px;bottom:4px;font-size:11px;background:rgba(0,0,0,.6);padding:1px 6px;border-radius:6px}
.lt-thumb.self video{transform:scaleX(-1)}.lt-thumb.self.back video{transform:none}
.lt-bar{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;padding:10px 10px calc(10px + env(safe-area-inset-bottom));background:#0c1018;border-top:1px solid #1d2331}
.lt-bar button{min-width:58px;padding:9px 12px;border-radius:12px;border:1px solid #343a4d;background:#1a1f2c;color:#fff;font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.lt-bar button.off{background:#3d1414;border-color:#6b2121}.lt-bar button.pri{background:#f26a1b;border-color:#f26a1b}.lt-bar button.red{background:#b3261e;border-color:#b3261e}
.lt-room .lt-fx{flex:0 0 auto}.lt-coach{display:none;gap:6px;flex-wrap:wrap;justify-content:center;padding:8px 10px 0;background:#0c1018}.lt-coach.open{display:flex}
.lt-bar i{font-style:normal}.lt-bar i+span{margin-left:5px}.lt-bar button:disabled{opacity:.6}
.lt-info{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2;background:rgba(5,7,11,.82);border-radius:12px;padding:10px 16px;font-size:15px;font-weight:600;text-align:center;max-width:80%;display:none}
/* full screen: the video fills the screen; the other person's box, timer, sets & reps, buttons and the coach panel stay on it */
.lt-full .lt-top{position:absolute;left:0;top:0;z-index:5;background:none;border:0;padding:calc(10px + env(safe-area-inset-top)) 10px 0;gap:6px;max-width:50%}.lt-full .lt-top>.lt-logo,.lt-full .lt-top>.lt-ttl{display:none}.lt-full .lt-top .lt-chip:not(#ltInvite){background:rgba(5,7,11,.72)}
.lt-full .lt-hud{top:calc(10px + env(safe-area-inset-top))}.lt-full .lt-sheetv,.lt-full .lt-diag{top:calc(48px + env(safe-area-inset-top))}
.lt-full .lt-bar{flex-wrap:nowrap;overflow-x:auto;justify-content:safe center;padding:8px 10px calc(8px + env(safe-area-inset-bottom))}.lt-full .lt-bar button{flex:0 0 auto;min-width:0;padding:9px 11px}
.lt-full:not(.lt-pan) .lt-bar{position:absolute;left:0;right:0;bottom:0;z-index:5;border:0;background:linear-gradient(transparent,rgba(0,0,0,.75))}.lt-full:not(.lt-pan) .lt-bar button:not(.red):not(.off):not(.pri){background:rgba(20,25,36,.78)}
.lt-full:not(.lt-pan) .lt-thumbs{bottom:calc(68px + env(safe-area-inset-bottom))}.lt-full:not(.lt-pan) .lt-mark,.lt-full:not(.lt-pan) .lt-wm{bottom:calc(66px + env(safe-area-inset-bottom))}.lt-full .lt-gtile{max-height:calc((100vh - 90px) / 2)}
@media(max-width:1300px){.lt-full .lt-bar button:not(#ltTools):not(#ltLeave):not(#ltEndAll) span{display:none}.lt-full .lt-bar button:not(#ltTools):not(#ltLeave):not(#ltEndAll){font-size:17px}}
@media(max-width:600px){.lt-full .lt-bar{gap:4px;padding-left:6px;padding-right:6px}.lt-full .lt-bar button,.lt-full .lt-bar button:not(#ltTools):not(#ltLeave):not(#ltEndAll){padding:8px 6px;font-size:15px}.lt-full .lt-bar #ltLeave{font-size:12.5px}.lt-full .lt-bar #ltTools span,.lt-full .lt-bar #ltShareS,.lt-full .lt-bar #ltEndAll{display:none}.lt-full .lt-thumb{width:24vw}}
.lt-coach button{padding:7px 11px;border-radius:10px;border:1px solid #343a4d;background:#151a25;color:#fff;font:inherit;font-size:13px;cursor:pointer}
.lt-coach input{flex:1;min-width:140px;padding:7px 10px;border-radius:10px;border:1px solid #343a4d;background:#0f131c;color:#fff;font:inherit}
.lt-coach .lt-r input{min-width:0;padding:5px 6px}
`;
  document.head.appendChild(s);
}

/* ---------- page ---------- */
P[KEY] = function () {
  const u = me();
  const h = head('Train online', NAMEP, 'Live video training with a coach, one athlete or a group, from anywhere. Video goes straight between the phones and is never recorded.');
  if (!cloudOk()) return h + `<div class="card empty">BIOMOTOR Live Session needs the BIOMOTOR cloud and a signed-in account. Check the internet and sign in again.</div>`;
  const staff = !isPortal(u);
  const canCreate = staff && !isViewer(u);
  if (canCreate && WD.on) {
    setTimeout(wdDraw, 0);
    return h + `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px"><button class="btn" onclick="ltWD(false)">← Back to live sessions</button><b style="font-size:17px">📝 Workout Design</b></div><div id="ltWD" style="display:flex;flex-direction:column;gap:12px"></div>`;
  }
  WD.on = false;
  setTimeout(() => { ltLoad(false); ltAthFilter(); }, 0);
  return h + `<div class="lt-grid"><div>
   ${canCreate ? createCard() : ''}
   ${canCreate ? wdCard() : ''}
   <div class="card"><div class="row" style="justify-content:space-between"><b>${staff ? 'Live sessions' : u && u.role === 'Parent' ? 'Live sessions of your child' : 'My live sessions'}</b>
     <span class="row" style="gap:6px"><button class="btn sm" onclick="ltLoad(true)">↻ Refresh</button>${histAdmin() ? '<button class="btn sm ghost danger" onclick="ltClear()">🗑 Clear history</button>' : ''}</span></div>
     <div id="ltList" style="margin-top:6px">${listHtml()}</div></div>
  </div><div>
   <div class="card"><b>📅 Schedule (next 14 days)</b><div id="ltCal" style="margin-top:6px">${calHtml()}</div></div>
   ${remCard(staff)}
   ${tipsCard(staff, u)}</div></div>`;
};

function wdCard() {
  const n = (Array.isArray(db.liveSheets) ? db.liveSheets : []).filter(Boolean).length;
  return `<div class="card"><div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><b>📝 Workout Design</b><button class="btn pri" onclick="ltWD()">📝 Workout Design</button></div>
   <div class="muted" style="font-size:13px;margin-top:4px">Write the workout sheet (EX.PX) before the session and save it for an athlete. It opens by itself when their live session starts.${n ? ' ' + n + ' saved.' : ''}</div></div>`;
}
const athsForCreate = () => (db.athletes || []).filter(a => a && a.status !== 'Inactive' && !a.deletedAt && (!BMT.athUuid || BMT.athUuid(a.id)))
  .sort((a, b) => String(a.name).localeCompare(String(b.name)));
function createCard() {
  const aths = athsForCreate();
  if (!aths.length) return `<div class="card"><b>Start a live session</b><p class="muted" style="margin:6px 0 0">Add an athlete first (with a login), then start a live session for them here.</p></div>`;
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000 + 15 * 60000).toISOString().slice(0, 16);
  return `<div class="card"><b>Start a live session</b>
  <div class="muted" style="font-size:13px;margin:2px 0 8px">Tick one athlete for personal training, or up to 12 for a group – everyone joins with the same link. Under 18: a parent login must be linked, and the parent can watch.</div>
  <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap"><input id="ltAthQ" placeholder="Search athletes" oninput="ltAthFilter()" style="flex:1;min-width:140px"><span class="muted" style="font-size:12.5px" id="ltAthN">0 ticked</span></div>
  <div id="ltAthBox" class="lt-athbox">${aths.map(a => `<label class="lt-athrow" data-n="${E(String(a.name || '').toLowerCase())}"><input type="checkbox" class="lt-athck" value="${E(a.id)}" onchange="ltAthNote()" style="width:auto"> <span>${E(a.name)}${a.sport ? ' <span class="muted">· ' + E(a.sport) + '</span>' : ''}${under18(a) ? ' <span class="muted">· 👪 under 18</span>' : ''}</span></label>`).join('')}</div>
  <div id="ltAthNote" class="muted" style="font-size:12.5px;margin:4px 0 8px"></div>
  <label class="muted" style="font-size:12px">Session name</label>
  <input id="ltTitle" maxlength="120" placeholder="e.g. Lower body strength" value="Live training" style="width:100%;margin:3px 0 8px">
  <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><button class="btn pri" id="ltNowBtn" onclick="ltCreate(true)">● Start now</button>
   <span class="muted" style="font-size:12px">or schedule</span><input id="ltAt" type="datetime-local" value="${now}" style="min-width:180px">
   <select id="ltRep" style="width:auto"><option value="1">Once</option>${[2, 3, 4, 6, 8, 12].map(n => `<option value="${n}">Every week × ${n}</option>`).join('')}</select>
   <button class="btn" onclick="ltCreate(false)">📅 Schedule</button></div></div>`;
}
function ltAthFilter() {
  const q = String((document.getElementById('ltAthQ') || {}).value || '').toLowerCase().trim();
  document.querySelectorAll('#ltAthBox .lt-athrow').forEach(l => { l.style.display = !q || l.dataset.n.includes(q) ? '' : 'none'; });
}
const tickedAths = () => [...document.querySelectorAll('#ltAthBox .lt-athck:checked')].map(c => c.value);
function ltAthNote() {
  const ids = tickedAths(), n = document.getElementById('ltAthNote'), c = document.getElementById('ltAthN');
  if (c) c.textContent = ids.length + ' ticked' + (ids.length > 1 ? ' · group session' : '');
  if (!n) return;
  const minors = ids.map(id => (db.athletes || []).find(x => String(x.id) === id)).filter(a => under18(a));
  n.textContent = (ids.length > 12 ? '12 athletes at most. ' : '') + (minors.length ? '👪 ' + minors.length + ' under 18 (or no date of birth): their parent can watch this session.' : '');
}

function remCard(staff) {
  const R = remGet();
  const sw = (k, l, d) => `<label class="lt-sw"><input type="checkbox" style="width:auto" ${R[k] ? 'checked' : ''} onchange="ltRemSet('${k}',this.checked)"> <span><b>${l}</b><br><span class="muted" style="font-size:12px">${d}</span></span></label>`;
  return `<div class="card"><b>⏰ Reminders 30 min before</b>
   ${sw('note', 'Notification', 'A notification on this device. Works while BIOMOTOR is open (also in the background).')}
   ${sw('alarm', 'Alarm sound', 'An alarm sound and a Join window on this device while BIOMOTOR is open.')}
   ${staff ? sw('wa', 'WhatsApp reminder', 'The reminder window gets a WhatsApp button per athlete with the message and the join link ready – you press Send in WhatsApp.') : ''}
   <p class="muted" style="font-size:12px;margin:8px 0 0">For an alarm that rings even when BIOMOTOR is closed, press <b>📅 Calendar</b> on a session: it goes into your phone's calendar with an alarm 30 minutes before.</p></div>`;
}
const REMK = 'bm_live_rem';
function remGet() { let o = {}; try { o = JSON.parse(localStorage.getItem(REMK) || '{}') || {}; } catch (e) {} return Object.assign({ note: true, alarm: true, wa: true }, o); }
function ltRemSet(k, on) {
  const o = remGet(); o[k] = !!on; try { localStorage.setItem(REMK, JSON.stringify(o)); } catch (e) {}
  if (k === 'note' && on && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  toast((on ? 'On: ' : 'Off: ') + ({ note: 'notification', alarm: 'alarm sound', wa: 'WhatsApp reminder' })[k]);
}

const upcoming = () => (LT.list || []).filter(s => (s.status === 'open' || s.status === 'live') && new Date(s.starts_at) > Date.now() - 3600000 && new Date(s.starts_at) < Date.now() + 14 * 86400000)
  .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
function calHtml() {
  if (LT.list === null) return '<p class="muted">Loading…</p>';
  const L = upcoming(); if (!L.length) return '<p class="muted">Nothing scheduled. Use 📅 Schedule to plan a session.</p>';
  let day = '';
  return L.map(s => {
    const d = new Date(s.starts_at), k = d.toDateString(), id = UUID.test(s.id) ? s.id : '';
    const hd = k !== day ? (day = k, `<div class="lt-calday">${E(d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' }))}</div>`) : '';
    return hd + `<div class="lt-calrow"><b>${E(d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }))}</b><span style="flex:1;min-width:120px">${E(s.title)}<br><span class="muted" style="font-size:12px">${E(s.athlete_name || '')}</span></span>
      ${id ? `<button class="btn sm" onclick="ltIcs('${id}')">📅 Calendar</button>` : ''}${id && s.my_role === 'coach' ? `<button class="btn sm" onclick="ltWa('${id}')">💬 WhatsApp</button>` : ''}</div>`;
  }).join('');
}

/* calendar: a .ics file (iPhone, Outlook, most Android calendars) with an alarm 30 minutes before, or Google Calendar */
const icsT = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsEsc = s => String(s || '').replace(/[\\;,]/g, m => '\\' + m).replace(/\r?\n/g, '\\n');
function ltIcs(id) {
  const s = (LT.list || []).find(x => x.id === id); if (!s) return;
  const a = new Date(s.starts_at), b = new Date(a.getTime() + 60 * 60000), url = joinUrl(id);
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BIOMOTOR//Live Session//EN', 'BEGIN:VEVENT', 'UID:' + id + '@biomotorsports.com', 'DTSTAMP:' + icsT(new Date()),
    'DTSTART:' + icsT(a), 'DTEND:' + icsT(b), 'SUMMARY:' + icsEsc('BIOMOTOR Live Session – ' + s.title), 'DESCRIPTION:' + icsEsc('Join: ' + url), 'URL:' + url,
    'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEsc('BIOMOTOR Live Session in 30 minutes'), 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const g = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent('BIOMOTOR Live Session – ' + s.title) + '&dates=' + icsT(a) + '/' + icsT(b) + '&details=' + encodeURIComponent('Join: ' + url);
  modal(`<h3 style="margin-top:0">📅 Add to calendar</h3><p class="muted" style="margin-top:0">${E(s.title)} · ${E(fmtWhen(s.starts_at))}</p>
   <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn pri" id="ltIcsBtn">Calendar file (alarm 30 min before)</button><a class="btn" href="${E(g)}" target="_blank" rel="noopener">Google Calendar</a><button class="btn ghost" onclick="closeModal()">Close</button></div>
   <p class="muted" style="font-size:12.5px;margin:10px 0 0">The calendar file works on iPhone, Outlook and most Android calendars and rings 30 minutes before. Google Calendar uses your own reminder setting (usually 30 minutes).</p>`);
  document.getElementById('ltIcsBtn').onclick = () => {
    try { const u = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })), l = document.createElement('a'); l.href = u; l.download = 'biomotor-live-session.ics'; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); }
    catch (e) { toast('This device cannot save the file – use Google Calendar'); }
  };
}
/* WhatsApp: the message and the join link are written for you; you press Send in WhatsApp (no automatic sending) */
function waPhone(p) { let d = String(p || '').replace(/\D/g, ''); if (d.length === 10) d = '91' + d; if (d.length === 11 && d[0] === '0') d = '91' + d.slice(1); return d.length >= 11 && d.length <= 15 ? d : ''; }
function ltWa(id) {
  const s = (LT.list || []).find(x => x.id === id); if (!s) return;
  const map = (BMT.ctx && BMT.ctx.athApp) || {}, aths = (s.athlete_ids || []).map(u => (db.athletes || []).find(a => String(a.id) === String(map[u]))).filter(Boolean);
  const msg = `Hi! Reminder: BIOMOTOR Live Session "${s.title}" at ${fmtWhen(s.starts_at)}. Join here: ${joinUrl(id)}`;
  const link = ph => 'https://wa.me/' + (ph ? ph : '') + '?text=' + encodeURIComponent(msg);
  modal(`<h3 style="margin-top:0">💬 WhatsApp reminder</h3><p class="muted" style="margin-top:0">WhatsApp opens with the message ready. Check it and press Send.</p>
   <div style="max-height:50vh;overflow:auto">${aths.map(a => { const p = waPhone(a.phone), pp = under18(a) ? waPhone(a.parentPhone || a.parent_phone) : ''; return `<div class="lt-row"><span style="flex:1">${E(a.name)}</span>${p ? `<a class="btn sm" target="_blank" rel="noopener" href="${E(link(p))}">Athlete</a>` : ''}${pp ? `<a class="btn sm" target="_blank" rel="noopener" href="${E(link(pp))}">Parent</a>` : ''}${!p && !pp ? `<a class="btn sm" target="_blank" rel="noopener" href="${E(link(''))}">Choose contact</a>` : ''}</div>`; }).join('') || `<a class="btn" target="_blank" rel="noopener" href="${E(link(''))}">Open WhatsApp</a>`}</div>
   <div style="text-align:right;margin-top:10px"><button class="btn" onclick="closeModal()">Close</button></div>`);
}

/* reminder engine: while BIOMOTOR is open on this device (also in a background tab), 30 minutes before each session */
const REMDONE = 'bm_live_remdone';
function remCheck() {
  if (!cloudOk() || LT.on) return;
  const R = remGet(); if (!R.note && !R.alarm && !R.wa) return;
  let done = {}; try { done = JSON.parse(localStorage.getItem(REMDONE) || '{}') || {}; } catch (e) {}
  const now = Date.now();
  const due = upcoming().filter(s => { const t = new Date(s.starts_at).getTime(); return t - now <= 30 * 60000 && t - now > -10 * 60000 && !done[s.id]; });
  if (!due.length) return;
  due.forEach(s => { done[s.id] = now; });
  Object.keys(done).forEach(k => { if (now - done[k] > 3 * 86400000) delete done[k]; });
  try { localStorage.setItem(REMDONE, JSON.stringify(done)); } catch (e) {}
  const s = due[0], mins = Math.max(0, Math.round((new Date(s.starts_at) - now) / 60000)), text = `${s.title} starts ${mins ? 'in ' + mins + ' min' : 'now'} (${fmtWhen(s.starts_at)})`;
  if (R.note && 'Notification' in window && Notification.permission === 'granted') {
    try { navigator.serviceWorker && navigator.serviceWorker.getRegistration ? navigator.serviceWorker.getRegistration().then(g => g ? g.showNotification('BIOMOTOR Live Session', { body: text, tag: 'live-' + s.id, requireInteraction: true }) : new Notification('BIOMOTOR Live Session', { body: text })).catch(() => {}) : new Notification('BIOMOTOR Live Session', { body: text }); } catch (e) {}
  }
  if (R.alarm) { alarm(); setTimeout(alarm, 1500); setTimeout(alarm, 3000); }
  if (R.alarm || R.wa) {
    const id = UUID.test(s.id) ? s.id : '';
    modal(`<h3 style="margin-top:0">⏰ BIOMOTOR Live Session</h3><p>${E(text)}</p><div class="row" style="gap:8px;flex-wrap:wrap">${id && s.joinable ? `<button class="btn pri" onclick="closeModal();ltJoin('${id}')">● Join</button>` : ''}${id && R.wa && s.my_role === 'coach' ? `<button class="btn" onclick="ltWa('${id}')">💬 WhatsApp reminder</button>` : ''}<button class="btn" onclick="closeModal()">Close</button></div>`);
  }
}
setInterval(() => { try { remCheck(); } catch (e) {} }, 30000);
// keep the list fresh for the reminders even when this page is not open (every 5 minutes)
setInterval(() => { if (!LT.on && cloudOk() && location.hash !== '#' + KEY) { LT.listAt = 0; ltLoad(true); } }, 5 * 60000);

function tipsCard(staff, u) {
  return `<div class="card"><b>How it works</b><ol style="margin:8px 0 0;padding-left:20px;font-size:13.5px;line-height:1.55">
   ${staff ? `<li>Start a session for the athlete (now, or at a set time).</li><li>Press <b>Join</b>. You see the athlete's camera; they see and hear you.</li><li>Press <b>🔗 Link</b> to copy the join link and send it to the athlete (WhatsApp, SMS) – like a Google Meet link.</li><li>In the room open <b>🎛 Coach panel → 📋 Workout (EX.PX)</b>: write Warm-up, Main training and Cool-down rows (or <b>📥 Load from program</b> from Quick Programs or Periodisation), tap <b>▶</b> on an exercise, then <b>+1 REP</b> for every rep. <b>Auto</b> moves to the next set, the rest timer and the next exercise by itself; <b>Manual</b> leaves it to you. Cues are spoken on the athlete's phone.</li><li><b>Type</b> of an exercise: Single, Joint exercise or Superset (exercises back to back), Drop set (each drop with its own reps, duration and load) or Cluster set (mini-sets with a short rest). <b>⏱</b> next to Duration starts the time, <b>⏸</b> pauses it, <b>▶</b> goes on.</li><li>Before the session, use <b>📝 Workout Design</b>: pick the athlete, write the sheet (saved as you type). It opens by itself in their live session. Untick 👁 to keep an exercise off the athlete's screen; <b>⏭ Now + next only</b> shows just the exercise being done and the next one.</li><li><b>✨ Effects</b>: blur or change your background. <b>⛶ Full screen</b> keeps the athlete, timer, sets and the coach panel on the screen. If a video ever stops, press <b>🔁 Refresh</b> – the session goes on.</li><li>Press <b>End for everyone</b> when the workout is done.</li>`
     : u && u.role === 'Parent' ? `<li>When the coach starts a session for your child, it shows here.</li><li>Press <b>Watch</b> to see the session live. Your camera and microphone stay off.</li><li>Under each session you can see who joined and left.</li>`
     : `<li>When your coach starts a session, it shows here with a red LIVE mark – or open the join link your coach sent.</li><li>Press <b>Join</b> and allow the camera and microphone.</li><li>Put the phone on the floor or a shelf, 2 to 3 m away, so your whole body is in the picture.</li><li>Train. Your coach sees you and talks to you. You see the exercise, your sets and reps and the rest timer on the screen, and hear the coach's cues. <b>📋 Workout</b> shows the whole session.</li><li>If a video ever stops, press <b>🔁 Refresh</b>.</li>`}
  </ol><div class="muted" style="font-size:12.5px;margin-top:10px">Best on Wi-Fi or a strong 4G/5G signal. Keep the phone charging for long sessions. The video goes straight between the phones and is not saved anywhere.</div></div>`;
}

function listHtml() {
  if (LT.listErr) return `<p class="muted">${E(LT.listErr)}</p>`;
  if (LT.list === null) return `<p class="muted">Loading…</p>`;
  if (!LT.list.length) return `<p class="muted">No live sessions yet.</p>`;
  return LT.list.map(s => {
    const live = s.status === 'live', open = s.status === 'open', id = UUID.test(s.id) ? s.id : '';
    const state = live ? `<span class="lt-live">LIVE</span>` : open ? `<span class="pill p-warn">${new Date(s.starts_at) > new Date(Date.now() + 60000) ? 'Scheduled' : 'Waiting'}</span>` : `<span class="pill">${s.status === 'cancelled' ? 'Cancelled' : 'Ended'}</span>`;
    const btn = !id || !s.joinable ? '' : s.my_role === 'parent' ? `<button class="btn sm pri" onclick="ltJoin('${id}')">👁 Watch</button>` : `<button class="btn sm pri" onclick="ltJoin('${id}')">● Join</button>`;
    const end = id && s.my_role === 'coach' && (live || open) ? `<button class="btn sm ghost danger" onclick="ltEnd('${id}')">${live ? 'End' : 'Cancel'}</button>` : '';
    const log = id && (s.my_role === 'coach' || s.my_role === 'parent') ? `<button class="btn sm ghost" onclick="ltLog('${id}')">Who joined</button>` : '';
    const link = id && s.my_role === 'coach' && (live || open) ? `<button class="btn sm" onclick="ltShare('${id}')">🔗 Link</button><button class="btn sm" onclick="ltWa('${id}')">💬</button>` : '';
    const cal = id && (live || open) ? `<button class="btn sm ghost" title="Add to calendar" onclick="ltIcs('${id}')">📅</button>` : '';
    return `<div class="lt-row"><div style="flex:1;min-width:180px"><b>${E(s.title)}</b> ${state}${(s.group_size || 1) > 1 ? ` <span class="pill">👥 ${+s.group_size}</span>` : ''}${s.minor ? ' <span class="pill" title="Under 18: the parent can watch">👪 Under 18</span>' : ''}
      <div class="muted" style="font-size:12.5px">${E(s.athlete_name)} · ${E(fmtWhen(s.started_at || s.starts_at))} · by ${E(s.created_by_name)}</div></div>${btn}${link}${cal}${end}${log}${id && !live && !open && histAdmin() ? `<button class="btn sm ghost danger" title="Delete this session" aria-label="Delete this session" onclick="ltDel('one','${id}')">🗑</button>` : ''}</div>`;
  }).join('');
}
function listDraw() { const el = document.getElementById('ltList'); if (el) el.innerHTML = listHtml(); const c = document.getElementById('ltCal'); if (c) c.innerHTML = calHtml(); }

async function ltLoad(force) {
  if (!cloudOk()) return;
  if (LT.busy) return LT.loadP; // v282: wait for the load already running (Workout Design sheet did not open after a join link)
  if (!force && LT.list !== null && Date.now() - LT.listAt < 15000) return listDraw();
  LT.busy = true;
  return LT.loadP = (async () => { try {
    const { data, error } = await SB.rpc('live_list', { p_org: BMT.org });
    if (error) throw error;
    LT.list = Array.isArray(data) ? data : []; LT.listErr = '';
  } catch (e) {
    LT.list = []; const u = me();
    LT.listErr = notReady(e) ? (u && (u.owner || (typeof isAdmin === 'function' && isAdmin(u))) ? 'BIOMOTOR Live Session is not set up on the server yet: run supabase/stage3/63_live_training.sql in the Supabase SQL Editor.' : 'BIOMOTOR Live Session is not switched on for this academy yet.') : 'Could not load the sessions: ' + errText(e);
  } finally { LT.busy = false; LT.listAt = Date.now(); listDraw(); } })();
}
async function ltCreate(now) {
  const t = document.getElementById('ltTitle'), at = document.getElementById('ltAt'), rep = document.getElementById('ltRep');
  const ids = tickedAths(); if (!ids.length) return toast('Tick at least one athlete');
  if (ids.length > 12) return toast('12 athletes at most');
  const uu = ids.map(i => BMT.athUuid ? BMT.athUuid(i) : null);
  if (uu.some(x => !x)) return toast('An athlete is not saved in the cloud yet. Wait for the sync and try again.');
  let when = new Date();
  if (!now) { when = at && at.value ? new Date(at.value) : null; if (!when || isNaN(when)) return toast('Choose the date and time'); }
  const times = now ? 1 : Math.max(1, Math.min(12, +(rep && rep.value) || 1)), title = (t && t.value || '').trim() || 'Live training';
  const b = document.getElementById('ltNowBtn'); if (b) b.disabled = true;
  let first = '', made = 0;
  try {
    for (let w = 0; w < times; w++) {
      const d = new Date(when.getTime() + w * 7 * 86400000);
      let r = await SB.rpc('live_create_group', { p_org: BMT.org, p_athletes: uu, p_title: title, p_starts_at: d.toISOString() });
      if (r.error && notReady(r.error)) {
        if (uu.length > 1) throw new Error('Group sessions need the server update 65_live_group.sql first.');
        r = await SB.rpc('live_create', { p_org: BMT.org, p_athlete: uu[0], p_title: title, p_starts_at: d.toISOString() });
      }
      if (r.error) throw r.error;
      if (!first) first = String(r.data); made++;
    }
    toast(now ? 'Session created – opening the room' : made > 1 ? made + ' weekly sessions scheduled' : 'Session scheduled');
    await ltLoad(true);
    if (now && UUID.test(first)) ltJoin(first);
  } catch (e) { const m = errText(e); toast(made ? made + ' created, then: ' + m : m); modalNote(made ? 'Some sessions were not created' : 'Could not start the session', (made ? made + ' were created. ' : '') + (notReady(e) ? 'The server is not set up for live sessions yet.' : m)); if (made) ltLoad(true); }
  finally { if (b) b.disabled = false; }
}
function modalNote(t, m) { try { modal(`<h3 style="margin-top:0">${E(t)}</h3><p>${E(m)}</p><div style="text-align:right"><button class="btn" onclick="closeModal()">OK</button></div>`); } catch (e) {} }
async function ltEnd(id) {
  if (!UUID.test(id)) return;
  if (!confirm('End this live session for everyone?')) return;
  try {
    const { error } = await SB.rpc('live_end', { p_session: id }); if (error) throw error;
    if (LT.on && LT.id === id) { sig({ t: 'end' }); ltLeave('You ended the session.'); }
    toast('Session ended'); ltLoad(true);
  } catch (e) { toast(errText(e)); }
}
/* v285: delete finished sessions (Owner / Organization Admin). The server counts first, so the question shows the real number. */
const histAdmin = () => { const u = me(); return !!(u && typeof isAdmin === 'function' && isAdmin(u)); };
const CLR = [['today', 'Today', 'Finished sessions of today'], ['week', 'This week', 'Finished sessions of the last 7 days, today included'], ['older', 'Older than 7 days', 'Keeps the last 7 days'], ['all', 'All history', 'Every finished session']];
function ltClear() {
  if (!histAdmin()) return;
  modal(`<h3 style="margin-top:0">Clear live session history</h3><p class="muted" style="margin-top:0">Choose what to delete. You are asked once more before anything is deleted. Scheduled and live sessions always stay.</p>
   <div style="display:grid;gap:8px">${CLR.map(([k, t, d]) => `<button class="btn" style="text-align:left;padding:12px 14px" onclick="ltDel('${k}')"><b>${t}</b><br><span class="muted" style="font-size:13px">${d}</span></button>`).join('')}</div>
   <div style="text-align:right;margin-top:12px"><button class="btn" onclick="closeModal()">Cancel</button></div>`);
}
async function ltDel(what, id) {
  if (!histAdmin() || LT.deling || (what === 'one' ? !UUID.test(id || '') : !CLR.some(c => c[0] === what))) return;
  LT.deling = true;
  try {
    const { data, error } = await SB.rpc('live_delete', { p_org: BMT.org, p_what: what, p_session: id || null, p_dry: true }); if (error) throw error;
    const n = +(data && data.n) || 0, m = +(data && data.minors) || 0, c = CLR.find(x => x[0] === what);
    if (!n) return modalNote('Nothing to delete', what === 'one' ? 'This session is already deleted or still open.' : 'There are no finished sessions in this period.');
    modal(`<h3 style="margin-top:0">Delete ${n} session${n === 1 ? '' : 's'}?</h3><p>${what === 'one' ? 'This session' : E(c[1]) + ': ' + E(c[2].toLowerCase())}. The session and its “Who joined” list are deleted for everyone. <b>This cannot be undone.</b></p>
     ${m ? `<p class="pill p-warn" style="display:block;white-space:normal;border-radius:12px;padding:10px 12px">👪 ${m} of them ${m === 1 ? 'is' : 'are'} with an athlete under 18. The parent will no longer see ${m === 1 ? 'it' : 'them'}. The date, athlete and coach stay in the audit log.</p>` : ''}
     <p class="muted">Workout sheets and training logs are not deleted.</p><div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" onclick="closeModal()">Keep</button><button class="btn pri" id="ltDelOk">Delete</button></div>`);
    const b = document.getElementById('ltDelOk'); if (b) b.onclick = async () => {
      b.disabled = true;
      try { const r = await SB.rpc('live_delete', { p_org: BMT.org, p_what: what, p_session: id || null, p_dry: false }); if (r.error) throw r.error; const k = +(r.data && r.data.n) || 0; closeModal(); toast(`${k} session${k === 1 ? '' : 's'} deleted`); ltLoad(true); }
      catch (e) { b.disabled = false; toast(errText(e)); }
    };
  } catch (e) { toast(notReady(e) ? 'The server update 71_live_history_delete.sql is needed first' : errText(e)); }
  finally { LT.deling = false; }
}
async function ltLog(id) {
  if (!UUID.test(id)) return;
  try {
    const { data, error } = await SB.rpc('live_log', { p_session: id }); if (error) throw error;
    const W = { create: 'created the session', join: 'joined', leave: 'left', end: 'ended the session', cancel: 'cancelled the session' };
    const R = { coach: 'coach', client: 'athlete', parent: 'parent' };
    modal(`<h3 style="margin-top:0">Who joined</h3>${(data || []).length ? `<table>${data.map(r => `<tr><td class="muted" style="white-space:nowrap">${E(fmtWhen(r.at))}</td><td><b>${E(r.who)}</b> <span class="muted">(${E(R[r.role] || r.role)})</span> ${E(W[r.action] || r.action)}</td></tr>`).join('')}</table>` : '<p class="muted">Nobody yet.</p>'}
     <div style="text-align:right;margin-top:10px"><button class="btn" onclick="closeModal()">Close</button></div>`);
  } catch (e) { toast(errText(e)); }
}

/* ---------- join link (like Google Meet) ---------- */
const JOIN = /^#join-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i, PEND = 'bm_live_join';
function joinUrl(id) {
  let base = 'https://app.biomotorsports.com';
  try { if (/^https?:$/.test(location.protocol) && location.host) base = location.origin; } catch (e) {}   // the app (capacitor://) uses the website
  return base + '/#join-' + id;
}
function ltShare(id) {
  if (!UUID.test(id)) return;
  const u = joinUrl(id), s = (LT.list || []).find(x => x.id === id), t = (s && s.title) || LT.title || NAMEP;
  modal(`<h3 style="margin-top:0">🔗 Join link</h3>
   <p class="muted" style="margin-top:0">Send this link to the athlete (WhatsApp, SMS, e-mail). They open it, sign in to BIOMOTOR if asked, and press Join.</p>
   <input id="ltLinkBox" readonly value="${E(u)}" style="width:100%;font-size:14px" onclick="this.select()">
   <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn pri" id="ltCopyBtn">Copy link</button>${navigator.share ? '<button class="btn" id="ltShareBtn">Share…</button>' : ''}<button class="btn ghost" onclick="closeModal()">Close</button></div>
   <p class="muted" style="font-size:12.5px;margin:10px 0 0">Only this session's athlete${s && s.minor ? ', their parent' : ''} and the athlete's coaches can open it. Anyone else who gets the link sees "you cannot join this live session".</p>`);
  const msg = `${t} – BIOMOTOR Live Session. Join here: ${u}`;
  const cp = document.getElementById('ltCopyBtn');
  if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(u); toast('Link copied'); } catch (e) { const b = document.getElementById('ltLinkBox'); if (b) { b.select(); try { document.execCommand('copy'); toast('Link copied'); } catch (x) { toast('Select the link and copy it'); } } } };
  const sh = document.getElementById('ltShareBtn');
  if (sh) sh.onclick = () => navigator.share({ title: 'BIOMOTOR Live Session', text: msg }).catch(() => {});
}
// opening a join link: remember it (also through the sign-in screen), then offer Join once the account and cloud are ready
function catchLink() {
  const m = String(location.hash || '').match(JOIN); if (!m) return;
  try { sessionStorage.setItem(PEND, JSON.stringify({ id: m[1].toLowerCase(), at: Date.now() })); } catch (e) {}
  try { history.replaceState(null, '', '#' + KEY); } catch (e) {}
}
function tryPending() {
  let j = null; try { j = JSON.parse(sessionStorage.getItem(PEND) || 'null'); } catch (e) {}
  if (!j || !UUID.test(j.id)) return;
  if (Date.now() - (+j.at || 0) > 30 * 60000) { try { sessionStorage.removeItem(PEND); } catch (e) {} return; }
  const mo = document.getElementById('modal');
  if (LT.on || !me() || !cloudOk() || (mo && mo.classList.contains('open') && document.getElementById('ltJoinAsk'))) return;
  try { sessionStorage.removeItem(PEND); } catch (e) {}
  if (location.hash !== '#' + KEY) location.hash = KEY; else if (!document.getElementById('ltList')) try { render(); } catch (e) {}
  // a tap on Join also lets the phone start the camera and the sound
  modal(`<div id="ltJoinAsk"><h3 style="margin-top:0">● BIOMOTOR Live Session</h3><p>You opened a live session link. Join now? The camera and microphone will ask for permission.</p>
   <div class="row" style="gap:8px"><button class="btn pri" onclick="closeModal();ltJoin('${j.id}')">Join</button><button class="btn" onclick="closeModal()">Not now</button></div></div>`);
}
catchLink();
addEventListener('hashchange', () => { catchLink(); tryPending(); });
setInterval(tryPending, 1500);

/* ---------- the live room ---------- */
async function iceFor(id) {
  // optional relay for networks that block direct phone-to-phone video (Edge Function live-ice)
  if (LT.noRelay) return STUN;
  try {
    const tok = window.BMP && BMP.token ? await BMP.token() : '';
    if (!tok || typeof CLOUD_CFG === 'undefined' || !CLOUD_CFG.url) return STUN;
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 3000);
    const r = await fetch(CLOUD_CFG.url + '/functions/v1/live-ice', { method: 'POST', signal: ctl.signal, headers: { Authorization: 'Bearer ' + tok, apikey: CLOUD_CFG.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ session: id }) });
    clearTimeout(tm);
    if (r.status === 404) { LT.noRelay = true; return STUN; }
    const j = r.ok ? await r.json() : null;
    const s = j && Array.isArray(j.iceServers) ? j.iceServers.filter(x => x && x.urls) : [];
    return s.length ? s.concat(STUN) : STUN;
  } catch (e) { return STUN; }
}
const rawCam = () => (LT.local && LT.local.getVideoTracks()[0]) || null, rawMic = () => (LT.local && LT.local.getAudioTracks()[0]) || null;
const outCam = () => LT.sharing || LT.fx || rawCam();                         // what the others see: shared screen, picture with effects, or the camera
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const camSize = () => LT.role === 'client' ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } } : { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } };
async function getMedia(role, quiet) {
  LT.noCam = LT.noMic = false;
  if (role === 'parent' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return null;
  const video = Object.assign({ facingMode: LT.facing }, camSize()), audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  const say = t => { if (!quiet) toast(t); };
  try { return await navigator.mediaDevices.getUserMedia({ video, audio }); }
  catch (e) {
    try { const s = await navigator.mediaDevices.getUserMedia({ audio }); LT.noCam = true; say('Camera not available – sound only. Close other apps that use the camera, then press 🔁 Refresh'); return s; }
    catch (e2) {
      try { const s = await navigator.mediaDevices.getUserMedia({ video }); LT.noMic = true; if (role !== 'parent' && await addMic(s)) LT.noMic = false; else say('Microphone not available – video only. Tap 🔇 Turn mic on'); return s; }
      catch (e3) { LT.noCam = LT.noMic = true; say('Camera and microphone were not allowed – you can still watch'); return null; }
    }
  }
}
/* v309: the microphone alone, added to a picture that already runs. The phone often needs a moment to let it go (a call or another app just ended), so it is tried twice */
let micErr = null;
async function addMic(ms) {
  micErr = null;
  for (const audio of [{ echoCancellation: true, noiseSuppression: true, autoGainControl: true }, true]) {
    try { const t = (await navigator.mediaDevices.getUserMedia({ audio })).getAudioTracks()[0]; if (t) { ms.getAudioTracks().forEach(o => { o.stop(); ms.removeTrack(o); }); ms.addTrack(t); return true; } }
    catch (e) { micErr = e; if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError' || e.name === 'NotFoundError')) return false; }
    await wait(900);
  }
  return false;
}
// the “Turn mic on” button: the picture keeps running, and the message says what is in the way
async function micOn() {
  if (!LT.on || LT.fixing) return; const id = LT.id, ms = LT.local || new MediaStream(); LT.fixing = true;
  try {
    const ok = await addMic(ms);
    if (!LT.on || LT.id !== id) { ms.getAudioTracks().forEach(t => t.stop()); return; }
    if (!ok) { const n = (micErr && micErr.name) || ''; return toast(n === 'NotAllowedError' || n === 'SecurityError' ? 'The microphone is blocked. Allow the microphone for BIOMOTOR in the browser or device settings, then tap Turn mic on again' : n === 'NotFoundError' ? 'No microphone was found on this device' : 'Another app is using the microphone. End calls and close apps that record sound, then tap Turn mic on again'); }
    LT.noMic = false; LT.mic = true; useLocal(ms); pushTracks(); drawBar(); sendAv(); toast('Microphone is on');
  } catch (e) { console.warn('live microphone', e); toast('The microphone did not start. Press 🔁 Refresh'); }
  finally { LT.fixing = false; if (LT.on && LT.id === id) checkMedia(); }
}
// new camera / microphone tracks: right on / off state, and a look at them whenever the phone takes them away
function useLocal(ms) {
  LT.local = ms; if (!ms) return;
  ms.getAudioTracks().forEach(t => { t.enabled = LT.mic; });
  ms.getVideoTracks().forEach(t => { t.enabled = LT.cam; try { t.contentHint = 'motion'; } catch (e) {} });
  ms.getTracks().forEach(t => { t.onended = t.onmute = () => setTimeout(() => { if (LT.local && LT.local.getTracks().includes(t)) checkMedia(); }, 1500); });
}
// give everybody the present camera and microphone tracks
function pushTracks() {
  Object.values(LT.peers).forEach(p => [['vSender', outCam()], ['aSender', rawMic()]].forEach(([k, t]) => {
    if (p[k]) { if (p[k].track !== t) p[k].replaceTrack(t).catch(() => {}); } else if (t) try { p[k] = p.pc.addTrack(t, LT.local || new MediaStream([t])); if (k === 'vSender') tuneSender(p[k], p); } catch (e) {}
  }));
}
/* background effects (js/live-bg.js): the finished picture is sent in place of the camera picture */
async function fxApply() {
  const B = window.BMBG, raw = rawCam(), id = LT.id;
  if (!B || !raw || !B.active()) { if (B) B.stop(); LT.fx = null; }
  else try { const t = await B.start(raw); if (!LT.on || LT.id !== id) { B.stop(); return; } if (t) { t.enabled = LT.cam; LT.fx = t; } }
  catch (e) { if (String(e && e.message) === 'stopped') return; console.warn('live effects', e); try { B.stop(); } catch (e2) {} LT.fx = null; toast('Background effects do not work on this device or network – the normal camera picture is shown'); }
  if (LT.on) { pushTracks(); layout(); }
}
if (window.BMBG) BMBG.onfail = () => { LT.fx = null; if (LT.on) { pushTracks(); layout(); if (Date.now() - (LT.fxT || 0) > 60000) { LT.fxT = Date.now(); setTimeout(fxApply, 500); } else toast('The background effect stopped'); } };
/* is the camera / microphone still alive? Phones stop or mute them when another app opens. force = open them again in any case */
async function checkMedia(force) {
  if (!LT.on || LT.role === 'parent' || !LT.ready || LT.fixing || document.visibilityState !== 'visible') return;
  const dead = t => t.readyState !== 'live' || t.muted, id = LT.id;
  const sick = () => LT.local && LT.local.getTracks().some(dead);
  if (!force && !sick()) return;
  LT.fixing = true;
  try {
    if (!force) { await wait(1200); if (!sick()) return; }                     // often the phone gives them back by itself
    if (!LT.on || LT.id !== id) return;
    const was = { c: LT.noCam, m: LT.noMic };
    if (LT.local) LT.local.getTracks().forEach(t => { t.onended = t.onmute = null; t.stop(); });
    let ms = await getMedia(LT.role, true);
    if (LT.on && LT.id === id && LT.noCam && !was.c) { await wait(1500); if (ms) ms.getTracks().forEach(t => t.stop()); ms = await getMedia(LT.role); }   // the other app may need a moment to let go
    if (!LT.on || LT.id !== id) { if (ms) ms.getTracks().forEach(t => t.stop()); return; }
    if (force && was.c && LT.noCam) toast('Camera not available – allow it for BIOMOTOR in the phone or browser settings, and close other apps that use it');
    if (was.c && !LT.noCam) LT.cam = true; if (was.m && !LT.noMic) LT.mic = true;
    useLocal(ms); await fxApply(); pushTracks(); drawBar(); layout(); sendAv();
  } catch (e) { console.warn('live camera', e); } finally { LT.fixing = false; }
}
// tell the others whether the camera is off on purpose or another app is open (so nobody takes it for a fault)
function sendAv(to) { LT.send({ t: 'av', cam: !!(LT.sharing || (LT.cam && rawCam())), mic: !!(LT.mic && rawMic()), away: document.visibilityState !== 'visible', share: !!LT.sharing }, to); }
async function ltJoin(id) {
  if (LT.joining) return; LT.joining = true; // v282: a double tap on Join (slow network) started two rooms
  try { return await ltJoin0(id); } finally { LT.joining = false; }
}
async function ltJoin0(id) {
  if (!UUID.test(id)) return;
  if (LT.on) { if (LT.id === id) return; ltLeave(''); }
  if (!window.RTCPeerConnection) return modalNote('This browser cannot do live video', 'Use Chrome on Android, or Safari on iPhone, and update it.');
  if (!cloudOk()) return toast('Needs the internet and a signed-in account');
  let info;
  try { const { data, error } = await SB.rpc('live_join', { p_session: id }); if (error) throw error; info = data || {}; }
  catch (e) { return modalNote('Could not join', notReady(e) ? 'The server is not set up for live sessions yet.' : errText(e)); }
  try { const d = JSON.parse(localStorage.getItem(REMDONE) || '{}') || {}; d[id] = Date.now(); localStorage.setItem(REMDONE, JSON.stringify(d)); } catch (e) {} // v282: no reminder for a session already joined
  let fresh = true; try { fresh = !sessionStorage.getItem('bm_live_st_' + id); } catch (e) {}
  Object.assign(LT, { ready: false, fx: null, noCam: false, noMic: false, byed: false, fixing: false, refreshing: false, askFix: false, chTry: 0, aids: [], on: true, id, role: info.role || '', title: info.title || NAMEP, athlete: info.athlete || '', minor: !!info.minor, group: (+info.size || 1) > 1, view: '', sharing: null, myName: info.name || (me() || {}).name || '',
    pid: rid(), peers: {}, main: '', mic: true, cam: info.role !== 'parent', facing: 'user', st: loadSt(id), panel: 'sheet', joinedAt: Date.now() });
  showRoom(); status('Starting camera…');
  if (LT.role === 'coach') autoSheet(id, fresh).catch(() => {});
  const ms = await getMedia(LT.role);
  if (!LT.on || LT.id !== id) { if (ms) ms.getTracks().forEach(t => t.stop()); return; }
  if (LT.noCam) LT.cam = false; if (LT.noMic) LT.mic = false;
  useLocal(ms);
  if (rawCam() && window.BMBG && BMBG.active()) { status('Starting your background effect…'); await Promise.race([fxApply(), wait(12000)]); if (!LT.on || LT.id !== id) return; }
  LT.ready = true;
  drawSelf(); drawBar();
  LT.ice = await iceFor(id);
  if (!LT.on || LT.id !== id) return;
  status('Connecting to the room…');
  await openChannel(id);
  if (!LT.on || LT.id !== id) return;
  wakeOn(); keepAlive(true);
  clearInterval(LT.statT); LT.statT = setInterval(() => { stats(); watchPeers(); if (LT.role === 'coach' && ++LT.n5 % 3 === 0) sendSt(); }, 2000);
}

const anyPeer = () => Object.values(LT.peers).some(p => p.pc && p.pc.connectionState === 'connected');
/* the private channel; opened again (never two at once) when the phone or the network dropped it */
async function openChannel(id) {
  const old = LT.ch, seq = LT.chSeq = (LT.chSeq || 0) + 1, mine = () => LT.on && LT.id === id && LT.chSeq === seq;
  LT.ch = null; clearTimeout(LT.chT);
  if (old) try { await Promise.race([SB.removeChannel ? SB.removeChannel(old) : old.unsubscribe(), wait(2500)]); } catch (e) {}
  try { const { data } = await SB.auth.getSession(); const tok = data && data.session && data.session.access_token; if (tok && SB.realtime && SB.realtime.setAuth) await SB.realtime.setAuth(tok); } catch (e) {}
  if (!mine()) return;
  const ch = LT.ch = SB.channel('live:' + id, { config: { private: true, broadcast: { self: false, ack: false } } });
  const again = () => { clearTimeout(LT.chT); if (LT.chTry < 40) LT.chT = setTimeout(() => { if (mine() && LT.ch === ch && ch.state !== 'joined') { LT.chTry++; openChannel(id); } }, Math.min(15000, 3000 + LT.chTry * 2000)); };
  ch.on('broadcast', { event: 'sig' }, ({ payload }) => onSig(payload || {}));
  ch.subscribe((st, err) => {
    if (!mine() || LT.ch !== ch) return;
    const alone = !anyPeer();
    if (st === 'SUBSCRIBED') {
      LT.chTry = 0; clearTimeout(LT.chT); if (alone) status(LT.role === 'coach' ? 'Waiting for the athlete to join…' : 'Waiting for the coach…'); hello();
      clearInterval(LT.helloT); let n = 0; LT.helloT = setInterval(() => { if (LT.on && (!anyPeer() || ++n % 5 === 0)) hello(); }, 4000);
    }
    else if (st === 'CHANNEL_ERROR') { if (alone) status('The room refused this connection' + (err && /unauthori|denied|permission/i.test(String(err.message || err)) ? ' (not allowed, or the session has ended).' : '. Check the internet.'), 'bad'); again(); }
    else if (st === 'TIMED_OUT' || st === 'CLOSED') { if (alone) status('No answer from the BIOMOTOR cloud. Check the internet.', 'bad'); again(); }
  });
}
/* 🔁 Refresh: new camera, new channel, new connections – the session, the sheet and the timer stay as they are */
async function ltRefresh() {
  if (!LT.on || !LT.ready || LT.refreshing) return;
  const id = LT.id, here = () => LT.on && LT.id === id; LT.refreshing = true; drawBar(); status('Refreshing the live video…');
  try {
    try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); AC.resume(); } catch (e) {}
    for (let i = 0; LT.fixing && i < 40; i++) await wait(200);
    await checkMedia(true); if (!here()) return;
    LT.noRelay = false; LT.ice = await iceFor(id); if (!here()) return;
    try { const { error } = await SB.rpc('live_join', { p_session: id }); if (error && /has ended|cannot join/i.test(errText(error)) && here()) return ltLeave('This live session has ended.'); } catch (e) {}
    if (!here()) return;
    sig({ t: 'bye' }); await wait(250); if (!here()) return;
    Object.keys(LT.peers).forEach(dropPeer); LT.pid = rid(); LT.byed = false; LT.askFix = true; LT.chTry = 0; LT.saidRoute = 0;
    await openChannel(id); wakeOn(); playAll(false);
  } finally { LT.refreshing = false; if (here()) { drawBar(); layout(); } }
}
/* back from another app, a phone call or a locked screen */
function heal() {
  if (!LT.on || !LT.ready) return;
  if (LT.byed) { LT.byed = false; ltRefresh(); return; }
  if (window.BMBG) BMBG.kick(); kickVideos(); playAll(false); sendAv();
  setTimeout(() => checkMedia(), 700);
  if (!LT.ch || LT.ch.state !== 'joined' || !anyPeer()) openChannel(LT.id);
  Object.values(LT.peers).forEach(p => { p.w = null; if (['failed', 'disconnected'].includes(p.pc.connectionState)) { try { p.pc.restartIce(); } catch (e) {} setTimeout(() => { if (LT.peers[p.id] === p && p.pc.connectionState !== 'connected') rebuild(p); }, 8000); } });
}
// iPhone / iPad: a video that was paused in the background can stay frozen although pictures arrive – hand it its stream again
function kickVideos() { [document.getElementById('ltMain'), ...document.querySelectorAll('#ltThumbs video, #ltGrid video')].forEach(v => { if (v && v.srcObject) { const s = v.srcObject; v.srcObject = null; v.srcObject = s; v.play().catch(() => {}); } }); }
// a new connection to one person (both sides forget the old one)
function rebuild(p) {
  if (LT.peers[p.id] !== p || Date.now() - (LT.rbT || 0) < 12000) return;
  LT.rbT = Date.now(); sig({ t: 'bye', to: p.id }); dropPeer(p.id); hello();
}
/* every 2 s: do pictures really arrive and go out? If not: ask / look at the camera (7 s), new network route (14 s), new connection (22 s) */
async function watchPeers() {
  if (!LT.on || !LT.ready || LT.refreshing || document.visibilityState !== 'visible') { Object.values(LT.peers).forEach(p => { p.w = null; }); return; }
  for (const p of Object.values(LT.peers)) {
    const c = p.pc.connectionState, now = Date.now();
    // still not connected: ask for new network routes once (one side first, so the two do not collide), then start the connection anew
    if (c !== 'connected') { p.w = null; if (!p.kick && !p.lastOk && now - p.born > (p.polite ? 12000 : 7000)) { p.kick = 1; try { p.pc.restartIce(); } catch (e) {} } if (c !== 'failed' && now - (p.lastOk || p.born) > 20000) rebuild(p); continue; }
    p.lastOk = now; let fin = 0, fout = 0;
    try { (await p.pc.getStats()).forEach(s => { if ((s.kind || s.mediaType) !== 'video') return; if (s.type === 'inbound-rtp') fin += s.framesDecoded || s.framesReceived || 0; if (s.type === 'outbound-rtp') fout += s.framesSent || s.framesEncoded || 0; }); } catch (e) { continue; }
    if (LT.peers[p.id] !== p) continue;
    // v315: they opened another app but pictures still arrive (new Android app): no notice over the video
    const run = !!(p.av && p.av.away && p.finAt && fin - p.finAt >= 8); p.finAt = fin; if (run !== !!p.run) { p.run = run; layout(); }
    const w = p.w || (p.w = { fin, fout, ti: now, to: now, si: 0, so: 0 });
    const expect = p.av && p.av.cam && !p.av.away && !p.av.share && p.role !== 'parent';
    if (fin !== w.fin || !expect) { w.fin = fin; w.ti = now; w.si = 0; }
    if (fout !== w.fout || !LT.cam || LT.sharing || !rawCam()) { w.fout = fout; w.to = now; w.so = 0; }
    if (now - w.to > 7000 && !w.so) { w.so = 1; if (now - (LT.camT || 0) > 30000) { LT.camT = now; checkMedia(true); } }
    const q = now - w.ti;
    if (q > 7000 && w.si < 1) { w.si = 1; kickVideos(); LT.send({ t: 'fix' }, p.id); }
    else if (q > 14000 && w.si < 2) { w.si = 2; try { p.pc.restartIce(); } catch (e) {} }
    else if (q > 22000 && w.si < 3) { w.si = 3; rebuild(p); }
  }
}

/* signaling: tiny messages on the private channel */
function sig(m) { try { if (LT.ch) LT.ch.send({ type: 'broadcast', event: 'sig', payload: Object.assign({ from: LT.pid }, m) }); } catch (e) {} }
// dev = this browser tab: after a reload the others drop the old, frozen picture at once
const DEV = (() => { let d = ''; try { d = sessionStorage.getItem('bm_live_dev') || ''; if (!d) sessionStorage.setItem('bm_live_dev', d = rid()); } catch (e) { d = rid(); } return d; })();
function hello(to) { sig({ t: 'hello', to: to || '*', role: LT.role, name: String(LT.myName || '').slice(0, 60), media: !!LT.local, dev: DEV, fix: !to && LT.askFix || undefined }); if (!to) LT.askFix = false; }
async function onSig(m) {
  if (!LT.on || !m || m.from === LT.pid || typeof m.from !== 'string' || !/^[0-9a-f]{16}$/.test(m.from)) return;
  if (m.to && m.to !== '*' && m.to !== LT.pid) return;
  if (m.t === 'end') { if ((LT.peers[m.from] || {}).role === 'coach') ltLeave('The coach ended the session.'); return; } // v282: only a coach ends the room
  if (m.t === 'bye') { dropPeer(m.from); return; }
  if (m.t === 'hello') {
    const r = ['coach', 'client', 'parent'].includes(m.role) ? m.role : 'client';
    if (LT.role === 'parent' && r === 'parent') return;                       // two watchers have nothing to send each other
    let p = LT.peers[m.from];
    if (typeof m.dev === 'string' && m.dev) Object.values(LT.peers).forEach(x => { if (x.id !== m.from && x.dev === m.dev) dropPeer(x.id); });
    if (m.fix) checkMedia();                                                  // they pressed Refresh: look at this side's camera too
    if (p && p.pc && ['failed', 'closed'].includes(p.pc.connectionState)) { dropPeer(m.from); p = null; }
    if (!p) { p = newPeer(m.from, r, m.name); if (m.to === '*') hello(m.from); }
    else { p.role = r; p.name = String(m.name || p.name || '').slice(0, 60); drawThumbs(); if (m.to === '*' && p.pc.connectionState !== 'connected') hello(m.from); }   // our first answer may have been lost
    if (typeof m.dev === 'string') p.dev = m.dev.slice(0, 40);
    return;
  }
  const p = LT.peers[m.from]; if (!p) return;
  // one message at a time per person: a network candidate must not overtake the offer it belongs to
  p.q = (p.q || Promise.resolve()).then(() => peerSig(p, m));
}
async function peerSig(p, m) {
  if (LT.peers[p.id] !== p) return;
  try {
    if (m.t === 'sdp' && m.d && (m.d.type === 'offer' || m.d.type === 'answer')) {
      const collide = m.d.type === 'offer' && (p.making || p.pc.signalingState !== 'stable');
      p.ignore = !p.polite && collide; if (p.ignore) return;
      await p.pc.setRemoteDescription(m.d);
      if (m.d.type === 'offer') { await p.pc.setLocalDescription(); sig({ t: 'sdp', to: p.id, d: p.pc.localDescription && p.pc.localDescription.toJSON ? p.pc.localDescription.toJSON() : p.pc.localDescription }); }
    } else if (m.t === 'ice' && m.c) {
      const t = candType(m.c.candidate); p.theirs[t] = (p.theirs[t] || 0) + 1;
      try { await p.pc.addIceCandidate(m.c); } catch (e) { if (!p.ignore) throw e; }
    }
  } catch (e) { console.warn('live room', e); }
}
function newPeer(id, role, name) {
  const pc = new RTCPeerConnection({ iceServers: LT.ice });
  const p = LT.peers[id] = { id, role, name: String(name || '').slice(0, 60), pc, polite: LT.pid > id, making: false, ignore: false, stream: null, dc: null, discT: null, failT: null, tuned: 0, stat: null, audio: null, vSender: null, aSender: null, av: null, w: null, mine: {}, theirs: {}, born: Date.now() };
  const at = rawMic(), vt = outCam(), ls = LT.local || (vt && new MediaStream([vt]));
  if (at) p.aSender = pc.addTrack(at, ls); if (vt) p.vSender = pc.addTrack(vt, ls);
  p.dc = pc.createDataChannel('bm', { negotiated: true, id: 0 });
  p.dc.onopen = () => { sendAv(id); if (LT.role === 'coach') sendSt(id); else try { p.dc.send(JSON.stringify({ t: 'want' })); } catch (e) {} };
  p.dc.onmessage = e => { let d = null; try { d = JSON.parse(e.data); } catch (x) {} if (d && typeof d.t === 'string') onData(p, d); };
  // only one side starts: when both send the first offer in the same moment, a phone sometimes finds no network routes and the video never comes
  pc.onnegotiationneeded = async () => {
    if (p.polite && !pc.remoteDescription && Date.now() - p.born < 3500) { await wait(4000); if (LT.peers[id] !== p || pc.remoteDescription || pc.signalingState !== 'stable') return; }
    try { p.making = true; await pc.setLocalDescription(); sig({ t: 'sdp', to: id, d: pc.localDescription && pc.localDescription.toJSON ? pc.localDescription.toJSON() : pc.localDescription }); }
    catch (e) { console.warn('live offer', e); } finally { p.making = false; }
  };
  pc.onicecandidate = e => { if (e.candidate) { const t = candType(e.candidate.candidate); p.mine[t] = (p.mine[t] || 0) + 1; sig({ t: 'ice', to: id, c: e.candidate.toJSON() }); } };
  pc.ontrack = e => { p.stream = new MediaStream((p.stream ? p.stream.getTracks().filter(t => t.kind !== e.track.kind) : []).concat(e.track)); playAudio(p); pickMain(); drawThumbs(); };
  pc.onconnectionstatechange = () => {
    const c = pc.connectionState;
    clearTimeout(p.discT);
    if (c === 'connected') { clearTimeout(p.failT); status(''); pickMain(); playAll(false); if (!p.tuned) { p.tuned = 1; pc.getSenders().forEach(s => { if (s.track && s.track.kind === 'video') tuneSender(s, p); }); } }
    else if (c === 'disconnected') { p.discT = setTimeout(() => { try { if (pc.connectionState === 'disconnected') pc.restartIce(); } catch (e) {} }, 3000); status('Connection weak – trying to keep the video…', 'warn'); }
    else if (c === 'failed') {
      try { pc.restartIce(); } catch (e) {}
      status(noRoute(), 'bad');
      clearTimeout(p.failT); p.failT = setTimeout(() => { if (LT.peers[id] === p && pc.connectionState !== 'connected') rebuild(p); }, 15000);
    }
    drawThumbs();
  };
  drawThumbs();
  return p;
}
async function tuneSender(s, peer) {
  // the athlete sends good video to the coach; in a group the athletes see each other in a smaller picture, so phones are not overloaded
  try {
    const p = s.getParameters(); p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
    const toCoach = peer && peer.role === 'coach';
    let br = 600000, down = 1;
    if (LT.role === 'client') { br = toCoach ? (LT.group ? 900000 : 1500000) : 300000; down = toCoach ? 1 : 2; }
    else if (LT.role === 'coach' && LT.group) br = 450000;
    if (LT.sharing) { br = Math.max(br, 1200000); down = 1; }
    p.encodings[0].maxBitrate = br; p.encodings[0].maxFramerate = 30; p.encodings[0].scaleResolutionDownBy = down;
    p.degradationPreference = LT.sharing ? 'maintain-resolution' : 'maintain-framerate';
    await s.setParameters(p);
  } catch (e) {}
}
function dropPeer(id) {
  const p = LT.peers[id]; if (!p) return;
  clearTimeout(p.discT); clearTimeout(p.failT); try { p.pc.close(); } catch (e) {}
  try { if (p.audio) { p.audio.srcObject = null; p.audio.remove(); } } catch (e) {}
  delete LT.peers[id]; if (LT.main === id) LT.main = ''; pickMain(); drawThumbs();
  if (LT.on && !Object.keys(LT.peers).length) status(LT.role === 'coach' ? 'The athlete left. Waiting…' : 'Waiting for the coach…');
}

/* the data channel: cues + one shared "state" (timer / stopwatch, sets & reps) that only a coach changes.
   Later steps register their own message types with BMLIVE.listen(type, fn). */
function onData(p, d) {
  if (d.t === 'cue' && p.role === 'coach') { const t = String(d.text || '').slice(0, 80); showCue(t); if (d.say !== false && LT.st && LT.st.sheet && LT.st.sheet.voice) speak(t.replace(/[^\p{L}\p{N}\s.,!?'-]/gu, '')); return; }
  if (d.t === 'state' && p.role === 'coach' && d.st) {
    // v283: two coaches in one session – the newest change wins everywhere, so they no longer overwrite each other back and forth
    const nv = +d.st.v || 0, cv = (LT.st && +LT.st.v) || 0;
    if (LT.role === 'coach') { if (nv > cv) { applySt(d.st, false); keepSt(); drawCoach(); } return; }   // another coach changed it: take it over, no voice on a coach phone
    if (nv < cv && Object.values(LT.peers).filter(x => x.role === 'coach').length > 1) return;    // with two coaches: an older copy (or a blank sheet) from the other one
    return applySt(d.st, true);
  }
  if (d.t === 'av') { p.av = { cam: d.cam !== false, mic: d.mic !== false, away: !!d.away, share: !!d.share }; p.w = null; if (!d.away) p.run = false; return layout(); }
  if (d.t === 'fix') { if (Date.now() - (LT.camT || 0) > 30000) { LT.camT = Date.now(); checkMedia(true); } return; }
  if (d.t === 'want' && LT.role === 'coach') return sendSt(p.id);             // someone joined late: send them the state
  const h = LT.handlers[d.t]; if (h) h.forEach(fn => { try { fn(d, { from: p.id, role: p.role, name: p.name }); } catch (e) { console.warn(e); } });
}
LT.send = (msg, to) => { const s = JSON.stringify(msg); Object.values(LT.peers).forEach(p => { if ((!to || p.id === to) && p.dc && p.dc.readyState === 'open') try { p.dc.send(s); } catch (e) {} }); };
LT.listen = (type, fn) => { (LT.handlers[type] = LT.handlers[type] || []).push(fn); };
function showCue(text) { const c = document.getElementById('ltCue'); if (!c) return; c.textContent = text; c.style.display = text ? 'block' : 'none'; clearTimeout(LT.cueT); LT.cueT = setTimeout(() => { c.style.display = 'none'; }, 6000); beep(880, 0.12); }
/* ---------- shared state: workout sheet (EX.PX) + timer / stopwatch / rest ----------
   clock: mode 'off' | 'down' (countdown) | 'up' (stopwatch); rest = the countdown is a rest; dur = countdown length (ms);
          el = time already run (ms) while paused; run = running. On the wire "el" is the time run at the moment of
          sending, so the phones' own clocks do not need to agree.
   sheet: title, auto (true = the next step happens by itself), voice (the athlete's phone speaks), vg ('female' | 'male' voice), cur = the row being done,
          show (exercise box on the athlete's screen), pv (the sheet panel opens on the athlete's screen), seq (the panel shows only
          the exercise being done and the next one; a ticked exercise leaves the panel),
          rows: { id, sec 'warm' | 'main' | 'cool', name, sets, reps, dur (work time of one set in s, 0 = none), load, rest (s), note, vis (shown in the athlete's panel), done, set (current set), log (reps per set),
                  type 'single' | 'joint' | 'super' | 'drop' | 'cluster', grp (joint / super: rows with the same grp are done back to back, one set of each = one round),
                  drops [{ reps, dur, load }] (drop set: what follows the row's own reps and load, without rest), clu { n, rest } (cluster set: n mini-sets of the row's reps, rest s between them),
                  part (which drop / mini-set of this set, from 0), pr (reps in this part) }.
   clock.wk = the row whose duration is being counted down.
   Only a coach changes the state; everybody else shows it. */
const clamp = (n, a, b) => Math.max(a, Math.min(b, Math.round(+n || 0)));
const SECS = [['warm', 'Warm-up'], ['main', 'Main training'], ['cool', 'Cool-down']];
const rid2 = () => 'r' + Math.random().toString(36).slice(2, 9);
const newRow = (sec, o) => { const r = Object.assign({ id: rid2(), sec, name: '', sets: sec === 'main' ? 3 : 1, reps: '10', dur: 0, load: '', rest: sec === 'main' ? 60 : 0, note: '', vis: true, done: false, set: 1, log: [], type: 'single', grp: '', drops: [], clu: { n: 4, rest: 15 }, part: 0, pr: 0 }, o || {}); r.log = Array.from({ length: r.sets }, (_, i) => r.log[i] || 0); return r; };
const DUR_MAX = 180 * 60 + 59;
const durText = r => { const s = clamp(r && r.dur, 0, DUR_MAX), m = Math.floor(s / 60), x = s % 60; return s ? [m ? m + ' min' : '', x ? x + ' s' : ''].filter(Boolean).join(' ') : ''; };
const durSay = r => durText(r).replace(' min', r.dur < 120 ? ' minute' : ' minutes').replace(/ s$/, ' seconds');
/* ---------- exercise types ---------- */
const TYPES = [['single', 'Single'], ['joint', 'Joint exercise'], ['super', 'Superset'], ['drop', 'Drop set'], ['cluster', 'Cluster set']];
const typeName = t => (TYPES.find(x => x[0] === t) || TYPES[0])[1];
const isGrp = r => !!r && (r.type === 'joint' || r.type === 'super') && !!r.grp;
const members = (sh, r) => isGrp(r) ? sh.rows.filter(x => x.grp === r.grp && x.sec === r.sec) : [r];
const multi = r => (r.type === 'drop' && r.drops.length > 0) || r.type === 'cluster';
// the parts of one set: drop set = start + every drop, cluster set = n equal mini-sets, everything else = one part
const partsOf = r => r.type === 'drop' ? [{ reps: r.reps, dur: r.dur, load: r.load }].concat(r.drops) : r.type === 'cluster' ? Array.from({ length: r.clu.n }, () => ({ reps: r.reps, dur: r.dur, load: r.load })) : [{ reps: r.reps, dur: r.dur, load: r.load }];
const curPart = r => { const P = partsOf(r); return P[Math.min(r.part || 0, P.length - 1)]; };
const partText = r => !multi(r) ? '' : r.type === 'cluster' ? 'Mini-set ' + (r.part + 1) + '/' + r.clu.n : r.part ? 'Drop ' + r.part + '/' + r.drops.length : 'Drop set · start';
const nowReps = r => multi(r) ? r.pr || 0 : r.log[r.set - 1] || 0;
const amount = p => [p.reps, durText(p)].filter(Boolean).join(' / ') || '–';
const planText = r => r.type === 'drop' && r.drops.length ? partsOf(r).map(p => amount(p) + (p.load ? ' @ ' + p.load : '')).join(' → ') : r.type === 'cluster' ? '(' + r.clu.n + ' × ' + amount(r) + (r.clu.rest ? ', ' + r.clu.rest + ' s between' : '') + ')' : '';
// what comes after this exercise's set: the other exercise of the superset, its next round, or the next exercise in the list
function groupNext(sh, r) {
  if (!isGrp(r)) return null;
  const M = members(sh, r).filter(x => x === r || (!x.done && x.name)), i = M.indexOf(r);
  if (i < M.length - 1) return { row: M[i + 1], set: r.set };
  return r.set < r.sets ? { row: M[0], set: r.set + 1 } : null;
}
function upNext(sh, r) {
  const g = groupNext(sh, r); if (g && g.row !== r) return g.row;
  if (!isGrp(r)) return nextRow(sh, r);
  const M = members(sh, r), last = M[M.length - 1], L = orderRows(sh.rows); return L.slice(L.indexOf(last) + 1).find(x => !x.done && x.name) || null;
}
const repTarget = r => { const n = parseInt(String(r.reps || ''), 10); return isFinite(n) && n > 0 ? n : 0; };
// the coach's last choice of voice is the start value of the next session
const VG_KEY = 'bm_live_voice', savedVg = () => { try { return localStorage.getItem(VG_KEY) === 'male' ? 'male' : 'female'; } catch (e) { return 'female'; } };
function blankSt() { return { v: 0, clock: { mode: 'off', run: false, rest: false, dur: 60000, el: 0, at: 0 },
  sheet: { title: '', auto: true, voice: true, vg: savedVg(), show: true, pv: false, seq: false, cur: '', rows: [newRow('warm'), newRow('main'), newRow('cool')] } }; }
function loadSt(id) { try { const j = JSON.parse(sessionStorage.getItem('bm_live_st_' + id) || 'null'); if (j && j.clock && j.sheet) { if (j.clock.run) j.clock.el = (+j.clock.el || 0) + Math.max(0, Date.now() - (+j.clock.at || Date.now())); j.clock.at = Date.now(); return j; } } catch (e) {} return blankSt(); }
function keepSt() { try { if (LT.role === 'coach' && LT.id) sessionStorage.setItem('bm_live_st_' + LT.id, JSON.stringify(LT.st)); } catch (e) {} }
function elapsed(c) { return c.el + (c.run ? Date.now() - c.at : 0); }
function wire() { const st = LT.st, c = st.clock; return { v: st.v, clock: { mode: c.mode, run: c.run, rest: c.rest, dur: c.dur, el: elapsed(c), wk: c.wk || '' }, sheet: st.sheet }; }
function sendSt(to) { if (LT.role === 'coach' && LT.st) LT.send({ t: 'state', st: wire() }, to); }
// redraw = false while the coach types in the sheet, so the field being typed in keeps its place
function changed(redraw) { LT.st.v = Math.max(Date.now(), (+LT.st.v || 0) + 1); // v283: always newer than a copy taken from another coach, even if this phone's clock is behind
  keepSt(); sendSt(); drawHud(); drawSheetView(); if (redraw !== false) drawCoach(); }
function cleanType(r) {
  const type = TYPES.some(t => t[0] === r.type) ? r.type : 'single', g = type === 'joint' || type === 'super', k = r.clu || {};
  const drops = (Array.isArray(r.drops) ? r.drops : []).slice(0, 6).map(d => ({ reps: String((d || {}).reps == null ? '' : d.reps).slice(0, 20), dur: clamp((d || {}).dur, 0, DUR_MAX), load: String((d || {}).load || '').slice(0, 30) }));
  const clu = { n: k.n ? clamp(k.n, 2, 12) : 4, rest: k.rest == null ? 15 : clamp(k.rest, 0, 300) };
  return { type, grp: g && /^r[a-z0-9]{3,12}$/.test(String(r.grp)) ? String(r.grp) : '', drops, clu,
    part: type === 'drop' ? clamp(r.part, 0, drops.length) : type === 'cluster' ? clamp(r.part, 0, clu.n - 1) : 0, pr: clamp(r.pr, 0, 999) };
}
function cleanRow(r) {
  const sets = clamp(r.sets, 1, 30);
  return { id: /^r[a-z0-9]{3,12}$/.test(String(r.id)) ? String(r.id) : rid2(), sec: ['warm', 'main', 'cool'].includes(r.sec) ? r.sec : 'main',
    name: String(r.name || '').slice(0, 80), sets, reps: String(r.reps == null ? '' : r.reps).slice(0, 20), dur: clamp(r.dur, 0, DUR_MAX), load: String(r.load || '').slice(0, 30),
    rest: clamp(r.rest, 0, 900), note: String(r.note || '').slice(0, 160), vis: r.vis !== false, done: !!r.done, set: clamp(r.set, 1, sets),
    log: Array.from({ length: sets }, (_, i) => clamp((r.log || [])[i], 0, 999)), ...cleanType(r) };
}
function applySt(w, remote) {
  if (!w || typeof w !== 'object' || !w.clock || !w.sheet) return;
  const prev = LT.st || blankSt(), c = w.clock, k = w.sheet;
  const rows = (Array.isArray(k.rows) ? k.rows : []).slice(0, 80).map(cleanRow);
  const next = { v: +w.v || 0,
    clock: { mode: ['off', 'down', 'up'].includes(c.mode) ? c.mode : 'off', run: !!c.run, rest: !!c.rest, dur: clamp(c.dur, 0, 6 * 3600000), el: clamp(c.el, 0, 24 * 3600000), at: Date.now(), wk: /^r[a-z0-9]{3,12}$/.test(String(c.wk)) ? String(c.wk) : '' },
    sheet: { title: String(k.title || '').slice(0, 80), auto: k.auto !== false, voice: k.voice !== false, vg: k.vg === 'male' ? 'male' : 'female', show: k.show !== false, pv: !!k.pv, seq: !!k.seq, cur: rows.some(r => r.id === k.cur) ? k.cur : '', rows } };
  if (remote) announce(prev, next);
  // the coach opens or closes the sheet panel on the athlete's screen
  const pvOld = !!(prev.v && prev.sheet && prev.sheet.pv);
  if (remote && LT.role !== 'coach' && next.sheet.pv !== pvOld) { const v = document.getElementById('ltSheetView'); if (v) v.style.display = next.sheet.pv ? 'block' : 'none'; }
  // v282: the coach's 'time is up' can arrive before this phone's own clock reaches zero – still ring and speak
  const pc = prev.clock || {}, nc = next.clock, ended = !!remote && LT.role !== 'coach' && pc.mode === 'down' && pc.run && !nc.run && nc.mode === 'down' && nc.dur > 0 && nc.el >= nc.dur;
  if (ended && !LT.endBeep) { alarm(); if (next.sheet.voice) speak(nc.rest ? 'Rest over. Go!' : 'Time'); }
  LT.st = next; LT.endBeep = ended ? 1 : 0; drawHud(); drawSheetView();
}
/* what the athlete's phone shows big and says aloud when the coach changes something */
function announce(a, b) {
  const ra = curRow(a), rb = curRow(b), say = b.sheet.voice;
  if (say && a.v && (a.sheet.vg || 'female') !== b.sheet.vg) { speak(vgSample(b.sheet.vg), b.sheet.vg); return; }
  if (rb && (!ra || ra.id !== rb.id)) { if (ra && isGrp(ra) && ra.grp === rb.grp && rb.type === ra.type) { // the other exercise of the same superset: short
      flash(rb.set > ra.set ? 'SET ' + rb.set : 'NEXT'); if (say) speak((rb.set > ra.set ? 'Set ' + rb.set + '. ' : '') + rb.name + '. ' + [rb.reps, durSay(rb)].filter(Boolean).join(', ')); return; }
    flash('NEXT'); if (say) speak((rb.type === 'single' ? 'Next exercise. ' : 'Next. ' + typeName(rb.type) + '. ') + rb.name + (rb.sec === 'main' ? '. ' + rb.sets + (rb.sets > 1 ? ' sets of ' : ' set of ') + ([rb.reps, durSay(rb)].filter(Boolean).join(', ') || 'reps') : durSay(rb) ? '. ' + durSay(rb) : '')); return; }
  if (rb && ra && ra.id === rb.id) {
    const x = nowReps(ra), y = nowReps(rb), pt = curPart(rb);
    if (rb.set === ra.set && multi(rb) && rb.part > ra.part) { const t = rb.type === 'cluster' ? 'Mini set ' + (rb.part + 1) : 'Drop ' + rb.part; flash(t.toUpperCase());
      if (say && !(rb.type === 'cluster' && b.clock.rest && b.clock.run)) speak(t + '. ' + [pt.load, pt.reps, durSay(pt)].filter(Boolean).join(', ')); }
    else if (rb.set === ra.set && rb.part === ra.part && y === x + 1) { flash('+1'); if (say) speak(String(y)); }
    else if (rb.set === ra.set + 1) { flash('SET ' + rb.set); if (say && !b.clock.rest) speak('Set ' + rb.set); }
    if (rb.done && !ra.done && say) speak(rb.name + ' done. Well done.');
  }
  const ca = a.clock, cb = b.clock;
  if (cb.rest && cb.run && cb.mode === 'down' && !(ca.rest && ca.run) && say) speak('Rest ' + Math.round(cb.dur / 1000) + ' seconds');
}
const curRow = st => st && st.sheet ? st.sheet.rows.find(r => r.id === st.sheet.cur) || null : null;
/* Female / male voice. Browsers do not say whether a voice is male or female, so the known voice names are listed here
   (Apple, Google / Samsung on Android, Chrome, Edge, Windows). English (India) first, then UK, US and other English.
   A device without a known male voice uses its own voice with a lower pitch. */
const VG_NAMES = {
  male: /\bmale\b|en-in-x-(end|ene)\b|en-gb-x-(rjs|gbb|gbd)\b|en-us-x-(iom|iol|tpd)\b|SMTm\d|\b(Rishi|Aman|Prabhat|Ravi|Daniel|Arthur|Oliver|Jamie|George|Ryan|Thomas|Aaron|Alex|Evan|Nathan|Tom|David|Mark|Guy|Eric|Steffan|Christopher|Roger|Andrew|AndrewMultilingual|Brian|BrianMultilingual)\b/i,
  female: /\bfemale\b|en-in-x-(ena|enc)\b|en-gb-x-(gba|gbc|gbg)\b|en-us-x-(tpc|iob|iog|tpf|sfg)\b|SMTf\d|\b(Isha|Tara|Sangeeta|Veena|Neerja|Heera|Kate|Stephanie|Serena|Martha|Hazel|Susan|Sonia|Libby|Samantha|Ava|Zoe|Allison|Nicky|Joelle|Zira|Jenny|Aria|Michelle|Google US English)\b/i
};
const vgSample = g => g === 'male' ? 'Male voice' : 'Female voice';
function pickVoice(g) {
  try {
    const rank = v => { const l = String(v.lang).replace('_', '-').toLowerCase(); return (l === 'en-in' ? 0 : l === 'en-gb' ? 2 : l === 'en-us' ? 4 : 6) + (v.localService ? 0 : 1); };
    return (speechSynthesis.getVoices() || []).filter(v => /^en/i.test(v.lang) && VG_NAMES[g].test(v.name)).sort((a, b) => rank(a) - rank(b))[0] || null;
  } catch (e) { return null; }
}
try { if (window.speechSynthesis) speechSynthesis.getVoices(); } catch (e) {}   // Chrome loads its list only after the first question
function speak(t, vg, plain) {
  try {
    if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined' || !t) return;
    const g = (vg || (LT.st && LT.st.sheet && LT.st.sheet.vg)) === 'male' ? 'male' : 'female', v = plain ? null : pickVoice(g);
    speechSynthesis.cancel();
    const u = LT.utt = new SpeechSynthesisUtterance(String(t).slice(0, 200)); u.lang = 'en-IN'; u.rate = 1;
    if (v) { u.voice = v; u.lang = v.lang.replace('_', '-'); } else if (g === 'male') u.pitch = 0.6;
    // the chosen voice does not work here (for example an online voice on a weak network): say it with the device's own voice
    if (v) u.onerror = e => { if (LT.utt === u && !/interrupted|canceled|not-allowed/.test((e && e.error) || '')) speak(t, g, true); };
    speechSynthesis.speak(u);
  } catch (e) {}
}
function flash(t) { const f = document.getElementById('ltFlash'); if (!f) return; f.textContent = t; f.style.display = 'block'; clearTimeout(LT.flashT); LT.flashT = setTimeout(() => { f.style.display = 'none'; }, 800); beep(t === '+1' ? 1250 : 990, 0.09); }
const fmtT = ms => { const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
function clockText() {
  const c = LT.st && LT.st.clock; if (!c || c.mode === 'off') return null;
  if (c.mode === 'up') return { label: 'Stopwatch' + (c.run ? '' : ' · paused'), text: fmtT(elapsed(c)), end: false };
  const left = c.dur - elapsed(c), L = c.rest ? 'Rest' : 'Countdown';
  if (left <= 0) return { label: L, text: c.rest ? 'GO!' : 'TIME', end: true };
  return { label: c.run ? L : L + ' · paused', text: fmtT(Math.ceil(left / 1000) * 1000), end: false };
}
function alarm() { [0, 260, 520].forEach((d, i) => setTimeout(() => beep(i === 2 ? 1320 : 990, 0.28), d)); }
function tickClock() {
  if (!LT.on || !LT.st) return;
  const c = LT.st.clock, el = document.getElementById('ltClk');
  if (c.mode === 'down' && c.run) {
    const left = Math.ceil((c.dur - elapsed(c)) / 1000);
    if (left > 0) LT.endBeep = 0;
    if (left <= 3 && left > 0 && left !== LT.lastBeep) { LT.lastBeep = left; beep(660, 0.1); }
    if (left <= 0 && !LT.endBeep) {
      LT.endBeep = 1; alarm();
      if (LT.role !== 'coach' && LT.st.sheet.voice) speak(c.rest ? 'Rest over. Go!' : 'Time');
      if (LT.role === 'coach') { c.el = c.dur; c.run = false; changed(); return; }
    }
  }
  const t = clockText(); if (el && t) { el.textContent = t.text; el.className = 'lt-clk' + (t.end ? ' end' : ''); }
}
function drawHud() {
  const h = document.getElementById('ltHud'); if (!h || !LT.st) return;
  const t = clockText(), sh = LT.st.sheet, r = curRow(LT.st);
  let x = '';
  if (t) x += `<div class="lt-box${LT.st.clock.rest ? ' rest' : ''}"><small>${E(t.label)}</small><div class="lt-clk${t.end ? ' end' : ''}" id="ltClk">${E(t.text)}</div></div>`;
  if (sh.show && r) {
    const p = curPart(r), tg = repTarget(p), n = nowReps(r), M = members(sh, r), sec = (SECS.find(s => s[0] === r.sec) || [])[1] || '';
    x += `<div class="lt-box"><small>${E(sec)}${r.type !== 'single' ? ' · ' + E(typeName(r.type)) + (M.length > 1 ? ' ' + (M.indexOf(r) + 1) + '/' + M.length : '') : ''}${r.done ? ' · ✅ done' : ''}</small><div class="lt-ex">${E(r.name || 'Exercise')}</div>
      ${r.sets > 1 || r.sec === 'main' ? `<div class="lt-big">SET <b>${r.set}</b>/${E(r.sets)}</div>` : ''}${multi(r) ? `<div class="lt-part">${E(partText(r))}</div>` : ''}<div class="lt-big">REPS <b>${n}</b>${tg ? '/' + tg : p.reps ? ' <span style="font-size:.55em">(' + E(p.reps) + ')</span>' : ''}</div>
      ${p.dur ? `<div class="lt-dots">⏱ ${E(durText(p))}</div>` : ''}${p.load ? `<div class="lt-dots">${E(p.load)}</div>` : ''}${r.sets > 1 ? `<div class="lt-dots">${r.log.map((v, i) => (i === r.set - 1 ? '▸' : '') + v).join(' · ')}</div>` : ''}</div>`;
    const nx = upNext(sh, r); if (nx) x += LT.role === 'coach' ? `<button type="button" class="lt-box lt-next lt-nextb" id="ltNext" title="Go to the next exercise"><small>Next ⏭</small>${E(nx.name || 'Exercise')}</button>`
      : `<div class="lt-box lt-next"><small>Next</small>${E(nx.name || 'Exercise')}</div>`;
  }
  h.innerHTML = x;
  const nb = document.getElementById('ltNext'); if (nb) nb.onclick = ev => { ev.stopPropagation(); goNext(); };
}
const nextRow = (sh, r) => { const L = orderRows(sh.rows), i = r ? L.findIndex(x => x.id === r.id) : -1; return L.slice(i + 1).find(x => !x.done && x.name) || null; };
const orderRows = rows => SECS.flatMap(([k]) => rows.filter(r => r.sec === k));

/* the workout sheet panel, read-only, for the athlete and the parent (📋 Workout button; the coach can open it for them).
   Only the exercises the coach ticked 👁 are shown. Sequence mode (seq): only the exercise being done now and the next one. */
function panelRows(sh) {
  const L = orderRows(sh.rows).filter(r => r.name && r.vis !== false);
  if (!sh.seq) return L;
  const ci = L.findIndex(r => r.id === sh.cur), cur = ci >= 0 && !L[ci].done ? L[ci] : null;
  const after = L.slice(ci + 1).filter(r => !r.done), before = ci >= 0 ? L.slice(0, ci).filter(r => !r.done) : [];
  const up = cur && isGrp(cur) ? upNext(sh, cur) : null; if (up && L.includes(up)) return [cur, up];
  return (cur ? [cur] : []).concat(after, before).slice(0, 2);
}
function drawSheetView() {
  const v = document.getElementById('ltSheetView'); if (!v || !LT.st || v.style.display !== 'block') return;
  const sh = LT.st.sheet, L = panelRows(sh);
  const line = r => `<div class="lt-sv-r${r.id === sh.cur ? ' on' : ''}${r.done ? ' done' : ''}"><span>${r.done ? '✅' : r.id === sh.cur ? '▶' : '○'}</span><b>${E(r.name)}</b><i>${E([r.type !== 'single' ? typeName(r.type) : '', multi(r) ? r.sets + ' × ' + planText(r) : r.sets > 1 || r.sec === 'main' ? r.sets + ' × ' + (r.reps || durText(r) || '–') : r.reps || durText(r), !multi(r) && r.reps ? durText(r) : '', r.type === 'drop' && multi(r) ? '' : r.load, r.rest ? 'rest ' + r.rest + ' s' : ''].filter(Boolean).join(' · '))}</i></div>`;
  let x = `<div class="lt-sv-h">EX.PX · ${E(sh.title || 'Workout sheet')}</div>`;
  if (sh.seq) {
    const any = sh.rows.some(r => r.name && r.vis !== false);
    x += L.length ? L.map((r, i) => `<div class="lt-sv-s">${r.id === sh.cur && !r.done ? 'Now' : i === 0 ? 'Up next' : 'Next'}</div>` + line(r)).join('') : `<div class="lt-sv-s">${any ? 'Workout done 💪' : 'The coach has not written the workout yet.'}</div>`;
  } else {
    x += SECS.map(([k, l]) => { const R = L.filter(r => r.sec === k); return R.length ? `<div class="lt-sv-s">${E(l)}</div>` + R.map(line).join('') : ''; }).join('') || '<div class="lt-sv-s">The coach has not written the workout yet.</div>';
  }
  v.innerHTML = x;
}

/* ---------- coach actions ---------- */
function rowOf(id) { return LT.st.sheet.rows.find(r => r.id === id); }
// the countdown of an exercise's own duration: stopped when the coach moves on
function stopWork() { const c = LT.st.clock; if (c.wk) LT.st.clock = { mode: 'off', run: false, rest: false, dur: c.dur, el: 0, at: Date.now() }; }
const workOn = r => { const c = LT.st.clock; return !!r && c.wk === r.id && c.mode === 'down' && (c.run || (c.el > 0 && c.el < c.dur)); };
// ⏱ start · ⏸ pause · ▶ resume of the exercise's duration (again = from the beginning)
function workTimer(r, again) {
  if (!r) return;
  if (LT.st.sheet.cur !== r.id) setCur(r.id);
  const p = curPart(r), c = LT.st.clock; if (!p.dur) return toast('Type the duration (min / sec) first');
  if (!again && workOn(r)) { if (c.run) { c.el = Math.min(c.dur, elapsed(c)); c.run = false; } else { c.at = Date.now(); c.run = true; } }
  else LT.st.clock = { mode: 'down', run: true, rest: false, dur: p.dur * 1000, el: 0, at: Date.now(), wk: r.id };
  changed();
}
const workLabel = r => !workOn(r) ? '⏱ Start ' + durText(curPart(r)) : LT.st.clock.run ? '⏸ Pause' : '▶ Resume';
// superset / joint exercise: go to the other exercise, or to the first one for the next round. false = the last round is over
function groupStep(r, rest) {
  const sh = LT.st.sheet, g = groupNext(sh, r); if (!g || (g.row === r && !rest)) return false;
  stopWork();
  if (g.set !== r.set) members(sh, r).forEach(x => { x.set = Math.min(g.set, x.sets); });
  Object.assign(g.row, { set: Math.min(g.set, g.row.sets), part: 0, pr: 0 }); sh.cur = g.row.id;
  if (rest && sh.auto && r.rest) startRest(r.rest); else changed();
  sendCue(g.row.name || 'Next exercise', true); return true;
}
function setCur(id, say) { const sh = LT.st.sheet; sh.cur = id || ''; const r = rowOf(id); stopWork(); if (r) { r.done = false; r.part = 0; r.pr = 0; r.set = Math.min(r.set || 1, r.sets); } changed(); if (say !== false && r) sendCue(r.name || 'Next exercise', true); }
// ⏭ button in the coach panel and the NEXT box on the video: tick this exercise, start the next one. A double tap counts once.
function goNext() {
  if (LT.role !== 'coach' || !LT.st || Date.now() - (LT.nextAt || 0) < 700) return;
  const r = curRow(LT.st), nx = r ? upNext(LT.st.sheet, r) : nextRow(LT.st.sheet, r);
  if (r && groupNext(LT.st.sheet, r) && groupStep(r)) { LT.nextAt = Date.now(); return; }
  if (!nx) return toast('No next exercise');
  LT.nextAt = Date.now(); if (r) members(LT.st.sheet, r).forEach(x => { x.done = true; }); setCur(nx.id);
}
function startRest(sec) { if (!sec) return; LT.st.clock = { mode: 'down', run: true, rest: true, dur: sec * 1000, el: 0, at: Date.now() }; changed(); }
function addRep(d) {
  const r = curRow(LT.st); if (!r) return toast('Tap ▶ on an exercise first');
  const i = r.set - 1; if (multi(r) && d < 0 && !r.pr) return;
  r.log[i] = clamp((r.log[i] || 0) + d, 0, 999); r.pr = clamp((r.pr || 0) + d, 0, 999); changed();
  if (d > 0) { flash('+1'); const tg = repTarget(curPart(r)); if (tg && nowReps(r) === tg && LT.st.sheet.auto) setDone(); }
}
// one set finished: next set (and rest), or the exercise is done (tick) and the next one starts
function setDone() {
  const sh = LT.st.sheet, r = curRow(LT.st); if (!r) return toast('Tap ▶ on an exercise first');
  if (r.part < partsOf(r).length - 1) { // next drop (no rest) or next mini-set (short rest)
    r.part++; r.pr = 0; stopWork(); if (r.type === 'cluster' && sh.auto && r.clu.rest) startRest(r.clu.rest); else changed(); sendCue(partText(r), true); return; }
  if (groupNext(sh, r) && groupStep(r, true)) return;
  if (isGrp(r)) { members(sh, r).forEach(x => { x.done = true; }); return exDone(r); }
  stopWork(); r.part = 0; r.pr = 0;
  if (r.set < r.sets) { r.set++; if (sh.auto && r.rest) startRest(r.rest); else changed(); sendCue('Set ' + (r.set - 1) + ' done', true); return; }
  exDone(r);
}
function exDone(r) {
  const sh = LT.st.sheet; r.done = true;
  const nx = isGrp(r) ? upNext(sh, r) : nextRow(sh, r); stopWork();
  if (sh.auto) {
    if (nx) { sh.cur = nx.id; if (!isGrp(nx) || nx.grp !== r.grp) nx.set = 1; nx.part = 0; nx.pr = 0; if (r.rest) LT.st.clock = { mode: 'down', run: true, rest: true, dur: r.rest * 1000, el: 0, at: Date.now() }; changed(); sendCue('Next: ' + (nx.name || 'exercise'), true); }
    else { sh.cur = r.id; changed(); sendCue('Workout done! 💪'); }
  } else changed();
}
function sendCue(text, quiet) { text = String(text || '').trim().slice(0, 80); if (!text) return; LT.send({ t: 'cue', text, say: !quiet }); showCue(text); }

/* "Load from program": Quick Programs (sessions with warm / main / cond / cool blocks) and Periodisation plans (Step 5 workouts) */
function progSources() {
  const out = [];
  (db.programs || []).filter(p => p && p.status !== 'Archived').forEach(p => (p.sessions || []).forEach((s, i) => {
    const b = s.blocks || {}, n = ['warm', 'main', 'cond', 'cool'].reduce((a, k) => a + (b[k] || []).length, 0);
    if (n) out.push({ key: 'q:' + p.id + ':' + i, grp: 'Quick program · ' + (p.name || 'Program'), label: (s.name || 'Session ' + (i + 1)) + (s.day ? ' · ' + s.day : '') + ' (' + n + ' ex)', title: (p.name || '') + ' · ' + (s.name || ''), rows: () => fromQuick(b) });
  }));
  (db.pdPrograms || []).filter(r => r && r.status !== 'Archived' && Array.isArray(r.micros)).forEach(r => r.micros.forEach(m => (m.days || []).forEach(d => (d.items || []).forEach(it => {
    if (!it || !it.wo || !Array.isArray(it.wo.sections)) return;
    const n = it.wo.sections.reduce((a, q) => a + (q.ex || []).length, 0); if (!n) return;
    out.push({ key: 'p:' + (r.id || '') + ':' + m.week + ':' + (d.d || '') + ':' + (it.n || it.t || ''), grp: 'Periodisation · ' + (r.title || r.name || 'Plan'), label: 'Week ' + m.week + ' · ' + (d.d || '') + ' · ' + (it.n || it.t || 'Session') + ' (' + n + ' ex)', title: (r.title || '') + ' · Week ' + m.week + ' ' + (d.d || ''), rows: () => fromPlan(it.wo) });
  }))));
  return out;
}
const num = v => { const n = parseInt(String(v == null ? '' : v), 10); return isFinite(n) ? n : 0; };
function fromQuick(b) {
  const R = [], mk = (sec, e, extra) => newRow(sec, Object.assign({ name: e.ex || '', sets: clamp(e.sets || 1, 1, 30), reps: e.reps ? String(e.reps) : '', dur: clamp(num(e.work), 0, DUR_MAX), load: [e.load, e.unit].filter(Boolean).join(' '), rest: num(e.rest || e.restInt), note: e.notes || '' }, extra || {}));
  (b.warm || []).forEach(e => R.push(mk('warm', e)));
  (b.main || []).forEach(e => R.push(mk('main', e)));
  (b.cond || []).forEach(e => R.push(mk('main', e, { note: ['Conditioning', e.notes].filter(Boolean).join(' · ') })));
  (b.cool || []).forEach(e => R.push(mk('cool', e)));
  return R.filter(r => r.name);
}
// a plan writes the duration in minutes; a range such as 5-10 stays as text in Reps
const planDur = e => /^\s*\d+(\.\d+)?\s*$/.test(String(e.dur == null ? '' : e.dur)) ? clamp(+e.dur * 60, 0, DUR_MAX) : 0;
function fromPlan(wo) {
  const R = [];
  wo.sections.forEach(q => {
    const nm = String(q.n || ''), sec = /warm|prep|ramp|activ|mobil/i.test(nm) ? 'warm' : /cool|recover|down|stretch/i.test(nm) ? 'cool' : 'main';
    (q.ex || []).forEach(e => R.push(newRow(sec, { name: e.name || '', sets: clamp(e.sets || 1, 1, 30), reps: e.reps ? String(e.reps) : e.dur && !planDur(e) ? e.dur + ' min' : e.dist ? e.dist + ' m' : '', dur: planDur(e),
      load: e.kg ? e.kg + ' kg' : e.pct ? e.pct + '% 1RM' : e.rpe ? 'RPE ' + e.rpe : '', rest: num(e.rs), note: e.cue || e.note || '' })));
  });
  return R.filter(r => r.name);
}
// sh: the sheet to fill (the live sheet, or a Workout Design sheet); done: called after loading
function loadProgram(sh, done) {
  if (!sh || !Array.isArray(sh.rows)) { sh = LT.st.sheet; done = () => { sh.cur = ''; LT.panel = 'sheet'; changed(); }; }
  const S = progSources();
  if (!S.length) return modalNote('No workouts found', 'Write a session in Quick Programs or a Step 5 workout in Periodisation Program Design first.');
  const grps = [...new Set(S.map(s => s.grp))];
  modal(`<h3 style="margin-top:0">📥 Load a workout from a program</h3>
   <label class="muted" style="font-size:12px">Program</label><select id="ltPg" style="width:100%;margin:3px 0 8px"></select>
   <label class="muted" style="font-size:12px">Session</label><select id="ltPs" style="width:100%;margin:3px 0 8px"></select>
   <label style="font-size:13px;display:flex;gap:6px;align-items:center"><input type="checkbox" id="ltPadd" style="width:auto"> Add to the rows already in the sheet (else they are replaced)</label>
   <div class="row" style="gap:8px;margin-top:12px;justify-content:flex-end"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn pri" id="ltPgo">Load into the sheet</button></div>`);
  const pg = document.getElementById('ltPg'), ps = document.getElementById('ltPs');
  grps.forEach(g => { const o = document.createElement('option'); o.value = g; o.textContent = g; pg.appendChild(o); });
  const fill = () => { ps.innerHTML = ''; S.filter(s => s.grp === pg.value).forEach(s => { const o = document.createElement('option'); o.value = s.key; o.textContent = s.label; ps.appendChild(o); }); };
  pg.onchange = fill; fill();
  document.getElementById('ltPgo').onclick = () => {
    const s = S.find(x => x.key === ps.value); if (!s) return;
    const rows = s.rows().slice(0, 80), add = document.getElementById('ltPadd').checked;
    sh.rows = add ? sh.rows.filter(r => r.name).concat(rows).slice(0, 80) : rows;
    sh.title = add && sh.title ? sh.title : s.title.slice(0, 80);
    closeModal(); done(); toast(rows.length + ' exercises loaded');
  };
}

const mk = (tag, txt, fn, cls) => { const e = document.createElement(tag); if (txt != null) e.textContent = txt; if (fn) e.onclick = fn; if (cls) e.className = cls; return e; };
/* the EX.PX sheet table, the same in the live room (o.live: tick ✓ and ▶ start) and in Workout Design.
   👁 = the exercise is shown in the panel on the athlete's screen. o.change(redraw) is called after every edit. */
function durCell(x, line, o, timer) {
  const d = mk('div', null, null, 'lt-dur c-d'), v = clamp(x.dur, 0, DUR_MAX);
  const box = (val, max, ph, tip) => { const i = mk('input'); i.type = 'number'; i.min = 0; i.max = max; i.inputMode = 'numeric'; i.placeholder = '0'; i.value = val; i.title = tip; i.setAttribute('aria-label', tip); d.appendChild(i); d.appendChild(mk('span', ph)); return i; };
  const m = box(v >= 60 ? Math.floor(v / 60) : '', 180, 'min', 'Duration: minutes'), s = box(v % 60 || '', 59, 'sec', 'Duration: seconds');
  m.oninput = s.oninput = () => { x.dur = clamp(m.value, 0, 180) * 60 + clamp(s.value, 0, 59); o.change(false); };
  // leaving the cell shows what is saved (75 sec is kept as 59)
  m.onchange = s.onchange = () => { const q = x.dur || 0; m.value = q >= 60 ? Math.floor(q / 60) : ''; s.value = q % 60 || ''; };
  if (timer) {
    const on = workOn(x), run = on && LT.st.clock.run, b = mk('button', run ? '⏸' : on ? '▶' : '⏱', () => workTimer(x), 'lt-tb' + (run ? ' run' : on ? ' pau' : ''));
    b.title = run ? 'Pause the time' : on ? 'Resume the time' : 'Start the time of this exercise'; b.setAttribute('aria-label', b.title); d.appendChild(b);
  }
  line.appendChild(d);
}
// the coach picks another type for a row
function setType(sh, x, t) {
  if (x.type === t) return;
  const g = t === 'joint' || t === 'super';
  if (g && isGrp(x)) { members(sh, x).forEach(y => { y.type = t; }); return; }
  if (isGrp(x)) { const M = members(sh, x); if (M.length > 1 && M[M.length - 1] !== x) { sh.rows = sh.rows.filter(y => y !== x); sh.rows.splice(sh.rows.indexOf(M[M.length - 1]) + 1, 0, x); } }
  Object.assign(x, { type: t, grp: g ? rid2() : '', part: 0, pr: 0 });
  if (t === 'drop' && !x.drops.length) x.drops = [{ reps: x.reps, dur: 0, load: '' }, { reps: x.reps, dur: 0, load: '' }];
}
// a second (third …) exercise for the superset / joint exercise: a new row, or the row that follows. The rest moves behind the last one.
function groupAdd(sh, last, row) {
  const add = row || newRow(last.sec, { reps: last.reps });
  if (!row) sh.rows.splice(sh.rows.indexOf(last) + 1, 0, add);
  add.rest = last.rest || (row ? row.rest : 0); last.rest = 0;
  Object.assign(add, { type: last.type, grp: last.grp, sets: last.sets, set: last.set, part: 0, pr: 0, done: false }); add.log = Array.from({ length: add.sets }, (_, j) => add.log[j] || 0);
}
// the settings of a type, under its row
function typeOptions(sh, x, o) {
  const btn = o.live ? '' : 'btn sm', bx = mk('div', null, null, 'lt-mo');
  const inp = (get, set, type, ph, cls) => { const i = mk('input', null, null, cls); if (type) { i.type = type; i.min = 0; i.inputMode = 'numeric'; } i.value = get(); i.placeholder = ph; i.setAttribute('aria-label', ph); i.oninput = () => { set(i.value); o.change(false); }; i.onchange = () => { i.value = get(); }; return i; };
  const lab = (t, i) => { const l = mk('label', t); l.appendChild(i); return l; };
  if (x.type === 'drop') {
    bx.appendChild(mk('b', 'Drop set – the row above is the start, then without rest:'));
    x.drops.forEach((d, i) => { const l = mk('div', null, null, 'lt-mo-l'); l.appendChild(mk('span', 'Drop ' + (i + 1)));
      l.appendChild(inp(() => d.reps, v => { d.reps = v.slice(0, 20); }, '', 'Reps')); durCell(d, l, o); l.appendChild(inp(() => d.load, v => { d.load = v.slice(0, 30); }, '', 'Load', 'ld'));
      l.appendChild(mk('button', '✕', () => { x.drops.splice(i, 1); x.part = Math.min(x.part, x.drops.length); o.change(); }, btn)); bx.appendChild(l); });
    if (x.drops.length < 6) bx.appendChild(mk('button', '＋ Drop', () => { x.drops.push({ reps: x.reps, dur: 0, load: '' }); o.change(); }, btn));
  } else if (x.type === 'cluster') {
    bx.appendChild(mk('b', 'Cluster set – Reps and Duration above are for one mini-set'));
    bx.appendChild(lab('Mini-sets in one set', inp(() => x.clu.n, v => { x.clu.n = clamp(v, 2, 12); x.part = Math.min(x.part, x.clu.n - 1); }, 'number', 'Mini-sets')));
    bx.appendChild(lab('Rest between (s)', inp(() => x.clu.rest, v => { x.clu.rest = clamp(v, 0, 300); }, 'number', 'Rest s')));
  } else {
    const S = sh.rows.filter(y => y.sec === x.sec), nx = S[S.indexOf(x) + 1], n = members(sh, x).length;
    bx.appendChild(mk('b', n < 2 ? typeName(x.type) + ' – add the exercise that is done together with this one' : 'One set of each = one round. Rest s: the pause after that exercise.'));
    if (n < 6) { bx.appendChild(mk('button', '＋ Add exercise', () => { if (sh.rows.length >= 80) return toast('80 rows at most'); groupAdd(sh, x); o.change(); }, btn));
      if (nx && nx.type === 'single' && nx.name) bx.appendChild(mk('button', '🔗 Join next: ' + nx.name.slice(0, 30), () => { groupAdd(sh, x, nx); o.change(); }, btn)); }
  }
  return bx;
}
function sheetTable(sh, o) {
  const live = !!o.live, wd = live ? '' : ' wd', tb = mk('div', null, null, 'lt-sheet' + (live ? '' : ' lt-wds'));
  tb.appendChild(mk('div', 'EX.PX · ' + (sh.title || 'Workout sheet'), null, 'lt-sheet-h'));
  SECS.forEach(([sk, sl]) => {
    tb.appendChild(mk('div', sl, null, 'lt-sec'));
    const hd = mk('div', null, null, 'lt-r lt-rh' + wd);
    (live ? [['✓', 'c'], ['', 'g']] : []).concat([['👁', 'v'], ['Exercise', 'n'], ['Type', 'm'], ['Sets', 's'], ['Reps', 'r'], ['Duration', 'd'], ['Load', 'l'], ['Rest s', 't'], ['Notes', 'o'], ['', 'x']]).forEach(([t, c]) => hd.appendChild(mk('span', t, null, 'c-' + c))); tb.appendChild(hd);
    sh.rows.filter(x => x.sec === sk).forEach(x => {
      const M = members(sh, x);
      if (isGrp(x) && M[0] === x) tb.appendChild(mk('div', '🔗 ' + typeName(x.type) + ' · ' + M.length + (M.length === 1 ? ' exercise' : ' exercises back to back'), null, 'lt-gh'));
      const line = mk('div', null, null, 'lt-r' + wd + (isGrp(x) ? ' lt-grp' : '') + (live && x.id === sh.cur ? ' on' : '') + (live && x.done ? ' done' : ''));
      if (live) {
        const cb = mk('input'); cb.type = 'checkbox'; cb.className = 'c-c'; cb.title = 'Exercise done'; cb.checked = x.done; cb.onchange = () => { if (cb.checked && x.id === sh.cur) exDone(x); else { x.done = cb.checked; changed(); } }; line.appendChild(cb);
        line.appendChild(mk('button', x.id === sh.cur ? '●' : '▶', () => setCur(x.id), 'lt-go c-g'));
      }
      const vb = mk('input'); vb.type = 'checkbox'; vb.className = 'lt-vis c-v'; vb.checked = x.vis !== false; vb.title = 'Show this exercise on the athlete\'s screen';
      vb.onchange = () => { x.vis = vb.checked; o.change(false); }; line.appendChild(vb);
      const f = (key, w, type, ph, c) => { const i = mk('input', null, null, 'c-' + c); i.value = x[key] == null ? '' : x[key]; i.placeholder = ph; if (type) i.type = type; i.style.width = w; i.oninput = () => { x[key] = type === 'number' ? clamp(i.value, 0, key === 'sets' ? 30 : 900) : i.value.slice(0, key === 'note' ? 160 : key === 'reps' ? 20 : key === 'load' ? 30 : 80); if (key === 'sets') { x.sets = Math.max(1, x.sets); x.log = Array.from({ length: x.sets }, (_, j) => x.log[j] || 0); x.set = Math.min(x.set, x.sets);
        M.filter(y => y !== x).forEach(y => { y.sets = x.sets; y.log = Array.from({ length: y.sets }, (_, j) => y.log[j] || 0); y.set = Math.min(y.set, y.sets); const q = tb.querySelector('[data-sets="' + y.id + '"]'); if (q) q.value = y.sets; }); } o.change(false); }; line.appendChild(i); return i; };
      f('name', '100%', '', 'Exercise', 'n');
      const ty = mk('select', null, null, 'c-m'); ty.title = 'Exercise type'; ty.setAttribute('aria-label', 'Exercise type'); TYPES.forEach(([k, l]) => { const q = mk('option', l); q.value = k; ty.appendChild(q); }); ty.value = x.type;
      ty.onchange = () => { setType(sh, x, ty.value); o.change(); }; line.appendChild(ty);
      f('sets', '52px', 'number', 'Sets', 's').dataset.sets = x.id; f('reps', '64px', '', 'Reps', 'r'); durCell(x, line, o, live); f('load', '72px', '', 'Load', 'l'); f('rest', '60px', 'number', 'Rest s', 't'); f('note', '100%', '', 'Notes', 'o');
      line.appendChild(mk('button', '✕', () => { sh.rows = sh.rows.filter(y => y !== x); if (sh.cur === x.id) sh.cur = ''; o.change(); }, 'lt-del c-x' + (live ? '' : ' btn sm ghost')));
      tb.appendChild(line);
      if (x.type === 'drop' || x.type === 'cluster' || (isGrp(x) && M[M.length - 1] === x)) tb.appendChild(typeOptions(sh, x, o));
    });
    tb.appendChild(mk('button', '＋ Add row', () => { if (sh.rows.length >= 80) return toast('80 rows at most'); sh.rows.push(newRow(sk)); o.change(); }, 'lt-add' + (live ? '' : ' btn sm')));
  });
  return tb;
}

/* coach panel: Workout sheet · Timer · Cues */
function drawCoach() {
  const c = document.getElementById('ltCoach'); if (!c || !c.classList.contains('open') || LT.role !== 'coach' || !LT.st) return;
  const st = LT.st, sh = st.sheet, k = st.clock;
  const el = mk, keep = c.scrollTop;
  c.innerHTML = '';
  const tabs = el('div', null, null, 'lt-tabs');
  [['sheet', '📋 Workout (EX.PX)'], ['clock', '⏱ Timer'], ['cue', '🗣 Cues']].forEach(([k2, l]) => tabs.appendChild(el('button', l, () => { LT.panel = k2; drawCoach(); }, LT.panel === k2 ? 'on' : '')));
  c.appendChild(tabs);
  const pane = el('div', null, null, 'lt-pane'); c.appendChild(pane);
  if (LT.panel === 'sheet' || LT.panel === 'work') {
    LT.panel = 'sheet';
    // the exercise being done now
    const r = curRow(st), now = el('div', null, null, 'lt-now');
    now.appendChild(el('div', r ? '▶ ' + (r.name || 'Exercise') + (r.sets > 1 || r.sec === 'main' ? ' · set ' + r.set + '/' + r.sets : '') + (multi(r) ? ' · ' + partText(r) : '') + ' · reps ' + nowReps(r) + (repTarget(curPart(r)) ? '/' + repTarget(curPart(r)) : '') : 'Tap ▶ on an exercise to start it', null, 'lt-now-t'));
    const row = el('div', null, null, 'lt-pane');
    row.appendChild(el('button', '−1', () => addRep(-1)));
    row.appendChild(el('button', '+1 REP', () => addRep(1), 'lt-plus'));
    row.appendChild(el('button', r && r.part < partsOf(r).length - 1 ? (r.type === 'drop' ? 'Next drop ▶' : 'Mini-set done ▶') : r && (r.set < r.sets || groupNext(sh, r)) ? 'Set done ▶' : 'Exercise done ✓', () => setDone()));
    const rs = el('select'); [['', 'Rest…'], ['30', '30 s'], ['45', '45 s'], ['60', '60 s'], ['90', '90 s'], ['120', '2 min'], ['180', '3 min'], ['240', '4 min'], ['300', '5 min']].forEach(([v, l]) => { const o = el('option', l); o.value = v; rs.appendChild(o); });
    if (r && r.rest) { const o = el('option', 'Row rest ' + r.rest + ' s'); o.value = String(r.rest); rs.insertBefore(o, rs.children[1]); }
    if (r && curPart(r).dur) { row.appendChild(el('button', workLabel(r), () => workTimer(r), workOn(r) ? 'on' : '')); if (workOn(r)) row.appendChild(el('button', '↺ Restart', () => workTimer(r, true))); }
    rs.onchange = () => { if (rs.value) startRest(+rs.value); };
    row.appendChild(rs);
    row.appendChild(el('button', 'Next exercise ⏭', goNext));
    now.appendChild(row); pane.appendChild(now);
    // settings
    const opt = el('div', null, null, 'lt-pane');
    const ti = el('input'); ti.maxLength = 80; ti.placeholder = 'Workout name'; ti.value = sh.title; ti.oninput = () => { sh.title = ti.value.slice(0, 80); changed(false); }; ti.style.maxWidth = '220px'; opt.appendChild(ti);
    opt.appendChild(el('button', sh.auto ? '⚙ Auto' : '✋ Manual', () => { sh.auto = !sh.auto; changed(); toast(sh.auto ? 'Auto: sets, rest and next exercise follow by themselves' : 'Manual: you tick, rest and move on yourself'); }, sh.auto ? 'on' : ''));
    opt.appendChild(el('button', sh.voice ? '🔊 Voice on' : '🔇 Voice off', () => { sh.voice = !sh.voice; changed(); }, sh.voice ? 'on' : ''));
    if (sh.voice) {
      const vs = el('select'); vs.id = 'ltVg'; vs.title = 'Voice on the athlete\'s phone'; vs.setAttribute('aria-label', 'Voice: female or male');
      [['female', '👩 Female voice'], ['male', '👨 Male voice']].forEach(([v, l]) => { const o = el('option', l); o.value = v; vs.appendChild(o); });
      vs.value = sh.vg === 'male' ? 'male' : 'female';
      vs.onchange = () => {
        sh.vg = vs.value === 'male' ? 'male' : 'female'; try { localStorage.setItem(VG_KEY, sh.vg); } catch (e) {}
        // the athlete's phone says a sample; while nobody is connected the coach's own phone says it
        if (!Object.values(LT.peers).some(p => p.dc && p.dc.readyState === 'open')) speak(vgSample(sh.vg), sh.vg);
        changed();
      };
      opt.appendChild(vs);
    }
    opt.appendChild(el('button', sh.show ? '👁 Exercise box on' : '🙈 Exercise box off', () => { sh.show = !sh.show; changed(); }));
    opt.appendChild(el('button', sh.pv ? '📋 Sheet on athlete screen' : '📋 Sheet hidden', () => { sh.pv = !sh.pv; changed(); toast(sh.pv ? 'The sheet panel opens on the athlete\'s screen (only the 👁 ticked exercises)' : 'The sheet panel is closed on the athlete\'s screen'); }, sh.pv ? 'on' : ''));
    opt.appendChild(el('button', sh.seq ? '⏭ Now + next only' : '☰ Whole sheet', () => { sh.seq = !sh.seq; changed(); toast(sh.seq ? 'The athlete\'s panel shows only the exercise now and the next one' : 'The athlete\'s panel shows every 👁 ticked exercise'); }, sh.seq ? 'on' : ''));
    opt.appendChild(el('button', '📥 Load from program', () => loadProgram()));
    opt.appendChild(el('button', '📂 Saved sheets', savedPick));
    opt.appendChild(el('button', 'Reset ticks', () => { if (!confirm('Clear the ticks and the reps of every exercise?')) return; stopWork(); sh.rows.forEach(x => { x.done = false; x.set = 1; x.part = 0; x.pr = 0; x.log = x.log.map(() => 0); }); sh.cur = ''; changed(); }));
    pane.appendChild(opt);
    // the sheet: three sections in order, editable rows, + Add row
    pane.appendChild(sheetTable(sh, { live: true, change: changed }));
  } else if (LT.panel === 'clock') {
    pane.appendChild(el('button', 'Countdown', () => { st.clock = { mode: 'down', run: false, rest: false, dur: k.dur || 60000, el: 0, at: Date.now() }; changed(); }, k.mode === 'down' && !k.rest ? 'on' : ''));
    pane.appendChild(el('button', 'Rest timer', () => { st.clock = { mode: 'down', run: false, rest: true, dur: k.dur || 60000, el: 0, at: Date.now() }; changed(); }, k.mode === 'down' && k.rest ? 'on' : ''));
    pane.appendChild(el('button', 'Stopwatch', () => { st.clock = { mode: 'up', run: false, rest: false, dur: k.dur, el: 0, at: Date.now() }; changed(); }, k.mode === 'up' ? 'on' : ''));
    if (k.mode === 'down') {
      [30, 45, 60, 90, 120, 180, 300].forEach(s => pane.appendChild(el('button', s < 60 ? s + ' s' : s / 60 + ' min', () => { st.clock = { mode: 'down', run: true, rest: k.rest, dur: s * 1000, el: 0, at: Date.now() }; changed(); })));
      const m = el('input'); m.type = 'number'; m.min = 0; m.max = 360; m.placeholder = 'min'; m.style.maxWidth = '70px';
      const sx = el('input'); sx.type = 'number'; sx.min = 0; sx.max = 59; sx.placeholder = 'sec'; sx.style.maxWidth = '70px';
      pane.appendChild(m); pane.appendChild(sx);
      pane.appendChild(el('button', 'Set', () => { const d = (clamp(m.value, 0, 360) * 60 + clamp(sx.value, 0, 59)) * 1000; if (!d) return toast('Type minutes and / or seconds'); st.clock = { mode: 'down', run: false, rest: k.rest, dur: d, el: 0, at: Date.now() }; changed(); }));
    }
    if (k.mode !== 'off') {
      pane.appendChild(el('button', k.run ? '⏸ Pause' : '▶ Start', () => {
        const c2 = st.clock; if (c2.run) { c2.el = elapsed(c2); c2.run = false; } else { if (c2.mode === 'down' && c2.el >= c2.dur) c2.el = 0; c2.at = Date.now(); c2.run = true; } changed();
      }, 'lt-plus'));
      pane.appendChild(el('button', 'Reset', () => { const c2 = st.clock; c2.el = 0; c2.run = false; c2.at = Date.now(); changed(); }));
      pane.appendChild(el('button', 'Hide', () => { st.clock = { mode: 'off', run: false, rest: false, dur: k.dur, el: 0, at: Date.now() }; changed(); }));
    }
  } else {
    ['Go!', 'Slow down', 'Go deeper', 'Knees out', 'Chest up', 'Brace your core', 'Breathe', 'Good rep!', 'Last rep', 'Rest now'].forEach(t => pane.appendChild(el('button', t, () => sendCue(t))));
    const i = el('input'); i.maxLength = 80; i.placeholder = 'Type a cue and press Enter (spoken on the athlete\'s phone)'; i.onkeydown = ev => { if (ev.key === 'Enter') { sendCue(i.value); i.value = ''; } }; pane.appendChild(i);
  }
  c.scrollTop = keep;
}

/* ---------- 📝 Workout Design: write the EX.PX sheet before the session and keep it with one athlete ----------
   Saved sheets are db.liveSheets: { id, athlete (app id), title, date, updated, by, auto, seq, pv, rows }.
   They sync like the athlete's other records (cloud table athlete_records, kind "liveSheets"), so only staff who may
   change this athlete's records can write them. Saved as you type. When a live session of that athlete starts, the coach's
   room loads the newest saved sheet. 🗑 Delete removes the sheet from the platform, and then also deletes the cloud copy
   (not only marked deleted), so the storage is cleaned. */
const WD = LT.wd = { on: false, aid: '', sid: '', q: '', t: null };
const sheetsDb = () => (db.liveSheets = Array.isArray(db.liveSheets) ? db.liveSheets : []);
const sheetsFor = aid => sheetsDb().filter(x => x && String(x.athlete) === String(aid)).sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
const athOf = aid => (db.athletes || []).find(a => String(a.id) === String(aid)) || null;
const exCount = x => (x.rows || []).filter(r => r && r.name).length;
const nowIso = () => new Date().toISOString();
function newSheet(aid) {
  return { id: (typeof uid === 'function' ? uid('ls') : 'ls_' + Date.now().toString(36)), athlete: aid, title: '', date: nowIso().slice(0, 10), updated: nowIso(), by: String((me() || {}).name || '').slice(0, 60),
    auto: true, seq: false, pv: true, rows: [newRow('warm'), newRow('main'), newRow('cool')] };
}
function wdSaveSoon() {
  const st = document.getElementById('ltWdSt'); if (st) st.textContent = 'Saving…';
  clearTimeout(WD.t); WD.t = setTimeout(() => { try { save(); } catch (e) {} const s2 = document.getElementById('ltWdSt'); if (s2) s2.textContent = '✓ Saved ' + new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); }, 600);
}
// every edit: stamp the sheet, keep it in db (a cloud pull can replace db while the editor is open) and save
function wdTouch(x, redraw) {
  x.updated = nowIso(); x.date = x.updated.slice(0, 10);
  const L = sheetsDb(), i = L.findIndex(y => y && y.id === x.id); if (i < 0) L.unshift(x); else if (L[i] !== x) L[i] = x;
  wdSaveSoon(); if (redraw !== false) wdDraw();
}
function ltWD(on) { WD.on = on !== false; if (!WD.on) { WD.sid = ''; } render(); window.scrollTo(0, 0); }
function wdDraw() {
  const box = document.getElementById('ltWD'); if (!box) return;
  const y = window.scrollY; box.innerHTML = '';
  const card = t => { const c = mk('div', null, null, 'card'); if (t) c.appendChild(mk('b', t)); box.appendChild(c); return c; };
  const a = WD.aid ? athOf(WD.aid) : null; if (!a) WD.aid = '';
  // 1. the athlete
  const c1 = card('1. Athlete');
  if (a) {
    const r = mk('div', null, null, 'row'); r.style.cssText = 'gap:8px;align-items:center;margin-top:6px;flex-wrap:wrap';
    r.appendChild(mk('span', '👤 ' + (a.name || 'Athlete') + (a.sport ? ' · ' + a.sport : '') + (under18(a) ? ' · 👪 under 18' : ''))).style.fontWeight = '700';
    r.appendChild(mk('button', 'Change athlete', () => { WD.aid = ''; WD.sid = ''; wdDraw(); }, 'btn sm'));
    c1.appendChild(r);
  } else {
    const q = mk('input'); q.placeholder = 'Search athletes'; q.value = WD.q; q.style.cssText = 'width:100%;margin:6px 0'; c1.appendChild(q);
    const list = mk('div', null, null, 'lt-athbox'); c1.appendChild(list);
    const fill = () => {
      list.innerHTML = ''; const t = WD.q.toLowerCase().trim();
      const L = athsForCreate().filter(x => !t || String(x.name || '').toLowerCase().includes(t) || String(x.sport || '').toLowerCase().includes(t));
      if (!L.length) list.appendChild(mk('div', 'No athlete found.', null, 'muted'));
      L.forEach(x => { const n = sheetsFor(x.id).length, b = mk('button', null, () => { WD.aid = String(x.id); WD.sid = ''; const S = sheetsFor(x.id); if (S.length === 1) WD.sid = S[0].id; wdDraw(); }, 'lt-wdath');
        b.appendChild(mk('span', x.name || 'Athlete')).style.flex = '1'; b.appendChild(mk('span', (x.sport || '') + (n ? ' · 📋 ' + n + ' saved' : ''), null, 'muted')); list.appendChild(b); });
    };
    q.oninput = () => { WD.q = q.value.slice(0, 60); fill(); }; fill();
    box.appendChild(mk('p', 'Pick the athlete, then write their workout sheet. It is saved as you type and opens by itself in their next live session.', null, 'muted')).style.fontSize = '13px';
    window.scrollTo(0, y); return;
  }
  // 2. this athlete's saved sheets
  const S = sheetsFor(a.id), c2 = card('2. Saved workout sheets of ' + (a.name || 'the athlete'));
  if (!S.length) c2.appendChild(mk('p', 'None yet.', null, 'muted'));
  S.forEach((x, i) => {
    const r = mk('div', null, null, 'lt-wdsh' + (x.id === WD.sid ? ' on' : ''));
    const t = mk('div'); t.style.cssText = 'flex:1;min-width:160px';
    t.appendChild(mk('b', x.title || 'Workout sheet')); t.appendChild(mk('div', exCount(x) + ' exercises · saved ' + fmtWhen(x.updated) + (i === 0 ? ' · opens in the next live session' : ''), null, 'muted')).style.fontSize = '12.5px';
    r.appendChild(t);
    if (x.id !== WD.sid) r.appendChild(mk('button', '✏️ Open', () => { WD.sid = x.id; wdDraw(); }, 'btn sm'));
    if (i > 0) r.appendChild(mk('button', '⬆ Use next', () => { wdTouch(x); toast('This sheet opens in the next live session'); }, 'btn sm ghost'));
    r.appendChild(mk('button', '🗑 Delete', () => wdDelete(x.id), 'btn sm ghost danger'));
    c2.appendChild(r);
  });
  const nb = mk('button', '＋ New workout sheet', () => { if (sheetsDb().length >= 400) return toast('400 saved sheets at most – delete old ones first'); const x = newSheet(a.id); WD.sid = x.id; wdTouch(x); }, 'btn pri'); nb.style.marginTop = '8px'; c2.appendChild(nb);
  // 3. the sheet itself (the same EX.PX sheet as in the live room)
  const x = S.find(z => z.id === WD.sid);
  if (x) {
    x.rows = (Array.isArray(x.rows) ? x.rows : []).slice(0, 80).map(cleanRow);
    const c3 = card('3. Workout sheet (EX.PX)');
    const ti = mk('input'); ti.maxLength = 80; ti.placeholder = 'Workout name, e.g. Lower body strength'; ti.value = x.title || ''; ti.style.cssText = 'width:100%;margin:6px 0';
    ti.oninput = () => { x.title = ti.value.slice(0, 80); const h = c3.querySelector('.lt-sheet-h'); if (h) h.textContent = 'EX.PX · ' + (x.title || 'Workout sheet'); wdTouch(x, false); };
    c3.appendChild(ti);
    const op = mk('div', null, null, 'lt-wdopt');
    const tg = (on, a1, a2, fn, tip) => { const b = mk('button', on ? a1 : a2, () => { fn(); wdTouch(x); }, 'btn sm' + (on ? ' pri' : '')); b.title = tip; op.appendChild(b); };
    tg(x.auto !== false, '⚙ Auto', '✋ Manual', () => { x.auto = x.auto === false; }, 'Auto: sets, rest and the next exercise follow by themselves in the live session. Manual: the coach does each step.');
    tg(!!x.pv, '📋 Sheet on athlete screen', '📋 Sheet hidden', () => { x.pv = !x.pv; }, 'Open the sheet panel on the athlete\'s screen when the session starts');
    tg(!!x.seq, '⏭ Now + next only', '☰ Whole sheet', () => { x.seq = !x.seq; }, 'Now + next only: the athlete\'s panel shows only the exercise being done and the next one; a ticked exercise leaves the screen');
    op.appendChild(mk('button', '📥 Load from program', () => loadProgram(x, () => wdTouch(x)), 'btn sm'));
    c3.appendChild(op);
    c3.appendChild(mk('div', '👁 = show this exercise in the panel on the athlete\'s screen. In the live session you tick ✓ each exercise when it is done.', null, 'muted')).style.fontSize = '12.5px';
    c3.appendChild(sheetTable(x, { live: false, change: r => wdTouch(x, r) }));
    const ft = mk('div', null, null, 'row'); ft.style.cssText = 'gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-top:12px';
    const st = mk('span', '✓ Saved', null, 'muted'); st.id = 'ltWdSt'; st.style.fontSize = '12.5px'; ft.appendChild(st);
    const bs = mk('div', null, null, 'row'); bs.style.gap = '8px';
    bs.appendChild(mk('button', '🗑 Delete this sheet', () => wdDelete(x.id), 'btn ghost danger'));
    bs.appendChild(mk('button', 'Done', () => { try { save(); } catch (e) {} WD.sid = ''; wdDraw(); toast('Saved'); }, 'btn pri'));
    ft.appendChild(bs); c3.appendChild(ft);
  }
  window.scrollTo(0, y);
}
/* delete: off the platform at once; the cloud copy is then deleted for good (not only marked deleted) */
const DELQ = 'bm_live_sheetdel';
function delQ(add) { let q = []; try { q = JSON.parse(localStorage.getItem(DELQ) || '[]') || []; } catch (e) {} if (add) q.push(String(add)); q = [...new Set(q.filter(v => /^[\w-]{3,60}$/.test(v)))].slice(-200); try { localStorage.setItem(DELQ, JSON.stringify(q)); } catch (e) {} return q; }
function wdDelete(id) {
  const x = sheetsDb().find(y => y && y.id === id); if (!x) return;
  if (!confirm('Delete the workout sheet "' + (x.title || 'Workout sheet') + '"? This cannot be undone.')) return;
  db.liveSheets = sheetsDb().filter(y => y !== x); if (WD.sid === id) WD.sid = '';
  try { save(); } catch (e) {} delQ(id); [8000, 30000, 90000].forEach(t => setTimeout(purgeRun, t));
  toast('Workout sheet deleted'); wdDraw();
}
async function purgeRun() {
  const q = delQ(); if (!q.length || !cloudOk()) return;
  const tables = typeof bmT === 'function' && bmT();
  if (!tables) { try { localStorage.removeItem(DELQ); } catch (e) {} return; }   // the old one-record sync keeps nothing that was deleted
  try {
    // only rows the sync has already marked deleted, so a sheet that is still on the platform is never touched
    await SB.from('athlete_records').delete().eq('org_id', BMT.org).eq('kind', 'liveSheets').in('legacy_id', q).not('deleted_at', 'is', null);
    const { data, error } = await SB.from('athlete_records').select('legacy_id').eq('org_id', BMT.org).eq('kind', 'liveSheets').in('legacy_id', q);
    if (error) return;
    const left = new Set((data || []).map(r => String(r.legacy_id))), have = new Set(sheetsDb().map(y => y && String(y.id)));
    const keep = q.filter(v => left.has(v) && !have.has(v));
    try { keep.length ? localStorage.setItem(DELQ, JSON.stringify(keep)) : localStorage.removeItem(DELQ); } catch (e) {}
  } catch (e) {}
}
setTimeout(() => { try { purgeRun(); } catch (e) {} }, 20000);
/* the live room: the newest saved sheet of the session's athlete(s) opens by itself; 📂 Saved sheets picks another */
function useSheet(x, quiet) {
  if (!x || !LT.st) return;
  const sh = LT.st.sheet;
  Object.assign(sh, { title: String(x.title || '').slice(0, 80), auto: x.auto !== false, pv: !!x.pv, seq: !!x.seq, cur: '', src: x.id,
    rows: (Array.isArray(x.rows) ? x.rows : []).slice(0, 80).map(cleanRow).map(r => Object.assign(r, { done: false, set: 1, part: 0, pr: 0, log: r.log.map(() => 0) })) });
  if (!sh.rows.length) sh.rows = [newRow('warm'), newRow('main'), newRow('cool')];
  LT.panel = 'sheet'; changed();
  if (!quiet) toast('Workout sheet loaded: ' + (sh.title || 'Workout sheet'));
}
function sessionAths(id) {
  const s = (LT.list || []).find(z => z.id === id); if (!s) return [];
  const map = (BMT.ctx && BMT.ctx.athApp) || {};
  return [...new Set([].concat(s.athlete_ids || [], s.athlete_id ? [s.athlete_id] : []).map(u => map[u]).filter(v => v != null).map(String))];
}
// fresh = this coach opens the session for the first time on this device (a rejoin keeps the sheet as it was)
async function autoSheet(id, fresh) {
  if (LT.role !== 'coach') return;
  if (!(LT.list || []).some(z => z.id === id)) { LT.listAt = 0; await ltLoad(true); }
  if (!LT.on || LT.id !== id) return;
  const aids = LT.aids = sessionAths(id);
  if (!fresh) return;
  const S = aids.flatMap(sheetsFor).sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
  // v283: a second coach who joins does not replace the sheet the first coach is already running
  if (S[0] && (Object.values(LT.peers || {}).some(x => x.role === 'coach') || (LT.st && +LT.st.v))) { toast('Another coach is running this session – their sheet stays. 📂 Saved sheets loads yours.'); return; }
  if (S[0]) { useSheet(S[0], true); toast('Saved workout sheet loaded' + (aids.length > 1 ? ' (' + ((athOf(S[0].athlete) || {}).name || 'athlete') + ')' : '') + ' – 📂 Saved sheets for another'); }
}
function savedPick() {
  const aids = LT.aids || [], S = sheetsDb().filter(Boolean).sort((a, b) => (aids.includes(String(b.athlete)) - aids.includes(String(a.athlete))) || String(b.updated || '').localeCompare(String(a.updated || '')));
  if (!S.length) return modalNote('No saved workout sheets', 'Write one in 📝 Workout Design on the BIOMOTOR Live Session page.');
  modal(`<h3 style="margin-top:0">📂 Saved workout sheets</h3><p class="muted" style="margin-top:0">The sheet replaces the one in this session. Ticks and reps start from zero.</p><div id="ltSvL" style="max-height:55vh;overflow:auto"></div><div style="text-align:right;margin-top:10px"><button class="btn" onclick="closeModal()">Close</button></div>`);
  const L = document.getElementById('ltSvL');
  S.slice(0, 120).forEach(x => { const r = mk('div', null, null, 'lt-row'), t = mk('div'); t.style.cssText = 'flex:1;min-width:160px';
    t.appendChild(mk('b', x.title || 'Workout sheet')); t.appendChild(mk('div', ((athOf(x.athlete) || {}).name || 'Athlete') + (aids.includes(String(x.athlete)) ? ' · in this session' : '') + ' · ' + exCount(x) + ' exercises · ' + fmtWhen(x.updated), null, 'muted')).style.fontSize = '12.5px';
    r.appendChild(t); r.appendChild(mk('button', 'Load', () => { closeModal(); useSheet(x); }, 'btn sm pri')); L.appendChild(r); });
}

let AC = null;
function beep(f, d) { try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); const o = AC.createOscillator(), g = AC.createGain(); o.frequency.value = f; g.gain.value = 0.15; o.connect(g); g.connect(AC.destination); o.start(); o.stop(AC.currentTime + d); } catch (e) {} }

/* ---------- drawing the room ---------- */
function showRoom() {
  let r = document.getElementById('ltRoom');
  if (!r) { r = document.createElement('div'); r.id = 'ltRoom'; r.className = 'lt-room'; document.body.appendChild(r); }
  r.style.display = 'flex'; r.className = 'lt-room';
  const RN = { coach: 'Coach', client: 'Athlete', parent: 'Parent (watching)' };
  r.innerHTML = `<div class="lt-top"><img class="lt-logo" src="assets/bm-logo.png" alt="BIOMOTOR"><div class="lt-ttl" style="flex:1;min-width:150px"><b id="ltTitleTop"></b><div class="lt-sub" id="ltSubTop"></div></div>
    ${LT.minor ? '<span class="lt-chip minor" title="Under 18: the parent can watch this session">👪 Under 18 · parent can watch</span>' : ''}
    <span class="lt-chip" id="ltNet" style="cursor:pointer" title="Tap for connection details">Connecting…</span><span class="lt-chip" id="ltClock">0:00</span>${LT.role === 'coach' ? '<button class="lt-chip" id="ltInvite" style="border:0;cursor:pointer;background:#f26a1b;color:#fff">🔗 Invite link</button>' : ''}</div>
   <div class="lt-stage" id="ltStage"><video id="ltMain" playsinline autoplay muted autopictureinpicture poster="${BLANK}"></video><div class="lt-grid2" id="ltGrid"></div><div class="lt-wm" id="ltWm"></div><div id="ltAudio" style="display:none"></div>
    <div class="lt-wait" id="ltWait"><div style="font-size:34px">📡</div><div id="ltWaitTx">Starting…</div><button class="btn" id="ltSound" style="display:none">🔊 Tap for sound</button></div>
    <div class="lt-info" id="ltInfo"></div><div class="lt-cue" id="ltCue"></div><div class="lt-flash" id="ltFlash"></div><div class="lt-hud" id="ltHud"></div><div class="lt-diag" id="ltDiag"></div><div class="lt-sheetv" id="ltSheetView"></div><img class="lt-mark" src="assets/bm-mark.png" alt=""><button id="ltTap" class="lt-tap" style="display:none">▶ Tap to start video and sound</button><div class="lt-thumbs" id="ltThumbs"></div></div>
   <div class="lt-coach" id="ltCoach"></div><div class="lt-fx" id="ltFx"></div><div class="lt-bar" id="ltBar"></div>`;
  document.getElementById('ltTitleTop').textContent = LT.title || NAMEP;
  document.getElementById('ltWm').textContent = (LT.myName || 'BIOMOTOR') + ' · ' + new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + ' · BIOMOTOR';
  document.getElementById('ltSubTop').textContent = [LT.athlete, RN[LT.role] || ''].filter(Boolean).join(' · ');
  document.getElementById('ltTap').onclick = () => { try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); AC.resume(); } catch (e) {} playAll(true); };
  document.getElementById('ltNet').onclick = () => { const d = document.getElementById('ltDiag'); if (d) { d.style.display = d.style.display === 'block' ? 'none' : 'block'; diag(); } };
  document.getElementById('ltSound').onclick = () => { Object.values(LT.peers).forEach(p => { if (p.audio) p.audio.play().catch(() => {}); }); const v = document.getElementById('ltMain'); if (v) v.play().catch(() => {}); document.getElementById('ltSound').style.display = 'none'; status(''); };
  document.body.style.overflow = 'hidden'; document.body.classList.add('lt-open');
  const inv = document.getElementById('ltInvite'); if (inv) inv.onclick = () => ltShare(LT.id);
  drawBar(); drawThumbs(); pickMain(); drawHud(); clearInterval(LT.tickT); LT.tickT = setInterval(tickClock, 200);
  clearInterval(LT.clockT); LT.clockT = setInterval(() => { const c = document.getElementById('ltClock'); if (c && LT.joinedAt) { const s = Math.floor((Date.now() - LT.joinedAt) / 1000); c.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); } }, 1000);
}
function status(t, tone) {
  const w = document.getElementById('ltWait'), x = document.getElementById('ltWaitTx');
  if (!w || !x) return;
  const has = Object.values(LT.peers).some(p => p.stream && p.stream.getVideoTracks().length);
  if (t) { x.textContent = t; w.style.display = 'flex'; w.style.background = has ? 'rgba(0,0,0,.5)' : ''; }
  else if (has) w.style.display = 'none';
  else { x.textContent = LT.role === 'coach' ? 'Waiting for the athlete to join…' : 'Waiting for the coach…'; w.style.display = 'flex'; w.style.background = ''; }
  x.style.color = tone === 'bad' ? '#ff8a8a' : tone === 'warn' ? '#ffd166' : '';
}
function drawBar() {
  const b = document.getElementById('ltBar'); if (!b) return;
  const hasV = !!(LT.local && LT.local.getVideoTracks().length), hasA = !!(LT.local && LT.local.getAudioTracks().length);
  const btn = (id, label, cls, fn) => { const e = document.createElement('button'), k = /^[^\w ]/.test(label) ? label.indexOf(' ') : -1; e.id = id; if (k > 0) { e.appendChild(document.createElement('i')).textContent = label.slice(0, k); e.appendChild(document.createElement('span')).textContent = label.slice(k + 1); } else e.textContent = label; e.title = k > 0 ? label.slice(k + 1) : label; e.setAttribute('aria-label', e.title); if (cls) e.className = cls; e.onclick = fn; return e; };
  const isOpen = x => { const e = document.getElementById(x); return !!e && e.classList.contains('open'); }, room = document.getElementById('ltRoom'), full = !!room && room.classList.contains('lt-full'), sl = b.scrollLeft;
  if (room) room.classList.toggle('lt-pan', isOpen('ltCoach') || isOpen('ltFx'));
  const me2 = LT.role !== 'parent' && LT.ready;
  b.innerHTML = '';
  if (hasA) b.appendChild(btn('ltMic', LT.mic ? '🎙 Mic' : '🔇 Mic off', LT.mic ? '' : 'off', () => { LT.mic = !LT.mic; LT.local.getAudioTracks().forEach(t => { t.enabled = LT.mic; }); drawBar(); sendAv(); checkMedia(); }));
  else if (me2) b.appendChild(btn('ltMic', '🔇 Turn mic on', 'off', micOn));
  if (hasV) b.appendChild(btn('ltCam', LT.cam ? '📷 Camera' : '🚫 Camera off', LT.cam ? '' : 'off', () => { LT.cam = !LT.cam; [rawCam(), LT.fx].forEach(t => { if (t) t.enabled = LT.cam; }); if (window.BMBG) BMBG.kick(); drawBar(); layout(); sendAv(); checkMedia(); }));
  else if (me2) b.appendChild(btn('ltCam', '🚫 Turn camera on', 'off', () => checkMedia(true)));
  if (hasV) b.appendChild(btn('ltFlip', '🔄 Flip', '', flipCam));
  if (hasV && window.BMBG) b.appendChild(btn('ltFxB', '✨ Effects', isOpen('ltFx') ? 'pri' : '', () => fxPanel()));
  if (LT.ready) { const x = btn('ltRef', LT.refreshing ? '⏳ Refreshing…' : '🔁 Refresh', '', ltRefresh); x.disabled = LT.refreshing; b.appendChild(x); }
  if (LT.role !== 'parent') b.appendChild(btn('ltShareS', LT.sharing ? '⏹ Stop sharing' : '🖥 Share screen', LT.sharing ? 'pri' : '', ltShareScreen));
  if (pipOk()) b.appendChild(btn('ltPipB', '⧉ Mini window', '', ltPip));
  b.appendChild(btn('ltFullB', full ? '⛶ Exit full screen' : '⛶ Full screen', full ? 'pri' : '', ltFull));
  if (LT.role !== 'coach') b.appendChild(btn('ltSheetBtn', '📋 Workout', '', () => { const v = document.getElementById('ltSheetView'); if (v) { v.style.display = v.style.display === 'block' ? 'none' : 'block'; drawSheetView(); } }));
  if (LT.role === 'coach') b.appendChild(btn('ltTools', '🎛 Coach panel', document.getElementById('ltCoach') && document.getElementById('ltCoach').classList.contains('open') ? 'pri' : '', () => { const c = document.getElementById('ltCoach'); if (c) { if (isOpen('ltFx')) fxPanel(false); c.classList.toggle('open'); drawCoach(); drawBar(); } }));
  b.appendChild(btn('ltLeave', 'Leave', LT.role === 'coach' ? '' : 'red', () => ltLeave('')));
  if (LT.role === 'coach') b.appendChild(btn('ltEndAll', 'End for everyone', 'red', () => ltEnd(LT.id)));
  b.scrollLeft = sl;
}
/* ✨ Effects: while it is open the big picture shows yourself, as the others see you */
function fxPanel(on) {
  const f = document.getElementById('ltFx'), c = document.getElementById('ltCoach'); if (!f || !window.BMBG) return;
  const open = on === undefined ? !f.classList.contains('open') : on; f.classList.toggle('open', open);
  if (open) { if (c) c.classList.remove('open'); LT.fxBack = LT.view; LT.view = 'self'; BMBG.panel(f, { role: LT.role, apply: fxApply, close: () => fxPanel(false) }); }
  else { LT.view = LT.fxBack || ''; f.innerHTML = ''; }
  drawBar(); layout();
}
function playAll(fromTap) {
  const els = [document.getElementById('ltMain')].concat([...document.querySelectorAll('#ltThumbs video, #ltGrid video')]).filter(v => v && v.srcObject);
  Object.values(LT.peers).forEach(p => { if (p.audio && p.audio.srcObject) els.push(p.audio); });
  let refused = false;
  Promise.all(els.map(v => v.play().catch(() => { refused = true; }))).then(() => {
    const b = document.getElementById('ltTap'); if (b) b.style.display = refused ? '' : 'none';
    if (fromTap && refused) toast('The phone did not allow it – tap once more');
  });
}
function playAudio(p) {
  const box = document.getElementById('ltAudio'); if (!box || !p.stream || !p.stream.getAudioTracks().length) return;
  if (!p.audio) { p.audio = document.createElement('audio'); p.audio.autoplay = true; p.audio.setAttribute('playsinline', ''); box.appendChild(p.audio); }
  if (p.audio.srcObject !== p.stream) p.audio.srcObject = p.stream;
  p.audio.play().catch(() => { const b = document.getElementById('ltTap'); if (b) b.style.display = ''; });
}
/* layout: one big video + small tiles, or a grid of everybody (group). Tap any tile – yours too – to make it big;
   tap the big video to go back. LT.view: '' = automatic, 'grid', 'self' or a person's id. */
const RNAME = { coach: 'Coach', client: 'Athlete', parent: 'Parent' };
const srcs = () => {
  const L = [];
  const ot = outCam(); if (ot && (!LT.selfS || LT.selfS.t !== ot)) LT.selfS = { t: ot, s: new MediaStream([ot]) };
  const mine = ot ? LT.selfS.s : null;
  if (mine && mine.getVideoTracks().length) L.push({ key: 'self', label: LT.sharing ? 'You · sharing screen' : 'You', stream: mine, self: true });
  Object.values(LT.peers).forEach(p => { if (p.stream && p.stream.getVideoTracks().length) L.push({ key: p.id, label: p.name || RNAME[p.role] || 'Guest', stream: p.stream, role: p.role, st: p.pc.connectionState, av: p.av, run: p.run }); });
  return L;
};
function autoView(L) {
  if (L.length >= 3 && LT.role === 'coach') return 'grid';
  const want = LT.role === 'coach' ? 'client' : 'coach';
  const o = L.find(x => !x.self && x.role === want && x.st === 'connected') || L.find(x => !x.self && x.role === want) || L.find(x => !x.self);
  return o ? o.key : (L.length ? 'self' : '');
}
function pickMain() { layout(); }
function layout() {
  const L = srcs(), stage = document.getElementById('ltStage'); if (!stage) return;
  let v = LT.view; if (v && v !== 'grid' && !L.some(x => x.key === v)) v = LT.view = '';
  const cur = v || autoView(L);
  LT.main = cur && cur !== 'grid' && cur !== 'self' ? cur : (cur === 'grid' ? '' : LT.main && LT.peers[LT.main] ? LT.main : '');
  const mv = document.getElementById('ltMain'), grid = document.getElementById('ltGrid');
  stage.classList.toggle('lt-isgrid', cur === 'grid');
  if (cur === 'grid') {
    if (mv.srcObject) mv.srcObject = null;
    drawGrid(L); drawThumbs([]);
  } else {
    if (grid) grid.innerHTML = '';
    const s = (L.find(x => x.key === cur) || {}).stream || null;
    if (mv.srcObject !== s) { mv.srcObject = s; if (s) mv.play().catch(() => { const b = document.getElementById('ltTap'); if (b) b.style.display = ''; }); }
    mv.classList.toggle('mirror', cur === 'self' && !LT.sharing && LT.facing === 'user');
    mv.onclick = () => { if (LT.view) { LT.view = ''; layout(); } else if (L.length >= 3) { LT.view = 'grid'; layout(); } };
    drawThumbs(L.filter(x => x.key !== cur));
  }
  const info = document.getElementById('ltInfo'), big = L.find(x => x.key === cur), note = big && cur !== 'grid' ? avNote(big) : ''; if (info) { info.textContent = note; info.style.display = note ? 'block' : 'none'; }
  if (L.some(x => !x.self) && !LT.refreshing) status('');
  subTop();
}
// the picture is dark for a known reason: say it
const avNote = x => x.self ? (LT.cam || LT.sharing ? '' : '🚫 Your camera is off') : !x.av ? '' : x.av.away && !x.run ? '📱 ' + x.label + ' has another app open – the video comes back when they return' : !x.av.cam ? '🚫 ' + x.label + ': camera is off' : '';
function tile(box, x, cls, onclick) {
  let d = box.querySelector(`[data-k="${x.key}"]`);
  if (!d) { d = document.createElement('div'); d.dataset.k = x.key; d.innerHTML = '<video playsinline autoplay muted poster="' + BLANK + '"></video><span></span>'; box.appendChild(d); }
  d.className = cls + (x.self ? ' self' + (LT.facing === 'environment' || LT.sharing ? ' back' : '') : '');
  d.querySelector('span').textContent = x.label + (x.self ? (LT.cam || LT.sharing ? '' : ' · camera off') : x.av && x.av.away && !x.run ? ' · in another app' : x.av && !x.av.cam ? ' · camera off' : '') + (x.role === 'parent' ? ' (watching)' : '') + (x.st && x.st !== 'connected' ? ' · ' + (x.st === 'new' || x.st === 'connecting' ? 'connecting' : x.st) : '');
  const v = d.querySelector('video'); if (v.srcObject !== x.stream) { v.srcObject = x.stream || null; if (x.stream) v.play().catch(() => {}); }
  d.onclick = onclick;
  return d;
}
function drawGrid(L) {
  const g = document.getElementById('ltGrid'); if (!g) return;
  const keys = new Set(L.map(x => x.key));
  [...g.children].forEach(c => { if (!keys.has(c.dataset.k)) c.remove(); });
  const n = Math.max(1, L.length), cols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
  g.style.gridTemplateColumns = `repeat(${cols},1fr)`;
  L.forEach(x => tile(g, x, 'lt-gtile', () => { LT.view = x.key; layout(); }));
}
function drawThumbs(L) {
  const box = document.getElementById('ltThumbs'); if (!box) return;
  if (!Array.isArray(L)) { layout(); return; }
  const keys = new Set(L.map(x => x.key));
  [...box.children].forEach(c => { if (!keys.has(c.dataset.k)) c.remove(); });
  L.forEach(x => tile(box, x, 'lt-thumb', () => { LT.view = x.key; layout(); }));
  // people without video (a parent watching): a small name chip
  Object.values(LT.peers).filter(p => !(p.stream && p.stream.getVideoTracks().length)).forEach(p => {
    const k = 'chip-' + p.id; if (box.querySelector(`[data-k="${k}"]`)) return;
    const c = document.createElement('div'); c.dataset.k = k; c.className = 'lt-chipp'; c.textContent = (p.name || RNAME[p.role] || 'Guest') + (p.role === 'parent' ? ' 👁' : ''); box.appendChild(c);
  });
}
function drawSelf() { layout(); }
function subTop() {
  const n = document.getElementById('ltSubTop'); if (!n) return;
  const people = Object.keys(LT.peers).length + 1;
  n.textContent = [LT.athlete, ({ coach: 'You are the coach', client: 'You are the athlete', parent: 'You are watching' })[LT.role], people > 1 ? people + ' in the room' : ''].filter(Boolean).join(' · ');
}

/* full screen and the mini window (picture-in-picture) – the mini window keeps the call on top while you use another app */
// The room itself is made full, not the video alone: so the other person, timer, sets & reps, buttons and coach panel stay visible.
// The browser's own full screen (hides the address bar) is added on computers and Android; iPhone / iPad would show only the video there.
const realFull = () => !(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) && !/iPhone|iPad|iPod/.test(navigator.userAgent) && !(/Mac/.test(navigator.platform || '') && navigator.maxTouchPoints > 1);
function ltFull() {
  const r = document.getElementById('ltRoom'), d = document; if (!r) return;
  const on = r.classList.toggle('lt-full');
  if (realFull()) try {
    if (on && d.documentElement.requestFullscreen) d.documentElement.requestFullscreen().catch(() => {});
    else if (!on && d.fullscreenElement) d.exitFullscreen().catch(() => {});
  } catch (e) {}
  drawBar();
}
document.addEventListener('fullscreenchange', () => { const r = document.getElementById('ltRoom'); if (!document.fullscreenElement && r && r.classList.contains('lt-full')) { r.classList.remove('lt-full'); if (LT.on) drawBar(); } });   // Esc / back
const pipOk = () => { const v = document.getElementById('ltMain'); return !!v && ((document.pictureInPictureEnabled && v.requestPictureInPicture) || (v.webkitSupportsPresentationMode && v.webkitSupportsPresentationMode('picture-in-picture'))); };
async function ltPip() {
  let v = document.getElementById('ltMain');
  if (!v.srcObject) { const L = srcs().filter(x => !x.self); if (L[0]) { LT.view = L[0].key; layout(); v = document.getElementById('ltMain'); } }
  if (!v.srcObject) return toast('Nobody else is here yet');
  try {
    if (document.pictureInPictureElement) return document.exitPictureInPicture();
    if (v.requestPictureInPicture) { await v.play().catch(() => {}); await v.requestPictureInPicture(); }
    else if (v.webkitSetPresentationMode) v.webkitSetPresentationMode('picture-in-picture');
  } catch (e) { toast('The mini window is not available on this device'); }
}
try { if (navigator.mediaSession && navigator.mediaSession.setActionHandler) navigator.mediaSession.setActionHandler('enterpictureinpicture', () => { if (LT.on) ltPip(); }); } catch (e) {}

/* screen sharing: your screen goes out in place of your camera; press again (or the browser's Stop) to go back */
const shareOk = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) && !(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
async function ltShareScreen() {
  if (LT.sharing) return stopShare();
  if (!shareOk()) return modalNote('Screen sharing', 'Phones and tablets cannot share their screen from a browser. Share your screen from a laptop or computer (Chrome, Edge or Safari) – it works there for coach and athlete.');
  let s; try { s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false }); } catch (e) { return toast('Screen sharing was not started'); }
  const t = s.getVideoTracks()[0]; if (!t) return;
  try { t.contentHint = 'detail'; } catch (e) {}
  LT.sharing = t; t.onended = () => { if (LT.sharing === t) stopShare(); };
  pushTracks(); drawBar(); layout(); sendAv(); toast('Your screen is shared');
}
function stopShare() {
  const t = LT.sharing; LT.sharing = null; try { t && t.stop(); } catch (e) {}
  pushTracks(); drawBar(); layout(); sendAv();
}

/* Android app: keep the call running while another app is open (a notification shows that BIOMOTOR is in a call) */
function keepAlive(on) {
  try {
    const C = window.Capacitor; if (!(C && C.isNativePlatform && C.isNativePlatform())) return;
    const P = (C.Plugins && C.Plugins.BmKeepAlive) || C.registerPlugin('BmKeepAlive'); if (!P) return;
    // v310: Android apps built before this version close at once here when Bluetooth was never allowed (Android 14+) – they run the call without the background notification
    if (on && !/BIOMOTOR-Call\/1/.test(navigator.userAgent)) return;
    window.bmLiveKeep = !!on;    // a strap that is disconnected during the call must not stop the call service (js/app.js bmKeep)
    if (on) P.start({ title: 'BIOMOTOR Live Session', text: (LT.title || 'Live session') + ' · {t}', since: LT.joinedAt + 0.5, call: true }).catch(() => {});
    else if (!(typeof DV !== 'undefined' && DV.ka)) P.stop().catch(() => {});
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => {
  if (!LT.on) return;
  if (document.visibilityState === 'hidden') { keepAlive(true); sendAv(); }
  else heal();
});

addEventListener('pageshow', e => { if (e.persisted) heal(); });
addEventListener('online', () => { if (LT.on && LT.ready && document.visibilityState === 'visible') setTimeout(heal, 1000); });

async function flipCam() {
  if (!rawCam() || LT.fixing) return;
  LT.fixing = true; const id = LT.id;
  try {
    const want = LT.facing === 'user' ? 'environment' : 'user', old = rawCam();
    old.onended = old.onmute = null; LT.local.removeTrack(old); old.stop();     // many Android phones cannot open two cameras at once
    const open = f => navigator.mediaDevices.getUserMedia({ video: Object.assign({ facingMode: f }, camSize()) });
    let ns = null;
    try { ns = await open(want); LT.facing = want; } catch (e) { try { ns = await open(LT.facing); } catch (e2) {} toast('Could not switch the camera'); }
    const nt = ns && ns.getVideoTracks()[0];
    if (!LT.on || LT.id !== id) { if (nt) nt.stop(); return; }
    useLocal(new MediaStream(LT.local.getTracks().concat(nt || [])));
    if (nt) await fxApply(); else LT.noCam = true;
    pushTracks(); drawBar(); layout(); sendAv();
  } finally { LT.fixing = false; }
}
async function stats() {
  if (!LT.on) return;
  const el = document.getElementById('ltNet'); if (!el) return;
  const p = LT.peers[LT.main] || Object.values(LT.peers)[0];
  if (!p) { el.textContent = 'Nobody else here yet'; el.className = 'lt-chip'; return; }
  try {
    const r = await p.pc.getStats(); let rtt = null, fps = null, h = null, relay = false, lost = 0, recv = 0, pair = null;
    r.forEach(s => {
      if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.selected)) { pair = s; if (s.currentRoundTripTime != null) rtt = Math.round(s.currentRoundTripTime * 1000); }
      if (s.type === 'inbound-rtp' && s.kind === 'video') { fps = s.framesPerSecond != null ? Math.round(s.framesPerSecond) : fps; h = s.frameHeight || h; lost += s.packetsLost || 0; recv += s.packetsReceived || 0; }
    });
    if (pair) r.forEach(s => { if (s.id === pair.localCandidateId && s.candidateType === 'relay') relay = true; });
    const loss = recv ? lost / (lost + recv) : 0;
    const q = p.pc.connectionState !== 'connected' ? 'bad' : (rtt != null && rtt > 400) || loss > 0.05 || (fps != null && fps < 12) ? 'warn' : 'ok';
    el.className = 'lt-chip ' + q;
    if (p.pc.connectionState !== 'connected') {
      el.className = 'lt-chip bad'; el.textContent = p.pc.connectionState === 'failed' ? 'Not connected' : 'Connecting…';
      if (Date.now() - p.born > 20000 && !LT.saidRoute) { LT.saidRoute = 1; status(noRoute(), 'bad'); }
      diag(); return;
    }
    LT.saidRoute = 0;
    el.textContent = (q === 'ok' ? 'Good' : q === 'warn' ? 'Weak' : 'Poor') + (h ? ' · ' + h + 'p' : '') + (fps != null ? ' ' + fps + 'fps' : '') + (rtt != null ? ' · ' + rtt + ' ms' : '') + (relay ? ' · relay' : '');
    p.stat = { rtt, fps, h, relay, loss };
    diag();
  } catch (e) {}
}
function candType(c) { const m = String(c || '').match(/ typ (host|srflx|prflx|relay)/); return m ? m[1] : 'other'; }
function noRoute() {
  return hasRelay(LT.ice) ? 'The video cannot get through, even through the relay server. Check both internet connections and press Leave, then Join again.'
    : 'The two phones cannot reach each other directly on these networks (common between Wi-Fi and mobile data). A relay server is needed – it is not set up yet.';
}
function diag() {
  const d = document.getElementById('ltDiag'); if (!d || d.style.display !== 'block') return;
  const fmt = o => Object.keys(o || {}).length ? Object.entries(o).map(([k, n]) => k + ' ' + n).join(', ') : 'none';
  const rows = Object.values(LT.peers).map(p => `<div style="margin-top:6px"><b>${E(p.name || p.role)}</b>: ${E(p.pc.connectionState)} · network ${E(p.pc.iceConnectionState)} · setup ${E(p.pc.signalingState)}<br>
    routes found here: ${E(fmt(p.mine))}<br>routes from the other phone: ${E(fmt(p.theirs))}</div>`).join('');
  d.innerHTML = `<b>Connection details</b> <span style="opacity:.7">(tap the badge to close)</span><br>Relay server: ${hasRelay(LT.ice) ? 'yes' : 'not set up'}${rows || '<div style="margin-top:6px">Nobody else here yet.</div>'}
    <div style="opacity:.7;margin-top:6px">host = same Wi-Fi, srflx = through the internet, relay = through the relay server</div>`;
}
async function wakeOn() { try { if ('wakeLock' in navigator) LT.wake = await navigator.wakeLock.request('screen'); } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (LT.on && document.visibilityState === 'visible') wakeOn(); });
function stopLocal() { try { if (window.BMBG) BMBG.stop(); LT.fx = null; LT.selfS = null; } catch (e) {} try { LT.local && LT.local.getTracks().forEach(t => { t.onended = t.onmute = null; t.stop(); }); } catch (e) {} LT.local = null; }
function ltLeave(note) {
  if (!LT.on) return;
  const id = LT.id, ch = LT.ch;
  sig({ t: 'bye' });
  Object.keys(LT.peers).forEach(k => { try { LT.peers[k].pc.close(); } catch (e) {} });
  stopLocal();
  clearInterval(LT.helloT); clearInterval(LT.statT); clearInterval(LT.clockT); clearInterval(LT.tickT); clearTimeout(LT.cueT); clearTimeout(LT.flashT); clearTimeout(LT.chT); LT.chSeq = (LT.chSeq || 0) + 1;
  try { LT.wake && LT.wake.release(); } catch (e) {}
  if (ch) setTimeout(() => { try { SB.removeChannel ? SB.removeChannel(ch) : ch.unsubscribe(); } catch (e) {} }, 300);
  try { if (LT.sharing) LT.sharing.stop(); } catch (e) {}
  try { if (document.pictureInPictureElement) document.exitPictureInPicture(); } catch (e) {}
  try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
  keepAlive(false);
  Object.assign(LT, { on: false, ready: false, id: '', ch: null, peers: {}, main: '', wake: null, st: null, saidRoute: 0, sharing: null, view: '' });
  try { SB.rpc('live_leave', { p_session: id }).then(() => {}, () => {}); } catch (e) {}
  const r = document.getElementById('ltRoom'); if (r) { r.style.display = 'none'; r.innerHTML = ''; }
  document.body.style.overflow = ''; document.body.classList.remove('lt-open');
  if (note) toast(note);
  if (location.hash === '#' + KEY) ltLoad(true);
}
addEventListener('pagehide', () => { if (LT.on) { LT.byed = true; sig({ t: 'bye' }); try { SB.rpc('live_leave', { p_session: LT.id }); } catch (e) {} } });

/* an app update must not reload the page in the middle of a live session */
try { if (typeof updBusy === 'function') { const _ub = updBusy; updBusy = function () { return LT.on || _ub.apply(this, arguments); }; } } catch (e) {}
/* keep the list fresh while the page is open */
setInterval(() => { if (!LT.on && location.hash === '#' + KEY && document.visibilityState === 'visible') ltLoad(true); }, 20000);

Object.assign(window, { ltLoad, ltCreate, ltJoin, ltEnd, ltClear, ltDel, ltLog, ltAthNote, ltAthFilter, ltLeave, ltShare, ltIcs, ltWa, ltRemSet, ltWD, ltRefresh });
// the first page may be drawn before this file loads
try { const n = document.getElementById('nav'); if (n && n.children.length && me()) { if (location.hash === '#' + KEY) render(); else drawNav(cur()); } } catch (e) {}
})();
