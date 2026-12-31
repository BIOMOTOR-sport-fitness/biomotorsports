// BIOMOTOR – the bells that ring when BIOMOTOR is closed (athlete attendance, coach attendance, Sunday backup reminder).  (v306)
//
// The database wakes this function (supabase/stage3/85_closed_app_bells.sql). It asks the database who has to be told, sends the
// messages, and reports back which addresses no longer exist. It decides nothing itself and has no database key: every question to the
// database carries the random key that the database sent along, and without it the database answers nothing.
//
// TWO WAYS TO A CLOSED APP
//   web : Web Push (RFC 8030 / 8291 / 8292) for browsers and for BIOMOTOR on the iPhone Home Screen. The key pair (VAPID) is made here
//         the first time and kept in the database. No account and no cost.
//   fcm : Firebase Cloud Messaging for the BIOMOTOR Android app, where every bell has its own sound. There is no Google key anywhere
//         (Google's security policy for this project forbids them). The function signs a short note with its own key pair, Google checks
//         it with the public half and answers with a pass for one hour that can only send notifications (Workload Identity Federation).
//         tools/bell-link.sh tells Google once whom to trust. Until that was run, only "web" rings.
//
// Deploy (JWT check off, because the database calls it with its own key):
//   supabase functions deploy bell --no-verify-jwt --project-ref <project ref>

const APP = 'https://app.biomotorsports.com';
type Job = { d: string; k: string; via: 'web' | 'fcm'; a: string; p: string; s: string; ids: number[]; ttl: number; dt?: boolean; title: string; body: string; go: string };
type Vapid = { pub: string; priv: string };

type Bytes = Uint8Array<ArrayBuffer>;
const enc = { encode: (t: string) => new TextEncoder().encode(t) as Bytes };
const b64 = (b: Uint8Array | ArrayBuffer) => { let s = ''; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const un64 = (t: string): Bytes => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const cat = (...a: Bytes[]): Bytes => { const r = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { r.set(x, i); i += x.length; } return r; };
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// ---------- the database ----------
function pubKey(): string {
  try { const o = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || ''), v = o.default || Object.values(o)[0]; if (typeof v === 'string' && v) return v; } catch { /* older projects */ }
  return Deno.env.get('SUPABASE_ANON_KEY') || '';
}
async function db(fn: string, args: unknown) {
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: pubKey(), 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`${fn}: ${r.status}`);
  return await r.json();
}

// ---------- Web Push ----------
async function newVapid(): Promise<Vapid> {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  return { pub: b64(await crypto.subtle.exportKey('raw', k.publicKey)), priv: (await crypto.subtle.exportKey('jwk', k.privateKey)).d! };
}
const signed: Record<string, { t: string; till: number }> = {};
async function sign(v: Vapid, head: Record<string, string>, claims: Record<string, string | number>) {
  const p = un64(v.pub), key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: v.priv, x: b64(p.slice(1, 33)), y: b64(p.slice(33, 65)) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const t = b64(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256', ...head }))) + '.' + b64(enc.encode(JSON.stringify(claims)));
  return t + '.' + b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(t)));
}
async function vapidAuth(v: Vapid, origin: string) {
  const had = signed[origin + v.pub]; if (had && had.till > Date.now()) return had.t;
  const t = `vapid t=${await sign(v, {}, { aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: APP })}, k=${v.pub}`;
  signed[origin + v.pub] = { t, till: Date.now() + 6 * 3600e3 }; return t;
}
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, n: number) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, n * 8));
}
// aes128gcm: only the browser that made the address can read the text, the push service in between cannot
async function lock(text: string, p256dh: string, auth: string) {
  const ua = un64(p256dh), salt = crypto.getRandomValues(new Uint8Array(16));
  const me = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair, mine = new Uint8Array(await crypto.subtle.exportKey('raw', me.publicKey));
  const them = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const both = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: them }, me.privateKey, 256));
  const ikm = await hkdf(un64(auth), both, cat(enc.encode('WebPush: info\0'), ua, mine), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, 65]), mine, body);
}
const WEB = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))$/;
async function sendWeb(j: Job, v: Vapid): Promise<Response | null> {
  const u = new URL(j.a); if (u.protocol !== 'https:' || !WEB.test(u.hostname)) return null;
  const body = await lock(JSON.stringify({ k: j.k, t: j.title, b: j.body, go: j.go }), j.p, j.s);
  return await fetch(j.a, { method: 'POST', redirect: 'manual', headers: { Authorization: await vapidAuth(v, u.origin), TTL: String(j.ttl), Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' }, body });
}

// ---------- Firebase (the Android app) ----------
// None of this is secret. The same four values stand in tools/bell-link.sh. The note for Google and the one for a push service (above)
// cannot be mixed up: each names its own reader (aud), and Google also wants the sender (iss, sub) and the time (iat).
const PROJECT = 'project-f8a7f2cb-64d8-4988-a9d', SENDER = `biomotor-bell@${PROJECT}.iam.gserviceaccount.com`;
const TRUST = '//iam.googleapis.com/projects/395110577435/locations/global/workloadIdentityPools/biomotor-bell/providers/supabase';
const ISSUER = 'https://cxlarohjhfzbzwwjrnvy.supabase.co/functions/v1/bell';
let linked = true;                                                                                                     // the app offers the Android bells only while Google lets this function in
let pass: { t: string | null; till: number; now: Promise<string | null> | null } = { t: null, till: 0, now: null };
async function ask(url: string, type: string, body: string, auth = '') {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': type, ...(auth ? { Authorization: 'Bearer ' + auth } : {}) }, body, signal: AbortSignal.timeout(10000) });
  if (r.ok) return await r.json();
  const no = (r.status >= 400 && r.status < 500) && r.status !== 429 && r.status !== 408;
  console.warn('bell google', new URL(url).hostname, r.status, (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300));     // Google's reason, no secret in it
  if (no) return null; throw new Error('google: ' + r.status);
}
async function newPass(v: Vapid): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000), note = await sign(v, { kid: 'bell-1' }, { iss: ISSUER, sub: 'bell', aud: 'https:' + TRUST, iat: now - 30, exp: now + 600 });
  const a = await ask('https://sts.googleapis.com/v1/token', 'application/x-www-form-urlencoded', new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', audience: TRUST, scope: 'https://www.googleapis.com/auth/cloud-platform',
    requested_token_type: 'urn:ietf:params:oauth:token-type:access_token', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', subject_token: note }).toString());
  const o = a && await ask(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SENDER}:generateAccessToken`, 'application/json', JSON.stringify({ scope: ['https://www.googleapis.com/auth/firebase.messaging'], lifetime: '3600s' }), a.access_token);
  const t: string | null = o?.accessToken || null, till = t ? Date.parse(o.expireTime) || Date.now() + 1800e3 : 0;
  if (t) console.info('bell google ok');
  linked = !!t; pass = { t, till: t ? till - 300e3 : Date.now() + 60e3, now: null }; return t;                         // refused: ask again after a minute
}
// the pass, or null when Google says no. Trouble on the way (Google busy, no network) throws and is tried again later.
function google(v: Vapid): Promise<string | null> {
  if (pass.till > Date.now()) return Promise.resolve(pass.t);
  return pass.now ||= newPass(v).catch((e) => { pass.now = null; throw e; });
}
// the channel carries the sound; the app makes the three channels when the bell is switched on (js/bells.js)
async function sendFcm(j: Job, v: Vapid): Promise<Response | null> {
  const t = await google(v); if (!t) return null;
  // the approval bell rings every minute. Google delivers ready-made notifications only about 20 times in a row and then every 3 minutes, so the
  // newer Android app (BIOMOTOR-Bell/2) gets the text as data and shows the notification itself (apps/mobile/native-android/BellService.java)
  if (j.dt) return await fetch(`https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`, { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token: j.a, data: { bm: '1', k: j.k, go: j.go, t: j.title, b: j.body }, android: { priority: 'HIGH', ttl: j.ttl + 's' } } }) });
  return await fetch(`https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`, { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: {
    token: j.a, notification: { title: j.title, body: j.body }, data: { k: j.k, go: j.go },
    android: { priority: 'HIGH', ttl: j.ttl + 's', collapse_key: 'bm-' + j.k, notification: { channel_id: 'bm_bell_' + j.k, sound: 'bell_' + j.k, tag: 'bm-' + j.k, visibility: 'PUBLIC', notification_priority: 'PRIORITY_HIGH', color: '#c8102e' } } } }) });
}

// ---------- one message: 'ok', 'gone' (this address no longer exists) or 'bad' (not now) ----------
async function send(j: Job, v: Vapid): Promise<'ok' | 'gone' | 'bad'> {
  for (let i = 0; i < 2; i++) {
    try {
      const r = j.via === 'web' ? await sendWeb(j, v) : await sendFcm(j, v);
      if (!r) return 'bad';
      const t = r.ok ? '' : await r.text().catch(() => ''); if (r.ok) { await r.body?.cancel().catch(() => {}); return 'ok'; }
      if (j.via === 'web' ? r.status === 404 || r.status === 410 : /UNREGISTERED|SENDER_ID_MISMATCH/.test(t)) return 'gone';
      console.warn('bell', j.via, new URL(j.via === 'web' ? j.a : 'https://fcm.googleapis.com').hostname, r.status);      // never the address itself
      if (j.via === 'fcm' && r.status === 401) { pass.till = 0; continue; }                                                 // the pass no longer counts: get a new one
      if (r.status !== 429 && r.status < 500) return 'bad';
      await wait(Math.min(10, +(r.headers.get('Retry-After') || 2) || 2) * 1000);
    } catch (e) { console.warn('bell', j.via, String((e as Error)?.message || e).slice(0, 120)); await wait(1000); }
  }
  return 'bad';
}

async function work(key: string) {
  const end = Date.now() + 60000;
  for (let n = 0; n < 12 && Date.now() < end; n++) {
    // the database is also told if the Android app can be reached. If it cannot write that down, the bells still ring.
    let told = linked, stuck = false, q = await db('bell_take', { p_key: key, p_fcm: told }).catch((e) => { console.warn('bell', String(e?.message || e).slice(0, 80)); stuck = true; told = !told; return db('bell_take', { p_key: key, p_fcm: told }); });
    if (!q) return;                                                                                                        // wrong key
    if (!q.vapid) { const v = await newVapid(); if (!await db('bell_vapid', { p_key: key, p_pub: v.pub, p_priv: v.priv })) return; q = await db('bell_take', { p_key: key, p_fcm: told }); }
    const g = google(q.vapid).catch(() => null);                                                                           // the browsers do not wait for Google
    const J: Job[] = q.jobs || [], ok: string[] = [], gone: string[] = [], bad: string[] = [];
    for (let i = 0; i < J.length; i += 20) await Promise.all(J.slice(i, i + 20).map(async (j) => { ({ ok, gone, bad })[await send(j, q.vapid)].push(j.d); }));
    // finished: everything that reached at least one device or can never be delivered. The rest is tried again by the database's clock.
    if (J.length) { const again = new Set(J.filter((j) => bad.includes(j.d)).flatMap((j) => j.ids)); for (const j of J) if (ok.includes(j.d)) j.ids.forEach((x) => again.delete(x));
      await db('bell_done', { p_key: key, p_done: [...new Set(J.flatMap((j) => j.ids))].filter((x) => !again.has(x)), p_ok: ok, p_gone: gone, p_bad: bad }); }
    await g; if (q.next == null) { if (!J.length && (stuck || told === linked)) return; continue; }               // look once more: somebody may have checked in meanwhile
    await wait(Math.max(1, Math.min(20, +q.next)) * 1000 + 200);
  }
}

Deno.serve(async (req: Request) => {
  let key = ''; if (req.method === 'POST') try { key = String((await req.json()).key || ''); } catch { /* no body */ }
  if (!/^[0-9a-f]{64}$/.test(key)) return new Response('', { status: 404 });
  const p = work(key).catch((e) => console.error('bell', String(e?.message || e).slice(0, 200)));
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime; if (rt?.waitUntil) rt.waitUntil(p); else await p;                             // answer at once, work on in the background
  return new Response('ok', { status: 202 });
});
