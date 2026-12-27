// BIOMOTOR – the bells that ring when BIOMOTOR is closed (athlete attendance, coach attendance, Sunday backup reminder).  (v306)
//
// The database wakes this function (supabase/stage3/85_closed_app_bells.sql). It asks the database who has to be told, sends the
// messages, and reports back which addresses no longer exist. It decides nothing itself and has no database key: every question to the
// database carries the random key that the database sent along, and without it the database answers nothing.
//
// TWO WAYS TO A CLOSED APP
//   web : Web Push (RFC 8030 / 8291 / 8292) for browsers and for BIOMOTOR on the iPhone Home Screen. The key pair (VAPID) is made here
//         the first time and kept in the database. No account and no cost.
//   fcm : Firebase Cloud Messaging for the BIOMOTOR Android app, where every bell has its own sound. It needs one secret:
//         Supabase dashboard > Edge Functions > Secrets:  FCM_SERVICE_ACCOUNT = the text that tools/bell-key.sh prints (a key that can
//         only send messages). Never in the repository, never in a chat. Without it only "web" rings.
//
// Deploy (JWT check off, because the database calls it with its own key):
//   supabase functions deploy bell --no-verify-jwt --project-ref <project ref>

const APP = 'https://app.biomotorsports.com';
type Job = { d: string; k: string; via: 'web' | 'fcm'; a: string; p: string; s: string; ids: number[]; ttl: number; title: string; body: string; go: string };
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
async function vapidAuth(v: Vapid, origin: string) {
  const had = signed[origin + v.pub]; if (had && had.till > Date.now()) return had.t;
  const p = un64(v.pub), key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: v.priv, x: b64(p.slice(1, 33)), y: b64(p.slice(33, 65)) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' + b64(enc.encode(JSON.stringify({ aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: APP })));
  const t = `vapid t=${head}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head)))}, k=${v.pub}`;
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
type Sa = { project_id: string; client_email: string; private_key: string };
function sa(): Sa | null {
  let t = (Deno.env.get('FCM_SERVICE_ACCOUNT') || '').trim(); if (!t) return null;
  try { if (t[0] !== '{') t = atob(t.replace(/\s+/g, '')); const o = JSON.parse(t); return o.project_id && o.client_email && o.private_key ? o : null; } catch { return null; }
}
let token = { t: '', till: 0 };
async function google(s: Sa) {
  if (token.till > Date.now()) return token.t;
  const now = Math.floor(Date.now() / 1000), der = un64(s.private_key.replace(/-----[^-]+-----|\s+/g, ''));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const head = b64(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))) + '.' + b64(enc.encode(JSON.stringify({ iss: s.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })));
  const jwt = head + '.' + b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(head)));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
  if (!r.ok) throw new Error('google sign-in: ' + r.status);
  const o = await r.json(); token = { t: o.access_token, till: Date.now() + (Math.max(300, o.expires_in || 3600) - 300) * 1000 }; return token.t;
}
// the channel carries the sound; the app makes the three channels when the bell is switched on (js/bells.js)
async function sendFcm(j: Job, s: Sa): Promise<Response> {
  return await fetch(`https://fcm.googleapis.com/v1/projects/${s.project_id}/messages:send`, { method: 'POST', headers: { Authorization: 'Bearer ' + await google(s), 'Content-Type': 'application/json' }, body: JSON.stringify({ message: {
    token: j.a, notification: { title: j.title, body: j.body }, data: { k: j.k, go: j.go },
    android: { priority: 'HIGH', ttl: j.ttl + 's', collapse_key: 'bm-' + j.k, notification: { channel_id: 'bm_bell_' + j.k, sound: 'bell_' + j.k, tag: 'bm-' + j.k, visibility: 'PUBLIC', notification_priority: 'PRIORITY_HIGH', color: '#c8102e' } } } }) });
}

// ---------- one message: 'ok', 'gone' (this address no longer exists) or 'bad' (not now) ----------
async function send(j: Job, v: Vapid, s: Sa | null): Promise<'ok' | 'gone' | 'bad'> {
  for (let i = 0; i < 2; i++) {
    try {
      const r = j.via === 'web' ? await sendWeb(j, v) : s ? await sendFcm(j, s) : null;
      if (!r) return 'bad';
      const t = r.ok ? '' : await r.text().catch(() => ''); if (r.ok) { await r.body?.cancel().catch(() => {}); return 'ok'; }
      if (j.via === 'web' ? r.status === 404 || r.status === 410 : /UNREGISTERED|SENDER_ID_MISMATCH/.test(t)) return 'gone';
      console.warn('bell', j.via, new URL(j.via === 'web' ? j.a : 'https://fcm.googleapis.com').hostname, r.status);      // never the address itself
      if (r.status !== 429 && r.status < 500) return 'bad';
      await wait(Math.min(10, +(r.headers.get('Retry-After') || 2) || 2) * 1000);
    } catch (e) { console.warn('bell', j.via, String((e as Error)?.message || e).slice(0, 120)); await wait(1000); }
  }
  return 'bad';
}

async function work(key: string) {
  const s = sa(), end = Date.now() + 60000;
  for (let n = 0; n < 12 && Date.now() < end; n++) {
    let q = await db('bell_take', { p_key: key, p_fcm: !!s }); if (!q) return;                                             // wrong key
    if (!q.vapid) { const v = await newVapid(); if (!await db('bell_vapid', { p_key: key, p_pub: v.pub, p_priv: v.priv })) return; q = await db('bell_take', { p_key: key, p_fcm: !!s }); }
    const J: Job[] = q.jobs || [], ok: string[] = [], gone: string[] = [], bad: string[] = [];
    for (let i = 0; i < J.length; i += 20) await Promise.all(J.slice(i, i + 20).map(async (j) => { ({ ok, gone, bad })[await send(j, q.vapid, s)].push(j.d); }));
    // finished: everything that reached at least one device or can never be delivered. The rest is tried again by the database's clock.
    if (J.length) { const again = new Set(J.filter((j) => bad.includes(j.d)).flatMap((j) => j.ids)); for (const j of J) if (ok.includes(j.d)) j.ids.forEach((x) => again.delete(x));
      await db('bell_done', { p_key: key, p_done: [...new Set(J.flatMap((j) => j.ids))].filter((x) => !again.has(x)), p_ok: ok, p_gone: gone, p_bad: bad }); }
    if (q.next == null) { if (!J.length) return; continue; }                                                               // look once more: somebody may have checked in meanwhile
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
