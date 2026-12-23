/* BIOMOTOR – voice and listening inside the Android app. Android's web view has no speechSynthesis and no SpeechRecognition,
   so the app's own part (apps/mobile/native-android/SpeechPlugin.java) is offered to the pages under the same names.
   Does nothing in a browser. BMNative.app: inside the Android app; BMNative.on: this app version has the voice part. Load before voice.js */
(() => {
const N = window.BMNative = { app: false, on: false, listen: true, settings: null };
let C = null; try { C = window.Capacitor || (window.parent && window.parent.Capacitor); if (!(C && C.isNativePlatform && C.isNativePlatform())) C = null; } catch (e) { C = null; }
N.app = !!C || /BIOMOTOR-App/.test(navigator.userAgent);
N.tip = N.app ? 'This is an older BIOMOTOR app that cannot speak or listen. Open app.biomotorsports.com/download.html in Chrome and install the new app.' : 'This browser cannot speak. Open app.biomotorsports.com in Chrome or Safari.';
 if (!C || (window.speechSynthesis && !/BIOMOTOR-App/.test(navigator.userAgent))) return;
let P = null; try { if (C.isPluginAvailable && C.isPluginAvailable('BmSpeech')) P = (C.Plugins && C.Plugins.BmSpeech) || C.registerPlugin('BmSpeech'); } catch (e) {} if (!P) return;
N.on = true; N.settings = () => P.voiceSettings().catch(() => {});
const base = Math.random().toString(36).slice(2, 7) + '_', off = [], on = (n, f) => { try { const h = P.addListener(n, f); Promise.resolve(h).then(x => { off.push(x); }); } catch (e) {} }, quiet = p => { try { Promise.resolve(p).catch(() => {}); } catch (e) {} };
/* ---- voice ---- */
let n = 0, cur = null, VO = []; const fire = (u, k, e) => { try { if (u && u['on' + k]) u['on' + k](e || {}); } catch (x) { console.warn(x); } };
const S = { speaking: false, pending: false, paused: false, onvoiceschanged: null, getVoices: () => VO, pause() {}, resume() {},
 cancel() { const c = cur; cur = null; S.speaking = false; if (c) fire(c.u, 'error', { error: 'canceled' }); quiet(P.stop()); },
 speak(u) { if (cur) S.cancel(); const id = base + (++n); cur = { id, u }; S.speaking = true; quiet(P.speak({ id, text: String(u.text), lang: u.lang || 'en-IN', voice: u.voice ? u.voice.name : '', rate: u.rate || 1 })); } };
on('ttsStart', e => { if (cur && cur.id === e.id) fire(cur.u, 'start'); });
on('ttsEnd', e => { if (!cur || cur.id !== e.id) return; const c = cur; cur = null; S.speaking = false; fire(c.u, e.ok ? 'end' : 'error', { error: e.ok ? '' : 'synthesis-failed' }); });
const def = (k, v) => { try { Object.defineProperty(window, k, { value: v, configurable: true, writable: true }); } catch (e) { window[k] = v; } };
def('speechSynthesis', S); def('SpeechSynthesisUtterance', function (t) { this.text = t; this.rate = 1; this.volume = 1; });
const load = () => P.voices().then(r => { N.listen = r.listen !== false; VO = (r.voices || []).map(v => ({ name: v.name, voiceURI: v.name + (v.quality >= 400 ? ' enhanced' : ''), lang: v.lang, localService: v.local, default: !!v.def })); if (S.onvoiceschanged) S.onvoiceschanged(); }).catch(() => {});
load(); document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });   // a voice may have been added in the phone's settings
/* ---- listening ---- */
let rid = Math.floor(Math.random() * 1e6) * 1000, act = null;
function Rec() { this.lang = 'en-IN'; this.interimResults = false; this.maxAlternatives = 1; this.continuous = false; }
Rec.prototype.start = function () { if (this._id) throw new Error('already started'); this._id = ++rid; act = this; quiet(P.listen({ id: this._id, lang: this.lang, max: Math.max(1, this.maxAlternatives) })); };
Rec.prototype.stop = function () { if (this._id) quiet(P.endListen({ id: this._id })); };
Rec.prototype.abort = function () { if (!this._id) return; const id = this._id; quiet(P.abortListen({ id })); };
on('sr', e => { const x = act; if (!x || x._id !== e.id) return; if (e.type === 'start') { fire(x, 'start'); fire(x, 'audiostart'); } else if (e.type === 'speech') fire(x, 'speechstart'); else if (e.type === 'speechend') fire(x, 'speechend');
 else if (e.type === 'partial' || e.type === 'final') { if (e.type === 'partial' && !x.interimResults) return; const q = (e.texts || []).map(t => ({ transcript: t, confidence: 0 })); if (!q.length) return; q.isFinal = e.type === 'final'; fire(x, 'result', { resultIndex: 0, results: [q] }); }
 else if (e.type === 'error') fire(x, 'error', { error: e.error }); else if (e.type === 'end') { x._id = 0; if (act === x) act = null; fire(x, 'end'); } });
def('SpeechRecognition', Rec); def('webkitSpeechRecognition', Rec);
addEventListener('pagehide', () => { quiet(P.stop()); if (act) act.abort(); off.forEach(h => { try { h.remove(); } catch (e) {} }); });
})();
