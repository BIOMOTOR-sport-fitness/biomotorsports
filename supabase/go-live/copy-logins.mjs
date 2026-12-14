#!/usr/bin/env node
// BIOMOTOR go-live: copy the logins (email + password, Google) from the old live project into the NEW PRODUCTION project,
// so athletes, parents and staff sign in with the SAME email and password as before (step C4 of GO-LIVE.md).
//
//   node copy-logins.mjs --dry-run     reads the file and prints what is in it. No internet.
//   node copy-logins.mjs               copies the logins (asks you to type the production project ref first)
//
// The file: run 0_export_logins.sql in the OLD live project's SQL Editor (it only reads), then Export > Download CSV.
// Put its path in .env as LOGINS_FILE. The file holds password hashes (not the passwords): keep it private and delete it
// after the go-live. Same .env and the same safety checks as copy-backup.mjs. Needs 1_tables.sql to be run first.
// Each login keeps its id, email, password hash and Google link. A login that is already in the new project is left as it is.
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
const KEYS = ['SUPABASE_URL', 'PROD_PROJECT_REF', 'LIVE_PROJECT_REF', 'SUPABASE_SERVICE_ROLE_KEY', 'LOGINS_FILE'];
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
function readLogins(file) {
  const f = resolve(here, file);
  if (!existsSync(f)) stop(`LOGINS_FILE not found: ${f}`);
  let rows;
  try { rows = parseCsv(readFileSync(f, 'utf8')); } catch (e) { stop(`the logins file could not be read: ${e.message}`); }
  if (rows.length && !('login' in rows[0])) stop('the file has no "login" column. Export the result of 0_export_logins.sql as CSV.');
  const out = [];
  rows.forEach((r, n) => {
    let x; try { x = JSON.parse(r.login); } catch { stop(`row ${n + 2} is not readable (the export looks cut off)`); }
    if (!x || !x.u || !x.u.id) stop(`row ${n + 2} has no login id`);
    out.push({ ...x, total: Number(r.total || 0) });
  });
  const total = out.length ? out[0].total : 0;
  if (total && total !== out.length) stop(`the file has ${out.length} of ${total} logins. The SQL Editor cut the result: choose "No limit" (or the largest limit) and export again.`);
  return { file: f, rows: out };
}
function summarise(b) {
  const prov = {}; let pw = 0, conf = 0;
  for (const x of b.rows) {
    if (x.u.encrypted_password) pw++;
    if (x.u.email_confirmed_at) conf++;
    for (const i of x.i || []) prov[i.provider] = (prov[i.provider] || 0) + 1;
  }
  console.log(`\nLogins file: ${basename(b.file)}  ${b.rows.length} login(s)`);
  console.log(`  with a password: ${pw}, email confirmed: ${conf}`);
  console.log('  sign-in ways: ' + (Object.entries(prov).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'));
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
  const f = await api(t, '/rest/v1/rpc/bm_load_logins', { method: 'POST', body: JSON.stringify({ p_rows: [] }) });
  if (f.status !== 200) stop('bm_load_logins not found in the production project. Run 1_tables.sql in its SQL Editor first (2_rules.sql removes it, so copy the logins before 2_rules.sql).');
}

// ---------- main ----------
const file = argOf('--file') || env.LOGINS_FILE;
if (!file) stop('fill LOGINS_FILE in .env (the CSV exported from 0_export_logins.sql)');
const b = readLogins(file);
summarise(b);
if (DRY) { console.log('\nDry run only: nothing was sent anywhere.'); process.exit(0); }

const t = checkTarget();
await probe(t);
const rl = createInterface({ input: process.stdin, output: process.stdout });
const typed = (await rl.question(`\nThis will write into the PRODUCTION project "${t.ref}". Type the project ref to continue: `)).trim();
rl.close();
if (typed !== t.ref) stop('the ref did not match. Nothing was sent.');

const tot = { in_file: b.rows.length, added: 0, already_there: 0, email_used: 0, sign_in_ways: 0, email_used_list: [] };
for (let k = 0; k < b.rows.length; k += 200) {
  const part = b.rows.slice(k, k + 200).map(({ u, i }) => ({ u, i }));
  const r = await api(t, '/rest/v1/rpc/bm_load_logins', { method: 'POST', body: JSON.stringify({ p_rows: part }) });
  if (r.status !== 200) stop(`copy failed after ${k} login(s): ` + (r.body && r.body.message ? r.body.message : JSON.stringify(r.body).slice(0, 400)));
  for (const x of ['added', 'already_there', 'email_used', 'sign_in_ways']) tot[x] += r.body[x] || 0;
  tot.email_used_list.push(...(r.body.email_used_list || []));
  process.stdout.write(`\rlogins: ${Math.min(k + 200, b.rows.length)} / ${b.rows.length}`);
}
process.stdout.write('\n');
console.log(`\n  in file        ${tot.in_file}\n  added          ${tot.added}\n  already there  ${tot.already_there}\n  email used by another login (left out)  ${tot.email_used}\n  sign-in ways added (email, Google)  ${tot.sign_in_ways}`);
for (const e of tot.email_used_list.slice(0, 10)) console.log('    left out: ' + e);
const off = tot.added + tot.already_there + tot.email_used !== tot.in_file;
console.log(off ? '\n! The numbers do not add up. Look before going further.' : '\n✓ Every login is accounted for (added + already there + left out = in file).');
const out = join(here, `logins-report-${new Date().toISOString().slice(0, 10)}.json`);
writeFileSync(out, JSON.stringify({ project: t.ref, at: new Date().toISOString(), ...tot }, null, 2));
console.log(`Report saved: ${basename(out)} (no passwords in it)`);
