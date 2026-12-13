# BIOMOTOR go-live checklist (Step 5)

Moves app.biomotorsports.com from the old live project (one `org_data` record) to a **new production Supabase project**
with the academy tables. The old live project is never changed: it stays as it is, as the way back.

Nothing in this folder runs by itself. You run each step. Merge to `main` and deploy happen only on your yes.

| File | What it is |
|---|---|
| `1_tables.sql` | Academy tables, security rules, Storage rules, the backup copy function (01, 02, 04, 05). Run once. |
| `copy-backup.mjs` | Copies the last live backup file into the new project. Refuses the live ref, the test ref and any project with `org_data`. |
| `2_rules.sql` | Everything from Stage 3 and Stage 4 (07 to 57, without the test-only and check files). Run once after the copy. |
| `copy-meal-hr.mjs` | Copies meal and heart-rate logs from two CSV files exported from live. |
| `.env.example` | Settings for the two tools. Copy to `.env` (kept out of git). |

Both SQL files stop at once if the project has `org_data` (that would be the live project).
Rehearsed locally on an empty database: `local-test/60_go_live_rehearsal.sh` (16 checks), result identical to the test project chain.

## A. Before the go-live day (all on the test project or on paper)

- [ ] Test the last open points on the test project: ranking name rules (18+ choice, under-18 parent permission), coach private notes (21), re-run `55_comm_items.sql` for old Review names.
- [ ] Decide on in-app notifications: they still stay on each device in table mode (known limit).
- [ ] Phone round: Owner, Org Admin, Coach, Athlete, Parent each sign in on a phone and do one normal task.
- [ ] Security check of the new rules (who sees fees, medical notes, private notes, other academies).
- [ ] Full rehearsal on a second empty test project with a real (recent) backup, using this checklist from C to F. Note how long it takes.
- [ ] Pick a quiet time and tell the academies: no changes in the app during the switch.

## B. Backups of live (read only, nothing in live changes)

- [ ] Live app > Settings > **Export All Data**: the `.shubham` backup file. Take it **at the start of the quiet time**, so it has the last changes.
- [ ] Supabase live project > Database > Backups: check that a recent backup exists (or download one).
- [ ] Supabase live project > Table Editor > `meal_logs` and `hr_logs` > Export as CSV (two files).
- [ ] Keep these files in a safe folder on your computer. Never in git.

## C. New production project

- [ ] Create a new Supabase project (same region as live). Write down its ref.
- [ ] Authentication settings like live: Site URL `https://app.biomotorsports.com`, redirect URLs, email sender, Google sign-in if used (see `../SETUP-SUPABASE.md`, `../SETUP-GOOGLE-CLOUD.md`).
- [ ] Database > Extensions > turn on **pg_cron** (scheduled messages, closing overdue Motion Lab sessions).
- [ ] SQL Editor: run `1_tables.sql` once.
- [ ] Sign up once in the new project with your own email (Authentication > Users > Add user is fine). Then in the SQL Editor:
  ```sql
  insert into platform_admins (user_id, level)
  select id, 'owner' from auth.users where email = 'your-email';
  ```

## D. Copy the data

- [ ] In this folder: copy `.env.example` to `.env`, fill in the new project URL and ref, the OLD live ref, the new project's service_role key, the backup file and your email.
- [ ] `node copy-backup.mjs --dry-run` (reads the file only), then `node copy-backup.mjs` and type the new project ref. It must end with "Every line adds up".
- [ ] SQL Editor: run `2_rules.sql` once.
- [ ] Fill `MEAL_FILE` and `HR_FILE` in `.env`, then `node copy-meal-hr.mjs --dry-run` and `node copy-meal-hr.mjs`.
- [ ] After people sign up in the new project: `node copy-backup.mjs --relink` adds their coach, parent and team links.
- [ ] Photos: open the app once as Owner (or Org Admin) after the switch. The app moves old photos into Storage by itself, 25 per save.

## E. Switch the app (only on your yes)

- [ ] On branch `stage3-table-data`, change `sk/config.sk`: the new project's `url` and publishable `key`, and add the line
  ```
  tables = on
  ```
  Without `tables = on` the app would try the old one-record sync, which the new project does not have.
- [ ] Open a pull request `stage3-table-data` -> `main`, read it, merge, deploy the website the usual way.
- [ ] Mobile / desktop apps: build again (`tools/prepare-web.js` carries `tables = on` into the app).
- [ ] Sign in as Owner, Org Admin, Coach, Athlete and Parent. Check athletes, results, fees, messages, Motion Lab wallet.

## F. Rollback (if something is wrong)

- [ ] The old live project was never changed, so it is still complete up to the backup time.
- [ ] Put the old `url`/`key` back in `sk/config.sk` and remove `tables = on` (or redeploy `main` at `8fad2c2`). Deploy.
- [ ] Changes made in the new project after the switch are not in the old live project: write them down and enter them again by hand.
- [ ] Find the cause on the test project first, then try the switch again.

## G. First days after the switch

- [ ] Watch the first day: sync status in the app, Supabase logs, audit log.
- [ ] Keep the old live project paused (not deleted) for at least a month.
