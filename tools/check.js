#!/usr/bin/env node
/* BIOMOTOR release check – runs in a second, no install needed:   node tools/check.js
   GitHub runs it before every deploy; if anything here fails, the website is NOT published.
   1. every JavaScript file and every inline <script> must parse
   2. app version (js/app.js BM_APP_VER) must equal the offline version (sw.js VERSION) –
      when they differ, every open of the platform reloads itself once ("Updating BIOMOTOR…")
   3. every file the offline cache lists (sw.js SHELL) must exist
   4. no secret Supabase key in the public config
   5. no user text placed raw inside an onclick JavaScript string (code-injection risk)
   6. no function declared twice in js/app.js (the second one silently replaces the first) */
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..'), rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const fail = [], ok = m => console.log('  ✓ ' + m), bad = m => { fail.push(m); console.log('  ✗ ' + m); };
const SKIP = /(^|\/)(node_modules|\.git|apps\/[^/]+\/(www|android|dist|node_modules)|assets\/mediapipe)(\/|$)/;
function walk(d, out = []) { for (const n of fs.readdirSync(path.join(ROOT, d))) { const r = d ? d + '/' + n : n; if (SKIP.test(r)) continue; const st = fs.statSync(path.join(ROOT, r)); if (st.isDirectory()) walk(r, out); else out.push(r); } return out; }
const files = walk('');

console.log('1. JavaScript syntax');
let nJs = 0;
for (const f of files.filter(f => /\.(js|mjs)$/.test(f))) {
  nJs++; try { execFileSync(process.execPath, ['--check', path.join(ROOT, f)], { stdio: 'pipe' }); } catch (e) { bad(`${f}: ${String(e.stderr || e).split('\n').slice(0, 4).join(' ')}`); }
}
for (const f of files.filter(f => /\.html$/.test(f))) {
  const s = rd(f), re = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi; let m, i = 0;
  while ((m = re.exec(s))) { i++; if (/type=["']?(module|application\/(ld\+)?json|text\/(template|x-))/i.test(m[1])) continue; nJs++;
    try { new vm.Script(m[2], { filename: `${f} <script #${i}>` }); } catch (e) { bad(`${f} inline script #${i}: ${e.message}`); } }
}
if (!fail.length) ok(`${nJs} scripts parse`);

console.log('2. Version match');
const av = (rd('js/app.js').match(/const BM_APP_VER='([^']+)'/) || [])[1], sv = (rd('sw.js').match(/const VERSION = '([^']+)'/) || [])[1];
if (!av || !sv) bad('version string not found in js/app.js or sw.js');
else if (av !== sv) bad(`js/app.js BM_APP_VER '${av}' ≠ sw.js VERSION '${sv}' – set both to the same new value for every release`);
else ok(`version ${av}`);

console.log('3. Offline cache file list');
const shell = (rd('sw.js').match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || '';
const miss = [...shell.matchAll(/'\.\/([^']*)'/g)].map(m => m[1]).filter(u => u && !u.endsWith('/') && !fs.existsSync(path.join(ROOT, u)));
miss.length ? bad('sw.js SHELL lists missing files: ' + miss.join(', ')) : ok('all cached files exist');

console.log('4. Secrets');
const cfg = fs.existsSync(path.join(ROOT, 'sk/config.sk')) ? rd('sk/config.sk') : '';
/(^|\n)\s*key\s*=\s*(sb_secret_|eyJ[\w-]+\.eyJ[\w-]*cm9sZSI6InNlcnZpY2Vfcm9sZ)/.test(cfg) || /service_role/i.test(cfg.replace(/^#.*$/gm, ''))
  ? bad('sk/config.sk contains a SECRET / service_role key – only the publishable (anon) key may be here') : ok('no secret key in sk/config.sk');

console.log('5. Unsafe inline handlers');
const FIELD = /(name|title|email|phone|notes?|label|desc|sport|position|team|text|msg)\b/;
// v305: in quotes ('${esc(x)}') only an id is safe: the browser turns &#39; back into ' before the code runs
const IDS = /^(?:[\w.]+\.)?(?:id|uid|aid|cid|user_id|u|r)$|^SEL$/;
let nU = 0;
for (const f of ['js/app.js', 'js/ppd.js', 'js/rpe.js', 'js/cloud-tables.js', 'js/coaching.js', 'js/coaching-sci.js', 'js/coaching-venue.js', 'js/sprint-lab.js', 'js/gpu-guard.js', 'js/tv-cast.js', 'js/tv-mode.js', 'js/tv-remote.js', 'js/expx-autism.js', 'js/pencil-screen.js', 'js/guide-tests.js', 'js/expx-autism-lib.js', 'js/autism-tools.js', 'js/page-access.js', 'js/coach-locks.js', 'js/live-bg.js', 'js/live-training.js', 'js/attendance.js', 'js/attendance-photo.js', 'js/bells.js', 'js/attendance-approve.js', 'js/expx-rtt.js', 'js/expx-rtt-vis.js', 'js/expx-rtt-inj.js', 'js/greeting.js', 'js/rehab.js', 'js/rehab-data.js', 'js/rehab-viz.js', 'js/skill-tests-data.js', 'js/skill-tests-viz.js', 'js/skill-tests.js', 'js/test-protocols.js', 'js/test-protocols-viz.js', 'js/test-protocols-data.js'].filter(f => fs.existsSync(path.join(ROOT, f)))) {
  const s = rd(f), re = /\bon(?:click|change|input|submit)="([^"]{0,400})"/g; let m;
  while ((m = re.exec(s))) for (const v of m[1].matchAll(/\$\{\s*(?:esc|E)\(((?:[^()]|\([^()]*\))*)\)\s*\}/g))
    if ((FIELD.test(v[1]) || /'$/.test(m[1].slice(0, v.index)) && !IDS.test(v[1].trim())) && !/\.id\b|Id\b|\buid\b|slugify|encodeURI|stringify/.test(v[1])) { nU++; bad(`${f}:${s.slice(0, m.index).split('\n').length} user text inside onclick string: ${v[0]} – use \${jsq(...)} instead`); }
}
if (!nU) ok('no user text inside onclick strings');

console.log('6. One function, one name (js/app.js)');
{ // v282: two "function x(" with the same name in app.js – the second silently replaces the first everywhere
  // (this broke the Weekly Summary page: the workout-sheet wsHtml/wsPrint replaced it)
  const seen = {}, dup = [];
  rd('js/app.js').split('\n').forEach((l, i) => { const m = l.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/); if (!m) return; if (seen[m[1]]) dup.push(`${m[1]} (lines ${seen[m[1]]} and ${i + 1})`); else seen[m[1]] = i + 1; });
  dup.length ? bad('js/app.js declares the same function twice: ' + dup.join(', ') + ' – rename one, or replace it with x = function… on purpose') : ok('no function declared twice');
}

// v305: every connection to the cloud passes its answers through the record cleaner (bmFetch → bmSafeIds)
{
  const s = rd('js/app.js'), all = (s.match(/supabase\.createClient\(/g) || []).length, clean = (s.match(/global:\{fetch:bmFetch\}/g) || []).length;
  (all && all === clean && /function bmSafeIds\(/.test(s)) ? ok('cloud answers pass the record cleaner') : bad(`js/app.js: ${all - clean} cloud connection(s) without {fetch:bmFetch} – records would reach the pages uncleaned`);
}

console.log(fail.length ? `\nFAILED – ${fail.length} problem(s). Fix them before publishing.` : '\nAll checks passed.');
process.exit(fail.length ? 1 : 0);
