// BIOMOTOR – BIOMOTOR Live Session: relay (TURN) server details for one live session.  (v269, OPTIONAL)
//
// Why: most phones connect straight to each other (STUN only, free). Some mobile networks (for example some Jio
// connections) block that, and then the video needs a relay (TURN). This function gives a signed-in member of a live
// session short-lived Cloudflare TURN credentials. Without this function the live room still works on most networks.
//
// Cost (Cloudflare Realtime, Dec 2026): first 1,000 GB each month free, then $0.05 per GB.
// One hour of a fully relayed 1-to-1 session is about 1 GB.
//
// Set up (Shubham's own steps, only when wanted):
//   1. Cloudflare dashboard → Realtime → TURN → create a TURN key. Keep the Key ID and the API token.
//   2. Supabase dashboard (biomotor-test first) → Edge Functions → Secrets:
//        CF_TURN_KEY_ID = <Key ID>      CF_TURN_KEY_TOKEN = <API token>
//      Never put these in sk/config.sk, in the repository or in a chat.
//   3. Deploy:  supabase functions deploy live-ice --project-ref <project ref>
// The app calls it at  <project url>/functions/v1/live-ice  with the user's login token.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const auth = req.headers.get('Authorization') || '';
  const keyId = Deno.env.get('CF_TURN_KEY_ID'), token = Deno.env.get('CF_TURN_KEY_TOKEN');
  if (!keyId || !token) return json({ iceServers: [] });                       // relay not set up: STUN only
  let session = '';
  try { session = String((await req.json()).session || ''); } catch { /* empty body */ }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(session)) return json({ error: 'session id needed' }, 400);

  // the caller's own login decides: only a member of this live session gets relay details
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: ok, error } = await sb.rpc('live_topic_ok', { p_topic: 'live:' + session });
  if (error || ok !== true) return json({ error: 'not a member of this live session' }, 403);

  const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: 4 * 3600, customIdentifier: session.slice(0, 36) }),
  });
  if (!r.ok) return json({ iceServers: [] });
  const j = await r.json();
  return json({ iceServers: Array.isArray(j.iceServers) ? j.iceServers : [] });
});
