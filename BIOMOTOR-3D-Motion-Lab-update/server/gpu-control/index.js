/* BIOMOTOR — start / stop the GPU (or CPU) machine when the owner flips the switch in "GPU & Billing".
   Google Cloud Function (Node 20, HTTP trigger). Only the owner and the staff emails listed in STAFF_EMAILS (people the owner granted online access) can start or stop machines.
   Env: SUPABASE_URL, SUPABASE_ANON_KEY, OWNER_EMAIL, STAFF_EMAILS (comma separated), GCP_PROJECT, GCP_ZONE, GPU_INSTANCE, CPU_INSTANCE, ALLOWED_ORIGIN */
const { InstancesClient } = require('@google-cloud/compute');
const compute = new InstancesClient();

exports.gpuControl = async (req, res) => {
  res.set('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN || 'https://app.biomotorsports.com');
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).send('POST only');
  try {
    const auth = req.get('Authorization') || '';
    const u = await fetch(`${process.env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: auth } });
    if (!u.ok) return res.status(401).send('login required');
    const user = await u.json();
    const email = String(user.email || '').toLowerCase();
    const allowed = [process.env.OWNER_EMAIL, ...(process.env.STAFF_EMAILS || '').split(',')].map(e => String(e || '').trim().toLowerCase()).filter(Boolean);
    if (!allowed.includes(email)) return res.status(403).send('not allowed — the owner must add this email to STAFF_EMAILS');
    const { action, mode } = req.body || {};
    const instance = mode === 'cpu' ? process.env.CPU_INSTANCE : process.env.GPU_INSTANCE;
    if (!instance || !['start', 'stop'].includes(action)) return res.status(400).send('bad request');
    const args = { project: process.env.GCP_PROJECT, zone: process.env.GCP_ZONE, instance };
    const [op] = action === 'start' ? await compute.start(args) : await compute.stop(args);
    return res.json({ ok: true, action, instance, operation: op.name });
  } catch (e) {
    return res.status(500).send(String(e.message || e));
  }
};
