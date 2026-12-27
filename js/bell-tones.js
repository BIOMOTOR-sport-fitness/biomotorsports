/* BIOMOTOR – the sounds of the bells (v306). Used in two places, so that a bell sounds the same everywhere:
     – js/bells.js plays them while BIOMOTOR is open (and for "Listen")
     – tools/bell-sounds.js writes them as sound files into the Android app, where they also ring when the app is closed
   One strike = [second it starts, note in Hz, loudness 0-1, seconds it rings]. */
(function (g) {
const TONES = {
  athlete: [[0, 1318.5, 1, 1.5], [.38, 1318.5, .85, 1.5]],                                                                    // high "ding ding"
  coach: [[0, 783.99, 1, 1.4], [.5, 587.33, 1, 2]],                                                                           // low "ding dong"
  backup: [0, 2.2, 4.4].flatMap(t => [[t, 523.25, .9, 1], [t + .25, 659.26, .9, 1], [t + .5, 783.99, .95, 1.1], [t + .75, 1046.5, 1, 1.5]])   // a rising call, three times, about 7 seconds
};
const PARTS = [[1, 1, 1], [2, .42, .6], [3, .2, .37], [.5, .28, 1.13]];                                                       // what makes it a bell: [times the note, loudness, how long]
g.BM_TONES = { tones: TONES, parts: PARTS };
if (typeof module !== 'undefined' && module.exports) module.exports = g.BM_TONES;
})(typeof window !== 'undefined' ? window : globalThis);
