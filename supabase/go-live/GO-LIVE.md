# BIOMOTOR go-live checklist (Step 5)

Moves app.biomotorsports.com from the old live project (one `org_data` record) to a **new production Supabase project**
with the academy tables. The old live project is never changed: it stays as it is, as the way back.

Nothing in this folder runs by itself. You run each step. Merge to `main` and deploy happen only on your yes.

| File | What it is |
|---|---|
| `0_export_logins.sql` | Run in the OLD live project. Only reads the logins (email, password hash, Google link). |
| `1_tables.sql` | Academy tables, security rules, Storage rules, the backup copy function, the logins copy helper (01, 02, 04, 05). Run once. |
| `copy-logins.mjs` | Copies the logins into the new project: same email, same password, same Google sign-in. |
| `copy-backup.mjs` | Copies the last live backup file into the new project. |
| `2_rules.sql` | Everything from Stage 3 and Stage 4 (07 to 57, without the test-only and check files). Removes the logins helper at the end. Run once after the copies. |
| `copy-meal-hr.mjs` | Copies meal and heart-rate logs from two CSV files exported from live. |
| `.env.example` | Settings for the tools. Copy to `.env` (kept out of git). |

All copy tools refuse the live ref, the test ref, an empty `LIVE_PROJECT_REF` and any project with `org_data`, and you type the ref first.
Both SQL files stop at once if the project has `org_data` (that would be the live project).
Rehearsed locally on an empty database: `local-test/60_go_live_rehearsal.sh` (27 checks): logins keep their password and Google sign-in, and the result is identical to the test project chain.

## Free plan: where the new project comes from

The Free plan allows **2 active projects**, and **paused projects do not count** (Supabase Billing FAQ). A paused project can be resumed for up to 1 year, with its data.

- Do **not** delete the test project. **Pause** it (Project Settings > General > Pause project). That frees one slot for the production project. If the button is not there, a Free project also pauses by itself after 7 days with no use.
- Finish every check you still need on the test project **before** pausing it (section A). After that, localhost testing needs the test project resumed, which needs a free slot.
- After go-live, keep the old live project active for a few weeks as the way back. When everything is stable: download its backup, pause it, and resume the test project for new work.
- A second empty test project for a rehearsal does not fit in the Free plan, so the rehearsal is the local one above plus the `--dry-run` of each tool with the real files.

## A. Before the go-live day (on the test project)

- [ ] Test the last open points: ranking name rules (18+ choice, under-18 parent permission), coach private notes (21), re-run `55_comm_items.sql` for old Review names.
- [ ] In-app notifications stay on each device for now (decided Dec 13). Moving them to the server is later work.
- [ ] Phone round: Owner, Org Admin, Coach, Athlete, Parent each sign in on a phone and do one normal task.
- [ ] Security check of the rules (who sees fees, medical notes, private notes, other academies).
- [ ] Pick a quiet time (for example a late evening) and send **message 1** (below) a day before.

## B. Backups of live (read only, nothing in live changes)

At the **start of the quiet time**, so they have the last changes:
- [ ] Live app > Settings > **Export All Data**: the `.shubham` backup file.
- [ ] Supabase live project > Database > Backups: check that a recent backup exists.
- [ ] Supabase live project > Table Editor > `meal_logs` and `hr_logs` > Export as CSV (two files).
- [ ] Supabase live project > SQL Editor: run `0_export_logins.sql`, set the result limit to **No limit**, Export > **Download CSV**. This file holds password hashes and emails: keep it private and delete it after go-live.
- [ ] Keep all files in one safe folder on your computer. Never in git or chat.

## C. New production project

1. [ ] Pause the test project (see Free plan above). Create a new Supabase project in the same region as live. Write down its ref.
2. [ ] Same settings as live:
   - Authentication > URL Configuration: Site URL `https://app.biomotorsports.com`, the same Redirect URLs as live.
   - Authentication > Providers > Email: same as live (Confirm email ON).
   - Authentication > Providers > Google: the **same** Client ID and Client secret as live. Then in Google Cloud > Credentials > your OAuth client, **add** the new Callback URL (`https://NEW-REF.supabase.co/auth/v1/callback`, copy it from that Supabase page) to Authorised redirect URIs. Keep the old one too, for rollback.
   - Email (SMTP): if live uses your own SMTP, copy it. The built-in sender allows only a few emails an hour, which is too few if many people press Forgot password on the same day.
   - Database > Extensions: turn on **pg_cron**.
3. [ ] SQL Editor: run `1_tables.sql` once.
4. [ ] Logins: fill `.env` (copy `.env.example`): new project URL and ref, the OLD live ref, the new project's service_role key, `LOGINS_FILE`. Then `node copy-logins.mjs --dry-run`, then `node copy-logins.mjs` and type the new ref. It must end with "Every login is accounted for". Do **not** sign up in the new project before this: your own login comes over from live.
5. [ ] SQL Editor: make yourself BIOMOTOR Owner:
   ```sql
   insert into platform_admins (user_id, level)
   select id, 'owner' from auth.users where email = 'your-email';
   ```

## D. Copy the data

1. [ ] Fill `BACKUP_FILE` and `OWNER_EMAIL` in `.env`. `node copy-backup.mjs --dry-run`, then `node copy-backup.mjs`. It must end with "Every line adds up". Because the logins are already there, members, coaches, athletes and parents are linked to their logins in this same step (no `--relink` needed).
2. [ ] SQL Editor: run `2_rules.sql` once.
3. [ ] Fill `MEAL_FILE` and `HR_FILE` in `.env`, then `node copy-meal-hr.mjs --dry-run` and `node copy-meal-hr.mjs`.
4. [ ] Photos: after the switch, open the app once as Owner (or Org Admin). The app moves old photos into Storage by itself, 25 per save.

## E. Switch the app (only on your yes)

- [ ] On branch `stage3-table-data`, change `sk/config.sk`: the new project's `url` and publishable `key`, and add the line
  ```
  tables = on
  ```
  Without `tables = on` the app would try the old one-record sync, which the new project does not have.
- [ ] Open a pull request `stage3-table-data` -> `main`, read it, merge, deploy (GitHub > Actions > Deploy to Google Cloud > Run workflow).
- [ ] Mobile / desktop apps: build again (`tools/prepare-web.js` carries `tables = on` into the app).
- [ ] Sign in yourself with your old password and with Google. Then as Org Admin, Coach, Athlete and Parent. Check athletes, results, fees, messages, Motion Lab wallet.
- [ ] Send **message 2** (below).

## F. Rollback (if something is wrong)

- [ ] The old live project was never changed, so it is complete up to the backup time.
- [ ] Put the old `url`/`key` back in `sk/config.sk` and remove `tables = on` (or redeploy `main` at `8fad2c2`). Deploy.
- [ ] Changes made in the new project after the switch are not in the old live project: write them down and enter them again by hand.
- [ ] Find the cause on the test project first (resume it; pause the new project to free the slot), then try again.

## G. First days after the switch

- [ ] Watch the first day: sync status in the app, Supabase logs, audit log, and Authentication > Users (sign-ins).
- [ ] People who signed up on live after the export are not in the new project: they sign up again. Approve them as usual.
- [ ] Delete the logins CSV and the other exported files from your computer.
- [ ] Keep the old live project active for a few weeks, then pause it (see Free plan).

## How logins work after the switch

- Everyone keeps the **same email and the same password**. Nobody has to set a new password.
- **Continue with Google** keeps working with the same Google account (same Client ID, new callback URL added).
- Everyone is signed out once (the new project has its own sign-in keys), so each person signs in one time again.
- Forgot password works as before (needs a working email sender, see C2).

## Messages to send (copy, change the date and time)

**Message 1, a day before:**

> Hello from BIOMOTOR Sport & Fitness. We are moving the BIOMOTOR app to a new system on [DATE] between [TIME] and [TIME]. Please do not add or change anything in the app during this time. Your data comes with you. After the move you will be asked to sign in once again with the same email and password (or the same Google account) as today. You do not need a new password.

**Message 2, after the switch:**

> The BIOMOTOR app has moved to the new system. Please open the app and sign in once again with the same email and password, or with "Continue with Google" if you use that. Your athletes, results and messages are all there. If you forgot your password, tap "Forgot password?" on the sign-in screen. If anything looks wrong, reply to this message.
