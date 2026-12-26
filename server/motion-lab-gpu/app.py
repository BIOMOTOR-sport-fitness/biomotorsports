"""
BIOMOTOR 3D Motion Lab — processing server (runs on an NVIDIA GPU or CPU machine).

The platform's 3D Motion Lab sends the athlete video here when the owner has switched the
GPU / CPU server ON in "GPU & Billing". The server returns the same pose JSON the browser makes,
and the platform's engine (motion-lab/engine.js) does the biomechanics and billing.

Endpoints
  GET  /health                -> {"ok": true, "gpu": "...", "model": "heavy"}
  POST /analyze               -> multipart: video, fps (0 = auto, up to 240), model (full|heavy)  ->  {"fps","aspect","frames":[{t,w,n}]}
  POST /store                 -> multipart: id, pose (json), video (optional)  ->  {"key","mb"}   (online storage)
  GET  /files/{key}/pose      -> stored pose JSON        GET /files/{key}/video -> stored video
Stored files are readable only by the user who stored them and by the owner (OWNER_EMAIL).

Security: every /analyze call must carry the user's platform login (Supabase access token);
the server checks it with Supabase before doing any work.
"""
import os
import shutil
import subprocess
import tempfile

import json
import re

import cv2
import httpx
import mediapipe as mp
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware

MODELS_DIR = os.environ.get("MODELS_DIR", "/models")
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_ANON_KEY = os.environ.get("SUPABASE_ANON_KEY", "")
ALLOWED_ORIGINS = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "https://app.biomotorsports.com").split(",") if o.strip()]
USE_GPU = os.environ.get("USE_GPU", "1") == "1"
MAX_SECONDS = float(os.environ.get("MAX_VIDEO_SECONDS", "30"))
STORAGE_DIR = os.environ.get("STORAGE_DIR", "/data")
OWNER_EMAIL = os.environ.get("OWNER_EMAIL", "").lower()

app = FastAPI(title="BIOMOTOR 3D Motion Lab GPU server")
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"])
SAFE = re.compile(r"[^A-Za-z0-9_-]")


def gpu_name():
    if not shutil.which("nvidia-smi"):
        return None
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"], capture_output=True, text=True, timeout=5)
        return out.stdout.strip().splitlines()[0] if out.returncode == 0 and out.stdout.strip() else None
    except Exception:
        return None


async def check_user(authorization: str):
    if not SUPABASE_URL:  # local testing only — always set SUPABASE_URL in production
        return {"id": "dev"}
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "login required")
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.get(f"{SUPABASE_URL}/auth/v1/user", headers={"apikey": SUPABASE_ANON_KEY, "Authorization": authorization})
        if r.status_code != 200:
            raise HTTPException(401, "invalid login")
        user = r.json()
        # signing up alone is not enough: the login must be an active member of an academy
        m = await c.get(f"{SUPABASE_URL}/rest/v1/org_members", params={"select": "role", "user_id": f"eq.{user.get('id', '')}", "status": "eq.Active", "limit": "1"},
                        headers={"apikey": SUPABASE_ANON_KEY, "Authorization": authorization})
    if m.status_code != 200 or not m.json():
        raise HTTPException(403, "this login is not an active member of an academy")
    return user


def landmarker(model: str):
    BaseOptions, PL, PLO, RM = mp.tasks.BaseOptions, mp.tasks.vision.PoseLandmarker, mp.tasks.vision.PoseLandmarkerOptions, mp.tasks.vision.RunningMode
    path = os.path.join(MODELS_DIR, f"pose_landmarker_{model}.task")
    for delegate in ([BaseOptions.Delegate.GPU] if USE_GPU else []) + [BaseOptions.Delegate.CPU]:
        try:
            return PL.create_from_options(PLO(base_options=BaseOptions(model_asset_path=path, delegate=delegate), running_mode=RM.VIDEO, num_poses=1)), delegate.name
        except Exception:
            continue
    raise HTTPException(500, "pose model could not start")


# ---- idle safety switch -------------------------------------------------------------------------------
# The platform sends POST /beat every minute while someone has the GPU switched on and the platform open.
# Leaving the platform switches the GPU off from the app; this is the safety net when a phone dies or loses
# network: after IDLE_STOP_MINUTES without a heartbeat or an analysis, the machine stops itself through the
# Google Compute Engine API (the VM's service account needs the "Compute Instance Admin (v1)" role or the
# compute scope). 0 = off.
import threading
import time

IDLE_STOP_MINUTES = float(os.environ.get("IDLE_STOP_MINUTES", "10"))
_last = {"t": time.time()}


def _touch():
    _last["t"] = time.time()


def _stop_self():
    md = "http://metadata.google.internal/computeMetadata/v1"
    h = {"Metadata-Flavor": "Google"}
    try:
        with httpx.Client(timeout=10) as c:
            project = c.get(f"{md}/project/project-id", headers=h).text
            zone = c.get(f"{md}/instance/zone", headers=h).text.split("/")[-1]
            name = c.get(f"{md}/instance/name", headers=h).text
            token = c.get(f"{md}/instance/service-accounts/default/token", headers=h).json()["access_token"]
            c.post(f"https://compute.googleapis.com/compute/v1/projects/{project}/zones/{zone}/instances/{name}/stop",
                   headers={"Authorization": f"Bearer {token}"})
    except Exception as e:  # not on Google Cloud, or no permission
        print("idle stop failed:", e, flush=True)


def _watch():
    while True:
        time.sleep(30)
        if IDLE_STOP_MINUTES > 0 and time.time() - _last["t"] > IDLE_STOP_MINUTES * 60:
            print(f"no heartbeat for {IDLE_STOP_MINUTES} min - stopping this machine", flush=True)
            _stop_self()
            _last["t"] = time.time()  # try again after another idle period if the stop did not work


threading.Thread(target=_watch, daemon=True).start()


@app.post("/beat")
async def beat(authorization: str = Header(default="")):
    await check_user(authorization)
    _touch()
    return {"ok": True, "idle_stop_minutes": IDLE_STOP_MINUTES}


@app.get("/health")
def health():
    return {"ok": True, "gpu": gpu_name(), "model": "heavy" if os.path.exists(os.path.join(MODELS_DIR, "pose_landmarker_heavy.task")) else "full"}


@app.post("/analyze")
async def analyze(video: UploadFile = File(...), fps: float = Form(0), model: str = Form("heavy"), authorization: str = Header(default="")):
    await check_user(authorization)
    _touch()  # only after the login check, so nobody else can keep the machine running
    model = model if model in ("lite", "full", "heavy") else "heavy"
    with tempfile.NamedTemporaryFile(suffix=os.path.splitext(video.filename or "v.mp4")[1] or ".mp4", delete=False) as f:
        shutil.copyfileobj(video.file, f)
        path = f.name
    try:
        cap = cv2.VideoCapture(path)
        if not cap.isOpened():
            raise HTTPException(400, "video could not be read")
        src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        w_px, h_px = cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 1, cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 1
        fps = float(src_fps) if not fps or fps <= 0 else float(fps)  # 0 = auto: the video's own frame rate
        fps = max(1.0, min(fps, float(src_fps), 240.0))
        if (cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0) / src_fps > MAX_SECONDS:
            raise HTTPException(413, f"video longer than {MAX_SECONDS:.0f} s")
        lm, used = landmarker(model)
        frames, next_t, idx = [], 0.0, 0
        while True:
            ok, img = cap.read()
            if not ok:
                break
            t = idx / src_fps
            idx += 1
            if t + 1e-6 < next_t:
                continue
            next_t += 1.0 / fps
            res = lm.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)), int(t * 1000))
            w = [[p.x, p.y, p.z, p.visibility] for p in res.pose_world_landmarks[0]] if res.pose_world_landmarks else None
            n = [[p.x, p.y] for p in res.pose_landmarks[0]] if res.pose_landmarks else None
            frames.append({"t": round(len(frames) / fps, 4), "w": w, "n": n})
        lm.close()
        cap.release()
        return {"source": video.filename, "fps": fps, "aspect": w_px / h_px, "frames": frames, "server": {"gpu": gpu_name(), "delegate": used, "model": model}}
    finally:
        os.unlink(path)


def _dir(key: str):
    parts = key.split("--", 1)
    if len(parts) != 2:
        raise HTTPException(400, "bad key")
    return os.path.join(STORAGE_DIR, SAFE.sub("", parts[0]), SAFE.sub("", parts[1])), parts[0]


@app.post("/store")
async def store(id: str = Form(...), pose: UploadFile = File(...), video: UploadFile = File(None), authorization: str = Header(default="")):
    user = await check_user(authorization)
    uid = SAFE.sub("", str(user.get("id", "dev")))[:64]
    key = f"{uid}--{SAFE.sub('', id)[:64]}"
    folder, _ = _dir(key)
    os.makedirs(folder, exist_ok=True)
    size = 0
    with open(os.path.join(folder, "pose.json"), "wb") as f:
        shutil.copyfileobj(pose.file, f)
    size += os.path.getsize(os.path.join(folder, "pose.json"))
    if video is not None:
        with open(os.path.join(folder, "video"), "wb") as f:
            shutil.copyfileobj(video.file, f)
        size += os.path.getsize(os.path.join(folder, "video"))
        with open(os.path.join(folder, "meta.json"), "w") as f:
            json.dump({"name": video.filename, "type": video.content_type}, f)
    return {"key": key, "mb": round(size / 1048576, 3)}


async def _can_read(key: str, authorization: str):
    user = await check_user(authorization)
    folder, owner_uid = _dir(key)
    if SAFE.sub("", str(user.get("id", "dev"))) != owner_uid and str(user.get("email", "")).lower() != OWNER_EMAIL:
        raise HTTPException(403, "not your file")
    return folder


@app.get("/files/{key}/pose")
async def file_pose(key: str, authorization: str = Header(default="")):
    folder = await _can_read(key, authorization)
    p = os.path.join(folder, "pose.json")
    if not os.path.exists(p):
        raise HTTPException(404, "not found")
    return FileResponse(p, media_type="application/json")


@app.get("/files/{key}/video")
async def file_video(key: str, authorization: str = Header(default="")):
    folder = await _can_read(key, authorization)
    p = os.path.join(folder, "video")
    if not os.path.exists(p):
        raise HTTPException(404, "no video stored")
    meta = {}
    try:
        meta = json.load(open(os.path.join(folder, "meta.json")))
    except Exception:
        pass
    return FileResponse(p, media_type=meta.get("type") or "video/mp4")
