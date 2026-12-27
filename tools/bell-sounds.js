// Writes the three bell sounds (js/bell-tones.js) as WAV files for the Android app: bell_athlete.wav, bell_coach.wav, bell_backup.wav
// Usage (from the repo root): node tools/bell-sounds.js apps/mobile/android/app/src/main/res/raw
const fs = require('fs'), path = require('path');
const { tones, parts } = require('../js/bell-tones.js');
const out = path.resolve(process.argv[2] || 'bell-sounds'), RATE = 22050; fs.mkdirSync(out, { recursive: true });
for (const [name, strikes] of Object.entries(tones)) {
  const n = Math.ceil((Math.max(...strikes.map(s => s[0] + s[3] * 1.13)) + .05) * RATE), a = new Float64Array(n);
  for (const [t, hz, vol, len] of strikes) for (const [k, v, l] of parts) {
    const i0 = Math.round(t * RATE), m = Math.round(len * l * RATE), rise = Math.round(.008 * RATE);
    for (let i = 0; i < m && i0 + i < n; i++) { const env = i < rise ? Math.pow(1e4, i / rise - 1) : Math.pow(1e-4, (i - rise) / (m - rise)); a[i0 + i] += vol * v * env * Math.sin(2 * Math.PI * hz * k * i / RATE); }
  }
  let peak = 0; for (const x of a) peak = Math.max(peak, Math.abs(x));
  const b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(a[i] / peak * .9 * 32767), 44 + i * 2);
  fs.writeFileSync(path.join(out, `bell_${name}.wav`), b); console.log(`bell_${name}.wav  ${(n / RATE).toFixed(1)} s  ${Math.round(b.length / 1024)} KB`);
}
