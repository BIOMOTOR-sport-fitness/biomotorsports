#!/usr/bin/env node
// BIOMOTOR go-live: copy the LAST live backup file into the new PRODUCTION Supabase project (step 4 of GO-LIVE.md).
//
//   node copy-backup.mjs --dry-run     reads the backup and prints what is in it. No internet, no key needed.
//   node copy-backup.mjs               uploads the backup and copies it (asks you to type the production project ref first)
//   node copy-backup.mjs --relink      after more people signed up: adds their coach / parent / team links
//
// Same copy as the Stage 2 tool (05_import.sql), pointed at the production project. Settings come from .env in this
// folder (copy .env.example). Needs Node 18 or newer. No npm install.
// Safety: refuses to run unless the URL is PROD_PROJECT_REF in .env; refuses the LIVE ref (must be filled in), the
// TEST ref, and any project that still has the old org_data table (that would be the live project). The live project
// is never written: the backup file is the only thing taken from live (downloaded by you from the app).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const TEST_REF = 'lzcwwynjszrkbhlppoeh';   // the test project: never the target of these go-live tools
const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run'), RELINK = args.has('--relink');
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
const envFile = join(here, '.env');
const env = { ...readEnv(envFile), ...Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  ['SUPABASE_URL','PROD_PROJECT_REF','LIVE_PROJECT_REF','SUPABASE_SERVICE_ROLE_KEY','BACKUP_FILE','OWNER_EMAIL'].includes(k))) };

// ---------- the backup ----------
function readBackup() {
  const f = resolve(here, env.BACKUP_FILE || '');
  if (!env.BACKUP_FILE || !existsSync(f)) stop('BACKUP_FILE not found. Put the .shubham file path in .env (BACKUP_FILE=...)');
  const raw = readFileSync(f);
  let data;
  try { data = JSON.parse(raw.toString('utf8').replace(/^﻿/, '')); }
  catch (e) { stop('this file is not a readable BIOMOTOR backup: ' + e.message); }
  if (!data || typeof data !== 'object' || !data.org || !Array.isArray(data.athletes)) stop('this is not a BIOMOTOR backup (org / athletes missing)');
  return { file: f, raw, data, sha: createHash('sha256').update(raw).digest('hex') };
}
function summary(b) {
  console.log(`\nBackup: ${basename(b.file)}  (${(b.raw.length / 1048576).toFixed(2)} MB)`);
  console.log(`Academy: ${b.data.org.name || '(no name)'}`);
  const rows = Object.entries(b.data).map(([k, v]) => [k, Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length + ' keys' : typeof v]);
  rows.sort((a, c) => a[0].localeCompare(c[0]));
  for (const [k, n] of rows) console.log('  ' + k.padEnd(16) + String(n).padStart(8));
}

// ---------- safety checks ----------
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
  if (key.startsWith('eyJ')) {                        // older JWT keys say which project and role they are for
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
  const stg = await api(t, '/rest/v1/legacy_import?select=id&limit=1');
  if (stg.status !== 200) stop('legacy_import table not found. Run 1_tables.sql in the production project SQL Editor first.');
}
function printReport(rows) {
  if (!Array.isArray(rows)) { console.log(rows); return; }
  console.log('\n' + 'collection'.padEnd(16) + 'target'.padEnd(46) + 'backup'.padStart(7) + 'copied'.padStart(8) + 'skipped'.padStart(9) + '  note');
  let bad = 0;
  for (const r of rows) {
    // Rows whose target is in brackets, e.g. (Stage 4) or (not copied), are information only and are not counted.
    const off = !String(r.target).startsWith('(') && r.copied + r.skipped !== r.source_count;
    if (off) bad++;
    console.log((off ? '! ' : '  ') + String(r.collection).padEnd(14) + String(r.target).padEnd(46) + String(r.source_count).padStart(7)
      + String(r.copied).padStart(8) + String(r.skipped).padStart(9) + '  ' + (r.note || ''));
  }
  console.log(bad ? `\n! ${bad} line(s) do not add up. Look at them before going further.` : '\n✓ Every line adds up (copied + skipped = backup).');
}

// ---------- main ----------
const b = RELINK ? null : readBackup();
if (b) summary(b);
if (DRY) { console.log('\nDry run only: nothing was sent anywhere.'); process.exit(0); }

const t = checkTarget();
await probe(t);
const rl = createInterface({ input: process.stdin, output: process.stdout });
const typed = (await rl.question(`\nThis will write into the PRODUCTION project "${t.ref}". Type the project ref to continue: `)).trim();
rl.close();
if (typed !== t.ref) stop('the ref did not match. Nothing was sent.');

let importId;
if (RELINK) {
  const q = await api(t, '/rest/v1/legacy_import?select=id,file_name,imported_at&org_id=not.is.null&order=imported_at.desc&limit=1');
  if (q.status !== 200 || !q.body.length) stop('no imported backup found in the production project');
  importId = q.body[0].id;
  console.log(`Re-linking people for ${q.body[0].file_name} …`);
  const r = await api(t, '/rest/v1/rpc/bm_link_legacy_people', { method: 'POST', body: JSON.stringify({ p_import: importId }) });
  if (r.status !== 200) stop('re-link failed: ' + JSON.stringify(r.body));
  printReport(r.body);
  process.exit(0);
}

if (!env.OWNER_EMAIL) stop('fill OWNER_EMAIL in .env (your login in the PRODUCTION project)');
const found = await api(t, `/rest/v1/legacy_import?select=id&file_sha256=eq.${b.sha}`);
if (found.status === 200 && found.body.length) {
  importId = found.body[0].id;
  console.log('This backup was uploaded before: the same academy will be updated, nothing doubled.');
} else {
  console.log('Uploading the backup …');
  const up = await api(t, '/rest/v1/legacy_import', { method: 'POST', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ file_name: basename(b.file), file_sha256: b.sha, payload: b.data }) });
  if (up.status !== 201 || !Array.isArray(up.body)) stop(`upload failed (${up.status}): ` + JSON.stringify(up.body).slice(0, 400)
    + (up.status === 413 ? '\nThe file is too big for one upload (photos inside). Tell Claude, the next step splits it.' : ''));
  importId = up.body[0].id;
}
console.log('Copying into the new tables …');
const run = await api(t, '/rest/v1/rpc/bm_import_legacy', { method: 'POST',
  body: JSON.stringify({ p_import: importId, p_owner_email: env.OWNER_EMAIL }) });
if (run.status !== 200) stop('copy failed: ' + (run.body && run.body.message ? run.body.message : JSON.stringify(run.body)));
printReport(run.body);
const out = join(here, `golive-backup-report-${new Date().toISOString().slice(0, 10)}.json`);
writeFileSync(out, JSON.stringify({ import_id: importId, project: t.ref, at: new Date().toISOString(), report: run.body }, null, 2));
console.log(`Report saved: ${basename(out)}`);
