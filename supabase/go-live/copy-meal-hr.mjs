#!/usr/bin/env node
// BIOMOTOR go-live: copy meal_logs and hr_logs rows into the new PRODUCTION project (step 4 of GO-LIVE.md),
// from two CSV files you export from the live project (Table Editor > meal_logs / hr_logs > Export as CSV; read only).
//
//   node copy-meal-hr.mjs --dry-run    reads the two CSV files and prints what is in them. No internet.
//   node copy-meal-hr.mjs              copies them (asks you to type the production project ref first)
//
// Same copy as the Stage 3 tool, pointed at the production project. Uses the same .env as copy-backup.mjs
// (SUPABASE_URL, PROD_PROJECT_REF, LIVE_PROJECT_REF, SUPABASE_SERVICE_ROLE_KEY) plus MEAL_FILE and HR_FILE.
// Safety: the same checks as copy-backup.mjs, and it needs 2_rules.sql (it makes the two tables) to be run first.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const TEST_REF = 'lzcwwynjszrkbhlppoeh';   // the test project: never the target of these go-live tools
const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const argOf = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const stop = (msg) => { console.error('\n✖ ' + msg + '\n'); process.exit(1); };

// ---------- .env ----------
function readEnv(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}
const KEYS = ['SUPABASE_URL', 'PROD_PROJECT_REF', 'LIVE_PROJECT_REF', 'SUPABASE_SERVICE_ROLE_KEY', 'MEAL_FILE', 'HR_FILE'];
const env = { ...readEnv(join(here, '.env')), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => KEYS.includes(k))) };

// ---------- reading the files ----------
// CSV as the Supabase Table Editor exports it: a header line, quoted cells with "" inside, line breaks inside quotes.
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false, i = 0;
  text = text.replace(/^﻿/, '');
  while (i < text.length) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i += 2; continue; } q = false; i++; continue; }
      cell += c; i++; continue;
    }
    if (c === '"') { q = true; i++; continue; }
    if (c === ',') { row.push(cell); cell = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
    cell += c; i++;
  }
  if (q) throw new Error('a quote is not closed (the file looks cut off)');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() || []).map(h => h.trim());
  return rows.filter(r => r.some(x => x !== '')).map(r => Object.fromEntries(head.map((h, k) => [h, r[k] === undefined ? '' : r[k]])));
}
function readRows(file, table) {
  const f = resolve(here, file);
  if (!existsSync(f)) stop(`${table}: file not found: ${f}`);
  const raw = readFileSync(f, 'utf8');
  let rows;
  try { rows = /^\s*[\[{]/.test(raw) ? JSON.parse(raw) : parseCsv(raw); } catch (e) { stop(`${table}: the file could not be read: ${e.message}`); }
  if (!Array.isArray(rows)) stop(`${table}: the file is not a list of rows`);
  const need = table === 'meal_logs' ? ['id', 'athlete_id', 'log_date', 'meal', 'data'] : ['id', 'athlete_id', 'kind', 'log_date', 'data'];
  if (rows.length) { const miss = need.filter(k => !(k in rows[0])); if (miss.length) stop(`${table}: columns missing in the file: ${miss.join(', ')}. Is this the ${table} export?`); }
  // data is JSON text in a CSV; empty cells become nothing
  const out = rows.map((r, n) => {
    const x = {};
    for (const k of ['id', 'athlete_id', 'log_date', 'meal', 'kind', 'email', 'created_at']) if (r[k] !== undefined && r[k] !== null && r[k] !== '') x[k] = String(r[k]);
    let d = r.data;
    if (typeof d === 'string') { try { d = d === '' ? {} : JSON.parse(d); } catch { stop(`${table}: row ${n + 2} has data that is not JSON`); } }
    x.data = d && typeof d === 'object' ? d : {};
    if (x.log_date) x.log_date = x.log_date.slice(0, 10);
    return x;
  });
  return { file: f, rows: out };
}
function summary(table, b) {
  const by = {}, kinds = {}; let lo = '', hi = '';
  for (const r of b.rows) {
    by[r.athlete_id] = (by[r.athlete_id] || 0) + 1;
    const k = table === 'meal_logs' ? (r.meal || '(none)') : r.kind; kinds[k] = (kinds[k] || 0) + 1;
    if (r.log_date) { if (!lo || r.log_date < lo) lo = r.log_date; if (!hi || r.log_date > hi) hi = r.log_date; }
  }
  console.log(`\n${table}: ${basename(b.file)}  ${b.rows.length} row(s)${lo ? `, ${lo} to ${hi}` : ''}`);
  console.log('  ' + (table === 'meal_logs' ? 'meal' : 'kind') + ': ' + Object.entries(kinds).map(([k, n]) => `${k} ${n}`).join(', '));
  console.log('  athletes: ' + Object.keys(by).length + ' (' + Object.entries(by).slice(0, 8).map(([k, n]) => `${k} ${n}`).join(', ') + (Object.keys(by).length > 8 ? ', …' : '') + ')');
}

// ---------- safety checks (same as stage2-import.mjs) ----------
function checkTarget() {
  const url = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const ref = (env.PROD_PROJECT_REF || '').trim();
  const live = (env.LIVE_PROJECT_REF || '').trim();
  if (!url || !ref) stop('fill SUPABASE_URL and PROD_PROJECT_REF in .env');
  let host;
  try { host = new URL(url).host; } catch { stop('SUPABASE_URL is not a valid address'); }
  if (host !== `${ref}.supabase.co`) stop(`SUPABASE_URL (${host}) is not the production project ${ref}. Nothing was sent.`);
  if (live && live === ref) stop('PROD_PROJECT_REF is the same as LIVE_PROJECT_REF. Nothing was sent.');
  if (!live) stop('fill LIVE_PROJECT_REF in .env (the old live project), so this can never write into it');
  if (ref === TEST_REF) stop('PROD_PROJECT_REF is the TEST project. These go-live tools are only for the new production project.');
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!key) stop('fill SUPABASE_SERVICE_ROLE_KEY in .env (production project only)');
  if (key.startsWith('eyJ')) {
    let claims = {};
    try { claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')); } catch { stop('the key in .env could not be read'); }
    if (claims.role !== 'service_role') stop(`the key in .env is a "${claims.role}" key. The copy needs the service_role key.`);
    if (claims.ref && claims.ref !== ref) stop(`the key in .env belongs to project ${claims.ref}, not the production project ${ref}. Nothing was sent.`);
    if (live && claims.ref === live) stop('the key in .env belongs to the LIVE project. Nothing was sent.');
  } else if (key.startsWith('sb_publishable_')) stop('that is the publishable key. The copy needs the secret / service_role key.');
  return { url, ref, key };
}
async function api(t, path, opts = {}) {
  const headers = { apikey: t.key, 'Content-Type': 'application/json', Accept: 'application/json', ...(opts.headers || {}) };
  if (t.key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + t.key;
  const r = await fetch(t.url + path, { ...opts, headers });
  const text = await r.text();
  let body; try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: r.status, body };
}
async function probe(t) {
  const old = await api(t, '/rest/v1/org_data?select=id&limit=1');
  if (old.status === 200) stop('this project still has the old org_data table, so it looks like the LIVE project. Stopped, nothing was sent.');
  if (old.status === 401 || old.status === 403) stop('the key was refused by the project (check SUPABASE_SERVICE_ROLE_KEY)');
  for (const tb of ['meal_logs', 'hr_logs']) {
    const r = await api(t, `/rest/v1/${tb}?select=id&limit=1`);
    if (r.status !== 200) stop(`${tb} table not found in the production project. Run 2_rules.sql in its SQL Editor first.`);
  }
}

// ---------- main ----------
const files = { meal_logs: argOf('--meal') || env.MEAL_FILE, hr_logs: argOf('--hr') || env.HR_FILE };
const data = {};
for (const [tb, f] of Object.entries(files)) if (f) { data[tb] = readRows(f, tb); summary(tb, data[tb]); }
if (!Object.keys(data).length) stop('no files given. Put MEAL_FILE=... and/or HR_FILE=... in .env (the CSV files exported from live).');
for (const tb of ['meal_logs', 'hr_logs']) if (!data[tb]) console.log(`\n${tb}: no file given, skipped.`);
if (DRY) { console.log('\nDry run only: nothing was sent anywhere.'); process.exit(0); }

const t = checkTarget();
await probe(t);
const rl = createInterface({ input: process.stdin, output: process.stdout });
const typed = (await rl.question(`\nThis will write into the PRODUCTION project "${t.ref}". Type the project ref to continue: `)).trim();
rl.close();
if (typed !== t.ref) stop('the ref did not match. Nothing was sent.');

const report = [];
for (const [tb, b] of Object.entries(data)) {
  const tot = { table: tb, in_file: 0, copied: 0, already_there: 0, skipped: 0, skipped_rows: [] };
  // small parts, so a big file (meal photos) never hits the upload limit
  let part = [], size = 0;
  const send = async () => {
    if (!part.length) return;
    const r = await api(t, '/rest/v1/rpc/bm_import_logs', { method: 'POST', body: JSON.stringify({ p_table: tb, p_rows: part, p_org: null }) });
    if (r.status !== 200) stop(`${tb}: copy failed after ${tot.in_file} row(s): ` + (r.body && r.body.message ? r.body.message : JSON.stringify(r.body).slice(0, 400)));
    for (const k of ['in_file', 'copied', 'already_there', 'skipped']) tot[k] += r.body[k] || 0;
    tot.skipped_rows.push(...(r.body.skipped_rows || [])); tot.org_id = r.body.org_id;
    process.stdout.write(`\r${tb}: ${tot.in_file} / ${b.rows.length}`);
    part = []; size = 0;
  };
  for (const r of b.rows) {
    const s = JSON.stringify(r).length;
    if (part.length && (size + s > 1_500_000 || part.length >= 300)) await send();
    part.push(r); size += s;
  }
  await send();
  process.stdout.write('\n');
  report.push(tot);
}
console.log('\n' + 'table'.padEnd(12) + 'in file'.padStart(9) + 'copied'.padStart(8) + 'already'.padStart(9) + 'skipped'.padStart(9));
let bad = 0;
for (const r of report) {
  const off = r.copied + r.already_there + r.skipped !== r.in_file; if (off) bad++;
  console.log((off ? '! ' : '  ') + r.table.padEnd(10) + String(r.in_file).padStart(9) + String(r.copied).padStart(8) + String(r.already_there).padStart(9) + String(r.skipped).padStart(9));
  for (const s of r.skipped_rows.slice(0, 10)) console.log(`      skipped ${s.id || '(no id)'} athlete ${s.athlete_id || '?'}: ${s.reason}`);
  if (r.skipped_rows.length > 10) console.log(`      … ${r.skipped_rows.length - 10} more in the report file`);
}
console.log(bad ? `\n! ${bad} line(s) do not add up. Look at them before going further.` : '\n✓ Every line adds up (copied + already there + skipped = in file).');
const out = join(here, `meal-hr-report-${new Date().toISOString().slice(0, 10)}.json`);
writeFileSync(out, JSON.stringify({ project: t.ref, at: new Date().toISOString(), report }, null, 2));
console.log(`Report saved: ${basename(out)}`);
