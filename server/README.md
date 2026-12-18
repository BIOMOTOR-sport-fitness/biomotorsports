# 3D Motion Lab — NVIDIA GPU / CPU server

In the platform, **3D Motion Lab → GPU & Billing** (owner only) switches the servers on and off, sets auto-off and a schedule,
shows the live ₹ bill, approves online access (advance deposits) and shows what every coach and the organisation used.
**3D Motion Lab → Processing & Access** lets every staff account choose its own device or online processing and storage,
pay the advance deposit by UPI, see its balance and — once the owner grants access — switch a server on.

This folder is the machine behind those switches.

```
server/motion-lab-gpu/   processing + online storage server (Docker, NVIDIA GPU)  ->  "Server URL"
server/gpu-control/     Cloud Function that starts / stops the machine         ->  "Server ON/OFF control URL"
```

## 1. GPU machine (Google Cloud)
1. Google Cloud Console → Compute Engine → Create instance with a GPU (for example G2 with NVIDIA L4, or N1 with T4).
   Request GPU quota first (IAM & Admin → Quotas). Image: "Deep Learning VM" (NVIDIA driver and Docker included).
2. On the machine:
   ```
   git clone https://github.com/BIOMOTOR-sport-fitness/biomotorsports && cd biomotorsports/server/motion-lab-gpu
   docker build -t motion-lab-gpu .
   docker run -d --restart=always --gpus all -p 8080:8080 -v /srv/motion-lab:/data \
     -e SUPABASE_URL=https://<project>.supabase.co -e SUPABASE_ANON_KEY=<anon key> \
     -e OWNER_EMAIL=<owner login email> -e ALLOWED_ORIGINS=https://app.biomotorsports.com motion-lab-gpu
   ```
3. Browsers need HTTPS: point a domain such as `gpu.biomotorsports.com` at the machine's IP and run
   `caddy reverse-proxy --from gpu.biomotorsports.com --to localhost:8080`.
4. Platform → GPU & Billing → Server URL `https://gpu.biomotorsports.com` → **Check** → "✓ online · NVIDIA L4".

CPU server: same steps on a machine without a GPU; drop `--gpus all` and add `-e USE_GPU=0`.

Online storage is kept in `/srv/motion-lab` on the machine (mounted as `/data`). Each file can be read only by the
user who stored it and by the owner. Back this folder up, or use a persistent disk.

## 2. Start / stop the machine from the switch
```
cd server/gpu-control
gcloud functions deploy gpu-control --gen2 --runtime=nodejs20 --region=asia-south1 --trigger-http --allow-unauthenticated \
  --entry-point=gpuControl --set-env-vars=SUPABASE_URL=...,SUPABASE_ANON_KEY=...,OWNER_EMAIL=<owner login email>,GCP_PROJECT=<project>,GCP_ZONE=<zone>,GPU_INSTANCE=<gpu vm name>,CPU_INSTANCE=<cpu vm name>
```
Give the function's service account the "Compute Instance Admin (v1)" role and paste its URL into GPU & Billing → "Server ON/OFF control URL".
The owner's login can always start or stop machines. When you grant a coach online access in GPU & Billing, also add their login
email to the function's `STAFF_EMAILS` setting (comma separated) so their ON/OFF switch can start the machine:
`gcloud functions deploy gpu-control ... --update-env-vars=STAFF_EMAILS=coach1@mail.com,coach2@mail.com`.

**Platform rules (v242):** leaving the platform (closing it, switching app/tab, logging out) switches the GPU off; the person presses ON again.
A green "NVIDIA GPU ON" chip shows next to the bell on every page. At a person's monthly limit (₹500 / ₹1000 or any amount, the owner's own
limit too) the GPU stops and the person is told to contact the owner, who can approve +₹500 or +₹1000 for that month.

**Idle self-stop:** while the GPU is on, the platform sends `POST /beat` every minute. With `-e IDLE_STOP_MINUTES=10` (default) the
server stops its own VM after 10 minutes without a heartbeat or analysis (phone died, network lost). Give the VM's service account
"Compute Instance Admin (v1)" (or create the VM with the `compute-rw` scope) so it can stop itself. `0` turns this off.

**Safety net:** add a nightly stop in Compute Engine → Instance schedules. The platform's auto-off and schedule only run while a staff
device has the platform open.

## 3. Rates, deposits and bills
- Rate (₹ per hour): take it from your Google Cloud bill / pricing page (machine + GPU + disk).
- Server running cost = ON time × rate (live).
- Whoever switches a server on pays its running time × rate × (1 + markup) from their deposit. Others who use a running server pay
  processing time × rate × (1 + markup) + the per-analysis fee. Online storage is charged per GB. GST is added on bills.
- Everyone except the owner pays the advance deposit by UPI and enters the UPI reference; the owner verifies it, which grants access.
  Online use stops when the balance reaches ₹0. Processing and storage on the user's own device are free.

## Accuracy note
The server runs the MediaPipe **heavy** pose model (GPU delegate when available, otherwise CPU). It is faster and a little more accurate
than a phone, but it is not WHAM. WHAM / the official OpenCap 3D Motion Lab pipeline could sit behind the same `/analyze` API, but its
licence is non-commercial (docs/RESEARCH_SETUP.md).
