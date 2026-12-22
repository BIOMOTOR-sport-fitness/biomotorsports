# Online Live Training – step 1 test (v269)

Branch: `online-live-training`. Nothing here touches the live site or the production project.

## What step 1 has

- A new sidebar section **ONLINE LIVE TRAINING** (staff, athletes and parents).
- Coach: **Start a live session** for one athlete (now or at a set time), list of sessions, **Join**, **End**, **Who joined**.
- Athlete: their sessions with a red **LIVE** mark and a **Join** button.
- Parent of an under-18 athlete: the child's sessions, **Watch** (camera and microphone stay off) and **Who joined**.
- Live room: full-screen video of the other person, your own picture small, mic / camera / flip camera, connection quality
  (Good / Weak / Poor, resolution, fps, delay, "relay"), session clock.
- Coach tools in the room: big **cues** on the athlete's screen (Go!, Knees out, typed cues…) and a **rest timer**
  (30 s – 2 min) that counts down with beeps on every phone.
- The app does not reload itself for an update while a live session is open.

## Server rules (checked on a local PostgreSQL copy of 1_tables.sql + 2_rules.sql)

| Who | Can create | Can join |
|---|---|---|
| Coach assigned to the athlete, Head Coach, Staff Manager, Org Admin, Owner | yes | yes (coach) |
| Coach of the same academy not assigned to the athlete | no | no |
| Viewer | no | no |
| The athlete's own login | – | yes (client) |
| Parent / guardian login, athlete under 18 | – | yes (watch) |
| Parent / guardian login, athlete 18+ | – | no |
| Anyone from another academy, or not signed in | no | no |

- Under 18 (or no date of birth) with no parent linked: the session is refused ("link a parent first").
  If the parent link is removed later, the under-18 athlete cannot join until a parent is linked again.
- Ended / cancelled sessions, and sessions left open for more than 8 hours, close the room for everyone.

## Test 1 – one laptop, two Chrome windows (test project)

1. Resume **biomotor-test** in Supabase. In its SQL Editor run `supabase/stage3/63_live_training.sql` (twice is fine).
   Check: `select policyname from pg_policies where schemaname = 'realtime' and policyname like 'bm_live_room_%';` → 2 rows.
   Do **not** switch off "Allow public access" in Realtime Settings.
2. On the laptop, open the branch on localhost with the test project (as for the earlier stage tests).
3. Window 1 (normal): sign in as the TEST coach. Window 2 (Incognito): sign in as the TEST athlete.
4. Coach: Online Live Training → choose the test athlete → **Start now**. The room opens.
5. Athlete: Online Live Training → the session shows **LIVE** → **Join** → allow camera and microphone.
6. Check: both see each other within about 10 seconds; the quality chip says Good; a cue and a 30 s timer show on the
   athlete window; **End for everyone** closes the athlete's room with "The coach ended the session."
7. If the test athlete is under 18: a third window as the TEST parent can **Watch**, and **Who joined** lists everyone.

## Test 2 – two phones in different places

Needs the branch on an https address (a camera does not open on a plain http address). That is a separate step:
a preview link, only after Shubham says yes. Then: coach phone on Wi-Fi in Mumbai, athlete phone on mobile data,
same steps as Test 1. Watch the quality chip: "relay" means the optional relay (below) carried the video.

## Optional relay for networks that block direct video (some Jio connections)

`supabase/functions/live-ice/index.ts` gives short-lived Cloudflare TURN details to members of a session only.
Without it the room uses STUN only and works on most networks. Cost: first 1,000 GB each month free, then
$0.05 per GB (Cloudflare Realtime, Dec 2026). One hour of a fully relayed 1-to-1 session is about 1 GB.
Set-up steps are at the top of that file (Cloudflare key + two Supabase secrets + deploy). The secrets never go in the
repository, sk/config.sk or a chat.

## Not in step 1 (next steps)

- Step 2: coach taps the plate on the athlete's video → VBT tracking runs on the athlete's phone at full quality →
  velocity, reps and velocity loss come back over the data channel (`BMLIVE.send` / `BMLIVE.listen`).
- Step 3: body markers / joint angles the same way, and group sessions (2–4 athletes). More than 3 people will need a
  video server (SFU) instead of phone-to-phone, because each phone would upload one video per person.
- Saving a set clip or a session summary into the athlete profile.
