-- BIOMOTOR go-live: step C3, academy tables, rules, the backup copy function and the logins copy helper
-- Run once, before copy-logins.mjs and copy-backup.mjs.
-- Built from: 01_schema.sql, 02_rls.sql, 04_storage.sql, 05_import.sql
-- Paste the whole file into the SQL Editor of the NEW PRODUCTION project and press Run once.
-- Notes inside that say "TEST project only" are from when each part was built and checked on the test project.
-- This joined file was checked from start to end on an empty database and is meant for the new production project.

-- Stop at once if this is the old live project (it still has the org_data table).
do $guard$ begin
  if to_regclass('public.org_data') is not null then
    raise exception 'STOP: this project has the old org_data table, so it looks like the LIVE project. Run this only in the new production project.';
  end if;
end $guard$;


-- ======================================================================
-- 01_schema.sql
-- ======================================================================
-- =====================================================================
--  BIOMOTOR – Stage 1 · multi-academy schema  (TEST Supabase project ONLY)
--  Do NOT run this on the live Supabase project.
--  Run order: 01_schema.sql → 02_rls.sql → 04_storage.sql (Supabase only)
--  Safe to run again on an empty test project (uses IF NOT EXISTS).
--
--  Idea in one line: every row carries org_id (which academy it belongs to).
--  Athlete data also carries athlete_id, and a composite foreign key makes
--  sure the record's academy is the SAME academy as the athlete's.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0) Role names used by the platform (same names as UROLES in js/app.js)
-- ---------------------------------------------------------------------
create or replace function public.bm_roles() returns text[]
language sql immutable as $$
  select array['Owner','Organization Admin','Head Coach','Staff Manager','Coach','Sport Scientist',
               'Trainer','Assistant','Physio','Doctor','Nutritionist','Sport Psychologist',
               'Viewer','Athlete','Parent']
$$;

-- ---------------------------------------------------------------------
-- 1) People and academies
-- ---------------------------------------------------------------------

-- One row per login (global person, not per academy). Role/status moved to org_members.
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  name        text not null default '',
  email       text not null default '',
  phone       text not null default '',
  created_at  timestamptz not null default now(),
  last_login  timestamptz
);

-- BIOMOTOR platform team. level 'owner' = the BIOMOTOR Owner (only one): full access to every
-- academy, every use logged in audit_log. level 'staff' = other BIOMOTOR staff: can create
-- academies and change plans, but can NOT read or change any academy's data.
create table if not exists public.platform_admins (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  added_at    timestamptz not null default now()
);
alter table public.platform_admins add column if not exists level text not null default 'staff';
do $$ begin
  alter table public.platform_admins add constraint platform_admins_level check (level in ('owner','staff'));
exception when duplicate_object then null; end $$;
create unique index if not exists platform_one_owner on public.platform_admins ((true)) where level = 'owner';

-- One row per academy / club / school that subscribes.
create table if not exists public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text unique,
  plan        text not null default 'Starter',
  status      text not null default 'Active' check (status in ('Trial','Active','Suspended','Closed')),
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id)
);

-- Who belongs to which academy, with which role. One person can be in many academies
-- (e.g. a freelance coach working with two clubs) with a different role in each.
create table if not exists public.org_members (
  org_id       uuid not null references public.organizations(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  role         text not null default 'Coach' check (role = any (public.bm_roles())),
  status       text not null default 'Pending' check (status in ('Pending','Active','Disabled','Removed')),
  display_name text not null default '',          -- shown to athletes ("Coach Rahul"), no email/phone
  joined_at    timestamptz not null default now(),
  invited_by   uuid references auth.users(id),
  primary key (org_id, user_id)
);
create index if not exists org_members_user on public.org_members (user_id);

-- Invitations (replaces db.invites inside org_data)
create table if not exists public.invites (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  email       text not null,
  role        text not null check (role = any (public.bm_roles()) and role <> 'Owner'),
  token       text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  status      text not null default 'Pending' check (status in ('Pending','Accepted','Expired','Revoked')),
  expires_on  date not null default (current_date + 14),
  athlete_id  uuid,                                 -- for Athlete / Parent invites
  coach_id    uuid references auth.users(id),       -- assign this coach on accept
  created_by  uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists invites_org on public.invites (org_id);

-- ---------------------------------------------------------------------
-- 2) Teams and athletes
-- ---------------------------------------------------------------------
create table if not exists public.teams (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  legacy_id   text,                                  -- old id from org_data (tm_…) for the move
  name        text not null,
  sport       text not null default '',
  age_group   text not null default '',
  training_group text not null default '',
  notes       text not null default '',
  archived    boolean not null default false,
  data        jsonb not null default '{}'::jsonb,    -- any extra fields the app keeps
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  unique (org_id, id),
  unique (org_id, legacy_id)
);

create table if not exists public.athletes (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  legacy_id   text,                                  -- at_… from org_data
  name        text not null,
  sport       text not null default '',
  position    text not null default '',
  pos_group   text not null default '',
  school      text not null default '',
  batch_year  int,
  dob         date,
  gender      text not null default '',
  height_cm   numeric,
  email       text not null default '',
  phone       text not null default '',
  parent_name text not null default '',
  parent_phone text not null default '',
  parent_email text not null default '',
  status      text not null default 'Active' check (status in ('Active','Injured','Inactive','Archived')),
  medical     text not null default '',              -- medical / injury notes (never in team rankings)
  notes       text not null default '',
  data        jsonb not null default '{}'::jsonb,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  deleted_at  timestamptz,                           -- soft delete: nothing disappears by mistake
  unique (org_id, id),
  unique (org_id, legacy_id)
);
create index if not exists athletes_org on public.athletes (org_id);

-- Athlete ↔ team (a team has many athletes, an athlete can be in many teams; = team.members[] today)
create table if not exists public.team_members (
  org_id      uuid not null,
  team_id     uuid not null,
  athlete_id  uuid not null,
  added_at    timestamptz not null default now(),
  primary key (team_id, athlete_id),
  foreign key (org_id, team_id)    references public.teams (org_id, id)    on delete cascade,
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create index if not exists team_members_ath on public.team_members (athlete_id);

-- Staff ↔ team ("coach sees own team"). Replaces teams.lead and allows several coaches per team.
create table if not exists public.team_staff (
  org_id      uuid not null,
  team_id     uuid not null,
  user_id     uuid not null,
  added_at    timestamptz not null default now(),
  primary key (team_id, user_id),
  foreign key (org_id, team_id) references public.teams (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references public.org_members (org_id, user_id) on delete cascade
);
create index if not exists team_staff_user on public.team_staff (user_id);

-- Coach ↔ single athlete (= db.coachAsg). Gives a coach an athlete outside their teams.
create table if not exists public.coach_assignments (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null,
  coach_id    uuid not null,
  athlete_id  uuid not null,
  status      text not null default 'Active' check (status in ('Active','Archived')),
  notes       text not null default '',
  assigned_on date not null default current_date,
  foreign key (org_id, coach_id)   references public.org_members (org_id, user_id) on delete cascade,
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create unique index if not exists coach_asg_one_active on public.coach_assignments (coach_id, athlete_id) where status = 'Active';

-- Login ↔ athlete record (= db.athLinks + db.parentLinks). This is what lets an athlete
-- or a parent see ONLY their own data.
create table if not exists public.athlete_links (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null,
  user_id     uuid not null references auth.users(id) on delete cascade,
  athlete_id  uuid not null,
  relation    text not null check (relation in ('self','parent','guardian')),
  status      text not null default 'Active' check (status in ('Active','Archived')),
  created_at  timestamptz not null default now(),
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create unique index if not exists athlete_links_one on public.athlete_links (user_id, athlete_id) where status = 'Active';
create index if not exists athlete_links_ath on public.athlete_links (athlete_id);

-- ---------------------------------------------------------------------
-- 3) Athlete data – one row per record (results, weigh-ins, sprints, logs …)
-- ---------------------------------------------------------------------

-- Test results get their own typed table (most used: rankings, reports, goals).
create table if not exists public.test_results (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null,
  athlete_id  uuid not null,
  test_id     uuid,                     -- org_records(kind='test')
  session_id  uuid,                     -- org_records(kind='session')
  value       numeric not null,
  test_date   date not null default current_date,
  legacy_id   text,
  data        jsonb not null default '{}'::jsonb,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  deleted_at  timestamptz,
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create index if not exists test_results_ath on public.test_results (athlete_id, test_date);
create index if not exists test_results_org on public.test_results (org_id, test_id);

-- Payments / fees: typed table because the rule is stricter (coaches do NOT see fees).
create table if not exists public.payments (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null,
  athlete_id  uuid not null,
  amount      numeric not null default 0,
  currency    text not null default 'INR',
  paid_on     date,
  status      text not null default 'Due',
  data        jsonb not null default '{}'::jsonb,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  deleted_at  timestamptz,
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create index if not exists payments_ath on public.payments (athlete_id);

-- Everything else that belongs to ONE athlete: one row per record, the record's own
-- fields in data. kind = the old collection name (weighin, sprint, lift, workout, load,
-- wellness, meal, hr, hrv, goal_sheet, med_cert, photo, psy_test, ltad_test, vbt_set …).
-- Same security rule for all of them, so Stage 2 can move collections one by one.
create table if not exists public.athlete_records (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null,
  athlete_id  uuid not null,
  kind        text not null,
  record_date date not null default current_date,
  legacy_id   text,
  data        jsonb not null default '{}'::jsonb,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  deleted_at  timestamptz,
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create index if not exists athlete_records_ath on public.athlete_records (athlete_id, kind, record_date);
create index if not exists athlete_records_org on public.athlete_records (org_id, kind);
create unique index if not exists athlete_records_legacy on public.athlete_records (org_id, kind, legacy_id) where legacy_id is not null;

-- Kinds an athlete / parent may log themselves (today: meal_logs, RPE/wellness, HR, submissions)
create or replace function public.self_log_kinds() returns text[]
language sql immutable as $$ select array['meal','load','wellness','hr','hrv','checkin','submission'] $$;

-- ---------------------------------------------------------------------
-- 4) Academy-level lists and settings (not tied to one athlete)
-- ---------------------------------------------------------------------

-- Lists: test library, testing sessions, programs, events, facilities, equipment, protocols,
-- exercise library, goal templates, imports, tickets, schedule …  kind = old collection name.
-- visibility: 'staff' = staff only, 'members' = every active member (e.g. test names, events).
create table if not exists public.org_records (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  kind        text not null,
  name        text not null default '',
  record_date date,
  team_id     uuid,
  visibility  text not null default 'staff' check (visibility in ('staff','members')),
  legacy_id   text,
  data        jsonb not null default '{}'::jsonb,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  deleted_at  timestamptz,
  unique (org_id, id)
);
create index if not exists org_records_org on public.org_records (org_id, kind);
create unique index if not exists org_records_legacy on public.org_records (org_id, kind, legacy_id) where legacy_id is not null;

-- Single settings objects: org profile, brand, meta/prefs, comms prefs, defaults, subs …
create table if not exists public.org_settings (
  org_id      uuid not null references public.organizations(id) on delete cascade,
  key         text not null,
  value       jsonb not null default '{}'::jsonb,
  members_can_read boolean not null default false,   -- e.g. 'brand' (logo/colour) for the athlete portal
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  primary key (org_id, key)
);

-- ---------------------------------------------------------------------
-- 4b) BIOMOTOR Owner access to other academies + audit log
-- ---------------------------------------------------------------------
-- The Owner "opens" an academy with one call (no one else has to approve). That opens a time
-- window; while it is open the Owner has full Owner rights in that academy. Opening, closing,
-- every page view the app reports, and EVERY insert / update / delete are written to audit_log.
create table if not exists public.owner_access (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  reason      text not null default '',
  opened_at   timestamptz not null default now(),
  expires_at  timestamptz not null,
  closed_at   timestamptz
);
create index if not exists owner_access_open on public.owner_access (user_id, org_id) where closed_at is null;

-- Append-only log: who, when, which academy, what (table, row, before / after)
create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  user_id     uuid,
  org_id      uuid,
  action      text not null check (action in ('open','close','view','insert','update','delete')),
  table_name  text not null default '',
  row_id      text,
  reason      text not null default '',
  old_data    jsonb,
  new_data    jsonb
);
create index if not exists audit_log_org on public.audit_log (org_id, at desc);
create index if not exists audit_log_user on public.audit_log (user_id, at desc);

-- ---------------------------------------------------------------------
-- 5) Bookkeeping triggers
-- ---------------------------------------------------------------------
-- updated_at / updated_by on every change, and org_id / athlete_id can never be changed
-- after a row is created (no moving data from academy A to academy B).
create or replace function public.bm_touch() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.org_id is distinct from old.org_id then
      raise exception 'org_id cannot be changed' using errcode = '42501';
    end if;
    if to_jsonb(new) ? 'athlete_id' and (to_jsonb(new)->>'athlete_id') is distinct from (to_jsonb(old)->>'athlete_id') then
      raise exception 'athlete_id cannot be changed' using errcode = '42501';
    end if;
  end if;
  if to_jsonb(new) ? 'updated_at' then new := jsonb_populate_record(new, jsonb_build_object('updated_at', now(), 'updated_by', auth.uid())); end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['teams','athletes','test_results','payments','athlete_records','org_records','org_settings',
                           'team_members','team_staff','coach_assignments','athlete_links','invites'] loop
    execute format('drop trigger if exists bm_touch on public.%I', t);
    execute format('create trigger bm_touch before insert or update on public.%I for each row execute function public.bm_touch()', t);
  end loop;
end $$;


-- ======================================================================
-- 02_rls.sql
-- ======================================================================
-- =====================================================================
--  BIOMOTOR – Stage 1 · Row Level Security  (TEST Supabase project ONLY)
--  Run after 01_schema.sql. Safe to run again.
--
--  The rules, in plain words:
--   • Academy A never sees academy B (every rule starts from YOUR active memberships).
--   • Owner / Organization Admin / Head Coach / Staff Manager see their whole academy.
--   • Other staff (Coach, Trainer, Physio, Doctor, Nutritionist …) see only athletes in the
--     teams they are on (team_staff) plus athletes assigned to them (coach_assignments).
--   • Viewer: read-only, same team scope as a coach.
--   • Athlete / Parent: only the athlete(s) they are linked to (athlete_links).
--   • Fees (payments): owner/admins/Staff Manager, and the athlete/parent themselves. Not coaches.
--   • A sign-up with no accepted invite sees nothing at all.
--   • BIOMOTOR Owner (platform_admins.level = 'owner', only one person): full read AND write in
--     EVERY academy, no one's permission needed. They open an academy with owner_open_academy();
--     opening, closing, page views and every insert / update / delete go into audit_log
--     (who, when, what). Their own academy (where they are a normal member) is not logged.
--   • Other BIOMOTOR staff (level = 'staff'): academy list, create academies, change plans.
--     They do NOT read or change any academy's data or members.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Helper functions (security definer = they read the membership tables
--    without being blocked by RLS themselves; they only ever look at auth.uid()).
-- ---------------------------------------------------------------------
create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins where user_id = auth.uid())
$$;

create or replace function public.is_platform_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins where user_id = auth.uid() and level = 'owner')
$$;

-- my real memberships (as a normal member) in academies that are open (Trial/Active)
create or replace function public.real_memberships() returns table (org_id uuid, role text)
language sql stable security definer set search_path = public as $$
  select m.org_id, m.role
    from org_members m join organizations o on o.id = m.org_id
   where m.user_id = auth.uid() and m.status = 'Active' and o.status in ('Trial','Active')
$$;

-- academies the BIOMOTOR Owner has open right now (any status, also Suspended)
create or replace function public.owner_open_orgs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.org_id from owner_access a
   where a.user_id = auth.uid() and a.closed_at is null and a.expires_at > now() and is_platform_owner()
$$;

-- what every rule below is built on: real memberships + academies the BIOMOTOR Owner opened (as 'Owner')
create or replace function public.my_memberships() returns table (org_id uuid, role text)
language sql stable security definer set search_path = public as $$
  select org_id, role from real_memberships()
  union
  select o, 'Owner' from owner_open_orgs() o
$$;

create or replace function public.my_orgs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select org_id from my_memberships()
$$;

-- Owner / Organization Admin
create or replace function public.admin_orgs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select org_id from my_memberships() where role in ('Owner','Organization Admin')
$$;

-- roles that see AND edit the whole academy
create or replace function public.wide_orgs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select org_id from my_memberships() where role in ('Owner','Organization Admin','Head Coach','Staff Manager')
$$;

-- staff who can change data (everyone except Athlete, Parent, Viewer)
create or replace function public.staff_orgs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select org_id from my_memberships() where role not in ('Athlete','Parent','Viewer')
$$;

-- staff + Viewer (can READ staff-only academy lists such as programs)
create or replace function public.read_staff_orgs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select org_id from my_memberships() where role not in ('Athlete','Parent')
$$;

-- fees: admins + Staff Manager
create or replace function public.fee_orgs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select org_id from my_memberships() where role in ('Owner','Organization Admin','Staff Manager')
$$;

-- teams I am staff on (only in academies where I am active)
create or replace function public.my_staff_teams() returns setof uuid
language sql stable security definer set search_path = public as $$
  select ts.team_id from team_staff ts
   where ts.user_id = auth.uid() and ts.org_id in (select org_id from my_memberships() where role not in ('Athlete','Parent'))
$$;

-- athletes my login is linked to (Athlete = self, Parent = children)
create or replace function public.linked_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.athlete_id from athlete_links l
   where l.user_id = auth.uid() and l.status = 'Active' and l.org_id in (select my_orgs())
$$;

-- every athlete I may READ
create or replace function public.visible_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select wide_orgs())
  union
  select tm.athlete_id from team_members tm where tm.team_id in (select my_staff_teams())
  union
  select ca.athlete_id from coach_assignments ca
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select read_staff_orgs())
  union
  select linked_athletes()
$$;

-- every athlete whose data I may CHANGE (staff only, never Viewer / Athlete / Parent)
create or replace function public.editable_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select wide_orgs())
  union
  select tm.athlete_id from team_members tm
    join team_staff ts on ts.team_id = tm.team_id and ts.user_id = auth.uid()
   where ts.org_id in (select staff_orgs())
  union
  select ca.athlete_id from coach_assignments ca
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select staff_orgs())
$$;

revoke all on function public.my_memberships() from public, anon;
do $$
declare f text;
begin
  foreach f in array array['is_platform_admin()','is_platform_owner()','real_memberships()','owner_open_orgs()','my_memberships()','my_orgs()','admin_orgs()','wide_orgs()','staff_orgs()',
                           'read_staff_orgs()','fee_orgs()','my_staff_teams()','linked_athletes()','visible_athletes()',
                           'editable_athletes()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2) Turn RLS on everywhere, and start from "nobody sees anything"
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profiles','platform_admins','organizations','org_members','invites','teams','athletes',
                           'team_members','team_staff','coach_assignments','athlete_links','test_results','payments',
                           'athlete_records','org_records','org_settings','owner_access','audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- drop every policy of these tables so the file can be re-run cleanly
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies
            where schemaname = 'public'
              and tablename in ('profiles','platform_admins','organizations','org_members','invites','teams','athletes',
                                'team_members','team_staff','coach_assignments','athlete_links','test_results','payments',
                                'athlete_records','org_records','org_settings','owner_access','audit_log') loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 3) Policies
-- ---------------------------------------------------------------------

-- profiles: yourself, or an admin of an academy you belong to
create policy prof_read on public.profiles for select to authenticated
  using (id = auth.uid()
         or exists (select 1 from org_members m where m.user_id = profiles.id and m.org_id in (select admin_orgs())));
create policy prof_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- platform_admins: only platform admins see the list; nobody changes it from the app
create policy pa_read on public.platform_admins for select to authenticated using (is_platform_admin());

-- organizations
create policy org_read on public.organizations for select to authenticated
  using (id in (select my_orgs()) or is_platform_admin());
create policy org_insert on public.organizations for insert to authenticated
  with check (is_platform_admin());
create policy org_update on public.organizations for update to authenticated
  using (id in (select admin_orgs()) or is_platform_admin())
  with check (id in (select admin_orgs()) or is_platform_admin());

-- org_members: own row; whole list for wide roles; others see the STAFF list (names only)
create policy mem_read on public.org_members for select to authenticated
  using (user_id = auth.uid()
         or org_id in (select wide_orgs())
         or (org_id in (select my_orgs()) and role not in ('Athlete','Parent')));
create policy mem_insert on public.org_members for insert to authenticated
  with check (org_id in (select admin_orgs()));
create policy mem_update on public.org_members for update to authenticated
  using (org_id in (select admin_orgs())) with check (org_id in (select admin_orgs()));
create policy mem_delete on public.org_members for delete to authenticated
  using (org_id in (select admin_orgs()));

-- invites: whole-academy roles manage them
create policy inv_all on public.invites for all to authenticated
  using (org_id in (select wide_orgs()))
  with check (org_id in (select wide_orgs())
              and (role not in ('Organization Admin') or org_id in (select admin_orgs())));

-- teams: every member can see team names of their academy; wide roles edit
create policy team_read on public.teams for select to authenticated
  using (org_id in (select my_orgs()));
create policy team_write on public.teams for all to authenticated
  using (org_id in (select wide_orgs())) with check (org_id in (select wide_orgs()));

-- athletes
create policy ath_read on public.athletes for select to authenticated
  using (id in (select visible_athletes())
         or (created_by = auth.uid() and org_id in (select staff_orgs())));   -- lets the app get the new row back right after "Add athlete"
create policy ath_insert on public.athletes for insert to authenticated
  with check (org_id in (select staff_orgs()));
create policy ath_update on public.athletes for update to authenticated
  using (id in (select editable_athletes())) with check (id in (select editable_athletes()));
create policy ath_delete on public.athletes for delete to authenticated
  using (org_id in (select admin_orgs()));

-- team_members: see it if you see the athlete; wide roles, or staff of that team for athletes they can edit
create policy tm_read on public.team_members for select to authenticated
  using (athlete_id in (select visible_athletes()));
create policy tm_write on public.team_members for all to authenticated
  using (org_id in (select wide_orgs())
         or (team_id in (select my_staff_teams()) and athlete_id in (select editable_athletes())))
  with check (org_id in (select wide_orgs())
              or (team_id in (select my_staff_teams()) and athlete_id in (select editable_athletes())));

-- team_staff
create policy ts_read on public.team_staff for select to authenticated
  using (user_id = auth.uid() or org_id in (select read_staff_orgs()));
create policy ts_write on public.team_staff for all to authenticated
  using (org_id in (select wide_orgs())) with check (org_id in (select wide_orgs()));

-- coach_assignments
create policy ca_read on public.coach_assignments for select to authenticated
  using (coach_id = auth.uid() or org_id in (select wide_orgs()));
create policy ca_write on public.coach_assignments for all to authenticated
  using (org_id in (select wide_orgs())) with check (org_id in (select wide_orgs()));

-- athlete_links
create policy al_read on public.athlete_links for select to authenticated
  using (user_id = auth.uid() or org_id in (select wide_orgs()));
create policy al_write on public.athlete_links for all to authenticated
  using (org_id in (select wide_orgs())) with check (org_id in (select wide_orgs()));

-- test_results: read = visible athletes; change = staff who can edit that athlete
create policy tr_read on public.test_results for select to authenticated
  using (athlete_id in (select visible_athletes()));
create policy tr_write on public.test_results for all to authenticated
  using (athlete_id in (select editable_athletes()))
  with check (athlete_id in (select editable_athletes()));

-- athlete_records: same, plus athletes/parents may add and fix their OWN self-logs (meal, RPE, wellness, HR …)
create policy ar_read on public.athlete_records for select to authenticated
  using (athlete_id in (select visible_athletes()));
create policy ar_insert on public.athlete_records for insert to authenticated
  with check (athlete_id in (select editable_athletes())
              or (created_by = auth.uid() and kind = any (self_log_kinds()) and athlete_id in (select linked_athletes())));
create policy ar_update on public.athlete_records for update to authenticated
  using (athlete_id in (select editable_athletes())
         or (created_by = auth.uid() and kind = any (self_log_kinds()) and athlete_id in (select linked_athletes())))
  with check (athlete_id in (select editable_athletes())
              or (created_by = auth.uid() and kind = any (self_log_kinds()) and athlete_id in (select linked_athletes())));
create policy ar_delete on public.athlete_records for delete to authenticated
  using (athlete_id in (select editable_athletes())
         or (created_by = auth.uid() and kind = any (self_log_kinds()) and athlete_id in (select linked_athletes())));

-- payments: fee roles of the academy, and the athlete/parent for their own fees (read only)
create policy pay_read on public.payments for select to authenticated
  using (org_id in (select fee_orgs()) or athlete_id in (select linked_athletes()));
create policy pay_write on public.payments for all to authenticated
  using (org_id in (select fee_orgs())) with check (org_id in (select fee_orgs()));

-- org_records: staff (and Viewer) read staff lists; every member reads 'members' lists; staff change them
create policy or_read on public.org_records for select to authenticated
  using (org_id in (select read_staff_orgs()) or (visibility = 'members' and org_id in (select my_orgs())));
create policy or_write on public.org_records for all to authenticated
  using (org_id in (select staff_orgs())) with check (org_id in (select staff_orgs()));

-- org_settings: staff read; members read the ones marked members_can_read; admins change
create policy os_read on public.org_settings for select to authenticated
  using (org_id in (select read_staff_orgs()) or (members_can_read and org_id in (select my_orgs())));
create policy os_write on public.org_settings for all to authenticated
  using (org_id in (select admin_orgs())) with check (org_id in (select admin_orgs()));

-- owner_access + audit_log: only the BIOMOTOR Owner can read them; nobody can write them
-- directly (only the functions / triggers below do), and nobody can change or delete a log row.
create policy oa_read on public.owner_access for select to authenticated using (is_platform_owner());
create policy al_log_read on public.audit_log for select to authenticated using (is_platform_owner());

-- ---------------------------------------------------------------------
-- 4) Protection triggers
-- ---------------------------------------------------------------------

-- Memberships: only an Owner makes/changes Owners and Organization Admins; nobody changes
-- their own role or status (no self-promotion); an Owner row cannot be removed by others.
create or replace function public.protect_members() returns trigger
language plpgsql security definer set search_path = public as $$
declare me text;
begin
  if auth.uid() is null then return coalesce(new, old); end if;   -- SQL editor / service role
  -- create_academy(): BIOMOTOR staff may add the FIRST Owner of a brand-new, empty academy
  if tg_op = 'INSERT' and new.role = 'Owner' and is_platform_admin()
     and not exists (select 1 from org_members where org_id = new.org_id) then return new; end if;
  select role into me from my_memberships() where org_id = coalesce(new.org_id, old.org_id)
   order by (role = 'Owner') desc limit 1;
  if tg_op in ('UPDATE','DELETE') and old.role = 'Owner' and me is distinct from 'Owner' then
    raise exception 'only an Owner can change an Owner' using errcode = '42501';
  end if;
  if tg_op in ('INSERT','UPDATE') and new.role in ('Owner','Organization Admin') and me is distinct from 'Owner'
     and (tg_op = 'INSERT' or new.role is distinct from old.role) then
    raise exception 'only an Owner can make an Owner or Organization Admin' using errcode = '42501';
  end if;
  if tg_op in ('UPDATE','DELETE') and old.role = 'Organization Admin' and me is distinct from 'Owner'
     and (tg_op = 'DELETE' or new.role is distinct from old.role or new.status is distinct from old.status) then
    raise exception 'only an Owner can change an Organization Admin' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.user_id = auth.uid() and (new.role is distinct from old.role or new.status is distinct from old.status) then
    raise exception 'you cannot change your own role or status' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.user_id is distinct from old.user_id or new.org_id is distinct from old.org_id) then
    raise exception 'membership org/user cannot be changed' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists protect_members on public.org_members;
create trigger protect_members before insert or update or delete on public.org_members
  for each row execute function public.protect_members();

-- Academies: plan, status and slug are set by the BIOMOTOR platform team only (subscription lock)
create or replace function public.protect_orgs() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or is_platform_admin() then return new; end if;
  if new.plan is distinct from old.plan or new.status is distinct from old.status or new.slug is distinct from old.slug then
    raise exception 'plan / status can only be changed by BIOMOTOR' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists protect_orgs on public.organizations;
create trigger protect_orgs before update on public.organizations
  for each row execute function public.protect_orgs();

-- Profiles: email comes from the login and cannot be edited by hand
create or replace function public.protect_profiles() returns trigger
language plpgsql as $$
begin
  if auth.uid() is null then return new; end if;
  new.id := old.id; new.email := old.email; new.created_at := old.created_at;
  return new;
end $$;
drop trigger if exists protect_profiles on public.profiles;
create trigger protect_profiles before update on public.profiles
  for each row execute function public.protect_profiles();

-- A coach who adds a new athlete keeps seeing it (otherwise it would vanish from their view)
create or replace function public.athlete_added() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.org_id not in (select wide_orgs()) then
    insert into coach_assignments (org_id, coach_id, athlete_id, notes)
    values (new.org_id, auth.uid(), new.id, 'Added by this coach');
  end if;
  return new;
end $$;
drop trigger if exists athlete_added on public.athletes;
create trigger athlete_added after insert on public.athletes
  for each row execute function public.athlete_added();

-- New login → profile row only. No role, no academy: they see nothing until an invite is accepted.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, name, email, phone)
  values (new.id,
          coalesce(nullif(new.raw_user_meta_data->>'name',''), new.raw_user_meta_data->>'full_name', ''),
          lower(coalesce(new.email, '')),
          coalesce(new.raw_user_meta_data->>'phone', ''))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Audit: every insert / update / delete the BIOMOTOR Owner makes in an academy they opened
-- (and are not a normal member of) is written to audit_log with the row before and after.
create or replace function public.bm_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare r jsonb := to_jsonb(coalesce(new, old)); o uuid;
begin
  if auth.uid() is null or not is_platform_owner() then return null; end if;
  o := coalesce(r->>'org_id', case when tg_table_name = 'organizations' then r->>'id' end)::uuid;
  if o in (select owner_open_orgs()) and o not in (select org_id from real_memberships()) then
    insert into audit_log (user_id, org_id, action, table_name, row_id, old_data, new_data)
    values (auth.uid(), o, lower(tg_op), tg_table_name,
            coalesce(r->>'id', concat_ws('/', r->>'team_id', r->>'athlete_id', r->>'user_id', r->>'key')),
            case when tg_op <> 'INSERT' then to_jsonb(old) end,
            case when tg_op <> 'DELETE' then to_jsonb(new) end);
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['organizations','org_members','invites','teams','athletes','team_members','team_staff',
                           'coach_assignments','athlete_links','test_results','payments','athlete_records',
                           'org_records','org_settings'] loop
    execute format('drop trigger if exists bm_audit on public.%I', t);
    execute format('create trigger bm_audit after insert or update or delete on public.%I for each row execute function public.bm_audit()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 5) Functions the app will call
-- ---------------------------------------------------------------------

-- BIOMOTOR platform team: create a new academy and make someone (by login email) its Owner
create or replace function public.create_academy(p_name text, p_owner_email text) returns uuid
language plpgsql security definer set search_path = public as $$
declare o uuid; u uuid;
begin
  if not is_platform_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  select id into u from profiles where email = lower(trim(p_owner_email));
  if u is null then raise exception 'that email has not signed up yet'; end if;
  insert into organizations (name, created_by) values (p_name, auth.uid()) returning id into o;
  insert into org_members (org_id, user_id, role, status, invited_by) values (o, u, 'Owner', 'Active', auth.uid());
  return o;
end $$;

-- Invite link: the signed-in person joins the academy with the invited role (and athlete link)
create or replace function public.accept_invite(tok text) returns text
language plpgsql security definer set search_path = public as $$
declare inv invites; em text;
begin
  select email into em from profiles where id = auth.uid();
  if em is null then return 'no-profile'; end if;
  select * into inv from invites
   where token = tok and status = 'Pending' and lower(email) = em and expires_on >= (now() at time zone 'Asia/Kolkata')::date
   limit 1;
  if inv.id is null then return 'not-found'; end if;
  insert into org_members (org_id, user_id, role, status, invited_by)
  values (inv.org_id, auth.uid(), inv.role, 'Active', inv.created_by)
  on conflict (org_id, user_id) do update set status = 'Active', role = excluded.role
   where org_members.status in ('Pending','Removed');
  if inv.athlete_id is not null and inv.role in ('Athlete','Parent') then
    insert into athlete_links (org_id, user_id, athlete_id, relation)
    values (inv.org_id, auth.uid(), inv.athlete_id, case when inv.role = 'Athlete' then 'self' else 'parent' end)
    on conflict do nothing;
  end if;
  if inv.athlete_id is not null and inv.coach_id is not null then
    insert into coach_assignments (org_id, coach_id, athlete_id, notes)
    values (inv.org_id, inv.coach_id, inv.athlete_id, 'From invite') on conflict do nothing;
  end if;
  update invites set status = 'Accepted' where id = inv.id;
  return inv.role;
end $$;

-- Team rankings for the athlete portal: names + best score of team-mates, nothing else
-- (no medical, phone, email, dob, payments). Staff get the same for athletes they can see.
create or replace function public.team_rankings(p_test uuid)
returns table (athlete_id uuid, athlete_name text, team_name text, best numeric, test_date date)
language sql stable security definer set search_path = public as $$
  with my_teams as (
    select tm.team_id from team_members tm where tm.athlete_id in (select linked_athletes())
    union select my_staff_teams()
    union select t.id from teams t where t.org_id in (select wide_orgs())
  ), lower_better as (
    select coalesce((data->>'better') = 'Lower', false) lb from org_records where id = p_test
  )
  select a.id, a.name, t.name,
         case when (select lb from lower_better) then min(r.value) else max(r.value) end,
         max(r.test_date)
    from test_results r
    join athletes a on a.id = r.athlete_id and a.deleted_at is null
    join team_members tm on tm.athlete_id = a.id and tm.team_id in (select team_id from my_teams)
    join teams t on t.id = tm.team_id
   where r.test_id = p_test and r.deleted_at is null
   group by a.id, a.name, t.name
$$;

-- BIOMOTOR Owner: open an academy (full Owner rights) for p_minutes (default 60, max 480).
-- No approval from anyone; the opening itself is logged with the reason.
create or replace function public.owner_open_academy(p_org uuid, p_reason text default '', p_minutes int default 60)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare e timestamptz := now() + make_interval(mins => least(greatest(coalesce(p_minutes, 60), 5), 480));
begin
  if not is_platform_owner() then raise exception 'only the BIOMOTOR Owner can open an academy' using errcode = '42501'; end if;
  if not exists (select 1 from organizations where id = p_org) then raise exception 'no such academy'; end if;
  update owner_access set closed_at = now() where user_id = auth.uid() and org_id = p_org and closed_at is null;
  insert into owner_access (org_id, user_id, reason, expires_at) values (p_org, auth.uid(), coalesce(p_reason, ''), e);
  insert into audit_log (user_id, org_id, action, reason, new_data)
  values (auth.uid(), p_org, 'open', coalesce(p_reason, ''), jsonb_build_object('expires_at', e));
  return e;
end $$;

create or replace function public.owner_close_academy(p_org uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  update owner_access set closed_at = now() where user_id = auth.uid() and org_id = p_org and closed_at is null;
  insert into audit_log (user_id, org_id, action) values (auth.uid(), p_org, 'close');
end $$;

-- The app calls this when the Owner opens a page of another academy, so the log also says
-- WHAT was looked at (e.g. 'athlete profile: Rohan', 'payments list').
create or replace function public.owner_log_view(p_org uuid, p_what text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_org not in (select owner_open_orgs()) then raise exception 'open the academy first' using errcode = '42501'; end if;
  if p_org in (select org_id from real_memberships()) then return; end if;
  insert into audit_log (user_id, org_id, action, table_name, reason) values (auth.uid(), p_org, 'view', '', left(coalesce(p_what, ''), 300));
end $$;

-- "What can I see?" – for the app's Settings → Access page and for testing
create or replace function public.my_access() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'user', auth.uid(),
    'platform_admin', is_platform_admin(),
    'platform_owner', is_platform_owner(),
    'open_academies', coalesce((select jsonb_agg(o) from owner_open_orgs() o), '[]'),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('org', org_id, 'role', role)) from my_memberships()), '[]'),
    'visible_athletes', (select count(*) from visible_athletes()),
    'editable_athletes', (select count(*) from editable_athletes()))
$$;

do $$
declare f text;
begin
  foreach f in array array['create_academy(text,text)','accept_invite(text)','team_rankings(uuid)','my_access()',
                           'owner_open_academy(uuid,text,integer)','owner_close_academy(uuid)','owner_log_view(uuid,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 6) Table access for signed-in users (RLS above decides which ROWS)
-- ---------------------------------------------------------------------
grant usage on schema public to authenticated;
grant select, update                 on public.profiles          to authenticated;
grant select                         on public.platform_admins   to authenticated;
grant select                         on public.owner_access, public.audit_log to authenticated;
revoke insert, update, delete, truncate on public.owner_access, public.audit_log from authenticated, anon;
grant select, insert, update         on public.organizations     to authenticated;
grant select, insert, update, delete on public.org_members, public.invites, public.teams, public.athletes,
                                        public.team_members, public.team_staff, public.coach_assignments,
                                        public.athlete_links, public.test_results, public.payments,
                                        public.athlete_records, public.org_records, public.org_settings
                                     to authenticated;

-- ---------------------------------------------------------------------
-- 7) Live updates (Supabase Realtime respects RLS: each device only hears its own rows)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['athletes','teams','team_members','test_results','athlete_records','org_records','org_settings'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- FIRST TIME on the test project (SQL Editor, after you have signed up once):
--   insert into public.platform_admins (user_id, level)
--     select id, 'owner' from auth.users where lower(email) = '<your login email>';
--   -- other BIOMOTOR staff later:  ... values (<their id>, 'staff')
--   -- then, signed in to the app as that user:  select create_academy('BIOMOTOR Demo', '<owner email>');
-- ---------------------------------------------------------------------


-- ======================================================================
-- 04_storage.sql
-- ======================================================================
-- =====================================================================
--  BIOMOTOR – Stage 1 · video storage per academy  (TEST Supabase project ONLY)
--  Run after 02_rls.sql. Every clip path starts with the academy id:
--      <org_id>/live/<code>/cam1-<time>.webm
--  so academy A can never list, read or delete academy B's clips.
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit)
values ('motion-lab', 'motion-lab', false, 104857600)      -- private, 100 MB per clip
on conflict (id) do nothing;

drop policy if exists "motion-lab: academy upload" on storage.objects;
drop policy if exists "motion-lab: academy read"   on storage.objects;
drop policy if exists "motion-lab: academy delete" on storage.objects;

-- folder name must be a valid uuid of an academy you are active in
create or replace function public.path_org(p text) returns uuid
language sql immutable as $$
  select case when (storage.foldername(p))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then ((storage.foldername(p))[1])::uuid end
$$;

create policy "motion-lab: academy upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'motion-lab' and public.path_org(name) in (select public.my_orgs()));
create policy "motion-lab: academy read" on storage.objects for select to authenticated
  using (bucket_id = 'motion-lab' and public.path_org(name) in (select public.my_orgs()));
create policy "motion-lab: academy delete" on storage.objects for delete to authenticated
  using (bucket_id = 'motion-lab' and public.path_org(name) in (select public.my_orgs())
         and (public.path_org(name) in (select public.staff_orgs()) or owner = auth.uid()));


-- ======================================================================
-- 05_import.sql
-- ======================================================================
-- =====================================================================
-- BIOMOTOR Stage 2: copy one old org_data backup into the new tables
-- Run AFTER 01_schema.sql, 02_rls.sql, 04_storage.sql.  TEST project only.
--
-- How it works
--   1. The backup file (Settings > Export All Data, the .shubham file) is uploaded as ONE row
--      into legacy_import (the tool/stage2-import.mjs script does this).
--   2. bm_import_legacy(import_id, owner_email) copies it into the new tables and returns a
--      report: for every old collection, how many records were in the backup, how many were
--      copied and how many were skipped (with the reason kept in legacy_skipped).
--   3. Running it again with the same backup updates the same academy. Nothing is duplicated.
--   4. People who have no login in this project yet get an invite. When they sign up later,
--      run bm_link_legacy_people(import_id) again to add their coach / parent / team links.
--
-- Nothing here reads or writes the old org_data table. The backup row stays in legacy_import,
-- so nothing is lost even for collections that are only moved in Stage 4.
-- Only the SQL Editor or the service_role key can run these functions. App users cannot.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Staging tables (RLS on, no policies = no app user can read them)
-- ---------------------------------------------------------------------
create table if not exists public.legacy_import (
  id          uuid primary key default gen_random_uuid(),
  file_name   text not null default '',
  file_sha256 text unique,                           -- same backup again = same row, same academy
  payload     jsonb not null,
  org_id      uuid references public.organizations(id) on delete set null,
  uploaded_at timestamptz not null default now(),
  imported_at timestamptz
);
create table if not exists public.legacy_import_report (
  import_id    uuid not null references public.legacy_import(id) on delete cascade,
  collection   text not null,
  target       text not null,
  source_count int  not null default 0,
  copied       int  not null default 0,
  skipped      int  not null default 0,
  note         text not null default '',
  primary key (import_id, collection, target)
);
create table if not exists public.legacy_skipped (
  id          bigint generated always as identity primary key,
  import_id   uuid not null references public.legacy_import(id) on delete cascade,
  collection  text not null,
  legacy_id   text,
  reason      text not null,
  record      jsonb
);
alter table public.legacy_import        enable row level security;
alter table public.legacy_import_report enable row level security;
alter table public.legacy_skipped       enable row level security;
revoke all on public.legacy_import, public.legacy_import_report, public.legacy_skipped from anon, authenticated;

-- Old ids for the tables that did not have legacy_id yet (so a second run updates, not duplicates)
alter table public.payments add column if not exists legacy_id text;
alter table public.invites  add column if not exists legacy_id text;
create unique index if not exists payments_legacy     on public.payments (org_id, legacy_id)     where legacy_id is not null;
create unique index if not exists test_results_legacy on public.test_results (org_id, legacy_id) where legacy_id is not null;
create unique index if not exists invites_legacy      on public.invites (org_id, legacy_id)      where legacy_id is not null;

-- ---------------------------------------------------------------------
-- 2) Small helpers: never fail on a bad date or number, just give null
-- ---------------------------------------------------------------------
create or replace function public.bm_try_date(t text) returns date
language plpgsql immutable as $$
begin
  if t is null or t !~ '^\d{4}-\d{2}-\d{2}' then return null; end if;
  return left(t, 10)::date;
exception when others then return null;
end $$;

create or replace function public.bm_try_num(t text) returns numeric
language plpgsql immutable as $$
begin
  if t is null or btrim(t) = '' then return null; end if;
  return btrim(t)::numeric;
exception when others then return null;
end $$;

-- old record id; records without one get a stable id from their content
create or replace function public.bm_legacy_key(e jsonb) returns text
language sql immutable as $$
  select coalesce(nullif(case when jsonb_typeof(e) = 'object' then e->>'id' end, ''), 'h:' || md5(e::text))
$$;

-- old collection name -> kind in the new tables
create or replace function public.bm_legacy_kind(c text) returns text
language sql immutable as $$
  select case c
    when 'testlib' then 'test'          when 'sessions' then 'session'   when 'programs' then 'program'
    when 'events' then 'event'          when 'weighins' then 'weighin'   when 'speed' then 'sprint'
    when 'lifts' then 'lift'            when 'workouts' then 'workout'   when 'assignments' then 'assignment'
    when 'loadLogs' then 'load'         when 'loadWell' then 'wellness'  when 'hrSessions' then 'hr'
    when 'hrvTests' then 'hrv'          when 'checkins' then 'checkin'   when 'submissions' then 'submission'
    when 'vbNotes' then 'vbNote'        else c end
$$;

-- ---------------------------------------------------------------------
-- 3) People: members, invites, coach / team / parent links.
--    Safe to run again any time (for example after more people sign up).
-- ---------------------------------------------------------------------
create or replace function public.bm_link_legacy_people(p_import uuid)
returns setof public.legacy_import_report
language plpgsql security definer set search_path = public as $$
declare
  v_org uuid; p jsonb; v_owner uuid; n_src int; n1 int; n2 int; n3 int;
begin
  if auth.uid() is not null then
    raise exception 'run this from the SQL Editor or with the service_role key only' using errcode = '42501';
  end if;
  select l.org_id, l.payload into v_org, p from legacy_import l where l.id = p_import;
  if v_org is null then raise exception 'run bm_import_legacy first'; end if;
  select user_id into v_owner from org_members where org_id = v_org and role = 'Owner' order by joined_at limit 1;

  -- old users -> email, role, status (one row per old user id)
  create temp table if not exists _lu (legacy_id text, email text, name text, role text, status text, athlete text) on commit drop;
  truncate _lu;
  insert into _lu
  select u->>'id', lower(btrim(coalesce(u->>'email',''))), coalesce(u->>'name',''),
         case when u->>'role' = any (bm_roles()) then u->>'role' else 'Viewer' end,
         coalesce(u->>'status',''), nullif(u->>'athlete','')
    from jsonb_array_elements(coalesce(p->'users','[]'::jsonb)) u
   where jsonb_typeof(u) = 'object';
  get diagnostics n_src = row_count;

  -- a) people who already have a login here -> member of the academy (existing membership is kept)
  insert into org_members (org_id, user_id, role, status, display_name, invited_by)
  select distinct on (au.id) v_org, au.id, lu.role,
         case lu.status when 'Active' then 'Active' when 'Invited' then 'Pending' when 'Pending' then 'Pending' else 'Disabled' end,
         lu.name, v_owner
    from _lu lu join auth.users au on lower(au.email) = lu.email
   where lu.email <> ''
  on conflict (org_id, user_id) do update set display_name = excluded.display_name
    where btrim(org_members.display_name) = '' and btrim(excluded.display_name) <> '';   -- only fills an empty name

  -- b) people with an email but no login yet -> invite (Owner role cannot be invited: listed in the report)
  insert into invites (org_id, email, role, athlete_id, created_by, legacy_id)
  select v_org, lu.email, lu.role,
         (select a.id from athletes a where a.org_id = v_org and a.legacy_id = lu.athlete),
         v_owner, 'user:' || lu.legacy_id
    from _lu lu
   where lu.email <> '' and lu.role <> 'Owner'
     and not exists (select 1 from auth.users au where lower(au.email) = lu.email)
     and not exists (select 1 from invites x where x.org_id = v_org and x.email = lu.email and x.legacy_id not like 'user:%')
  on conflict (org_id, legacy_id) where legacy_id is not null do nothing;

  -- a2) an invite made for an old user is done once that person is a member
  update invites i set status = 'Accepted'
   where i.org_id = v_org and i.status = 'Pending' and i.legacy_id like 'user:%'
     and exists (select 1 from auth.users au join org_members m on m.user_id = au.id and m.org_id = v_org
                  where lower(au.email) = i.email);

  -- c) coach -> athlete (coachAsg), only when the coach is a member here
  insert into coach_assignments (org_id, coach_id, athlete_id, status, notes, assigned_on)
  select v_org, m.user_id, a.id,
         case when c->>'status' = 'Archived' then 'Archived' else 'Active' end,
         coalesce(c->>'notes',''), coalesce(bm_try_date(c->>'date'), current_date)
    from jsonb_array_elements(coalesce(p->'coachAsg','[]'::jsonb)) c
    join _lu lu on lu.legacy_id = c->>'coach'
    join auth.users au on lower(au.email) = lu.email and lu.email <> ''
    join org_members m on m.org_id = v_org and m.user_id = au.id
    join athletes a on a.org_id = v_org and a.legacy_id = c->>'athlete'
   where not exists (select 1 from coach_assignments x where x.org_id = v_org and x.coach_id = m.user_id and x.athlete_id = a.id);

  -- d) team lead -> team_staff
  insert into team_staff (org_id, team_id, user_id)
  select v_org, t.id, m.user_id
    from jsonb_array_elements(coalesce(p->'teams','[]'::jsonb)) tj
    join teams t on t.org_id = v_org and t.legacy_id = tj->>'id'
    join _lu lu on lu.legacy_id = tj->>'lead'
    join auth.users au on lower(au.email) = lu.email and lu.email <> ''
    join org_members m on m.org_id = v_org and m.user_id = au.id
  on conflict do nothing;

  -- e) athlete self links + parent links (athLinks, parentLinks, and users with an athlete id)
  insert into athlete_links (org_id, user_id, athlete_id, relation, status)
  select distinct v_org, au.id, a.id, x.rel, 'Active'
    from (
      select l->>'user' uid, l->>'athlete' ath,
             case when l->>'rel' in ('parent','guardian') then l->>'rel' else 'self' end rel, l->>'status' st
        from jsonb_array_elements(coalesce(p->'athLinks','[]'::jsonb)) l
      union all
      select l->>'user', l->>'athlete',
             case when l->>'rel' = 'guardian' then 'guardian' else 'parent' end, l->>'status'
        from jsonb_array_elements(coalesce(p->'parentLinks','[]'::jsonb)) l
      union all
      select lu.legacy_id, lu.athlete, case when lu.role = 'Parent' then 'parent' else 'self' end, 'Active'
        from _lu lu where lu.athlete is not null and lu.role in ('Athlete','Parent')
    ) x
    join _lu lu on lu.legacy_id = x.uid
    join auth.users au on lower(au.email) = lu.email and lu.email <> ''
    join athletes a on a.org_id = v_org and a.legacy_id = x.ath
   where coalesce(x.st,'Active') <> 'Archived'
     and not exists (select 1 from athlete_links y where y.user_id = au.id and y.athlete_id = a.id and y.relation = x.rel);

  -- report
  select count(*) into n1 from _lu lu join auth.users au on lower(au.email) = lu.email
   where lu.email <> '' and exists (select 1 from org_members m where m.org_id = v_org and m.user_id = au.id);
  select count(*) into n2 from _lu lu
   where lu.email <> '' and lu.role <> 'Owner'
     and not exists (select 1 from auth.users au where lower(au.email) = lu.email)
     and exists (select 1 from invites i where i.org_id = v_org and i.email = lu.email);
  select count(*) into n3 from _lu where email = '' or (role = 'Owner' and not exists (select 1 from auth.users au where lower(au.email) = _lu.email));
  delete from legacy_import_report where import_id = p_import and collection in ('users','coachAsg','athLinks','parentLinks','teams.lead');
  insert into legacy_import_report values
    (p_import, 'users', 'org_members + invites', n_src, n1 + n2, n3,
     n1 || ' member, ' || n2 || ' invite (no login yet), ' || n3 || ' no email / second Owner (add by hand)');
  insert into legacy_import_report
  select p_import, 'coachAsg', 'coach_assignments', jsonb_array_length(coalesce(p->'coachAsg','[]'::jsonb)),
         (select count(*) from coach_assignments where org_id = v_org),
         greatest(jsonb_array_length(coalesce(p->'coachAsg','[]'::jsonb)) - (select count(*) from coach_assignments where org_id = v_org), 0),
         'skipped = coach has no login yet. Run bm_link_legacy_people again after sign-up';
  insert into legacy_import_report
  select p_import, 'athLinks', 'athlete_links',
         jsonb_array_length(coalesce(p->'athLinks','[]'::jsonb)) + jsonb_array_length(coalesce(p->'parentLinks','[]'::jsonb)),
         (select count(*) from athlete_links where org_id = v_org),
         greatest(jsonb_array_length(coalesce(p->'athLinks','[]'::jsonb)) + jsonb_array_length(coalesce(p->'parentLinks','[]'::jsonb))
                  - (select count(*) from athlete_links where org_id = v_org), 0),
         'athLinks + parentLinks. skipped = no login yet. Run again after sign-up';
  return query select * from legacy_import_report where import_id = p_import order by collection, target;
end $$;

-- ---------------------------------------------------------------------
-- 4) The copy itself
-- ---------------------------------------------------------------------
create or replace function public.bm_import_legacy(p_import uuid, p_owner_email text, p_org uuid default null)
returns setof public.legacy_import_report
language plpgsql security definer set search_path = public as $$
declare
  p jsonb; v_org uuid; v_owner uuid; k text; v jsonb; e jsonb; v_kind text; n int; n_src int; n_ok int;
  -- handled by name below; everything else goes through the general rules
  c_people   text[] := array['users','invites','teams','athletes','coachAsg','athLinks','parentLinks'];
  c_skip     text[] := array['profile','__sc'];                                     -- this device only
  c_stage4   text[] := array['messages','motionAccess','motionUsage'];              -- messaging / billing
  c_settings text[] := array['org','brand','meta','defaults','anCfg','subs','motionPrefs','ppdTpl',
                             'fcNormEdits','fcNormCustom','motionCompute','xp'];
  c_orglist  text[] := array['testlib','sessions','programs','events','facilities','equipment','protocols',
                             'exlib','goalTpls','imports','imMaps','tickets','schedule','medDoctors','nutFoods',
                             'fitConsults','pdPrograms','sportTests'];
  c_members  text[] := array['test','event','schedule','session'];                  -- athletes may read these
begin
  if auth.uid() is not null then
    raise exception 'run this from the SQL Editor or with the service_role key only' using errcode = '42501';
  end if;
  select payload, coalesce(p_org, org_id) into p, v_org from legacy_import where id = p_import;
  if p is null then raise exception 'legacy_import row % not found', p_import; end if;
  if jsonb_typeof(p->'athletes') is distinct from 'array' or jsonb_typeof(p->'org') is distinct from 'object' then
    raise exception 'this is not a BIOMOTOR backup (org / athletes missing)';
  end if;
  select id into v_owner from auth.users where lower(email) = lower(btrim(p_owner_email));
  if v_owner is null then
    raise exception 'no login with email % in this project: sign up in the app first', p_owner_email;
  end if;

  -- academy (created once, then reused)
  if v_org is null then
    insert into organizations (name, plan, created_by)
    values (coalesce(nullif(btrim(p->'org'->>'name'),''), 'Imported academy'),
            coalesce(nullif(p->'meta'->>'plan',''), 'Starter'), v_owner)
    returning id into v_org;
  end if;
  update legacy_import set org_id = v_org, imported_at = now() where id = p_import;
  insert into org_members (org_id, user_id, role, status, display_name)
  values (v_org, v_owner, 'Owner', 'Active', coalesce((select name from profiles where id = v_owner), ''))
  on conflict (org_id, user_id) do update set role = 'Owner', status = 'Active';
  delete from legacy_import_report where import_id = p_import;
  delete from legacy_skipped where import_id = p_import;

  -- teams
  insert into teams (org_id, legacy_id, name, sport, age_group, training_group, notes, data)
  select v_org, bm_legacy_key(t), coalesce(nullif(btrim(t->>'name'),''), '(no name)'),
         coalesce(t->>'sport',''), coalesce(t->>'ageGroup',''), coalesce(t->>'group',''), coalesce(t->>'notes',''),
         t - array['id','name','sport','ageGroup','group','notes','members']
    from jsonb_array_elements(coalesce(p->'teams','[]'::jsonb)) t where jsonb_typeof(t) = 'object'
  on conflict (org_id, legacy_id) do update
     set name = excluded.name, sport = excluded.sport, age_group = excluded.age_group,
         training_group = excluded.training_group, notes = excluded.notes, data = excluded.data;
  insert into legacy_import_report
  select p_import, 'teams', 'teams', jsonb_array_length(coalesce(p->'teams','[]'::jsonb)),
         (select count(*) from teams where org_id = v_org and legacy_id is not null), 0, '';

  -- athletes
  insert into athletes (org_id, legacy_id, name, sport, position, pos_group, school, batch_year, dob, gender,
                        height_cm, email, phone, parent_name, parent_phone, parent_email, status, medical, notes, data)
  select v_org, bm_legacy_key(a), coalesce(nullif(btrim(a->>'name'),''), '(no name)'),
         coalesce(a->>'sport',''), coalesce(a->>'position',''), coalesce(a->>'posGroup',''), coalesce(a->>'school',''),
         bm_try_num(a->>'year')::int, bm_try_date(a->>'dob'), coalesce(a->>'gender',''), bm_try_num(a->>'height'),
         coalesce(a->>'email',''), coalesce(a->>'phone',''), coalesce(a->>'parent',''),
         coalesce(a->>'parentPhone',''), coalesce(a->>'parentEmail',''),
         case when a->>'status' in ('Active','Injured','Inactive','Archived') then a->>'status' else 'Active' end,
         coalesce(a->>'medical',''), coalesce(a->>'notes',''),
         (a - array['id','name','sport','position','posGroup','school','year','dob','gender','height','email','phone',
                    'parent','parentPhone','parentEmail','status','medical','notes'])
           || case when a->>'status' in ('Active','Injured','Inactive','Archived') or a->>'status' is null then '{}'::jsonb
                   else jsonb_build_object('legacy_status', a->>'status') end
    from jsonb_array_elements(p->'athletes') a where jsonb_typeof(a) = 'object'
  on conflict (org_id, legacy_id) do update
     set name = excluded.name, sport = excluded.sport, position = excluded.position, pos_group = excluded.pos_group,
         school = excluded.school, batch_year = excluded.batch_year, dob = excluded.dob, gender = excluded.gender,
         height_cm = excluded.height_cm, email = excluded.email, phone = excluded.phone,
         parent_name = excluded.parent_name, parent_phone = excluded.parent_phone, parent_email = excluded.parent_email,
         status = excluded.status, medical = excluded.medical, notes = excluded.notes, data = excluded.data;
  insert into legacy_import_report
  select p_import, 'athletes', 'athletes', jsonb_array_length(p->'athletes'),
         (select count(*) from athletes where org_id = v_org and legacy_id is not null), 0, '';

  -- team membership: athlete.team and team.members[]
  insert into team_members (org_id, team_id, athlete_id)
  select distinct v_org, t.id, a.id
    from (select x->>'team' tid, x->>'id' aid from jsonb_array_elements(p->'athletes') x
          union all
          select tj->>'id', m #>> '{}' from jsonb_array_elements(coalesce(p->'teams','[]'::jsonb)) tj,
                 jsonb_array_elements(case when jsonb_typeof(tj->'members') = 'array' then tj->'members' else '[]'::jsonb end) m) s
    join teams t on t.org_id = v_org and t.legacy_id = s.tid
    join athletes a on a.org_id = v_org and a.legacy_id = s.aid
  on conflict do nothing;

  -- academy lists first (results point to tests and sessions)
  foreach k in array c_orglist loop
    v := p->k;
    continue when v is null;
    v_kind := bm_legacy_kind(k);
    if jsonb_typeof(v) <> 'array' then
      insert into org_settings (org_id, key, value) values (v_org, k, v)
      on conflict (org_id, key) do update set value = excluded.value;
      insert into legacy_import_report values (p_import, k, 'org_settings', 1, 1, 0, 'not a list, stored as one object');
      continue;
    end if;
    insert into org_records (org_id, kind, name, record_date, team_id, visibility, legacy_id, data)
    select v_org, v_kind,
           coalesce(x->>'name', x->>'title', x->>'subject', x->>'drill', ''),
           bm_try_date(coalesce(x->>'date', x->>'start', x->>'at')),
           (select t.id from teams t where t.org_id = v_org and t.legacy_id = x->>'team'),
           case when v_kind = any (c_members) then 'members' else 'staff' end,
           bm_legacy_key(x), x
      from jsonb_array_elements(v) x
    on conflict (org_id, kind, legacy_id) where legacy_id is not null do update
       set name = excluded.name, record_date = excluded.record_date, team_id = excluded.team_id,
           visibility = excluded.visibility, data = excluded.data;
    insert into legacy_import_report
    select p_import, k, 'org_records (' || v_kind || ')', jsonb_array_length(v),
           (select count(*) from org_records where org_id = v_org and kind = v_kind), 0, '';
  end loop;

  -- test results
  v := coalesce(p->'results', '[]'::jsonb);
  insert into legacy_skipped (import_id, collection, legacy_id, reason, record)
  select p_import, 'results', bm_legacy_key(r),
         case when not exists (select 1 from athletes a where a.org_id = v_org and a.legacy_id = r->>'athlete')
              then 'athlete not found' else 'value is not a number' end, r
    from jsonb_array_elements(v) r
   where not exists (select 1 from athletes a where a.org_id = v_org and a.legacy_id = r->>'athlete')
      or bm_try_num(r->>'value') is null;
  get diagnostics n = row_count;
  insert into test_results (org_id, athlete_id, test_id, session_id, value, test_date, legacy_id, data)
  select v_org, a.id,
         (select o.id from org_records o where o.org_id = v_org and o.kind = 'test' and o.legacy_id = r->>'test'),
         (select o.id from org_records o where o.org_id = v_org and o.kind = 'session' and o.legacy_id = r->>'session'),
         bm_try_num(r->>'value'), coalesce(bm_try_date(r->>'date'), current_date), bm_legacy_key(r),
         r - array['id','athlete','value','date']
    from jsonb_array_elements(v) r
    join athletes a on a.org_id = v_org and a.legacy_id = r->>'athlete'
   where bm_try_num(r->>'value') is not null
  on conflict (org_id, legacy_id) where legacy_id is not null do update
     set test_id = excluded.test_id, session_id = excluded.session_id, value = excluded.value,
         test_date = excluded.test_date, data = excluded.data;
  insert into legacy_import_report
  select p_import, 'results', 'test_results', jsonb_array_length(v),
         (select count(*) from test_results where org_id = v_org and legacy_id is not null), n,
         case when n > 0 then 'skipped: reason in legacy_skipped' else '' end;

  -- payments / fees
  v := coalesce(p->'payments', '[]'::jsonb);
  insert into legacy_skipped (import_id, collection, legacy_id, reason, record)
  select p_import, 'payments', bm_legacy_key(r), 'athlete not found', r
    from jsonb_array_elements(v) r
   where not exists (select 1 from athletes a where a.org_id = v_org and a.legacy_id = r->>'athlete');
  get diagnostics n = row_count;
  insert into payments (org_id, athlete_id, amount, paid_on, status, legacy_id, data)
  select v_org, a.id, coalesce(bm_try_num(r->>'amount'), 0),
         coalesce(bm_try_date(r->>'paidOn'), bm_try_date(r->>'paid'),
                  case when r->>'status' = 'Paid' then bm_try_date(r->>'date') end),
         coalesce(nullif(r->>'status',''), 'Due'), bm_legacy_key(r), r - array['id','athlete','amount','status']
    from jsonb_array_elements(v) r
    join athletes a on a.org_id = v_org and a.legacy_id = r->>'athlete'
  on conflict (org_id, legacy_id) where legacy_id is not null do update
     set amount = excluded.amount, paid_on = excluded.paid_on, status = excluded.status, data = excluded.data;
  insert into legacy_import_report
  select p_import, 'payments', 'payments', jsonb_array_length(v),
         (select count(*) from payments where org_id = v_org and legacy_id is not null), n,
         case when n > 0 then 'skipped: reason in legacy_skipped' else '' end;

  -- settings objects (brand and the academy profile can be read by athletes for the portal)
  foreach k in array c_settings loop
    continue when p->k is null;
    insert into org_settings (org_id, key, value, members_can_read)
    values (v_org, k, p->k, k in ('brand','org'))
    on conflict (org_id, key) do update set value = excluded.value, members_can_read = excluded.members_can_read;
    insert into legacy_import_report values (p_import, k, 'org_settings', 1, 1, 0, '');
  end loop;

  -- comms: preferences now, threads / announcements in Stage 4
  if jsonb_typeof(p->'comms') = 'object' then
    insert into org_settings (org_id, key, value) values (v_org, 'comms.prefs', coalesce(p->'comms'->'prefs','{}'::jsonb))
    on conflict (org_id, key) do update set value = excluded.value;
    insert into legacy_import_report values (p_import, 'comms', 'org_settings (prefs)', 1, 1, 0,
      'threads / announcements move in Stage 4; kept safe in the backup until then');
  end if;

  -- recruiting: per-athlete profiles -> athlete_records, the rest -> settings
  if jsonb_typeof(p->'rc') = 'object' then
    insert into athlete_records (org_id, athlete_id, kind, record_date, legacy_id, data)
    select v_org, a.id, 'recruiting', current_date, 'prof:' || pr.key, pr.value
      from jsonb_each(case when jsonb_typeof(p->'rc'->'prof') = 'object' then p->'rc'->'prof' else '{}'::jsonb end) pr
      join athletes a on a.org_id = v_org and a.legacy_id = pr.key
    on conflict (org_id, kind, legacy_id) where legacy_id is not null do update set data = excluded.data;
    insert into org_settings (org_id, key, value) values (v_org, 'rc', (p->'rc') - 'prof')
    on conflict (org_id, key) do update set value = excluded.value;
    insert into legacy_import_report
    select p_import, 'rc', 'athlete_records (recruiting) + org_settings',
           (select count(*) from jsonb_object_keys(case when jsonb_typeof(p->'rc'->'prof') = 'object' then p->'rc'->'prof' else '{}'::jsonb end)),
           (select count(*) from athlete_records where org_id = v_org and kind = 'recruiting'), 0, '';
  end if;

  -- everything else, by shape
  for k, v in select * from jsonb_each(p) loop
    continue when k = any (c_people) or k = any (c_skip) or k = any (c_settings) or k = any (c_orglist)
               or k in ('results','payments','comms','rc');
    v_kind := bm_legacy_kind(k);
    if k = any (c_stage4) then
      insert into legacy_import_report values (p_import, k, '(Stage 4)',
        case when jsonb_typeof(v) = 'array' then jsonb_array_length(v) when jsonb_typeof(v) = 'object' then
          (select count(*) from jsonb_object_keys(v)) else 1 end, 0, 0, 'messaging / billing: Stage 4. Kept safe in the backup');
    elsif jsonb_typeof(v) = 'array' then
      -- records that name an athlete -> athlete_records; records with no athlete -> org_records (staff)
      n_src := jsonb_array_length(v);
      insert into legacy_skipped (import_id, collection, legacy_id, reason, record)
      select p_import, k, bm_legacy_key(x), 'athlete not found', x
        from jsonb_array_elements(v) x
       where jsonb_typeof(x) = 'object' and coalesce(x->>'athlete', x->>'aid', '') <> ''
         and not exists (select 1 from athletes a where a.org_id = v_org and a.legacy_id = coalesce(x->>'athlete', x->>'aid'));
      get diagnostics n = row_count;
      insert into athlete_records (org_id, athlete_id, kind, record_date, legacy_id, data)
      select v_org, a.id, v_kind, coalesce(bm_try_date(coalesce(x->>'date', x->>'start', x->>'at')), current_date),
             bm_legacy_key(x), x
        from jsonb_array_elements(v) x
        join athletes a on a.org_id = v_org and a.legacy_id = coalesce(x->>'athlete', x->>'aid')
       where jsonb_typeof(x) = 'object'
      on conflict (org_id, kind, legacy_id) where legacy_id is not null do update
         set record_date = excluded.record_date, data = excluded.data;
      insert into org_records (org_id, kind, name, record_date, visibility, legacy_id, data)
      select v_org, v_kind, coalesce(x->>'name', x->>'title', ''), bm_try_date(coalesce(x->>'date', x->>'at')),
             'staff', bm_legacy_key(x), x
        from jsonb_array_elements(v) x
       where jsonb_typeof(x) <> 'object' or coalesce(x->>'athlete', x->>'aid', '') = ''
      on conflict (org_id, kind, legacy_id) where legacy_id is not null do update
         set name = excluded.name, record_date = excluded.record_date, data = excluded.data;
      n_ok := (select count(*) from athlete_records where org_id = v_org and kind = v_kind)
            + (select count(*) from org_records where org_id = v_org and kind = v_kind);
      insert into legacy_import_report values (p_import, k,
        case when exists (select 1 from org_records where org_id = v_org and kind = v_kind)
              and exists (select 1 from athlete_records where org_id = v_org and kind = v_kind)
             then 'athlete_records + org_records (' || v_kind || ')'
             when exists (select 1 from org_records where org_id = v_org and kind = v_kind)
             then 'org_records (' || v_kind || ')'
             else 'athlete_records (' || v_kind || ')' end,
        n_src, n_ok, n, case when n > 0 then 'skipped: reason in legacy_skipped' else '' end);
    elsif jsonb_typeof(v) = 'object' and exists (select 1 from jsonb_object_keys(v))
          and not exists (select 1 from jsonb_each(v) x
                           where jsonb_typeof(x.value) <> 'object'
                              or not exists (select 1 from athletes a where a.org_id = v_org and a.legacy_id = split_part(x.key, '|', 1))) then
      -- object keyed by athlete id (ltadSpec: {athleteId: {...}}, vbNotes: {"athleteId|date": {...}})
      insert into athlete_records (org_id, athlete_id, kind, record_date, legacy_id, data)
      select v_org, a.id, v_kind, coalesce(bm_try_date(coalesce(split_part(x.key, '|', 2), x.value->>'date', x.value->>'at')), current_date),
             x.key, x.value || jsonb_build_object('legacy_key', x.key)
        from jsonb_each(v) x join athletes a on a.org_id = v_org and a.legacy_id = split_part(x.key, '|', 1)
      on conflict (org_id, kind, legacy_id) where legacy_id is not null do update
         set record_date = excluded.record_date, data = excluded.data;
      insert into legacy_import_report
      select p_import, k, 'athlete_records (' || v_kind || ')', (select count(*) from jsonb_object_keys(v)),
             (select count(*) from athlete_records where org_id = v_org and kind = v_kind), 0, '';
    else
      insert into org_settings (org_id, key, value) values (v_org, k, v)
      on conflict (org_id, key) do update set value = excluded.value;
      insert into legacy_import_report values (p_import, k, 'org_settings', 1, 1, 0, '');
    end if;
  end loop;

  -- device-only keys
  insert into legacy_import_report
  select p_import, s, '(not copied)', 1, 0, 0, 'device-only data'
    from unnest(c_skip) s where p ? s;

  -- invites written in the old app (only still-pending ones with an email)
  insert into invites (org_id, email, role, athlete_id, created_by, legacy_id)
  select v_org, lower(btrim(i->>'email')),
         case when i->>'role' = any (bm_roles()) and i->>'role' <> 'Owner' then i->>'role' else 'Viewer' end,
         (select a.id from athletes a where a.org_id = v_org and a.legacy_id = i->>'athlete'),
         v_owner, 'inv:' || bm_legacy_key(i)
    from jsonb_array_elements(coalesce(p->'invites','[]'::jsonb)) i
   where coalesce(i->>'email','') <> '' and coalesce(i->>'status','Pending') in ('Pending','Sent','Open','')
     and not exists (select 1 from auth.users au where lower(au.email) = lower(btrim(i->>'email')))
  on conflict (org_id, legacy_id) where legacy_id is not null do nothing;
  insert into legacy_import_report
  select p_import, 'invites', 'invites', jsonb_array_length(coalesce(p->'invites','[]'::jsonb)),
         (select count(*) from invites where org_id = v_org and legacy_id like 'inv:%'),
         jsonb_array_length(coalesce(p->'invites','[]'::jsonb)) - (select count(*) from invites where org_id = v_org and legacy_id like 'inv:%'),
         'only pending invites copied. skipped = accepted / old / already has a login. A new invite link must be sent';

  -- people and links
  perform bm_link_legacy_people(p_import);

  return query select * from legacy_import_report where import_id = p_import order by collection, target;
end $$;

-- Who may run it: SQL Editor (postgres) and the service_role key. Not the app.
revoke all on function public.bm_import_legacy(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.bm_link_legacy_people(uuid)       from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.bm_import_legacy(uuid, text, uuid) to service_role;
    grant execute on function public.bm_link_legacy_people(uuid)       to service_role;
    grant select, insert, update on public.legacy_import to service_role;
    grant select on public.legacy_import_report, public.legacy_skipped to service_role;
  end if;
end $$;


-- ======================================================================
-- go-live: logins copy helper (used by copy-logins.mjs, removed again at the end of 2_rules.sql)
-- Copies logins exported from the old live project (0_export_logins.sql) into auth.users and auth.identities,
-- with the same id, email, password hash and sign-in ways, so people sign in with the same password as before.
-- Only the service_role key (the copy tool) may call it. A login already here (same id) is left as it is;
-- a login whose email is already used by another login is left out and listed.
-- ======================================================================
create or replace function public.bm_load_logins(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb; u jsonb; i jsonb; v_id uuid; v_email text; v_n int;
  n_add int := 0; n_have int := 0; n_used int := 0; n_ways int := 0; used text[] := '{}';
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  for r in select x from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x loop
    u := r->'u';
    v_id := (u->>'id')::uuid;
    v_email := nullif(btrim(u->>'email'), '');
    if exists (select 1 from auth.users a where a.id = v_id) then n_have := n_have + 1; continue; end if;
    if v_email is not null and exists (select 1 from auth.users a where lower(a.email) = lower(v_email)) then
      n_used := n_used + 1; used := used || v_email; continue;
    end if;
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', v_id, coalesce(u->>'aud', 'authenticated'), coalesce(u->>'role', 'authenticated'),
            v_email, nullif(u->>'encrypted_password', ''), (u->>'email_confirmed_at')::timestamptz,
            coalesce(u->'raw_app_meta_data', '{}'::jsonb), coalesce(u->'raw_user_meta_data', '{}'::jsonb),
            coalesce((u->>'created_at')::timestamptz, now()), now(), '', '', '', '');
    n_add := n_add + 1;
    for i in select y from jsonb_array_elements(coalesce(r->'i', '[]'::jsonb)) y loop
      insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (case when (i->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (i->>'id')::uuid else gen_random_uuid() end,
              coalesce(i->>'provider_id', i->>'id'), v_id, coalesce(i->'identity_data', '{}'::jsonb), i->>'provider',
              (i->>'last_sign_in_at')::timestamptz, coalesce((i->>'created_at')::timestamptz, now()), now())
      on conflict do nothing;
      get diagnostics v_n = row_count; n_ways := n_ways + v_n;
    end loop;
  end loop;
  return jsonb_build_object('added', n_add, 'already_there', n_have, 'email_used', n_used, 'sign_in_ways', n_ways,
                            'email_used_list', to_jsonb(used));
end $$;
revoke all on function public.bm_load_logins(jsonb) from public, anon, authenticated;
grant execute on function public.bm_load_logins(jsonb) to service_role;
