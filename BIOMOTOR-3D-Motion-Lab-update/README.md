# BIOMOTOR platform update — 3D Motion Lab

> Name: **3D Motion Lab** (formerly "Monocular Lab"). Everything uses the new name: folder `motion-lab/`, pages `#motion-lab`, `#motion-results`, `#motion-access`, `#motion-billing`, `#motion-guide`, `#my-motion`, server `server/motion-lab-gpu/`.
>
> **Old links and data keep working:** old page links (`#monocular-…`) and old phone QR links (`?monocam=`) open the new pages; `/motion-lab/…` redirects to `/motion-lab/…` (netlify.toml); saved results, usage, deposits and settings move to the new names automatically the first time the platform opens; videos saved on a device move to the new browser storage the first time the lab opens.

Sidebar: one entry, **3D Motion Lab**. Inside it, tabs at the top:
- **Lab** — 3D movement analysis from one smartphone video (or 1–4 phones live)
- **Results** — saved results, PDF report, Open, Delete (owner / organisation admin)
- **Processing & Access** — Offline (this device) or Online (NVIDIA), deposit and access request (all staff)
- **GPU & Billing** — owner only
- **Setup Guide** — illustrated: how many phones, where to put the tripods (top-view diagram), every equipment item, every phone setting (do / avoid pictures), recording steps for upload and live mode, quality check and common mistakes — 38 drawings made for BIOMOTOR (no photos); Print / save PDF (all staff; also linked from Lab → Live cameras)

Athletes and parents see **My Progress → My Movement Analysis** (their own results only, view-only, PDF download).

## Files
- `motion-lab/` — new folder (the lab: index.html, engine.js, three.min.js, bones.js, mp4-muxer.min.js, licence files)
- `js/app.js` — sidebar section, pages, access and billing, PDF report and bills
- `sw.js` — offline cache entries for the lab, cache version v119
- `server/` — NVIDIA GPU processing / storage server and the start-stop Cloud Function (see `server/README.md`)
- `motion-lab.patch` — the same changes as a git patch

## Install (repo BIOMOTOR-sport-fitness/biomotorsports)
Option 1 — in the browser: Add file → Upload files → upload the `motion-lab` and `server` folders (delete the old `monocular` folder and `server/monocular-gpu` if you uploaded them before); replace `js/app.js` and `sw.js`
with the files from this zip; Commit. Netlify deploys automatically.

Option 2 — git:
```
git checkout -b motion-lab
git apply motion-lab.patch
git add -A && git commit -m "Add 3D Motion Lab"
```
These files are based on the repo at commit df1541d (1 Dec 2026). If `js/app.js` changed since then, apply the patch instead of
replacing the file. For the "High accuracy" model offline, run `node tools/fetch-mediapipe.js` before deploying.
Netlify also publishes the `server/` folder (code only, no secrets); add it to an ignore rule if you prefer.

## Online service ON / Paused (owner)
GPU & Billing (and Processing & Access) → **Online service (NVIDIA)**: **Pause** until you switch it back on, for the rest of the month (back on the 1st), or until a date. While paused nobody — the owner included — can switch the NVIDIA server on, schedules do not run, a running server is switched off, and the lab uses Offline (this device, free). Google still charges the server disk (~₹500–900/month) unless you delete it in Google Cloud.
Default NVIDIA rate: **₹84/hour** (Google Cloud g2-standard-4, NVIDIA L4, Mumbai, about $0.74/h incl. 18% GST) — change it in GPU & Billing.

## Monthly budgets & warnings (owner)
GPU & Billing → **Monthly budgets & warnings**:
- **My NVIDIA budget** (default ₹2,000/month of server running cost): bar with ₹ used; option to switch the server off when it is used up; **+ Extend this month** by any amount.
- **Coaches & staff** (default ₹500) and **Organisation accounts** (default ₹1,000) warning limit per person — quick buttons ₹500 / ₹1000 / ₹2000 or any amount; option to stop a person's online use at the limit (or warning only).
- Per person: own limit (overrides the default) and **+ Extend** for this month.
- Warnings at 80% and 100% in the bell and as a message; coaches see **My monthly limit** in Processing & Access. Limits restart on the 1st of every month; extensions count only for that month.

## Camera videos, video export, download & share
- **Live cameras now send real video:** while the main screen records, every phone (and this device's camera, if used) records its own video. When recording stops, each phone sends its clip; CAM 1–4 then play the real videos in sync with the 3D model. Saving the result keeps all camera videos on the device.
- **One-time setup (Supabase):** run `supabase/motion-lab-storage.sql` in Supabase → SQL Editor. It creates a private bucket `motion-lab`; phones upload clips there and the main screen downloads and deletes them straight away. If a phone cannot upload, it keeps the clip and shows a Download link.
- **🎬 Video** (toolbar of the 3D view): creates one video — 3D model + camera videos side by side, 3D only, or cameras only; any size and shape; with athlete name, time and knee/hip angles and the BIOMOTOR mark. Then **⬇ Download** or **📤 Share** (phone share sheet: WhatsApp, email…). The original camera videos can also be downloaded one by one.
- **Size:** Auto (recommended), SD 480p, HD 720p, Full HD 1080p, 2K 1440p, 4K 2160p. **Auto** picks the size from the device (phone or computer, CPU cores, memory) and the camera videos: usually 720p on phones, 1080p on strong phones and computers. If the device cannot encode the chosen size, the lab steps down by itself (e.g. 4K → 1440p) and says so.
- **Shape:** Auto, Landscape 16:9 (YouTube, computer, TV), Portrait 9:16 (phone, WhatsApp status, Reels), Square 1:1 (Instagram post). In portrait and square the cameras sit in a strip under the 3D model. The dialog shows the final size before you start (e.g. "Will make 1080 × 1920 (portrait) MP4 on Android").
- **Works on every device:** Android, iPhone/iPad, Windows, macOS, Linux and ChromeOS.
  - Chrome, Edge, Safari 16.4+, Firefox 130+ and Samsung Internet: the video is made **frame by frame as H.264 MP4** (WebCodecs + mp4-muxer). Every frame is exact and smooth, even on a slow device; MP4 plays everywhere (WhatsApp, iPhone, Windows, PowerPoint).
  - Older browsers: falls back to real-time recording (MP4 where the browser can, otherwise WebM).
  - **Share** opens the phone/computer share sheet where the browser supports it (Android, iPhone, Windows, macOS). On Linux and desktop Firefox there is no share sheet, so use **Download**.
- File name: `<trial>_3D_motion_<width>x<height>.mp4`.

## Who sees what
| | Owner | Organization Admin | Coach / staff | Viewer | Athlete / Parent |
|---|---|---|---|---|---|
| 3D Motion Lab, own-device processing and storage | ✓ | ✓ | ✓ | ✓ (cannot save) | ✗ |
| Online processing / storage, switching a server on | ✓ | after deposit + owner approval | after deposit + owner approval | after deposit + owner approval | ✗ |
| Owner tools in the lab (Import JSON, model file, camera FOV, OpenSim/visualizer exports) | ✓ | ✗ | ✗ | ✗ | ✗ |
| 3D Motion Results | ✓ + delete | ✓ + delete | ✓ | ✓ | ✗ |
| GPU & Billing | ✓ | ✗ | ✗ | ✗ | ✗ |
| My Movement Analysis (own results, PDF) | | | | | ✓ |

## Lab features
- Pose: MediaPipe (standard or high-accuracy heavy model), 30–240 fps (auto-detect), fixed segment lengths
- Depth and global position by reprojection, outlier rejection and smoothing, floor and gravity from foot contacts, foot-slide removal
- Activity auto-detect: walking, squat, sit-to-stand, jump, other — activity-specific filtering (published single-camera method, Table S1)
- Kinematics: knee, hip, ankle, trunk, pelvis drop, asymmetry, reps
- Kinetics: vertical GRF per foot, ankle / knee / hip moments, knee adduction moment (experimental)
- Estimated quadriceps (patellar tendon), Achilles and hip extensor forces
- Jumps: flight time, jump height (centre of mass and flight time), contact time, RSI, landing force
- Data quality score and an "Accuracy & limitations" card
- Multi-camera: select 2–4 videos of the same trial (filmed at the same time on different phones). The lab syncs them automatically,
  finds where each camera stands, and triangulates every joint — about 3× smaller angle error and much less depth noise than one camera
- Analysis frame rate: Auto (measured from the video) or 30 / 60 / 90 / 120 / 240 fps
- Compute: Auto / GPU / CPU on the device (detected automatically), or online NVIDIA GPU / CPU
- Athlete search, save to athlete, athlete PDF report, open saved results again
- Lab colours follow the platform brand and light/dark theme

## Processing: Offline or Online
- **Offline · this device (free):** the device's GPU and CPU are used together automatically (GPU when available, CPU as fallback). Videos are stored on this device.
- **Online · NVIDIA (paid):** processing on the NVIDIA server and storage online. Needs the advance deposit and the owner's approval (owner excluded).
- If Online is chosen but NVIDIA is switched off, the lab automatically processes on this device for free.
- The owner, and staff with approved access, can switch NVIDIA ON / OFF directly in the lab (with a running time), or in Processing & Access / GPU & Billing.

## 3D viewer (BIOMOTOR Motion Studio)
- Anatomical bone model (LaiUhlrich2022 geometry, see Credits) on a navy studio floor with shadows; colours follow the BIOMOTOR theme.
- Toolbar: **Front / Side / Top** views; **Forces** (ground reaction force, 1 bodyweight ≈ 0.5 m), **Centre of mass** (marker, ground ring and full path), **Angles** (knee and hip angles next to the joints); bone colour **Bone / Left-right / Joint load** (heat map of hip, knee and ankle moments, 0–3 Nm/kg); **📷** saves a picture with the BIOMOTOR mark, athlete and time.
- **Compare**: in the trial list, press Compare on another trial of the same athlete — it is shown as a see-through blue skeleton, time-synchronised, over the current one.
- Left panel: participant and saved trials (dot = data quality). Top right: **every camera** (CAM 1–4), size S / M / L, kept in sync: the real video with the pose overlay when there is one, otherwise a pose view of that camera (samples, live phones, older results). Multi-camera uploads now save all camera videos on the device. Bottom: timeline, frame step, speed 0.25×–2×.
- Body frames were checked against a published reference trial: most bones within 2–8°, forearm pronation and patella included. Devices without WebGL show the stick figure.

## Skeleton, centre of mass and balance (checked)
- **Bones joined like a real model:** every bone now hangs on its parent's joint centre from the LaiUhlrich2022 model (spine on the sacrum, arms in the shoulder sockets, thighs in the hip sockets, forearms on the elbow, hand on the wrist). The direction of each bone still comes from the video. Measured gap between joined bones: shoulder 0.2–0.5 cm (was 2.5–3 cm), spine–sacrum 1.7 cm (was 3 cm), all other joints under about 1.3 cm. OpenCap's own result on its reference trial: 0.2–1.8 cm.
- **Pelvis size** now comes mostly from the leg bones, because video hip points sit outside the real hip joint centres and made the pelvis too big.
- **Torso and feet angles:** the torso frame is lined up with the model's shoulder centre (mean error 2.9° → 2.4°). Foot bones get the model's pitch (toes 15° → 11° right, 13° → 8° left).
- **Centre of mass:** the full-body COM from the 21 body segments (OpenSim masses) differs from OpenCap's COM by 0.9 cm when both get the same joint centres.
- **Centre of pressure now follows physics:** it lies under the COM, shifted by the COM acceleration (zero-moment point), and stays inside each foot on the ground (heel only, toes only or flat foot). Before, it was fixed at the middle of the foot. The left/right share of the force follows where the COM lies between the feet. This makes the knee, hip and ankle moments more accurate (bodyweight squat peak knee moment 0.8–1.0 Nm/kg, in line with published values).
- **New balance results:**
  - 3D view: the base of support (outline of the feet on the floor) and the extrapolated COM (white ring). Green = balanced, amber = COM inside but moving out, red = outside the feet.
  - Charts: *Centre of mass height* and *Balance: centre of mass over the feet* (COM and extrapolated COM in % of foot length).
  - Summary: COM drop, % of time the COM is over the feet, dynamic balance (%), smallest margin of stability (cm, Hof 2005). Take-off and landing frames are left out of the balance numbers.
  - CSV export includes com_h, com_ap, xcom_ap and mos.

## Camera FOV (automatic)
- Each uploaded video's field of view is read automatically from the lens data inside the file (iPhone and some Android videos: 35 mm-equivalent focal length, lens and phone model). Example: main 1× lens ≈ 72°, 0.5× ultra-wide ≈ 111°, 3× telephoto ≈ 28° (1920×1080).
- If the video has no lens data, the phone main camera (64°) is assumed. Record with the 1× main camera for best results.
- The owner can still type a value in Camera FOV to override; leave it empty for Auto. The value used is shown after processing.

## Live cameras (1–4 phones)
1. Main screen (laptop/tablet): 3D Motion Lab → **Live cameras** → choose **1, 2, 3 or 4 cameras** → **Start live session**. A 6-character code, a link and a QR code appear.
2. Each phone: scan the QR (or open 3D Motion Lab → **Join as camera**, type the code) → pick Camera 1–4 → **Join**. Allow camera access. Each phone must be signed in to BIOMOTOR.
3. Phones on tripods, 3–4 m from the athlete, 45–90° apart, whole body in view. Tick "Use this device as camera 1" to also film from the main screen.
4. The main screen shows a live 3D skeleton, knee/hip/trunk angles and each camera's fps. **Record** → movement → **Stop & analyse** fuses all cameras (sync + triangulation) and opens the full result; save it to the athlete as usual.
- Pose detection runs on each phone; only landmark numbers (no video) travel over Supabase Realtime broadcast. Nothing is written to the database until you save.
- Live mode uses each phone's own processor, so it is free and needs no deposit.
- Owner-only **Test signal** button on the join screen sends a synthetic athlete, to test the setup without a real camera.
- Phone clocks must be roughly right (automatic time on); small offsets are corrected by sync.

## Credits & licences (keep these files)
- **Bone meshes** (`motion-lab/bones.js`): OpenSim LaiUhlrich2022 model geometry, taken from the open-source OpenCap viewer repository (stanfordnmbl/opencap-viewer), **Apache License 2.0** — commercial use allowed; keep `motion-lab/OPENCAP-VIEWER-LICENSE.txt` with the files. Change made: the OBJ files were packed into one compressed file.
- **three.js** (`motion-lab/three.min.js`): MIT licence, `motion-lab/THREE-LICENSE.txt`.
- **mp4-muxer** v5.2.2 by Vanilagy (`motion-lab/mp4-muxer.min.js`): MIT licence, `motion-lab/MP4-MUXER-LICENSE.txt`.
- **MediaPipe Pose**: Apache License 2.0 (loaded at run time).
- Method steps follow published single-camera video research (e.g. activity-specific filter cut-offs); all processing code is BIOMOTOR's own.
- BIOMOTOR is not affiliated with Stanford or the OpenCap project. Their name and logo are not used in the product; the viewer uses BIOMOTOR's own design (navy studio, brand accent colours, BIOMOTOR mark).
- This is not legal advice — have an IP lawyer check the final product before a commercial launch.

## Known limits
- Live cameras: tested with simulated phones in one browser; not yet tested with real phones over the internet / live Supabase Realtime.
- MediaPipe is not WHAM: angles can be off by about ±5–10°.
- Single-camera depth is noisy; the knee adduction moment is experimental.
- GRF total follows from physics; the left/right split and centre of pressure are estimates. Not yet compared with force plates.
- Muscle forces are single-muscle estimates, not a muscle-driven simulation.
- The GPU server code has not been run yet — test it with **Check** after setting up the machine.
- Auto-off and the schedule run while a staff device has the platform open — add a cloud instance schedule as a safety net.
- Billing covers the organisation stored in this platform account.
- Skeleton and COM checks: done on the synthetic squat and jump and on the OpenCap reference trial; not yet on many real athletes. Walking and sit-to-stand use the same code but were not separately checked.
- Video export: tested in Chrome on Linux (all sizes and shapes, frame-by-frame MP4 checked). Not yet tried on a real iPhone, Android phone or Windows/Mac — 4K on phones may be slow or step down to a smaller size.
- Multi-camera uses recorded videos, not live streaming; sync is accurate to one frame (use 60 fps or more for fast movements).
- Slow-motion clips that the phone exports for 30 fps playback hide the real recording rate, so Auto reads them as 30 fps — for fast movements record at 60–240 fps in normal (not slow-motion) mode.
