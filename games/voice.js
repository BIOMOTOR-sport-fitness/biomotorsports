/* BIOMOTOR – Bio's voice (Count With Me, Picture Board). Uses the voice of the device.
   v263: Safari and Chrome can silently drop a word that is spoken directly after cancel(), and can stay stuck in "paused".
   So: cancel only when something is really being said, wait a moment after it, check that the voice has started, and try again if not.
   BMVoice.say(text, {lang, voice, rate}) → 'ok' | 'fail' | 'stopped'. The promise ends when the word has been said to the end. */
(() => {
const S = window.speechSynthesis; let job = 0, bare = false, keep = null;   // keep: Chrome forgets an utterance nobody holds, and then never reports its end
const pause = ms => new Promise(r => setTimeout(r, ms));
function once(text, o, id, plain) { return new Promise(ok => {
  let on = false, done = false, t = 0; const u = keep = new SpeechSynthesisUtterance(text), t0 = Date.now();
  const end = v => { if (done) return; done = true; clearInterval(t); ok(v); };
  if (o.voice && !plain) { u.voice = o.voice; u.lang = o.voice.lang; } else u.lang = o.lang || (o.voice && o.voice.lang) || 'en-IN';
  u.rate = o.rate || .8; u.volume = 1; let s0 = 0;
  u.onstart = () => { on = true; s0 = Date.now(); if (o.onstart && id === job) o.onstart(); };
  u.onend = () => end(on || Date.now() - t0 > 250 ? 'ok' : 'none');
  u.onerror = e => end(id !== job ? 'stopped' : on && /interrupted|canceled/.test(e.error || '') ? 'ok' : 'none');
  t = setInterval(() => { if (id !== job) return end('stopped'); const n = Date.now();
    if (on) { if (n - s0 > 4000 + text.length * 160) end('ok'); }                      // the end was never reported
    else if (n - t0 > (S.speaking && !S.pending ? 3500 : 1800)) end('none'); }, 60);   // it never started
  try { if (S.paused) S.resume(); S.speak(u); if (S.paused) S.resume(); } catch (e) { end('none'); } }); }
window.BMVoice = {
 ok: !!(S && window.SpeechSynthesisUtterance),
 // the first try runs directly inside the tap: iPad and iPhone allow the voice only then
 async say(text, o = {}) { if (!this.ok) return 'fail'; const id = ++job;
  try { if (navigator.audioSession) navigator.audioSession.type = o.mic ? 'auto' : 'playback'; } catch (e) {}   // also speak when the iPad is on silent, where the browser supports it
  for (let k = 0; k < 3; k++) {
   if (S.speaking || S.pending) { S.cancel(); await pause(k ? 250 : 120); if (id !== job) return 'stopped'; }
   const r = await once(text, o, id, bare || k === 2); if (id !== job) return 'stopped'; if (r !== 'none') { if (k === 2) bare = true; return r; }   // the chosen voice does not work here: use the device's own from now on
  
   if (k < 2 && !(S.speaking || S.pending)) await pause(120); if (id !== job) return 'stopped'; }
  try { S.cancel(); } catch (e) {} return 'fail'; },
 stop() { job++; try { if (S && (S.speaking || S.pending)) S.cancel(); } catch (e) {} } };
})();
