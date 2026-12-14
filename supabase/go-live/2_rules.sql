-- BIOMOTOR go-live: step D3, everything built in Stage 3 and Stage 4
-- Run once, after copy-logins.mjs and copy-backup.mjs. Test-only files (12, 27) and check files (15, 26, 31, 34, 35) are left out on purpose.
-- Built from: 07_stage3_tables.sql, 10_fill_names.sql, 14_archive_speed_rankings.sql, 18_share_reports_programs.sql, 21_athlete_private_notes.sql, 30_share_one_line.sql, 32_save_people.sql, 36_hide_archived_athletes.sql, 38_inactive_view_only.sql, 40_org_admin_restore.sql, 41_archived_by_fallback.sql, 43_move_old_submissions.sql, 45_meal_hr_tables.sql, 47_member_details.sql, 49_photos.sql, 51_messages.sql, 53_account_help.sql, 55_comm_items.sql, 57_motion_lab.sql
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
-- 07_stage3_tables.sql
-- ======================================================================
-- =====================================================================
-- BIOMOTOR Stage 3: small database additions so the app can read and write the tables
-- Run AFTER 01_schema.sql, 02_rls.sql, 04_storage.sql and 05_import.sql.  TEST project only.
-- Safe to run again. Changes no data.
-- =====================================================================

-- 1) Full unique indexes on the app's own record id (legacy_id).
--    The app saves with "insert, or update if this record id is already there". Supabase needs a
--    unique index on exactly these columns for that. (NULL ids stay allowed many times, as before.)
create unique index if not exists athlete_records_app_key on public.athlete_records (org_id, kind, legacy_id);
create unique index if not exists org_records_app_key     on public.org_records     (org_id, kind, legacy_id);
create unique index if not exists test_results_app_key    on public.test_results    (org_id, legacy_id);
create unique index if not exists payments_app_key        on public.payments        (org_id, legacy_id);

-- 2) One small "has anything changed?" value per academy. The app asks for it every 20 seconds
--    and loads the data again only when it changed. SECURITY INVOKER: it only counts rows this
--    user may read, so it tells nobody anything about rows they cannot see.
create or replace function public.bm_org_version(p_org uuid) returns text
language sql stable security invoker set search_path = public as $$
  select md5(concat_ws('|',
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from teams           where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from athletes        where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(team_id::text || athlete_id::text, ',' order by team_id, athlete_id)), '')
       from team_members where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from test_results    where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from payments        where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from athlete_records where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from org_records     where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from org_settings    where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(user_id::text || role || status || display_name, ',' order by user_id)), '')
       from org_members where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || role, ',' order by id)), '')
       from invites where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || coach_id::text || athlete_id::text, ',' order by id)), '')
       from coach_assignments where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || relation, ',' order by id)), '')
       from athlete_links where org_id = p_org)))
$$;
revoke all on function public.bm_org_version(uuid) from public, anon;
grant execute on function public.bm_org_version(uuid) to authenticated;

-- 3) Live updates for the remaining tables the app shows (Realtime respects RLS)
do $$
declare t text;
begin
  foreach t in array array['payments','org_members','invites','coach_assignments','athlete_links','team_staff'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null;
    end;
  end loop;
end $$;


-- ======================================================================
-- 10_fill_names.sql
-- ======================================================================
-- =====================================================================
--  BIOMOTOR Stage 3 · 10_fill_names.sql  (run on the TEST project only)
--  Fills empty member names from the backup that Stage 2 copied in, so the
--  app shows "Good afternoon, Shubham" and not the email address.
--  It only fills names that are empty; it never changes a name already set.
--  Safe to run twice. Run it in the SQL Editor of the TEST project.
-- =====================================================================

-- 1) academy member name, from the old users list (matched by login email)
with src as (
  select distinct on (l.org_id, lower(btrim(u->>'email')))
         l.org_id, lower(btrim(u->>'email')) as email, btrim(u->>'name') as nm
    from public.legacy_import l,
         jsonb_array_elements(case when jsonb_typeof(l.payload->'users') = 'array' then l.payload->'users' else '[]'::jsonb end) u
   where l.org_id is not null and jsonb_typeof(u) = 'object'
     and coalesce(btrim(u->>'email'), '') <> '' and coalesce(btrim(u->>'name'), '') <> ''
     and position('@' in btrim(u->>'name')) = 0
   order by l.org_id, lower(btrim(u->>'email')), l.uploaded_at desc
)
update public.org_members m set display_name = s.nm
  from src s join auth.users au on lower(au.email) = s.email
 where m.org_id = s.org_id and m.user_id = au.id and btrim(m.display_name) = '';

-- 2) the owner, from the old device profile, if still empty
update public.org_members m set display_name = btrim(l.payload->'profile'->>'name')
  from public.legacy_import l
 where m.org_id = l.org_id and m.role = 'Owner' and btrim(m.display_name) = ''
   and coalesce(btrim(l.payload->'profile'->>'name'), '') <> ''
   and position('@' in btrim(l.payload->'profile'->>'name')) = 0;

-- 3) login profile name, from the member name (only where the profile has none)
update public.profiles p set name = x.nm
  from (select distinct on (user_id) user_id, btrim(display_name) as nm
          from public.org_members where btrim(display_name) <> '' order by user_id, joined_at) x
 where p.id = x.user_id and btrim(coalesce(p.name, '')) = '';

-- what it looks like now
select m.role, m.display_name, p.name as profile_name, p.email
  from public.org_members m join public.profiles p on p.id = m.user_id
 order by m.org_id, m.joined_at;


-- ======================================================================
-- 14_archive_speed_rankings.sql
-- ======================================================================
-- =====================================================================
-- BIOMOTOR Stage 3 (Dec 12): archive instead of delete, Live Speed Track permission and approval,
-- team ranking privacy, and an academy audit log for these actions.
-- TEST project only (lzcwwynjszrkbhlppoeh). Run AFTER 01, 02, 04, 05, 07 (and 10, 12 if you use them).
-- Safe to run again. Changes no existing data.
--
-- What it adds, in plain words:
--   1. Delete = archive. Anyone who may edit an athlete (a Coach only for the athletes assigned to
--      them) can "delete" that athlete. The athlete is archived for 30 days, together with the records
--      removed at the same moment. Only the academy Owner can restore. After 30 days
--      purge_archived_athletes() deletes for good. Every archive, restore and purge is logged.
--   2. Live Speed Track for athletes: locked until someone switches on "speed_record" for that athlete.
--      Who may switch it: the academy Owner, an Organization Admin, or a coach the athlete is assigned
--      to. The database itself refuses an athlete's sprint without it. An athlete's sprint is always
--      saved as "Pending"; it counts only after a coach sets it to "Approved". Logged.
--   3. Team rankings: an athlete aged 18+ decides whether their name shows to team-mates (default: shown).
--      Under 18 (or no date of birth): rank and result only, no name, unless a parent allows it.
--      Owner / Organization Admin / Head Coach / Coach can switch rankings off for the whole academy.
--      Staff always see names. Logged.
-- =====================================================================

do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.athletes') is null or to_regclass('public.audit_log') is null then
    raise exception 'Run the Stage 1 files (01_schema.sql, 02_rls.sql) first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 0) Audit log: new actions, and the academy Owner / Organization Admin can read these actions
--    for their own academy (the BIOMOTOR Owner's own access log stays Owner-only, as before).
-- ---------------------------------------------------------------------
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in
  ('open','close','view','insert','update','delete',
   'archive','restore','purge','permission','submit','approve','reject','ranking','share','unshare'));

drop policy if exists al_org_read on public.audit_log;
create policy al_org_read on public.audit_log for select to authenticated
  using (org_id in (select admin_orgs())
         and action in ('archive','restore','purge','permission','submit','approve','reject','ranking','share','unshare'));

create or replace function public.bm_log(p_org uuid, p_action text, p_table text, p_row text, p_reason text,
                                         p_old jsonb, p_new jsonb) returns void
language sql security definer set search_path = public as $$
  insert into audit_log (user_id, org_id, action, table_name, row_id, reason, old_data, new_data)
  values (auth.uid(), p_org, p_action, coalesce(p_table, ''), p_row, left(coalesce(p_reason, ''), 300), p_old, p_new)
$$;
revoke all on function public.bm_log(uuid,text,text,text,text,jsonb,jsonb) from public, anon, authenticated;

-- my role in one academy ('' if none); Owner wins if I have two rows
create or replace function public.my_role_in(p_org uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select role from my_memberships() where org_id = p_org order by (role = 'Owner') desc limit 1), '')
$$;

-- athletes my login IS (relation 'self'), not children
create or replace function public.self_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.athlete_id from athlete_links l
   where l.user_id = auth.uid() and l.status = 'Active' and l.relation = 'self' and l.org_id in (select my_orgs())
$$;

-- ---------------------------------------------------------------------
-- 1) Delete = archive for 30 days, Owner restores
-- ---------------------------------------------------------------------
create or replace function public.athlete_archive_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare w tstzrange;
begin
  if old.deleted_at is null and new.deleted_at is not null then
    new.data := coalesce(new.data, '{}'::jsonb) || jsonb_build_object(
      'archived_by', auth.uid(), 'archived_at', new.deleted_at, 'purge_after', new.deleted_at + interval '30 days');
    perform bm_log(new.org_id, 'archive', 'athletes', new.id::text, 'deleted in the app: archived for 30 days',
                   jsonb_build_object('name', old.name), jsonb_build_object('purge_after', new.deleted_at + interval '30 days'));
  elsif old.deleted_at is not null and new.deleted_at is null then
    if auth.uid() is not null and my_role_in(new.org_id) <> 'Owner' then
      raise exception 'only the academy Owner can restore an archived athlete' using errcode = '42501';
    end if;
    new.data := coalesce(new.data, '{}'::jsonb) - 'archived_by' - 'archived_at' - 'purge_after';
    -- records removed together with the athlete (same save, within 10 minutes) come back too
    w := tstzrange(old.deleted_at - interval '10 minutes', old.deleted_at + interval '10 minutes', '[]');
    update test_results    set deleted_at = null where athlete_id = new.id and deleted_at <@ w;
    update payments        set deleted_at = null where athlete_id = new.id and deleted_at <@ w;
    update athlete_records set deleted_at = null where athlete_id = new.id and deleted_at <@ w;
    perform bm_log(new.org_id, 'restore', 'athletes', new.id::text, '', null, jsonb_build_object('name', new.name));
  elsif old.deleted_at is not null and new.deleted_at is not null and auth.uid() is not null then
    raise exception 'this athlete is archived; the academy Owner can restore them first' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists athlete_archive_rules on public.athletes;
create trigger athlete_archive_rules before update on public.athletes
  for each row execute function public.athlete_archive_rules();

-- Owner: the archive list (who archived, when, when it is deleted for good)
create or replace function public.archived_athletes(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role_in(p_org) <> 'Owner' then raise exception 'only the academy Owner sees the archive' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'app_id', coalesce(a.legacy_id, a.id::text), 'name', a.name, 'archived_at', a.deleted_at,
             'purge_after', a.deleted_at + interval '30 days',
             'archived_by', coalesce(nullif(m.display_name, ''), nullif(p.name, ''), p.email, ''))
           order by a.deleted_at desc)
      from athletes a
      left join org_members m on m.org_id = a.org_id and m.user_id = (a.data->>'archived_by')::uuid
      left join profiles p on p.id = (a.data->>'archived_by')::uuid
     where a.org_id = p_org and a.deleted_at is not null), '[]'::jsonb);
end $$;

create or replace function public.restore_athlete(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select org_id into o from athletes where id = p_id and deleted_at is not null;
  if o is null then return false; end if;
  if my_role_in(o) <> 'Owner' then raise exception 'only the academy Owner can restore an archived athlete' using errcode = '42501'; end if;
  update athletes set deleted_at = null where id = p_id;
  return true;
end $$;

-- Deletes for good what has been archived for more than 30 days. The academy Owner can run it for
-- their academy; run in the SQL Editor (no login) it does every academy. To run it every night:
--   select cron.schedule('bm-purge-archived', '30 20 * * *', $$select public.purge_archived_athletes()$$);
create or replace function public.purge_archived_athletes(p_org uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if auth.uid() is not null and (p_org is null or my_role_in(p_org) <> 'Owner') then
    raise exception 'only the academy Owner can do this' using errcode = '42501';
  end if;
  for r in select id, org_id, name, deleted_at from athletes
            where deleted_at is not null and deleted_at < now() - interval '30 days'
              and (p_org is null or org_id = p_org) loop
    perform bm_log(r.org_id, 'purge', 'athletes', r.id::text, 'archived for more than 30 days',
                   jsonb_build_object('name', r.name, 'archived_at', r.deleted_at), null);
    delete from athletes where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- 2) Per-athlete permissions (today: speed_record = athlete may record their own sprints)
-- ---------------------------------------------------------------------
create table if not exists public.athlete_permissions (
  org_id      uuid not null,
  athlete_id  uuid not null,
  perm        text not null check (perm in ('speed_record')),
  enabled     boolean not null default false,
  set_by      uuid,
  set_at      timestamptz not null default now(),
  primary key (athlete_id, perm),
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
alter table public.athlete_permissions enable row level security;
revoke all on public.athlete_permissions from anon;
revoke insert, update, delete, truncate on public.athlete_permissions from authenticated;
grant select on public.athlete_permissions to authenticated;
drop policy if exists ap_read on public.athlete_permissions;
create policy ap_read on public.athlete_permissions for select to authenticated
  using (athlete_id in (select visible_athletes()));

create or replace function public.has_athlete_perm(p_athlete uuid, p_perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from athlete_permissions where athlete_id = p_athlete and perm = p_perm), false)
$$;

-- Owner / Organization Admin of the academy, or a coach this athlete is assigned to
create or replace function public.can_set_athlete_perm(p_athlete uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from athletes a where a.id = p_athlete and a.deleted_at is null and a.org_id in (select admin_orgs()))
      or exists (select 1 from coach_assignments ca
                  where ca.athlete_id = p_athlete and ca.coach_id = auth.uid() and ca.status = 'Active'
                    and ca.org_id in (select staff_orgs()))
$$;

create or replace function public.set_athlete_permission(p_athlete uuid, p_perm text, p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare o uuid; before boolean;
begin
  if not can_set_athlete_perm(p_athlete) then
    raise exception 'only the Owner, an Organization Admin or this athlete''s coach can change this' using errcode = '42501';
  end if;
  select org_id into o from athletes where id = p_athlete;
  before := has_athlete_perm(p_athlete, p_perm);
  insert into athlete_permissions (org_id, athlete_id, perm, enabled, set_by, set_at)
  values (o, p_athlete, p_perm, coalesce(p_on, false), auth.uid(), now())
  on conflict (athlete_id, perm) do update set enabled = excluded.enabled, set_by = excluded.set_by, set_at = excluded.set_at;
  perform bm_log(o, 'permission', 'athlete_permissions', p_athlete::text, p_perm,
                 jsonb_build_object('enabled', before), jsonb_build_object('enabled', coalesce(p_on, false)));
  return coalesce(p_on, false);
end $$;

-- ---------------------------------------------------------------------
-- 3) Sprints recorded by the athlete: only with permission, always "Pending" until a coach approves
-- ---------------------------------------------------------------------
drop policy if exists ar_self_sprint_ins on public.athlete_records;
create policy ar_self_sprint_ins on public.athlete_records for insert to authenticated
  with check (kind = 'sprint' and athlete_id in (select self_athletes())
              and has_athlete_perm(athlete_id, 'speed_record'));
drop policy if exists ar_self_sprint_upd on public.athlete_records;
create policy ar_self_sprint_upd on public.athlete_records for update to authenticated
  using (kind = 'sprint' and athlete_id in (select self_athletes()) and data->>'status' = 'Pending'
         and has_athlete_perm(athlete_id, 'speed_record'))
  with check (kind = 'sprint' and athlete_id in (select self_athletes())
              and has_athlete_perm(athlete_id, 'speed_record'));

create or replace function public.sprint_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text; old_st text;
begin
  if new.kind <> 'sprint' or auth.uid() is null then return new; end if;
  if new.athlete_id in (select editable_athletes()) then
    -- staff: a status change to Approved / Rejected is a review
    st := new.data->>'status';
    old_st := case when tg_op = 'UPDATE' then old.data->>'status' end;
    if st in ('Approved','Rejected') and st is distinct from old_st and old_st = 'Pending' then
      new.data := new.data || jsonb_build_object('reviewedBy', auth.uid()::text, 'reviewedAt', now());
      perform bm_log(new.org_id, case when st = 'Approved' then 'approve' else 'reject' end, 'athlete_records',
                     new.id::text, 'sprint', old.data, new.data);
    end if;
    return new;
  end if;
  -- not staff: only the athlete themselves, only with permission, only Pending
  if new.athlete_id not in (select self_athletes()) then
    raise exception 'only the athlete can record their own sprint' using errcode = '42501';
  end if;
  if not has_athlete_perm(new.athlete_id, 'speed_record') then
    raise exception 'Ask your coach for permission' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and coalesce(old.data->>'status', '') <> 'Pending' then
    raise exception 'your coach has already checked this result' using errcode = '42501';
  end if;
  new.data := (coalesce(new.data, '{}'::jsonb) - 'reviewedBy' - 'reviewedAt' - 'approvedBy' - 'approvedAt')
              || jsonb_build_object('status', 'Pending', 'submittedBy', auth.uid()::text,
                                    'submittedAt', coalesce(case when tg_op = 'UPDATE' then old.data->>'submittedAt' end, now()::text));
  if tg_op = 'INSERT' then
    perform bm_log(new.org_id, 'submit', 'athlete_records', coalesce(new.legacy_id, ''), 'sprint', null, new.data);
  end if;
  return new;
end $$;
drop trigger if exists sprint_rules on public.athlete_records;
create trigger sprint_rules before insert or update on public.athlete_records
  for each row execute function public.sprint_rules();

-- ---------------------------------------------------------------------
-- 4) Team rankings privacy
-- ---------------------------------------------------------------------
create table if not exists public.ranking_prefs (
  org_id      uuid not null,
  athlete_id  uuid primary key,
  show_name   boolean not null,
  set_by      uuid,
  set_role    text not null default '',
  set_at      timestamptz not null default now(),
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
alter table public.ranking_prefs enable row level security;
revoke all on public.ranking_prefs from anon;
revoke insert, update, delete, truncate on public.ranking_prefs from authenticated;
grant select on public.ranking_prefs to authenticated;
drop policy if exists rp_read on public.ranking_prefs;
create policy rp_read on public.ranking_prefs for select to authenticated
  using (athlete_id in (select visible_athletes()));

-- 18 or older on today's date (India time). No date of birth = treated as under 18.
create or replace function public.athlete_is_adult(p_athlete uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select dob <= ((now() at time zone 'Asia/Kolkata')::date - interval '18 years')::date
                     from athletes where id = p_athlete), false)
$$;

-- may team-mates see this athlete's name?
create or replace function public.rank_name_shown(p_athlete uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select show_name from ranking_prefs where athlete_id = p_athlete), athlete_is_adult(p_athlete))
$$;

create or replace function public.rankings_enabled(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (value->>'enabled')::boolean from org_settings where org_id = p_org and key = 'rankings'), true)
$$;

-- athlete 18+ (own login) or parent of an under-18 athlete
create or replace function public.set_ranking_name(p_athlete uuid, p_show boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare o uuid; rel text; adult boolean;
begin
  select l.org_id, l.relation into o, rel from athlete_links l
   where l.user_id = auth.uid() and l.athlete_id = p_athlete and l.status = 'Active' and l.org_id in (select my_orgs())
   order by (l.relation = 'self') desc limit 1;
  if o is null then raise exception 'only the athlete or their parent can change this' using errcode = '42501'; end if;
  adult := athlete_is_adult(p_athlete);
  if rel = 'self' and not adult then
    raise exception 'under 18: a parent decides whether the name is shown' using errcode = '42501';
  end if;
  if rel <> 'self' and adult then
    raise exception 'this athlete is 18 or older and decides this themselves' using errcode = '42501';
  end if;
  insert into ranking_prefs (org_id, athlete_id, show_name, set_by, set_role, set_at)
  values (o, p_athlete, coalesce(p_show, false), auth.uid(), case when rel = 'self' then 'Athlete' else 'Parent' end, now())
  on conflict (athlete_id) do update set show_name = excluded.show_name, set_by = excluded.set_by,
                                         set_role = excluded.set_role, set_at = excluded.set_at;
  perform bm_log(o, 'ranking', 'ranking_prefs', p_athlete::text, 'show name in rankings',
                 null, jsonb_build_object('show_name', coalesce(p_show, false), 'by', case when rel = 'self' then 'Athlete' else 'Parent' end));
  return coalesce(p_show, false);
end $$;

-- academy switch: Owner, Organization Admin, Head Coach, Coach
create or replace function public.set_academy_rankings(p_org uuid, p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare before boolean;
begin
  if my_role_in(p_org) not in ('Owner','Organization Admin','Head Coach','Coach') then
    raise exception 'only the Owner or a coach can switch team rankings on or off' using errcode = '42501';
  end if;
  before := rankings_enabled(p_org);
  insert into org_settings (org_id, key, value, members_can_read)
  values (p_org, 'rankings', jsonb_build_object('enabled', coalesce(p_on, false), 'by', auth.uid(), 'at', now()), true)
  on conflict (org_id, key) do update set value = excluded.value, members_can_read = true;
  perform bm_log(p_org, 'ranking', 'org_settings', 'rankings', 'academy team rankings',
                 jsonb_build_object('enabled', before), jsonb_build_object('enabled', coalesce(p_on, false)));
  return coalesce(p_on, false);
end $$;

-- Rankings for one athlete's teams: for each test, the latest result of each team-mate, ranked.
-- A team-mate's name is given only if: it is the athlete asked about, or the caller is staff, or
-- rank_name_shown() says yes. Otherwise name is null (the app shows "Team-mate").
-- k is a key that groups one person's rows in this answer only (it is not their id).
create or replace function public.team_rankings_for(p_athlete uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid; staff boolean; res jsonb;
begin
  if p_athlete not in (select visible_athletes()) then raise exception 'not allowed' using errcode = '42501'; end if;
  select org_id into o from athletes where id = p_athlete and deleted_at is null;
  if o is null then return jsonb_build_object('enabled', false, 'teams', '[]'::jsonb); end if;
  if not rankings_enabled(o) then return jsonb_build_object('enabled', false, 'teams', '[]'::jsonb); end if;
  staff := o in (select read_staff_orgs());
  with my_teams as (
    select t.id, t.name, t.sport from team_members tm join teams t on t.id = tm.team_id
     where tm.athlete_id = p_athlete
  ), mates as (
    select mt.id team_id, a.id athlete_id, a.name
      from my_teams mt join team_members tm on tm.team_id = mt.id
      join athletes a on a.id = tm.athlete_id and a.deleted_at is null
  ), latest as (
    select distinct on (m.team_id, m.athlete_id, r.test_id)
           m.team_id, m.athlete_id, m.name, r.test_id, r.value, r.test_date
      from mates m join test_results r on r.athlete_id = m.athlete_id and r.deleted_at is null and r.test_id is not null
     order by m.team_id, m.athlete_id, r.test_id, r.test_date desc, r.created_at desc
  ), tests as (
    select l.*, o2.name test_name, coalesce(o2.data->>'unit', '') unit,
           coalesce(o2.data->>'better', '') ~* 'lower' lower_better,
           count(*) over (partition by l.team_id, l.test_id) n
      from latest l join org_records o2 on o2.id = l.test_id and o2.kind = 'test' and o2.deleted_at is null
  ), ranked as (
    select t.*, rank() over (partition by t.team_id, t.test_id
                              order by case when t.lower_better then t.value end asc nulls last,
                                       case when not t.lower_better then t.value end desc nulls last) rnk
      from tests t where t.n >= 2
  )
  select coalesce(jsonb_agg(jsonb_build_object('team', mt.id, 'team_name', mt.name, 'sport', mt.sport,
           'members', (select count(*) from mates m where m.team_id = mt.id),
           'tests', coalesce((
              select jsonb_agg(jsonb_build_object('test', x.test_id, 'name', x.test_name, 'unit', x.unit,
                                                  'lower_better', x.lower_better, 'rows', x.rows) order by x.test_name)
                from (select r.test_id, r.test_name, r.unit, r.lower_better,
                             jsonb_agg(jsonb_build_object(
                               'rank', r.rnk, 'value', r.value, 'date', r.test_date,
                               'me', r.athlete_id = p_athlete,
                               'k', left(md5(r.athlete_id::text || auth.uid()::text || current_date::text), 10),
                               'name', case when r.athlete_id = p_athlete or staff or rank_name_shown(r.athlete_id)
                                            then r.name end) order by r.rnk, r.value) rows
                        from ranked r where r.team_id = mt.id
                       group by r.test_id, r.test_name, r.unit, r.lower_better) x), '[]'::jsonb))
         order by mt.name), '[]'::jsonb)
    into res
    from my_teams mt;
  return jsonb_build_object('enabled', true, 'teams', res);
end $$;

-- the older per-test function: same name rule, and nothing while the academy has rankings off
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
  select a.id,
         case when a.id in (select linked_athletes()) or a.org_id in (select read_staff_orgs()) or rank_name_shown(a.id)
              then a.name end,
         t.name,
         case when (select lb from lower_better) then min(r.value) else max(r.value) end,
         max(r.test_date)
    from test_results r
    join athletes a on a.id = r.athlete_id and a.deleted_at is null
    join team_members tm on tm.athlete_id = a.id and tm.team_id in (select team_id from my_teams)
    join teams t on t.id = tm.team_id
   where r.test_id = p_test and r.deleted_at is null and rankings_enabled(a.org_id)
   group by a.id, a.name, a.org_id, t.name
$$;

-- ---------------------------------------------------------------------
-- 5) The "has anything changed?" value also covers the two new tables
-- ---------------------------------------------------------------------
create or replace function public.bm_org_version(p_org uuid) returns text
language sql stable security invoker set search_path = public as $$
  select md5(concat_ws('|',
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from teams           where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from athletes        where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(team_id::text || athlete_id::text, ',' order by team_id, athlete_id)), '')
       from team_members where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from test_results    where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from payments        where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from athlete_records where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from org_records     where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from org_settings    where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(user_id::text || role || status || display_name, ',' order by user_id)), '')
       from org_members where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || role, ',' order by id)), '')
       from invites where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || coach_id::text || athlete_id::text, ',' order by id)), '')
       from coach_assignments where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || relation, ',' order by id)), '')
       from athlete_links where org_id = p_org),
    (select count(*) || ':' || coalesce(max(set_at)::text, '') from athlete_permissions where org_id = p_org),
    (select count(*) || ':' || coalesce(max(set_at)::text, '') from ranking_prefs       where org_id = p_org)))
$$;

-- ---------------------------------------------------------------------
-- 6) Who may call what, and live updates
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['my_role_in(uuid)','self_athletes()','archived_athletes(uuid)','restore_athlete(uuid)',
                           'purge_archived_athletes(uuid)','has_athlete_perm(uuid,text)','can_set_athlete_perm(uuid)',
                           'set_athlete_permission(uuid,text,boolean)','athlete_is_adult(uuid)','rank_name_shown(uuid)',
                           'rankings_enabled(uuid)','set_ranking_name(uuid,boolean)','set_academy_rankings(uuid,boolean)',
                           'team_rankings_for(uuid)','team_rankings(uuid)','bm_org_version(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['athlete_permissions','ranking_prefs'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null;
    end;
  end loop;
end $$;

select 'Dec 12 rules are in place: archive and restore, speed permission and approval, ranking privacy, audit log.' as result;


-- ======================================================================
-- 18_share_reports_programs.sql
-- ======================================================================
-- =====================================================================
-- BIOMOTOR Stage 3 (Dec 12, part 2): "Share with athlete" for reports, and each athlete's own program.
-- TEST project only (lzcwwynjszrkbhlppoeh). Run AFTER 14_archive_speed_rankings.sql.
-- Safe to run again. Changes no existing data.
--
-- What it adds, in plain words:
--   1. Sports Specific Tests and Fitness Consultation reports stay staff-only by default.
--      The academy Owner, an Organization Admin, or a coach the athlete is assigned to can switch
--      "Share with athlete" on for ONE report. Then that athlete (and their linked parent) can read a
--      view-only copy. Switching it off hides it again. Every on and off is in the audit log.
--   2. The shared copy never contains coach notes or medical notes. Removed from the copy:
--        - Fitness Consultation: "Related information" under medical clearance (clear.notes)
--        - Sports Specific Tests: the note on each test (tests[].note)
--        - any field named note, notes, privateNotes, coachNotes, staffNotes, internalNotes,
--          private, internal, medical or medicalNotes, at any level
--      The staff copy is not changed.
--   3. Athletes and parents can read their OWN program, view-only:
--        - a Quick Program assigned to them (an active assignment), and
--        - a season plan / periodisation program linked to them by athlete id.
--      They never see another athlete's program. In a plan for several athletes, the list of
--      athletes is cut down to their own. Fields named privateNotes, coachNotes, staffNotes,
--      internalNotes, private, internal, medical or medicalNotes are emptied; exercise notes stay.
--   4. Athletes and parents cannot change any of this. The database refuses it.
-- =====================================================================

do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.can_set_athlete_perm(uuid)') is null or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null then
    raise exception 'Run 14_archive_speed_rankings.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 0) Audit log: two new actions (also in 14, so re-running 14 keeps them)
-- ---------------------------------------------------------------------
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in
  ('open','close','view','insert','update','delete',
   'archive','restore','purge','permission','submit','approve','reject','ranking','share','unshare'));

drop policy if exists al_org_read on public.audit_log;
create policy al_org_read on public.audit_log for select to authenticated
  using (org_id in (select admin_orgs())
         and action in ('archive','restore','purge','permission','submit','approve','reject','ranking','share','unshare'));

-- ---------------------------------------------------------------------
-- 1) Helpers
-- ---------------------------------------------------------------------
create or replace function public.shareable_kinds() returns text[]
language sql immutable as $$ select array['sportTests','fitConsults'] $$;

create or replace function public.bm_nm(t text) returns text
language sql immutable as $$ select nullif(lower(regexp_replace(btrim(coalesce(t, '')), '\s+', ' ', 'g')), '') $$;

-- the athlete a report is linked to by id (the app's athlete id = athletes.legacy_id), or null
create or replace function public.bm_record_athlete(p_org uuid, p_data jsonb) returns uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a
   where a.org_id = p_org and a.deleted_at is null
     and a.legacy_id = nullif(coalesce(p_data->>'athlete', p_data->>'aid', p_data->>'athleteId'), '')
   limit 1
$$;

-- is this report for this athlete? by id, or (only when it has no athlete id) by the exact name on it
create or replace function public.bm_record_for(p_org uuid, p_data jsonb, p_athlete uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when bm_record_athlete(p_org, p_data) is not null then bm_record_athlete(p_org, p_data) = p_athlete
    when nullif(coalesce(p_data->>'athlete', p_data->>'aid', p_data->>'athleteId'), '') is not null then false
    else exists (select 1 from athletes a
                  where a.id = p_athlete and a.org_id = p_org and a.deleted_at is null
                    and bm_nm(a.name) is not null
                    and bm_nm(a.name) in (bm_nm(p_data->>'name'), bm_nm(p_data#>>'{demo,name}'), bm_nm(p_data->>'client')))
  end
$$;

-- empty every private field, at any level (strings become '', lists [], objects {}).
-- p_all_notes = true (reports): also every plain note / notes field.
create or replace function public.bm_jsonb_private_out(j jsonb, p_all_notes boolean default true) returns jsonb
language plpgsql immutable as $$
declare
  k text[] := array['privatenotes','coachnotes','staffnotes','internalnotes','private','internal','medical','medicalnotes']
              || case when p_all_notes then array['note','notes'] else array[]::text[] end;
  r jsonb; e record;
begin
  if jsonb_typeof(j) = 'object' then
    r := '{}'::jsonb;
    for e in select key, value from jsonb_each(j) loop
      if lower(e.key) = any (k) then
        r := r || jsonb_build_object(e.key, case jsonb_typeof(e.value) when 'array' then '[]'::jsonb
                                                                     when 'object' then '{}'::jsonb
                                                                     else to_jsonb(''::text) end);
      else
        r := r || jsonb_build_object(e.key, bm_jsonb_private_out(e.value, p_all_notes));
      end if;
    end loop;
    return r;
  elsif jsonb_typeof(j) = 'array' then
    return coalesce((select jsonb_agg(bm_jsonb_private_out(x.value, p_all_notes) order by x.n)
                       from jsonb_array_elements(j) with ordinality as x(value, n)), '[]'::jsonb);
  end if;
  return j;
end $$;

-- ---------------------------------------------------------------------
-- 2) Which report is shared with which athlete (staff can read; changed only by set_record_share)
-- ---------------------------------------------------------------------
create table if not exists public.record_shares (
  record_id  uuid primary key references public.org_records(id) on delete cascade,
  org_id     uuid not null references public.organizations(id) on delete cascade,
  athlete_id uuid not null,
  shared_by  uuid default auth.uid(),
  shared_at  timestamptz not null default now(),
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create index if not exists record_shares_ath on public.record_shares (athlete_id);
alter table public.record_shares enable row level security;
drop policy if exists rs_read on public.record_shares;
create policy rs_read on public.record_shares for select to authenticated
  using (org_id in (select read_staff_orgs()));
revoke all on public.record_shares from anon;
revoke insert, update, delete, truncate on public.record_shares from authenticated;
grant select on public.record_shares to authenticated;

-- switch "Share with athlete" on or off for one report.
-- p_athlete is needed only for a report that has a name but no athlete id (older consultations).
create or replace function public.set_record_share(p_record uuid, p_on boolean, p_athlete uuid default null)
returns boolean
language plpgsql security definer set search_path = public as $$
declare r org_records; v_ath uuid; before boolean;
begin
  -- lock the report row: two presses at the same moment wait for each other, so one change writes one audit line
  select * into r from org_records where id = p_record and deleted_at is null for update;
  if r.id is null or not (r.kind = any (shareable_kinds())) then
    raise exception 'only a Sports Specific Test or a Fitness Consultation report can be shared' using errcode = '22023';
  end if;
  v_ath := bm_record_athlete(r.org_id, r.data);
  if v_ath is not null and p_athlete is not null and p_athlete <> v_ath then
    raise exception 'this report is not for that athlete' using errcode = '22023';
  end if;
  if v_ath is null then v_ath := p_athlete; end if;
  if v_ath is null then
    raise exception 'link this report to an athlete first' using errcode = '22023';
  end if;
  if not bm_record_for(r.org_id, r.data, v_ath) then
    raise exception 'this report is not for that athlete' using errcode = '22023';
  end if;
  if not can_set_athlete_perm(v_ath) then
    raise exception 'only the Owner, an Organization Admin or this athlete''s coach can share this report' using errcode = '42501';
  end if;
  before := exists (select 1 from record_shares where record_id = p_record);
  if coalesce(p_on, false) then
    insert into record_shares (record_id, org_id, athlete_id, shared_by, shared_at)
    values (p_record, r.org_id, v_ath, auth.uid(), now())
    on conflict (record_id) do update set athlete_id = excluded.athlete_id, shared_by = excluded.shared_by, shared_at = excluded.shared_at;
  else
    delete from record_shares where record_id = p_record;
  end if;
  if before is distinct from coalesce(p_on, false) then
    perform bm_log(r.org_id, case when p_on then 'share' else 'unshare' end, 'org_records', p_record::text,
                   r.kind || ' report for athlete ' || v_ath::text,
                   jsonb_build_object('shared', before), jsonb_build_object('shared', coalesce(p_on, false)));
  end if;
  return coalesce(p_on, false);
end $$;

-- a report that is deleted, or moved to another athlete, stops being shared (logged)
create or replace function public.bm_share_follow() returns trigger
language plpgsql security definer set search_path = public as $$
declare s record_shares;
begin
  select * into s from record_shares where record_id = new.id;
  if s.record_id is null then return new; end if;
  if new.deleted_at is not null or not bm_record_for(new.org_id, new.data, s.athlete_id) then
    delete from record_shares where record_id = new.id;
    perform bm_log(new.org_id, 'unshare', 'org_records', new.id::text,
                   case when new.deleted_at is not null then 'report deleted' else 'report moved to another athlete' end,
                   jsonb_build_object('shared', true), jsonb_build_object('shared', false));
  end if;
  return new;
end $$;
drop trigger if exists bm_share_follow on public.org_records;
create trigger bm_share_follow after update on public.org_records
  for each row when (old.data is distinct from new.data or old.deleted_at is distinct from new.deleted_at)
  execute function public.bm_share_follow();

-- ---------------------------------------------------------------------
-- 3) What an athlete or parent may read: shared reports + their own programs (view-only copies)
-- ---------------------------------------------------------------------
create or replace function public.portal_records()
returns table (id uuid, org_id uuid, kind text, name text, record_date date, legacy_id text, data jsonb, source text)
language sql stable security definer set search_path = public as $$
  with mine as (
    select a.id, a.org_id, a.legacy_id from athletes a
     where a.id in (select linked_athletes()) and a.deleted_at is null
  )
  -- shared reports (the copy carries the athlete id, so the app links it to the right athlete)
  select o.id, o.org_id, o.kind, o.name, o.record_date, o.legacy_id,
         bm_jsonb_private_out(o.data) || jsonb_build_object('athlete', m.legacy_id),
         'shared'
    from record_shares s
    join org_records o on o.id = s.record_id and o.deleted_at is null
    join mine m on m.id = s.athlete_id and m.org_id = o.org_id
  union all
  -- Quick Programs with an active assignment for me
  select o.id, o.org_id, o.kind, o.name, o.record_date, o.legacy_id, bm_jsonb_private_out(o.data, false), 'program'
    from org_records o
   where o.kind = 'program' and o.deleted_at is null
     and exists (select 1 from athlete_records ar join mine m on m.id = ar.athlete_id
                  where ar.org_id = o.org_id and ar.kind = 'assignment' and ar.deleted_at is null
                    and coalesce(ar.data->>'status', '') <> 'Archived'
                    and ar.data->>'program' = o.legacy_id)
  union all
  -- season plans / periodisation programs linked to me by athlete id (others in the plan are cut out)
  select o.id, o.org_id, o.kind, o.name, o.record_date, o.legacy_id,
         case when jsonb_typeof(o.data->'assign'->'aids') = 'array'
              then jsonb_set(bm_jsonb_private_out(o.data, false), '{assign,aids}',
                     coalesce((select jsonb_agg(x) from jsonb_array_elements_text(o.data->'assign'->'aids') x
                                where x in (select m.legacy_id from mine m where m.org_id = o.org_id)), '[]'::jsonb))
              else bm_jsonb_private_out(o.data, false) end,
         'program'
    from org_records o
   where o.kind = 'pdPrograms' and o.deleted_at is null
     and exists (select 1 from mine m
                  where m.org_id = o.org_id and m.legacy_id is not null
                    and (o.data->>'athlete' = m.legacy_id or o.data#>>'{goal,aid}' = m.legacy_id
                         or (jsonb_typeof(o.data->'assign'->'aids') = 'array' and o.data->'assign'->'aids' ? m.legacy_id)))
$$;

-- the app's "anything changed?" check now also sees shares and an athlete's shared copies
-- (if you run 14 again later, run this file again too)
create or replace function public.bm_org_version(p_org uuid) returns text
language sql stable security invoker set search_path = public as $$
  select md5(concat_ws('|',
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from teams           where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from athletes        where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(team_id::text || athlete_id::text, ',' order by team_id, athlete_id)), '')
       from team_members where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from test_results    where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from payments        where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from athlete_records where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from org_records     where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from org_settings    where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(user_id::text || role || status || display_name, ',' order by user_id)), '')
       from org_members where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || role, ',' order by id)), '')
       from invites where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || coach_id::text || athlete_id::text, ',' order by id)), '')
       from coach_assignments where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || relation, ',' order by id)), '')
       from athlete_links where org_id = p_org),
    (select count(*) || ':' || coalesce(max(set_at)::text, '') from athlete_permissions where org_id = p_org),
    (select count(*) || ':' || coalesce(max(set_at)::text, '') from ranking_prefs       where org_id = p_org),
    (select count(*) || ':' || coalesce(max(shared_at)::text, '') from record_shares    where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || md5(data::text), ',' order by id)), '')
       from portal_records() where org_id = p_org)))
$$;

-- ---------------------------------------------------------------------
-- 4) Who may call what, and live updates
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['set_record_share(uuid,boolean,uuid)','portal_records()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['bm_record_athlete(uuid,jsonb)','bm_record_for(uuid,jsonb,uuid)','bm_share_follow()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.record_shares;
exception when duplicate_object then null; when undefined_object then null;
end $$;

select 'Share with athlete and own-program view are in place (staff-only by default, audit log on).' as result;


-- ======================================================================
-- 21_athlete_private_notes.sql
-- ======================================================================
-- =====================================================================
-- BIOMOTOR Stage 3 (Dec 12, part 3): an athlete's "Medical / injury notes" and "Notes" are staff-only.
-- TEST project only (lzcwwynjszrkbhlppoeh). Run AFTER 14_archive_speed_rankings.sql and
-- 18_share_reports_programs.sql. Safe to run again.
--
-- What it does, in plain words:
--   1. A new table athlete_private keeps each athlete's "Medical / injury notes" (medical) and
--      "Notes" (notes). Only staff who can see that athlete can read it. The athlete's own login
--      and their parent's login cannot read it, also not through live updates.
--   2. The notes already saved on the athlete row are moved into athlete_private, and the two
--      fields on the athlete row are emptied. Nothing is deleted: the same text is in the new table.
--   3. From now on, if anything still writes medical or notes on the athlete row (an older copy of
--      the app, an import), the database moves the text into athlete_private and keeps the athlete
--      row empty. Emptying the notes works only through the new app code.
--   4. Only staff who may edit that athlete can change these notes (same rule as editing the athlete).
--
-- If you ever run 14 or 18 again, run this file again after them (it adds one line to the
-- app's "anything changed?" check).
-- =====================================================================

do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null then
    raise exception 'Run 14_archive_speed_rankings.sql first. Nothing was changed.';
  end if;
  if to_regprocedure('public.portal_records()') is null then
    raise exception 'Run 18_share_reports_programs.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Who counts as staff for one athlete: like visible_athletes(), without the athlete's own
--    login and their parents (linked_athletes)
-- ---------------------------------------------------------------------
create or replace function public.staff_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select wide_orgs())
  union
  select tm.athlete_id from team_members tm where tm.team_id in (select my_staff_teams())
  union
  select ca.athlete_id from coach_assignments ca
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select read_staff_orgs())
$$;

-- ---------------------------------------------------------------------
-- 2) The staff-only table
-- ---------------------------------------------------------------------
create table if not exists public.athlete_private (
  athlete_id  uuid primary key,
  org_id      uuid not null,
  medical     text not null default '',
  notes       text not null default '',
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid(),
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create index if not exists athlete_private_org on public.athlete_private (org_id);

alter table public.athlete_private enable row level security;
drop policy if exists apv_read on public.athlete_private;
drop policy if exists apv_insert on public.athlete_private;
drop policy if exists apv_update on public.athlete_private;
create policy apv_read on public.athlete_private for select to authenticated
  using (athlete_id in (select staff_athletes()));
create policy apv_insert on public.athlete_private for insert to authenticated
  with check (athlete_id in (select editable_athletes()));
create policy apv_update on public.athlete_private for update to authenticated
  using (athlete_id in (select editable_athletes())) with check (athlete_id in (select editable_athletes()));
-- no delete policy: the row goes when the athlete is deleted for good
revoke all on public.athlete_private from public, anon, authenticated;
grant select, insert, update on public.athlete_private to authenticated;

create or replace function public.athlete_private_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists athlete_private_touch on public.athlete_private;
create trigger athlete_private_touch before insert or update on public.athlete_private
  for each row execute function public.athlete_private_touch();
-- the BIOMOTOR Owner's changes in an academy they opened are audited, as on the other tables
drop trigger if exists bm_audit on public.athlete_private;
create trigger bm_audit after insert or update or delete on public.athlete_private
  for each row execute function public.bm_audit();

-- ---------------------------------------------------------------------
-- 3) Move the notes off the athlete row (now, and whenever something writes them there)
-- ---------------------------------------------------------------------
create or replace function public.bm_keep_private(p_org uuid, p_athlete uuid, p_medical text, p_notes text) returns void
language sql security definer set search_path = public as $$
  insert into athlete_private (athlete_id, org_id, medical, notes)
  values (p_athlete, p_org, coalesce(p_medical, ''), coalesce(p_notes, ''))
  on conflict (athlete_id) do update set medical = excluded.medical, notes = excluded.notes
$$;

-- before an update: the athlete row already exists, so move the text and save the row empty
create or replace function public.athlete_private_move_upd() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.medical, '') <> '' or coalesce(new.notes, '') <> '' then
    perform bm_keep_private(new.org_id, new.id, new.medical, new.notes);
    new.medical := ''; new.notes := '';
  end if;
  return new;
end $$;
-- after an insert: the new athlete row exists now, so the text can be moved
create or replace function public.athlete_private_move_ins() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.medical, '') <> '' or coalesce(new.notes, '') <> '' then
    perform bm_keep_private(new.org_id, new.id, new.medical, new.notes);
    update athletes set medical = '', notes = '' where id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists athlete_private_move_upd on public.athletes;
create trigger athlete_private_move_upd before update on public.athletes
  for each row execute function public.athlete_private_move_upd();
drop trigger if exists athlete_private_move_ins on public.athletes;
create trigger athlete_private_move_ins after insert on public.athletes
  for each row execute function public.athlete_private_move_ins();

-- notes already on athlete rows (from the Stage 2 copy and the app)
insert into public.athlete_private (athlete_id, org_id, medical, notes)
select a.id, a.org_id, a.medical, a.notes from public.athletes a
 where a.medical <> '' or a.notes <> ''
on conflict (athlete_id) do update set medical = excluded.medical, notes = excluded.notes;
update public.athletes set medical = '', notes = '' where medical <> '' or notes <> '';

-- ---------------------------------------------------------------------
-- 4) The app's "anything changed?" check also sees these notes (staff only: it runs as the caller)
-- ---------------------------------------------------------------------
create or replace function public.bm_org_version(p_org uuid) returns text
language sql stable security invoker set search_path = public as $$
  select md5(concat_ws('|',
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from teams           where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from athletes        where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(team_id::text || athlete_id::text, ',' order by team_id, athlete_id)), '')
       from team_members where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from test_results    where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from payments        where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from athlete_records where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from org_records     where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from org_settings    where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(user_id::text || role || status || display_name, ',' order by user_id)), '')
       from org_members where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || role, ',' order by id)), '')
       from invites where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || coach_id::text || athlete_id::text, ',' order by id)), '')
       from coach_assignments where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || status || relation, ',' order by id)), '')
       from athlete_links where org_id = p_org),
    (select count(*) || ':' || coalesce(max(set_at)::text, '') from athlete_permissions where org_id = p_org),
    (select count(*) || ':' || coalesce(max(set_at)::text, '') from ranking_prefs       where org_id = p_org),
    (select count(*) || ':' || coalesce(max(shared_at)::text, '') from record_shares    where org_id = p_org),
    (select count(*) || ':' || coalesce(md5(string_agg(id::text || md5(data::text), ',' order by id)), '')
       from portal_records() where org_id = p_org),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from athlete_private  where org_id = p_org)))
$$;

-- ---------------------------------------------------------------------
-- 5) Who may call what, and live updates
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['staff_athletes()','bm_keep_private(uuid,uuid,text,text)','athlete_private_move_upd()',
                           'athlete_private_move_ins()','athlete_private_touch()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  -- RLS needs to call staff_athletes() as the signed-in user
  execute 'grant execute on function public.staff_athletes() to authenticated';
end $$;

do $$
begin
  alter publication supabase_realtime add table public.athlete_private;
exception when duplicate_object then null; when undefined_object then null;
end $$;

select 'Medical / injury notes and Notes are staff-only now: '
       || (select count(*) from public.athlete_private) || ' athlete(s) have notes in athlete_private, '
       || (select count(*) from public.athletes where medical <> '' or notes <> '') || ' athlete row(s) still hold notes (should be 0).' as result;


-- ======================================================================
-- 30_share_one_line.sql
-- ======================================================================
-- =====================================================================
-- BIOMOTOR Stage 3 (Dec 12, part 6, updated in part 7): one press of "Share with athlete" = one server change = one audit line.
-- TEST project only (lzcwwynjszrkbhlppoeh). Run once in the Supabase SQL editor, AFTER 18.
--
-- What it changes (only set_record_share and one small new table):
--   - The call always sets a value (shared = true or false). It never flips the switch.
--   - The report row is locked first, so two calls at the same moment cannot both write a line.
--   - Each press carries its own request id. The same request sent again (a retry) changes nothing and writes nothing.
--   - The audit line says where the change came from (which tab, which app version), for example
--     "sportTests report for athlete ... · press tab k3x9a v184". A line without that came from an app before v183.
--   - Part 7: every real change (Off -> On or On -> Off) writes exactly one line, in the same transaction as the change:
--     the line is written only when the share row was really added or really removed. If the line cannot be written,
--     the change is undone too. A call that changes nothing (already On, or a retry) writes nothing.
--   - The answer is the state on the server after the call (true = shared), and the app shows that answer.
-- Safe to run twice. Stops if it sees org_data (the live project) or if 18 is missing.
-- If you ever run 18 again, run this file again after it.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.record_shares') is null or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null then
    raise exception 'Run 18_share_reports_programs.sql first. Nothing was changed.';
  end if;
end $$;

-- presses already done (request ids), kept 7 days; only set_record_share reads or writes it
create table if not exists public.record_share_reqs (
  req       text primary key,
  record_id uuid not null,
  user_id   uuid,
  p_on      boolean not null,
  at        timestamptz not null default now()
);
alter table public.record_share_reqs enable row level security;
revoke all on public.record_share_reqs from public, anon, authenticated;

-- the old 3-value version goes; the app (v183) sends the request id and the source
drop function if exists public.set_record_share(uuid, boolean, uuid);

create or replace function public.set_record_share(p_record uuid, p_on boolean, p_athlete uuid default null,
                                                   p_req text default null, p_src text default null)
returns boolean
language plpgsql security definer set search_path = public as $$
declare r org_records; v_ath uuid; v_src text; v_reason text;
begin
  -- lock the report row: two presses at the same moment wait for each other, so one change writes one audit line
  select * into r from org_records where id = p_record and deleted_at is null for update;
  if r.id is null or not (r.kind = any (shareable_kinds())) then
    raise exception 'only a Sports Specific Test or a Fitness Consultation report can be shared' using errcode = '22023';
  end if;
  v_ath := bm_record_athlete(r.org_id, r.data);
  if v_ath is not null and p_athlete is not null and p_athlete <> v_ath then
    raise exception 'this report is not for that athlete' using errcode = '22023';
  end if;
  if v_ath is null then v_ath := p_athlete; end if;
  if v_ath is null then
    raise exception 'link this report to an athlete first' using errcode = '22023';
  end if;
  if not bm_record_for(r.org_id, r.data, v_ath) then
    raise exception 'this report is not for that athlete' using errcode = '22023';
  end if;
  if not can_set_athlete_perm(v_ath) then
    raise exception 'only the Owner, an Organization Admin or this athlete''s coach can share this report' using errcode = '42501';
  end if;
  -- the same press sent again (a retry): change nothing, write nothing, answer the state as it is
  if p_req is not null then
    if exists (select 1 from record_share_reqs where req = p_req) then
      return exists (select 1 from record_shares where record_id = p_record);
    end if;
    insert into record_share_reqs (req, record_id, user_id, p_on) values (p_req, p_record, auth.uid(), coalesce(p_on, false));
    delete from record_share_reqs where at < now() - interval '7 days';
  end if;
  v_src := nullif(left(regexp_replace(coalesce(p_src, ''), '[^A-Za-z0-9 ._:-]', '', 'g'), 80), '');
  v_reason := r.kind || ' report for athlete ' || v_ath::text || coalesce(' · ' || v_src, ' · no source given (app before v183)');
  -- part 7: the audit line hangs on the row change itself. A row really added (Off -> On) or really removed (On -> Off)
  -- writes exactly one line, in this same transaction. A call that changes nothing writes nothing.
  if coalesce(p_on, false) then
    insert into record_shares (record_id, org_id, athlete_id, shared_by, shared_at)
    values (p_record, r.org_id, v_ath, auth.uid(), now())
    on conflict (record_id) do nothing;
    if found then
      perform bm_log(r.org_id, 'share', 'org_records', p_record::text, v_reason,
                     jsonb_build_object('shared', false), jsonb_build_object('shared', true));
    end if;
  else
    delete from record_shares where record_id = p_record;
    if found then
      perform bm_log(r.org_id, 'unshare', 'org_records', p_record::text, v_reason,
                     jsonb_build_object('shared', true), jsonb_build_object('shared', false));
    end if;
  end if;
  return exists (select 1 from record_shares where record_id = p_record);
end $$;

revoke all on function public.set_record_share(uuid, boolean, uuid, text, text) from public, anon;
grant execute on function public.set_record_share(uuid, boolean, uuid, text, text) to authenticated;
notify pgrst, 'reload schema';

select 'Done (part 7): every real change of Share with athlete writes one audit line in the same step; a call that changes nothing writes nothing.' as result;


-- ======================================================================
-- 32_save_people.sql
-- ======================================================================
-- =====================================================================
-- BIOMOTOR Stage 3b (Dec 12): save people changes in table mode.
-- TEST project only (lzcwwynjszrkbhlppoeh). Run once in the Supabase SQL editor, AFTER 14 and 18
-- (and after 30 if you ran it; the order of 21 / 30 / 32 does not matter).
--
-- What the app can now save in table mode (before this, these changes stayed on the device):
--   - Members: role, status and display name of people who already have a login in this academy.
--     A brand-new person is NOT added here: they join with the invite link (accept_invite).
--   - Invites: create, change (revoke, expire), delete.
--   - Coach assignments: assign, archive, restore, notes.
--   - Athlete links (login = this athlete) and parent links (login = parent of this athlete).
--
-- Who may change what (the server decides, not the app):
--   - Members: Owner and Organization Admin (as before). Only an Owner changes an Owner or an Organization
--     Admin, and nobody changes their own role or status (the protect_members rule from Stage 1).
--   - Invites, coach assignments, athlete / parent links: Owner, Organization Admin, Head Coach, Staff Manager.
--     Only Owner / Organization Admin may invite an Organization Admin.
--   - Everyone else (Coach, Athlete, Parent, Viewer ...) is refused; the app undoes the change on that device.
-- Extra checks on the server:
--   - A coach assignment needs a staff login of this academy (not Athlete / Parent) as the coach.
--   - An athlete link needs a login with the Athlete role; a parent link needs a login with the Parent role.
--   - One athlete profile has at most one active athlete login.
--   - An invite's athlete must be an athlete of this academy, its coach a staff login of this academy.
--   - An invite token needs 24+ random characters (new invite, and a new link from "Resend").
-- Audit: every real change to members, invites, coach assignments and athlete links writes one line
--   (people_add / people_change / people_remove) in the same transaction, also changes from the accounts
--   panel and from accepting an invite. Invite tokens are never written into the audit line.
--   Owner / Organization Admin can read these lines. Changes made in the SQL editor are not logged.
-- Safe to run twice. Stops if it sees org_data (the live project) or if 14 / 18 are missing.
-- If you ever run 18 again, run this file again after it (18 resets the list of audit actions).
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.record_shares') is null or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null then
    raise exception 'Run 14_archive_speed_rankings.sql and 18_share_reports_programs.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Columns: the app's own ids (so a retry updates, not duplicates) and the invite's extra details
-- ---------------------------------------------------------------------
alter table public.invites           add column if not exists legacy_id text;                           -- (Stage 2 added it already)
alter table public.invites           add column if not exists data jsonb not null default '{}'::jsonb;   -- first, last, notes, accepted
alter table public.coach_assignments add column if not exists legacy_id text;
alter table public.athlete_links     add column if not exists legacy_id text;
create unique index if not exists invites_legacy     on public.invites           (org_id, legacy_id) where legacy_id is not null;
create unique index if not exists coach_asg_legacy   on public.coach_assignments (org_id, legacy_id) where legacy_id is not null;
create unique index if not exists athlete_links_legacy on public.athlete_links   (org_id, legacy_id) where legacy_id is not null;

-- ---------------------------------------------------------------------
-- 2) Audit actions for people changes, readable by Owner / Organization Admin
-- ---------------------------------------------------------------------
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in
  ('open','close','view','insert','update','delete',
   'archive','restore','purge','permission','submit','approve','reject','ranking','share','unshare',
   'people_add','people_change','people_remove'));

drop policy if exists al_org_read on public.audit_log;
create policy al_org_read on public.audit_log for select to authenticated
  using (org_id in (select admin_orgs())
         and action in ('archive','restore','purge','permission','submit','approve','reject','ranking','share','unshare',
                        'people_add','people_change','people_remove'));

-- ---------------------------------------------------------------------
-- 3) Rules that RLS alone cannot say (before insert / update)
-- ---------------------------------------------------------------------
create or replace function public.bm_member_role(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from org_members where org_id = p_org and user_id = p_user and status in ('Active','Pending') limit 1
$$;
revoke all on function public.bm_member_role(uuid, uuid) from public, anon, authenticated;

create or replace function public.people_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text;
begin
  if auth.uid() is null then return new; end if;                     -- SQL editor / import scripts
  if tg_table_name = 'invites' then
    new.email := lower(trim(new.email));
    if (tg_op = 'INSERT' or new.token is distinct from old.token) and length(coalesce(new.token, '')) < 24 then
      raise exception 'invite token too short (24 characters at least)' using errcode = '22023';
    end if;
    if tg_op = 'UPDATE' and (new.org_id is distinct from old.org_id) then
      raise exception 'an invite cannot move to another academy' using errcode = '42501';
    end if;
    if new.athlete_id is not null and not exists (select 1 from athletes where id = new.athlete_id and org_id = new.org_id) then
      raise exception 'that athlete is not in this academy' using errcode = '23503';
    end if;
    if new.coach_id is not null and coalesce(bm_member_role(new.org_id, new.coach_id), 'Athlete') in ('Athlete','Parent') then
      raise exception 'the coach must be a staff login of this academy' using errcode = '23503';
    end if;
  elsif tg_table_name = 'coach_assignments' then
    if new.status = 'Active' and coalesce(bm_member_role(new.org_id, new.coach_id), 'Athlete') in ('Athlete','Parent') then
      raise exception 'the coach must be a staff login of this academy' using errcode = '23503';
    end if;
  elsif tg_table_name = 'athlete_links' then
    if new.status = 'Active' then
      r := bm_member_role(new.org_id, new.user_id);
      if new.relation = 'self' and r is distinct from 'Athlete' then
        raise exception 'an athlete link needs a login with the Athlete role' using errcode = '23503';
      end if;
      if new.relation <> 'self' and r is distinct from 'Parent' then
        raise exception 'a parent link needs a login with the Parent role' using errcode = '23503';
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists people_rules on public.invites;
create trigger people_rules before insert or update on public.invites
  for each row execute function public.people_rules();
drop trigger if exists people_rules on public.coach_assignments;
create trigger people_rules before insert or update on public.coach_assignments
  for each row execute function public.people_rules();
drop trigger if exists people_rules on public.athlete_links;
create trigger people_rules before insert or update on public.athlete_links
  for each row execute function public.people_rules();

-- ---------------------------------------------------------------------
-- 4) One audit line for every real people change (after insert / update / delete)
-- ---------------------------------------------------------------------
create or replace function public.people_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; j jsonb; v_org uuid; v_row text; v_act text;
  f text[] := case tg_table_name
    when 'org_members'       then array['role','status','display_name']
    when 'invites'           then array['email','role','status','expires_on','athlete_id','coach_id']   -- never the token
    when 'coach_assignments' then array['coach_id','athlete_id','status','notes']
    else                          array['user_id','athlete_id','relation','status'] end;
begin
  if auth.uid() is null then return null; end if;
  if tg_op <> 'INSERT' then select coalesce(jsonb_object_agg(k, to_jsonb(old) -> k), '{}') into o from unnest(f) k; end if;
  if tg_op <> 'DELETE' then select coalesce(jsonb_object_agg(k, to_jsonb(new) -> k), '{}') into n from unnest(f) k; end if;
  if tg_op = 'UPDATE' and o = n then return null; end if;            -- nothing that matters changed: no line
  if tg_op = 'DELETE' then j := to_jsonb(old); else j := to_jsonb(new); end if;
  v_org := (j ->> 'org_id')::uuid;
  v_row := coalesce(j ->> 'id', j ->> 'user_id');                  -- org_members has no id: the login id
  v_act := case tg_op when 'INSERT' then 'people_add' when 'UPDATE' then 'people_change' else 'people_remove' end;
  perform bm_log(v_org, v_act, tg_table_name, v_row, tg_table_name, o, n);
  return null;
end $$;

drop trigger if exists people_audit on public.org_members;
create trigger people_audit after insert or update or delete on public.org_members
  for each row execute function public.people_audit();
drop trigger if exists people_audit on public.invites;
create trigger people_audit after insert or update or delete on public.invites
  for each row execute function public.people_audit();
drop trigger if exists people_audit on public.coach_assignments;
create trigger people_audit after insert or update or delete on public.coach_assignments
  for each row execute function public.people_audit();
drop trigger if exists people_audit on public.athlete_links;
create trigger people_audit after insert or update or delete on public.athlete_links
  for each row execute function public.people_audit();

-- ---------------------------------------------------------------------
-- 5) save_people: the app sends all people changes of one save in one call.
--    It runs AS THE CALLER (security invoker), so the RLS policies and the triggers above decide.
--    Each change is tried on its own: a refused change does not stop the others.
--    p_changes = {"changes":[{"t":"member|invite|coach|link","op":"add|change|remove","id":"<app id>","row":{...}}]}
--    Answer: [{"id":..,"t":..,"result":"ok|denied|failed|skipped|gone","why":".."}]
--    Safe to send twice: an "add" whose app id already exists updates that row instead.
-- ---------------------------------------------------------------------
create or replace function public.save_people(p_org uuid, p_changes jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare c jsonb; r jsonb; v_t text; v_op text; v_id text; v_u uuid; v_row uuid; v_n int;
  v_out jsonb := '[]'::jsonb; v_res text; v_why text; v_wide boolean;
  is_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if p_org is null or not exists (select 1 from my_orgs() m where m = p_org) then
    raise exception 'not a member of this academy' using errcode = '42501';
  end if;
  if jsonb_typeof(p_changes -> 'changes') is distinct from 'array' then
    raise exception 'changes must be a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_changes -> 'changes') > 500 then
    raise exception 'too many changes in one save (500 at most)' using errcode = '22023';
  end if;
  v_wide := exists (select 1 from wide_orgs() w where w = p_org);

  for c in select x from jsonb_array_elements(p_changes -> 'changes') x loop
    v_t := c ->> 't'; v_op := c ->> 'op'; v_id := c ->> 'id'; r := coalesce(c -> 'row', '{}'::jsonb);
    v_u := case when v_id ~ is_uuid then v_id::uuid end; v_row := null; v_res := 'ok'; v_why := '';
    begin
      if v_op not in ('add','change','remove') or v_id is null then
        v_res := 'failed'; v_why := 'unknown change';

      -- members: people who already have a login here; nobody new is added this way
      elsif v_t = 'member' then
        if v_u is null then
          v_res := 'skipped'; v_why := 'needs a login: send an invite, the person joins with the link';
        else
          update org_members set
            role         = case when r ? 'role' then r ->> 'role' else role end,
            status       = case when v_op = 'remove' then 'Removed' when r ? 'status' then r ->> 'status' else status end,
            display_name = case when r ? 'display_name' then left(coalesce(r ->> 'display_name', ''), 120) else display_name end
          where org_id = p_org and user_id = v_u;
          get diagnostics v_n = row_count;
          if v_n = 0 and exists (select 1 from admin_orgs() a where a = p_org) then
            v_res := 'skipped'; v_why := 'needs a login: send an invite, the person joins with the link';
          elsif v_n = 0 then v_res := 'denied'; v_why := 'not allowed for your role'; end if;
        end if;

      elsif v_t = 'invite' then
        select id into v_row from invites where org_id = p_org and (id = v_u or legacy_id = v_id) limit 1;
        if v_op = 'remove' then
          if v_row is null then v_res := case when v_wide then 'gone' else 'denied' end;
          else delete from invites where id = v_row; get diagnostics v_n = row_count; if v_n = 0 then v_res := 'denied'; end if; end if;
        elsif v_row is null and v_op = 'add' then
          insert into invites (org_id, legacy_id, email, role, token, status, expires_on, athlete_id, coach_id, data)
          values (p_org, case when v_u is null then v_id end, r ->> 'email', r ->> 'role', r ->> 'token',
                  coalesce(r ->> 'status', 'Pending'), coalesce((r ->> 'expires_on')::date, current_date + 14),
                  (r ->> 'athlete_id')::uuid, (r ->> 'coach_id')::uuid, coalesce(r -> 'data', '{}'::jsonb));
        elsif v_row is null then v_res := case when v_wide then 'gone' else 'denied' end;
        else
          update invites set
            email = coalesce(r ->> 'email', email), role = coalesce(r ->> 'role', role), status = coalesce(r ->> 'status', status),
            token = coalesce(r ->> 'token', token),                    -- "Resend" makes a new link
            expires_on = coalesce((r ->> 'expires_on')::date, expires_on),
            athlete_id = case when r ? 'athlete_id' then (r ->> 'athlete_id')::uuid else athlete_id end,
            coach_id   = case when r ? 'coach_id' then (r ->> 'coach_id')::uuid else coach_id end,
            data = case when r ? 'data' then coalesce(r -> 'data', '{}'::jsonb) else data end
          where id = v_row;
          get diagnostics v_n = row_count; if v_n = 0 then v_res := 'denied'; end if;
        end if;

      elsif v_t = 'coach' then
        select id into v_row from coach_assignments where org_id = p_org and (id = v_u or legacy_id = v_id) limit 1;
        if v_op = 'remove' then
          if v_row is null then v_res := case when v_wide then 'gone' else 'denied' end;
          else delete from coach_assignments where id = v_row; get diagnostics v_n = row_count; if v_n = 0 then v_res := 'denied'; end if; end if;
        elsif v_row is null and v_op = 'add' then
          insert into coach_assignments (org_id, legacy_id, coach_id, athlete_id, status, notes, assigned_on)
          values (p_org, case when v_u is null then v_id end, (r ->> 'coach_id')::uuid, (r ->> 'athlete_id')::uuid,
                  coalesce(r ->> 'status', 'Active'), coalesce(r ->> 'notes', ''), coalesce((r ->> 'assigned_on')::date, current_date));
        elsif v_row is null then v_res := case when v_wide then 'gone' else 'denied' end;
        else
          update coach_assignments set status = coalesce(r ->> 'status', status), notes = coalesce(r ->> 'notes', notes),
            assigned_on = coalesce((r ->> 'assigned_on')::date, assigned_on)
          where id = v_row;
          get diagnostics v_n = row_count; if v_n = 0 then v_res := 'denied'; end if;
        end if;

      elsif v_t = 'link' then
        select id into v_row from athlete_links where org_id = p_org and (id = v_u or legacy_id = v_id) limit 1;
        if v_op <> 'remove' and coalesce(r ->> 'status', 'Active') = 'Active' and coalesce(r ->> 'relation', 'self') = 'self'
           and exists (select 1 from athlete_links l where l.org_id = p_org and l.relation = 'self' and l.status = 'Active'
                        and l.athlete_id = coalesce((r ->> 'athlete_id')::uuid, (select athlete_id from athlete_links where id = v_row))
                        and l.id is distinct from v_row) then
          v_res := 'failed'; v_why := 'this athlete profile is already linked to another login: archive that link first';
        elsif v_op = 'remove' then
          if v_row is null then v_res := case when v_wide then 'gone' else 'denied' end;
          else delete from athlete_links where id = v_row; get diagnostics v_n = row_count; if v_n = 0 then v_res := 'denied'; end if; end if;
        elsif v_row is null and v_op = 'add' then
          insert into athlete_links (org_id, legacy_id, user_id, athlete_id, relation, status)
          values (p_org, case when v_u is null then v_id end, (r ->> 'user_id')::uuid, (r ->> 'athlete_id')::uuid,
                  coalesce(r ->> 'relation', 'self'), coalesce(r ->> 'status', 'Active'));
        elsif v_row is null then v_res := case when v_wide then 'gone' else 'denied' end;
        else
          update athlete_links set status = coalesce(r ->> 'status', status) where id = v_row;
          get diagnostics v_n = row_count; if v_n = 0 then v_res := 'denied'; end if;
        end if;

      else
        v_res := 'failed'; v_why := 'unknown change';
      end if;
      if v_res = 'denied' and v_why = '' then v_why := 'not allowed for your role'; end if;
      if v_res = 'gone' then v_why := 'already removed by someone else'; end if;
    exception
      when insufficient_privilege then v_res := 'denied'; v_why := left(sqlerrm, 200);
      when unique_violation then v_res := 'failed'; v_why := 'already exists (for example the same coach and athlete are already linked)';
      when others then v_res := 'failed'; v_why := left(sqlerrm, 200);
    end;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 't', v_t, 'op', v_op, 'result', v_res, 'why', v_why));
  end loop;
  return v_out;
end $$;
revoke all on function public.save_people(uuid, jsonb) from public, anon;
grant execute on function public.save_people(uuid, jsonb) to authenticated;

select 'Done (Stage 3b): people changes in table mode are saved with save_people; each real change writes one audit line.' as result;


-- ======================================================================
-- 36_hide_archived_athletes.sql
-- ======================================================================
-- =====================================================================
-- 36_hide_archived_athletes.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 14_archive_speed_rankings.sql, 18_share_reports_programs.sql
-- and 21_athlete_private_notes.sql. Safe to run more than once.
--
-- Your rule (Dec 12): an archived athlete is hidden from the coach on the
-- server too, not only in the app. The Owner's Restore works as before.
--
-- After this file, an archived athlete (Delete = archive for 30 days) and
-- everything that hangs on them (test results, records, notes, team
-- places, permissions, ranking settings) can be read and changed only by:
--   * the academy Owner and Organization Admins (they see the Archived
--     athletes list; only the Owner can restore, as before),
--   * the BIOMOTOR Owner, through the existing audited access.
-- Nobody else reads or changes them: not the assigned coach, not a Head
-- Coach or Staff Manager, not a team coach, not the athlete's own login
-- or a parent. As soon as the Owner restores the athlete, everything is
-- visible again to the same people as before.
--
-- Coach links, athlete links and parent links are NOT changed, so a
-- restore brings the coach, the athlete login and the parent back too.
-- Nothing is deleted. Changes no data, only who can see it.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.self_athletes()') is null or to_regprocedure('public.archived_athletes(uuid)') is null then
    raise exception 'Run 14_archive_speed_rankings.sql first. Nothing was changed.';
  end if;
  if to_regclass('public.record_shares') is null then
    raise exception 'Run 18_share_reports_programs.sql first. Nothing was changed.';
  end if;
  if to_regclass('public.athlete_private') is null or to_regprocedure('public.staff_athletes()') is null then
    raise exception 'Run 21_athlete_private_notes.sql first. Nothing was changed.';
  end if;
end $$;

-- Athletes the signed-in user sees. Owner / Organization Admin: all of the
-- academy, archived ones included. Everyone else: only athletes that are
-- not archived.
create or replace function public.visible_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select admin_orgs())
  union
  select a.id from athletes a where a.org_id in (select wide_orgs()) and a.deleted_at is null
  union
  select tm.athlete_id from team_members tm join athletes a on a.id = tm.athlete_id and a.deleted_at is null
   where tm.team_id in (select my_staff_teams())
  union
  select ca.athlete_id from coach_assignments ca join athletes a on a.id = ca.athlete_id and a.deleted_at is null
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select read_staff_orgs())
  union
  select linked_athletes()
$$;

-- Athletes the signed-in user may change (same rule for archived ones)
create or replace function public.editable_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select admin_orgs())
  union
  select a.id from athletes a where a.org_id in (select wide_orgs()) and a.deleted_at is null
  union
  select tm.athlete_id from team_members tm
    join team_staff ts on ts.team_id = tm.team_id and ts.user_id = auth.uid()
    join athletes a on a.id = tm.athlete_id and a.deleted_at is null
   where ts.org_id in (select staff_orgs())
  union
  select ca.athlete_id from coach_assignments ca join athletes a on a.id = ca.athlete_id and a.deleted_at is null
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select staff_orgs())
$$;

-- Staff who may read the staff-only notes (21): the same rule
create or replace function public.staff_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select admin_orgs())
  union
  select a.id from athletes a where a.org_id in (select wide_orgs()) and a.deleted_at is null
  union
  select tm.athlete_id from team_members tm join athletes a on a.id = tm.athlete_id and a.deleted_at is null
   where tm.team_id in (select my_staff_teams())
  union
  select ca.athlete_id from coach_assignments ca join athletes a on a.id = ca.athlete_id and a.deleted_at is null
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select read_staff_orgs())
$$;

-- The athlete's own login and their parents: not while the athlete is archived
create or replace function public.linked_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.athlete_id from athlete_links l join athletes a on a.id = l.athlete_id and a.deleted_at is null
   where l.user_id = auth.uid() and l.status = 'Active' and l.org_id in (select my_orgs())
$$;
create or replace function public.self_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.athlete_id from athlete_links l join athletes a on a.id = l.athlete_id and a.deleted_at is null
   where l.user_id = auth.uid() and l.status = 'Active' and l.relation = 'self' and l.org_id in (select my_orgs())
$$;

-- The athlete row itself: the "I added this athlete" rule no longer shows
-- an archived athlete to the staff member who added them
drop policy if exists ath_read on public.athletes;
create policy ath_read on public.athletes for select to authenticated
  using (id in (select visible_athletes())
         or (created_by = auth.uid() and org_id in (select staff_orgs()) and deleted_at is null));

-- Team places: a Head Coach / Staff Manager changed team places of the whole
-- academy through "all rows of my academy"; now only of athletes they may
-- change, so an archived athlete's team place is hidden from them too.
-- (Owner / Organization Admin and team coaches: as before.)
drop policy if exists tm_write on public.team_members;
create policy tm_write on public.team_members for all to authenticated
  using (athlete_id in (select editable_athletes()) and (org_id in (select wide_orgs()) or team_id in (select my_staff_teams())))
  with check (athlete_id in (select editable_athletes()) and (org_id in (select wide_orgs()) or team_id in (select my_staff_teams())));

grant execute on function public.visible_athletes(), public.editable_athletes(), public.staff_athletes(),
  public.linked_athletes(), public.self_athletes() to authenticated;

select 'Done: archived athletes are now hidden on the server from everyone except the academy Owner and Organization Admins. Restore brings them back.' as result;


-- ======================================================================
-- 38_inactive_view_only.sql
-- ======================================================================
-- =====================================================================
-- 38_inactive_view_only.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 36_hide_archived_athletes.sql (and 32_save_people.sql). Safe to run
-- more than once. Run it again after any re-run of 36.
-- Once 38 has written an "inactive" or "activate" line, re-running 14, 18 or
-- 32 stops with an audit_log_action_check error: run 38 instead of them.
--
-- Your rule (Dec 12):
--   * Inactive (a break) is its own status. Coaches still see an
--     inactive athlete, view only. Only the academy Owner and an
--     Organization Admin can set an athlete inactive or make them
--     active again.
--   * Delete / Archive ("Left academy") is not Inactive: it is the
--     30-day archive (deleted_at). An archived athlete is seen only by
--     the academy Owner and Organization Admins (36). The Owner restores,
--     as before.
--
-- After this file, for an athlete whose status is Inactive:
--   * the assigned coach, a team coach, a Head Coach and a Staff Manager
--     can still READ the athlete and everything about them, but cannot
--     change the athlete, add or change results, records, staff-only
--     notes or team places, delete (archive) the athlete, give the
--     athlete a permission, or share a report with them;
--   * only the academy Owner and Organization Admins (and the BIOMOTOR
--     Owner through the existing audited access) can change anything,
--     and only they can move the status to or from Inactive. Each such
--     change is written to the audit log ("inactive" / "activate").
-- Also: the Archived athletes list can now be read by Organization
-- Admins too (Restore stays Owner only), and a coach can no longer give
-- an archived athlete a permission or share a report with them.
-- Changes no data, only who can do what.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.archived_athletes(uuid)') is null or to_regprocedure('public.can_set_athlete_perm(uuid)') is null then
    raise exception 'Run 14_archive_speed_rankings.sql first. Nothing was changed.';
  end if;
  if to_regprocedure('public.staff_athletes()') is null
     or position('deleted_at is null' in pg_get_functiondef('public.visible_athletes()'::regprocedure)) = 0 then
    raise exception 'Run 36_hide_archived_athletes.sql first. Nothing was changed.';
  end if;
end $$;

-- Athletes the signed-in user may CHANGE. Owner / Organization Admin: all of
-- the academy, as before. Everyone else: only athletes that are not archived
-- and not inactive (an inactive athlete is view only for them).
create or replace function public.editable_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select admin_orgs())
  union
  select a.id from athletes a where a.org_id in (select wide_orgs())
     and a.deleted_at is null and a.status not in ('Inactive','Archived')
  union
  select tm.athlete_id from team_members tm
    join team_staff ts on ts.team_id = tm.team_id and ts.user_id = auth.uid()
    join athletes a on a.id = tm.athlete_id and a.deleted_at is null and a.status not in ('Inactive','Archived')
   where ts.org_id in (select staff_orgs())
  union
  select ca.athlete_id from coach_assignments ca
    join athletes a on a.id = ca.athlete_id and a.deleted_at is null and a.status not in ('Inactive','Archived')
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select staff_orgs())
$$;

-- Who may give the athlete a permission (Speed Track) or share a report with
-- them: Owner / Organization Admin, or the assigned coach while the athlete
-- is neither archived nor inactive.
create or replace function public.can_set_athlete_perm(p_athlete uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from athletes a where a.id = p_athlete and a.deleted_at is null and a.org_id in (select admin_orgs()))
      or exists (select 1 from coach_assignments ca
                   join athletes a on a.id = ca.athlete_id and a.deleted_at is null and a.status not in ('Inactive','Archived')
                  where ca.athlete_id = p_athlete and ca.coach_id = auth.uid() and ca.status = 'Active'
                    and ca.org_id in (select staff_orgs()))
$$;

-- Only Owner / Organization Admin move an athlete to or from Inactive
create or replace function public.athlete_status_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare was text := case when tg_op = 'UPDATE' then old.status end;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  if not (coalesce(was, '') in ('Inactive','Archived') or new.status in ('Inactive','Archived')) then return new; end if;
  if auth.uid() is null then return new; end if;                          -- SQL editor / copy script
  if new.org_id not in (select admin_orgs()) then
    raise exception 'only the academy Owner or an Organization Admin can set an athlete inactive or make them active again'
      using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    perform bm_log(new.org_id, case when new.status in ('Inactive','Archived') then 'inactive' else 'activate' end,
                   'athletes', new.id::text, '', jsonb_build_object('name', new.name, 'status', old.status),
                   jsonb_build_object('name', new.name, 'status', new.status));
  end if;
  return new;
end $$;
drop trigger if exists athlete_status_rules on public.athletes;
create trigger athlete_status_rules before insert or update on public.athletes
  for each row execute function public.athlete_status_rules();

-- The Archived athletes list: Owner and Organization Admins (Restore stays Owner only)
create or replace function public.archived_athletes(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_org not in (select admin_orgs()) then
    raise exception 'only the academy Owner or an Organization Admin sees the archive' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'app_id', coalesce(a.legacy_id, a.id::text), 'name', a.name, 'archived_at', a.deleted_at,
             'purge_after', a.deleted_at + interval '30 days',
             'archived_by', coalesce(nullif(m.display_name, ''), nullif(p.name, ''), p.email, ''))
           order by a.deleted_at desc)
      from athletes a
      left join org_members m on m.org_id = a.org_id and m.user_id = (a.data->>'archived_by')::uuid
      left join profiles p on p.id = (a.data->>'archived_by')::uuid
     where a.org_id = p_org and a.deleted_at is not null), '[]'::jsonb);
end $$;

-- Two new audit actions (all earlier ones kept), readable by Owner / Organization Admin
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in
  ('open','close','view','insert','update','delete',
   'archive','restore','purge','permission','submit','approve','reject','ranking','share','unshare',
   'people_add','people_change','people_remove','inactive','activate'));

drop policy if exists al_org_read on public.audit_log;
create policy al_org_read on public.audit_log for select to authenticated
  using (org_id in (select admin_orgs())
         and action in ('archive','restore','purge','permission','submit','approve','reject','ranking','share','unshare',
                        'people_add','people_change','people_remove','inactive','activate'));

grant execute on function public.editable_athletes(), public.can_set_athlete_perm(uuid), public.archived_athletes(uuid) to authenticated;

select 'Done: an inactive athlete is view only for coaches; only the Owner or an Organization Admin can set Inactive or make an athlete active again.' as result;


-- ======================================================================
-- 40_org_admin_restore.sql
-- ======================================================================
-- =====================================================================
-- 40_org_admin_restore.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 38_inactive_view_only.sql. Safe to run more than once.
-- Run it again after any re-run of 14 (14 puts back "Owner only").
--
-- Your rule (Dec 12): an Organization Admin may restore an archived
-- (deleted) athlete too, not only the academy Owner.
--
-- After this file, the academy Owner and Organization Admins (and the
-- BIOMOTOR Owner through the existing audited access) can restore an
-- archived athlete. Every restore is written to the audit log
-- ("restore", with who did it), as before. Nobody else can restore.
-- Changes no data, only who can restore.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.athlete_status_rules()') is null then
    raise exception 'Run 38_inactive_view_only.sql first. Nothing was changed.';
  end if;
end $$;

create or replace function public.athlete_archive_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare w tstzrange;
begin
  if old.deleted_at is null and new.deleted_at is not null then
    new.data := coalesce(new.data, '{}'::jsonb) || jsonb_build_object(
      'archived_by', auth.uid(), 'archived_at', new.deleted_at, 'purge_after', new.deleted_at + interval '30 days');
    perform bm_log(new.org_id, 'archive', 'athletes', new.id::text, 'deleted in the app: archived for 30 days',
                   jsonb_build_object('name', old.name), jsonb_build_object('purge_after', new.deleted_at + interval '30 days'));
  elsif old.deleted_at is not null and new.deleted_at is null then
    if auth.uid() is not null and new.org_id not in (select admin_orgs()) then
      raise exception 'only the academy Owner or an Organization Admin can restore an archived athlete' using errcode = '42501';
    end if;
    new.data := coalesce(new.data, '{}'::jsonb) - 'archived_by' - 'archived_at' - 'purge_after';
    -- records removed together with the athlete (same save, within 10 minutes) come back too
    w := tstzrange(old.deleted_at - interval '10 minutes', old.deleted_at + interval '10 minutes', '[]');
    update test_results    set deleted_at = null where athlete_id = new.id and deleted_at <@ w;
    update payments        set deleted_at = null where athlete_id = new.id and deleted_at <@ w;
    update athlete_records set deleted_at = null where athlete_id = new.id and deleted_at <@ w;
    perform bm_log(new.org_id, 'restore', 'athletes', new.id::text, '', null, jsonb_build_object('name', new.name));
  elsif old.deleted_at is not null and new.deleted_at is not null and auth.uid() is not null then
    raise exception 'this athlete is archived; the academy Owner or an Organization Admin can restore them first' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.restore_athlete(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select org_id into o from athletes where id = p_id and deleted_at is not null;
  if o is null then return false; end if;
  if o not in (select admin_orgs()) then
    raise exception 'only the academy Owner or an Organization Admin can restore an archived athlete' using errcode = '42501';
  end if;
  update athletes set deleted_at = null where id = p_id;
  return true;
end $$;
grant execute on function public.restore_athlete(uuid) to authenticated;

select 'Done: the academy Owner and Organization Admins can restore an archived athlete; each restore is in the audit log.' as result;


-- ======================================================================
-- 41_archived_by_fallback.sql
-- ======================================================================
-- =====================================================================
-- 41_archived_by_fallback.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 38_inactive_view_only.sql (and 40). Safe to run more than once.
-- Run it again after any re-run of 14 or 38 (both put back the old
-- Archived athletes list).
--
-- Your request (Dec 12): in the Archived athletes list, "Deleted by" is
-- empty for older archives (for example rati and Test Athlete). Fill it
-- from the audit log where possible, otherwise show "Unknown".
--
-- "Deleted by" now comes from, in this order:
--   1. who the app recorded when the athlete was deleted (as before);
--   2. the newest audit log line for that athlete that archived it
--      ("archive", or an audited change that set it deleted);
--   3. otherwise "Unknown".
-- A delete made in the SQL editor has no user, so it shows "Unknown".
-- Only the list changes. No data, roles or rules change.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.athlete_status_rules()') is null then
    raise exception 'Run 38_inactive_view_only.sql first. Nothing was changed.';
  end if;
end $$;

-- The list itself, used by archived_athletes() below and by the check at
-- the end. Not callable from the app (no grant to app users).
create or replace function public.archived_athletes_list(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', x.id, 'app_id', x.app_id, 'name', x.name, 'archived_at', x.deleted_at,
             'purge_after', x.deleted_at + interval '30 days',
             'archived_by', coalesce(
                nullif(m.display_name, ''), nullif(p.name, ''), nullif(p.email, ''), 'Unknown'),
             'archived_by_from', case when x.app_by is not null and coalesce(m.user_id, p.id) is not null then 'app'
                                      when x.log_by is not null and coalesce(m.user_id, p.id) is not null then 'audit log'
                                      else 'unknown' end)
           order by x.deleted_at desc)
      from (
        select a.id, coalesce(a.legacy_id, a.id::text) as app_id, a.name, a.deleted_at, a.org_id,
               case when (a.data->>'archived_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    then (a.data->>'archived_by')::uuid end as app_by,
               (select l.user_id
                  from audit_log l
                 where l.table_name = 'athletes'
                   and l.row_id = a.id::text
                   and l.user_id is not null
                   and (l.action = 'archive'
                        or (l.action = 'update'
                            and l.old_data->>'deleted_at' is null
                            and l.new_data->>'deleted_at' is not null))
                 order by l.at desc, l.id desc
                 limit 1) as log_by
          from athletes a
         where a.org_id = p_org and a.deleted_at is not null
      ) x
      left join org_members m on m.org_id = x.org_id and m.user_id = coalesce(x.app_by, x.log_by)
      left join profiles p on p.id = coalesce(x.app_by, x.log_by)), '[]'::jsonb)
$$;
revoke all on function public.archived_athletes_list(uuid) from public, anon, authenticated;

create or replace function public.archived_athletes(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_org not in (select admin_orgs()) then
    raise exception 'only the academy Owner or an Organization Admin sees the archive' using errcode = '42501';
  end if;
  return archived_athletes_list(p_org);
end $$;

revoke all on function public.archived_athletes(uuid) from public, anon;
grant execute on function public.archived_athletes(uuid) to authenticated;

-- Check (read only): every archived athlete with who deleted them and
-- where that name came from ("app", "audit log" or "unknown").
select o.name as academy, r->>'name' as athlete, r->>'archived_by' as deleted_by,
       r->>'archived_by_from' as found_in, (r->>'archived_at')::timestamptz as deleted_on
  from organizations o
  cross join lateral jsonb_array_elements(public.archived_athletes_list(o.id)) r
 order by 1, 5 desc;


-- ======================================================================
-- 43_move_old_submissions.sql
-- ======================================================================
-- =====================================================================
-- 43_move_old_submissions.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 14_archive_speed_rankings.sql. Safe to run more than once.
--
-- Your request (Dec 12): the old academy-wide "To verify" card is gone
-- from Live Speed Testing (app v190). Its older pending sprint
-- submissions (for example Swara Avnish's) move into the new
-- "Athlete sprints waiting for approval" list.
--
-- What this file does, for each older submission that is still
-- Pending and is a sprint:
--   - adds the same sprint as a "Pending" sprint for that athlete, so
--     a coach approves or rejects it in the new list (every approval
--     is written to the audit log, as for any athlete sprint);
--   - marks the old submission "Moved" (it is kept, not deleted);
--   - writes one audit log line per moved sprint.
-- Older jump (CMJ) submissions are not sprints, so they stay as they
-- are. App v190 shows them in the same list with Approve and Reject.
--
-- It also closes the old way in: until now an athlete could still send
-- an "athlete submission" record (the old To verify path) without the
-- per-athlete permission. From now on only staff who may edit that
-- athlete can add or change a submission. Athletes send sprints only
-- through Live Speed Track, with permission, as Pending.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.sprint_rules()') is null or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null then
    raise exception 'Run 14_archive_speed_rankings.sql first. Nothing was changed.';
  end if;
end $$;

create or replace function public.submission_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind <> 'submission' or auth.uid() is null then return new; end if;
  if new.athlete_id in (select editable_athletes()) then return new; end if;
  raise exception 'athletes send sprints in Live Speed Track, after the coach gives permission' using errcode = '42501';
end $$;
drop trigger if exists submission_rules on public.athlete_records;
create trigger submission_rules before insert or update on public.athlete_records
  for each row execute function public.submission_rules();

do $$
declare r record; nid text; nd jsonb; n int := 0;
begin
  for r in
    select s.id, s.org_id, s.athlete_id, s.legacy_id, s.record_date, s.data,
           coalesce(nullif(s.data->>'athlete', ''), a.legacy_id, a.id::text) as app_ath
      from athlete_records s
      join athletes a on a.id = s.athlete_id
     where s.kind = 'submission'
       and s.deleted_at is null
       and s.data->>'status' = 'Pending'
       and coalesce(s.data->>'kind', 'sprint') = 'sprint'
     order by s.record_date, s.id
  loop
    nid := coalesce(nullif(r.legacy_id, ''), r.id::text) || '-sprint';
    nd := jsonb_strip_nulls(jsonb_build_object(
            'id', nid,
            'athlete', r.app_ath,
            'date', coalesce(nullif(r.data->>'date', ''), r.record_date::text),
            'drill', coalesce(nullif(r.data->>'drill', ''), 'Sprint'),
            'distance', r.data->'distance',
            'time', r.data->'time',
            'method', nullif(r.data->>'method', ''),
            'type', case when coalesce(r.data->>'drill', '') ~* 'fly' then 'Flying' else 'Standing' end,
            'note', nullif(r.data->>'note', ''),
            'selfRec', true,
            'status', 'Pending',
            'movedFrom', 'older submission ' || coalesce(nullif(r.legacy_id, ''), r.id::text),
            't', (extract(epoch from now()) * 1000)::bigint));
    insert into athlete_records (org_id, legacy_id, athlete_id, kind, record_date, data)
    values (r.org_id, nid, r.athlete_id, 'sprint', r.record_date, nd)
    on conflict (org_id, kind, legacy_id) where legacy_id is not null do nothing;
    update athlete_records
       set data = data || jsonb_build_object('status', 'Moved', 'movedTo', nid, 'movedAt', now())
     where id = r.id;
    perform bm_log(r.org_id, 'submit', 'athlete_records', nid,
                   'moved from the old To verify list to Athlete sprints waiting for approval', r.data, nd);
    n := n + 1;
  end loop;
  raise notice 'Moved % older sprint submission(s) to the waiting for approval list.', n;
end $$;

-- Check (read only): older submissions and where each one is now.
select o.name as academy, a.name as athlete, s.data->>'kind' as kind, s.data->>'status' as old_status,
       s.data->>'movedTo' as moved_to,
       (select p.data->>'status' from athlete_records p
         where p.org_id = s.org_id and p.kind = 'sprint' and p.legacy_id = s.data->>'movedTo') as sprint_status
  from athlete_records s
  join athletes a on a.id = s.athlete_id
  join organizations o on o.id = s.org_id
 where s.kind = 'submission' and s.deleted_at is null
 order by 1, 2;


-- ======================================================================
-- 45_meal_hr_tables.sql
-- ======================================================================
-- =====================================================================
-- 45_meal_hr_tables.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 36_hide_archived_athletes.sql and 38_inactive_view_only.sql.
-- Safe to run more than once. It never deletes a log row.
--
-- Your request (Dec 13): the athlete portal shows "404 (Not Found)" for
-- meal_logs in the browser console. The app still keeps two kinds of
-- logs in their own tables (as on live):
--   meal_logs : meals, plus what athletes log themselves
--               (meal = 'LOAD' RPE, 'WELL' wellness, 'HR' / 'HRV' when
--               hr_logs was missing)
--   hr_logs   : heart-rate sessions and HRV tests (id hs_... / hv_...)
-- The test project never had these two tables, so the app got 404.
--
-- This file makes both tables the multi-academy way:
--   * the same columns the app already uses (athlete_id = the app's
--     athlete id, log_date, meal / kind, data, email, user_id), so the
--     app keeps working, PLUS
--   * org_id (which academy) and athlete_uuid (the athletes row). The
--     server fills and checks both: a log can only be for an athlete of
--     that academy.
--
-- Who may do what (server rules, RLS):
--   read   : the logs of athletes you may see, the same rule as
--            everywhere: staff and Viewers their athletes (coach =
--            assigned athletes and his teams), athlete / parent their
--            own linked athlete(s). Archived athletes: only Owner /
--            Org Admin (also for rows a coach wrote himself).
--   add    : only as yourself; staff for athletes they may change;
--            athlete / parent for their own linked athlete(s).
--   change : meal_logs: nobody (as live). hr_logs: staff who may change
--            that athlete. Academy, athlete and owner of a row never
--            change.
--   delete : meal_logs: your own rows (of an athlete you still see),
--            or Owner / Org Admin.
--            hr_logs: the same, or staff who may change that athlete.
-- Every write the BIOMOTOR Owner makes in another academy is audited,
-- like all other tables (bm_audit).
--
-- Part 3 adds bm_import_logs(): used only by copy-meal-hr.mjs with the
-- test project's service key to copy rows exported from live. App users
-- cannot call it.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.athlete_status_rules()') is null then
    raise exception 'Run 38_inactive_view_only.sql first. Nothing was changed.';
  end if;
  if to_regclass('public.meal_logs') is not null and not exists (
       select 1 from information_schema.columns where table_schema = 'public' and table_name = 'meal_logs' and column_name = 'org_id') then
    raise exception 'meal_logs already exists in the old (live) form, without org_id. Stopped so nothing is lost. Tell Claude.';
  end if;
  if to_regclass('public.hr_logs') is not null and not exists (
       select 1 from information_schema.columns where table_schema = 'public' and table_name = 'hr_logs' and column_name = 'org_id') then
    raise exception 'hr_logs already exists in the old (live) form, without org_id. Stopped so nothing is lost. Tell Claude.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) The two tables
-- ---------------------------------------------------------------------
create table if not exists public.meal_logs (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations(id) on delete cascade,
  athlete_uuid uuid not null references public.athletes(id) on delete cascade,
  athlete_id   text not null,                 -- the app's athlete id (at_... or the row id)
  user_id      uuid default auth.uid() references auth.users(id) on delete set null,  -- who logged it (empty for copied rows of people not signed up yet)
  email        text not null default '',
  log_date     date not null default current_date,
  meal         text not null default '',      -- breakfast ... / LOAD / WELL / HR / HRV
  data         jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists meal_logs_org_ath on public.meal_logs (org_id, athlete_id, log_date);
create index if not exists meal_logs_ath_uuid on public.meal_logs (athlete_uuid);
create index if not exists meal_logs_user on public.meal_logs (user_id);

create table if not exists public.hr_logs (
  id           text primary key,              -- the app's own id (hs_..., hv_...)
  org_id       uuid not null references public.organizations(id) on delete cascade,
  athlete_uuid uuid not null references public.athletes(id) on delete cascade,
  athlete_id   text not null,
  kind         text not null check (kind in ('HR','HRV')),
  log_date     date not null,
  data         jsonb not null default '{}'::jsonb,
  user_id      uuid default auth.uid() references auth.users(id) on delete set null,
  email        text not null default '',
  created_at   timestamptz not null default now()
);
create index if not exists hr_logs_org_ath on public.hr_logs (org_id, athlete_id, log_date);
create index if not exists hr_logs_ath_uuid on public.hr_logs (athlete_uuid);
create index if not exists hr_logs_user on public.hr_logs (user_id);

-- ---------------------------------------------------------------------
-- 2) Fill and check academy + athlete; fix the owner of a new row
-- ---------------------------------------------------------------------
create or replace function public.log_row_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_ath uuid; n int;
begin
  if tg_op = 'UPDATE' then
    if new.org_id is distinct from old.org_id or new.athlete_id is distinct from old.athlete_id
       or new.athlete_uuid is distinct from old.athlete_uuid or new.user_id is distinct from old.user_id then
      raise exception 'the academy, athlete and owner of a log cannot be changed';
    end if;
    return new;
  end if;

  -- a signed-in person always logs as themselves
  if auth.uid() is not null then new.user_id := auth.uid(); end if;
  new.athlete_id := coalesce(nullif(trim(new.athlete_id), ''), new.athlete_uuid::text);
  if new.athlete_id is null then raise exception 'a log needs an athlete'; end if;

  -- no academy given (for example a log saved offline by an older app): take it
  -- from the athlete, but only when exactly one of my academies has that athlete
  if new.org_id is null then
    if auth.uid() is null then raise exception 'a copied log needs its academy (org_id)'; end if;
    select min(a.org_id::text)::uuid, count(distinct a.org_id) into v_org, n
      from athletes a
     where (a.legacy_id = new.athlete_id or a.id::text = new.athlete_id)
       and a.org_id in (select my_orgs());
    if n <> 1 then raise exception 'athlete % is not in exactly one of your academies; the app must send org_id', new.athlete_id; end if;
    new.org_id := v_org;
  end if;

  -- the athlete must belong to that academy (app id first, then the row id)
  select a.id into v_ath from athletes a
   where a.org_id = new.org_id and (a.legacy_id = new.athlete_id or a.id::text = new.athlete_id)
   order by (a.legacy_id = new.athlete_id) desc nulls last limit 1;
  if v_ath is null then raise exception 'athlete % is not in this academy', new.athlete_id; end if;
  if new.athlete_uuid is not null and new.athlete_uuid <> v_ath then
    raise exception 'athlete_uuid does not match athlete %', new.athlete_id;
  end if;
  new.athlete_uuid := v_ath;
  return new;
end $$;

drop trigger if exists log_row_rules on public.meal_logs;
create trigger log_row_rules before insert or update on public.meal_logs
  for each row execute function public.log_row_rules();
drop trigger if exists log_row_rules on public.hr_logs;
create trigger log_row_rules before insert or update on public.hr_logs
  for each row execute function public.log_row_rules();

drop trigger if exists bm_audit on public.meal_logs;
create trigger bm_audit after insert or update or delete on public.meal_logs
  for each row execute function public.bm_audit();
drop trigger if exists bm_audit on public.hr_logs;
create trigger bm_audit after insert or update or delete on public.hr_logs
  for each row execute function public.bm_audit();

-- ---------------------------------------------------------------------
-- 3) Server rules (RLS)
-- ---------------------------------------------------------------------
alter table public.meal_logs enable row level security;
alter table public.hr_logs   enable row level security;
revoke all on public.meal_logs from anon;
revoke all on public.hr_logs   from anon;
grant select, insert, delete on public.meal_logs to authenticated;
revoke update on public.meal_logs from authenticated;
grant select, insert, update, delete on public.hr_logs to authenticated;

drop policy if exists ml_read   on public.meal_logs;
drop policy if exists ml_insert on public.meal_logs;
drop policy if exists ml_delete on public.meal_logs;
create policy ml_read on public.meal_logs for select to authenticated using (
  athlete_uuid in (select visible_athletes()));
create policy ml_insert on public.meal_logs for insert to authenticated with check (
  user_id = auth.uid() and org_id in (select my_orgs())
  and (athlete_uuid in (select linked_athletes()) or athlete_uuid in (select editable_athletes())));
create policy ml_delete on public.meal_logs for delete to authenticated using (
  (user_id = auth.uid() and athlete_uuid in (select visible_athletes())) or org_id in (select admin_orgs()));

drop policy if exists hr_read   on public.hr_logs;
drop policy if exists hr_insert on public.hr_logs;
drop policy if exists hr_update on public.hr_logs;
drop policy if exists hr_delete on public.hr_logs;
create policy hr_read on public.hr_logs for select to authenticated using (
  athlete_uuid in (select visible_athletes()));
create policy hr_insert on public.hr_logs for insert to authenticated with check (
  user_id = auth.uid() and org_id in (select my_orgs())
  and (athlete_uuid in (select linked_athletes()) or athlete_uuid in (select editable_athletes())));
create policy hr_update on public.hr_logs for update to authenticated
  using (athlete_uuid in (select editable_athletes()))
  with check (athlete_uuid in (select editable_athletes()));
create policy hr_delete on public.hr_logs for delete to authenticated using (
  (user_id = auth.uid() and athlete_uuid in (select visible_athletes())) or athlete_uuid in (select editable_athletes()));

-- ---------------------------------------------------------------------
-- 4) Copy rows exported from live (only for copy-meal-hr.mjs)
--    p_table : 'meal_logs' or 'hr_logs'
--    p_rows  : the exported rows (JSON array, live columns)
--    p_org   : the academy; empty = the academy of the copied backup
-- Keeps each row's id, date and data. Who logged it: the test login with
-- the same email, else empty (the email stays on the row). A row whose
-- athlete is not in the academy is skipped (and listed). The same file
-- again adds nothing twice.
-- ---------------------------------------------------------------------
create or replace function public.bm_import_logs(p_table text, p_rows jsonb, p_org uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_org uuid; r jsonb; v_ath uuid; v_user uuid; n_in int := 0; n_new int := 0; n_had int := 0;
        skipped jsonb := '[]'::jsonb; k int;
begin
  if to_regclass('public.org_data') is not null then raise exception 'live project: stopped'; end if;
  if p_table not in ('meal_logs','hr_logs') then raise exception 'unknown table %', p_table; end if;
  v_org := coalesce(p_org, (select org_id from legacy_import where org_id is not null order by imported_at desc nulls last limit 1));
  if v_org is null or not exists (select 1 from organizations where id = v_org) then
    raise exception 'no academy found: copy the backup first (Stage 2)';
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    n_in := n_in + 1;
    select a.id into v_ath from athletes a
     where a.org_id = v_org and (a.legacy_id = r->>'athlete_id' or a.id::text = r->>'athlete_id')
     order by (a.legacy_id = r->>'athlete_id') desc nulls last limit 1;
    if v_ath is null then
      skipped := skipped || jsonb_build_object('id', r->>'id', 'athlete_id', r->>'athlete_id', 'reason', 'athlete not in this academy');
      continue;
    end if;
    select u.id into v_user from auth.users u where lower(u.email) = lower(nullif(r->>'email', '')) limit 1;
    if p_table = 'meal_logs' then
      insert into meal_logs (id, org_id, athlete_uuid, athlete_id, user_id, email, log_date, meal, data, created_at)
      values (coalesce(nullif(r->>'id', '')::uuid, gen_random_uuid()), v_org, v_ath, r->>'athlete_id', v_user,
              coalesce(r->>'email', ''), coalesce(nullif(r->>'log_date', '')::date, current_date), coalesce(r->>'meal', ''),
              coalesce(r->'data', '{}'::jsonb), coalesce(nullif(r->>'created_at', '')::timestamptz, now()))
      on conflict (id) do nothing;
    else
      if coalesce(r->>'kind', '') not in ('HR','HRV') or nullif(r->>'id', '') is null or nullif(r->>'log_date', '') is null then
        skipped := skipped || jsonb_build_object('id', r->>'id', 'athlete_id', r->>'athlete_id', 'reason', 'id, kind (HR/HRV) or date missing');
        continue;
      end if;
      insert into hr_logs (id, org_id, athlete_uuid, athlete_id, kind, log_date, data, user_id, email, created_at)
      values (r->>'id', v_org, v_ath, r->>'athlete_id', r->>'kind', (r->>'log_date')::date, coalesce(r->'data', '{}'::jsonb),
              v_user, coalesce(r->>'email', ''), coalesce(nullif(r->>'created_at', '')::timestamptz, now()))
      on conflict (id) do nothing;
    end if;
    get diagnostics k = row_count;
    if k > 0 then n_new := n_new + 1; else n_had := n_had + 1; end if;
  end loop;
  return jsonb_build_object('table', p_table, 'org_id', v_org, 'in_file', n_in, 'copied', n_new,
                            'already_there', n_had, 'skipped', jsonb_array_length(skipped), 'skipped_rows', skipped);
end $$;
revoke all on function public.bm_import_logs(text, jsonb, uuid) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.bm_import_logs(text, jsonb, uuid) to service_role;
    grant select on public.meal_logs, public.hr_logs to service_role;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5) Read-only check: how many log rows each academy has now
-- ---------------------------------------------------------------------
select o.name as academy,
       (select count(*) from meal_logs m where m.org_id = o.id) as meal_logs_rows,
       (select count(*) from hr_logs h where h.org_id = o.id)   as hr_logs_rows,
       'tables ready' as status
  from organizations o
 order by o.name;


-- ======================================================================
-- 47_member_details.sql
-- ======================================================================
-- =====================================================================
-- 47_member_details.sql   (Stage 4, step 1)
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 32_save_people.sql and 38_inactive_view_only.sql (45 is not needed).
-- Safe to run more than once. It never deletes or overwrites a detail
-- that is already saved.
--
-- Until now, in table mode, a member's title, bio, phone and the other
-- "Owner / Staff Profile" fields stayed on one device only. This file
-- keeps them in the academy's tables:
--   member_details  : title, bio and the other profile fields
--                     (department, certifications, specialties, sports
--                     coached, position groups, contact preferences,
--                     availability)
--   member_contacts : phone
-- One row per member of an academy (the same person can have a
-- different title in two academies). The photo is NOT here: photos move
-- to Storage in Stage 4 step 2.
--
-- Who may READ (server rules, RLS):
--   details : your own; Owner, Organization Admin, Head Coach and Staff
--             Manager see everyone's; every member of the academy sees
--             the details of staff (so an athlete sees "Coach Rahul,
--             Strength & Conditioning"), not of athletes or parents.
--   phone   : your own; staff of the academy (every role except Athlete
--             and Parent). Athletes and parents never see other phones.
-- Who may CHANGE:
--   your own details and phone: every member;
--   anyone's: Owner and Organization Admin. Only an Owner changes an
--   Owner's details (the same rule as roles in Stage 1).
--   Changes go through one server function, save_member_details(); the
--   app cannot write these tables directly.
-- Audit: every real change writes exactly one line (people_change,
--   table member_details) with the old and new values, in the same
--   transaction. Saving the same values again writes nothing.
--   Owner / Organization Admin can read these lines.
--
-- Part 3 copies the details from the old backup that Stage 2 left on
-- this project (legacy_import), matched by login email. It only fills
-- empty details; it never overwrites a saved one.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.save_people(uuid,jsonb)') is null or to_regprocedure('public.athlete_status_rules()') is null then
    raise exception 'Run 32_save_people.sql and 38_inactive_view_only.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Tables
-- ---------------------------------------------------------------------
create table if not exists public.member_details (
  org_id      uuid not null,
  user_id     uuid not null,
  title       text not null default '',
  bio         text not null default '',
  data        jsonb not null default '{}'::jsonb,     -- dept, certs, spec, sports, groups, contact, avail
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null,
  primary key (org_id, user_id),
  foreign key (org_id, user_id) references public.org_members (org_id, user_id) on delete cascade
);
create table if not exists public.member_contacts (
  org_id      uuid not null,
  user_id     uuid not null,
  phone       text not null default '',
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null,
  primary key (org_id, user_id),
  foreign key (org_id, user_id) references public.org_members (org_id, user_id) on delete cascade
);
alter table public.member_details  enable row level security;
alter table public.member_contacts enable row level security;

revoke all on public.member_details, public.member_contacts from anon, authenticated;
grant select on public.member_details, public.member_contacts to authenticated;

-- ---------------------------------------------------------------------
-- 2) Read rules
-- ---------------------------------------------------------------------
drop policy if exists md_read on public.member_details;
create policy md_read on public.member_details for select to authenticated
  using (user_id = auth.uid()
         or org_id in (select wide_orgs())
         or (org_id in (select my_orgs())
             and exists (select 1 from org_members m
                          where m.org_id = member_details.org_id and m.user_id = member_details.user_id
                            and m.role not in ('Athlete','Parent'))));
drop policy if exists mc_read on public.member_contacts;
create policy mc_read on public.member_contacts for select to authenticated
  using (user_id = auth.uid() or org_id in (select read_staff_orgs()));

drop trigger if exists bm_audit on public.member_details;
create trigger bm_audit after insert or update or delete on public.member_details
  for each row execute function public.bm_audit();
drop trigger if exists bm_audit on public.member_contacts;
create trigger bm_audit after insert or update or delete on public.member_contacts
  for each row execute function public.bm_audit();

-- other devices of the academy see a change straight away
do $$
declare t text;
begin
  foreach t in array array['member_details','member_contacts'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 3) Save: one call for a list of members
--    p_rows = [{ "user_id": "...", "title": "...", "bio": "...",
--               "data": {"dept": "...", ...}, "phone": "..." }, ...]
--    Only the keys sent are changed. Returns one result per row:
--    saved / no_change / denied / failed (with why).
-- ---------------------------------------------------------------------
create or replace function public.member_detail_keys() returns text[]
language sql immutable as $$ select array['dept','certs','spec','sports','groups','contact','avail'] $$;

create or replace function public.save_member_details(p_org uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); my_role text; r jsonb; u uuid; t_role text; res jsonb := '[]'::jsonb;
  d member_details; c member_contacts; nt text; nb text; nd jsonb; np text; k text; v text;
  o jsonb; n jsonb; ok_d boolean; ok_c boolean;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  my_role := my_role_in(p_org);
  if my_role = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'p_rows must be a list'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    begin
      u := nullif(r ->> 'user_id', '')::uuid;
      select role into t_role from org_members where org_id = p_org and user_id = u;
      if u is null or t_role is null then
        res := res || jsonb_build_object('user_id', r ->> 'user_id', 'result', 'failed', 'why', 'not a member of this academy'); continue;
      end if;
      if u <> me and my_role not in ('Owner','Organization Admin') then
        res := res || jsonb_build_object('user_id', u, 'result', 'denied', 'why', 'only the Owner or an Organization Admin can change another member'); continue;
      end if;
      if u <> me and t_role = 'Owner' and my_role <> 'Owner' then
        res := res || jsonb_build_object('user_id', u, 'result', 'denied', 'why', 'only an Owner can change an Owner'); continue;
      end if;

      select * into d from member_details  where org_id = p_org and user_id = u;
      select * into c from member_contacts where org_id = p_org and user_id = u;
      nt := coalesce(d.title, ''); nb := coalesce(d.bio, ''); nd := coalesce(d.data, '{}'::jsonb); np := coalesce(c.phone, '');
      if r ? 'title' then nt := left(btrim(coalesce(r ->> 'title', '')), 120); end if;
      if r ? 'bio'   then nb := left(btrim(coalesce(r ->> 'bio', '')), 2000); end if;
      if jsonb_typeof(r -> 'data') = 'object' then
        foreach k in array member_detail_keys() loop
          if (r -> 'data') ? k then
            v := left(btrim(coalesce(r -> 'data' ->> k, '')), 500);
            nd := case when v = '' then nd - k else nd || jsonb_build_object(k, v) end;
          end if;
        end loop;
      end if;
      if r ? 'phone' then
        np := left(btrim(coalesce(r ->> 'phone', '')), 40);
        if np <> '' and (np !~ '^[0-9+()\-. ]+$' or length(regexp_replace(np, '\D', '', 'g')) < 7) then
          res := res || jsonb_build_object('user_id', u, 'result', 'failed', 'why', 'check the phone number'); continue;
        end if;
      end if;

      ok_d := nt is distinct from coalesce(d.title, '') or nb is distinct from coalesce(d.bio, '') or nd is distinct from coalesce(d.data, '{}'::jsonb);
      ok_c := np is distinct from coalesce(c.phone, '');
      if not ok_d and not ok_c then
        res := res || jsonb_build_object('user_id', u, 'result', 'no_change'); continue;
      end if;

      o := '{}'::jsonb; n := '{}'::jsonb;
      if nt is distinct from coalesce(d.title, '') then o := o || jsonb_build_object('title', coalesce(d.title, '')); n := n || jsonb_build_object('title', nt); end if;
      if nb is distinct from coalesce(d.bio, '')   then o := o || jsonb_build_object('bio', coalesce(d.bio, ''));     n := n || jsonb_build_object('bio', nb); end if;
      if nd is distinct from coalesce(d.data, '{}'::jsonb) then o := o || jsonb_build_object('data', coalesce(d.data, '{}'::jsonb)); n := n || jsonb_build_object('data', nd); end if;
      if ok_c then o := o || jsonb_build_object('phone', coalesce(c.phone, '')); n := n || jsonb_build_object('phone', np); end if;

      if ok_d then
        insert into member_details (org_id, user_id, title, bio, data, updated_at, updated_by)
        values (p_org, u, nt, nb, nd, now(), me)
        on conflict (org_id, user_id) do update set title = excluded.title, bio = excluded.bio, data = excluded.data,
                                                   updated_at = now(), updated_by = me;
      end if;
      if ok_c then
        insert into member_contacts (org_id, user_id, phone, updated_at, updated_by)
        values (p_org, u, np, now(), me)
        on conflict (org_id, user_id) do update set phone = excluded.phone, updated_at = now(), updated_by = me;
      end if;
      perform bm_log(p_org, 'people_change', 'member_details', u::text, 'member_details', o, n);
      res := res || jsonb_build_object('user_id', u, 'result', 'saved');
    exception when others then
      res := res || jsonb_build_object('user_id', r ->> 'user_id', 'result', 'failed', 'why', left(sqlerrm, 200));
    end;
  end loop;
  return res;
end $$;
revoke all on function public.save_member_details(uuid, jsonb) from public, anon;
grant execute on function public.save_member_details(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 4) Copy from the old backup (legacy_import), SQL editor only.
--    Matches each old user to a member of the academy by login email.
--    Fills only details / phones that are still empty.
-- ---------------------------------------------------------------------
create or replace function public.bm_copy_member_details(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid; p jsonb; n_src int := 0; n_match int := 0; n_d int := 0; n_c int := 0;
begin
  if auth.uid() is not null then raise exception 'run this from the SQL Editor only' using errcode = '42501'; end if;
  select coalesce(p_org, org_id), payload into v_org, p from legacy_import
   where org_id is not null and (p_org is null or org_id = p_org) order by imported_at desc nulls last limit 1;
  if v_org is null then return jsonb_build_object('copied', 0, 'note', 'no imported backup on this project'); end if;

  create temp table if not exists _md (user_id uuid, title text, bio text, data jsonb, phone text) on commit drop;
  truncate _md;
  insert into _md
  select distinct on (m.user_id) m.user_id,
         left(btrim(coalesce(u ->> 'title', '')), 120), left(btrim(coalesce(u ->> 'bio', '')), 2000),
         (select coalesce(jsonb_object_agg(k, left(btrim(u ->> k), 500)), '{}'::jsonb)
            from unnest(member_detail_keys()) k where coalesce(btrim(u ->> k), '') <> ''),
         left(btrim(coalesce(u ->> 'phone', '')), 40)
    from jsonb_array_elements(coalesce(p -> 'users', '[]'::jsonb)) u
    join auth.users au on lower(au.email) = lower(btrim(coalesce(u ->> 'email', ''))) and coalesce(btrim(u ->> 'email'), '') <> ''
    join org_members m on m.org_id = v_org and m.user_id = au.id
   where jsonb_typeof(u) = 'object'
   order by m.user_id, (u ->> 'status' = 'Active') desc;
  select count(*) into n_src from jsonb_array_elements(coalesce(p -> 'users', '[]'::jsonb));
  select count(*) into n_match from _md;

  insert into member_details (org_id, user_id, title, bio, data)
  select v_org, user_id, title, bio, data from _md
   where (title <> '' or bio <> '' or data <> '{}'::jsonb)
  on conflict (org_id, user_id) do update set title = excluded.title, bio = excluded.bio, data = excluded.data, updated_at = now()
   where member_details.title = '' and member_details.bio = '' and member_details.data = '{}'::jsonb;
  get diagnostics n_d = row_count;
  insert into member_contacts (org_id, user_id, phone)
  select v_org, user_id, phone from _md where phone <> ''
  on conflict (org_id, user_id) do update set phone = excluded.phone, updated_at = now()
   where member_contacts.phone = '';
  get diagnostics n_c = row_count;
  return jsonb_build_object('org_id', v_org, 'old_users', n_src, 'matched_members', n_match, 'details_copied', n_d, 'phones_copied', n_c);
end $$;
revoke all on function public.bm_copy_member_details(uuid) from public, anon, authenticated;

select 'Done: member details are kept in the tables.' as result, public.bm_copy_member_details() as copied_from_backup;


-- ======================================================================
-- 49_photos.sql
-- ======================================================================
-- =====================================================================
-- 49_photos.sql   (Stage 4, step 2)
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 47_member_details.sql. Safe to run more than once.
--
-- Photos move out of the table rows into a private Storage bucket,
-- "academy-photos", one folder per academy:
--   <academy id>/members/<login id>/<file>     a member's profile photo
--   <academy id>/athletes/<athlete id>/<file>  an athlete's photo
--   <academy id>/progress/<athlete id>/<file>  progress photos
-- A row then keeps only "sb:<path>" instead of the whole picture.
-- Before this step a member's photo stayed on one device only, and
-- athlete and progress photos were stored inside the rows.
--
-- Who may SEE a photo (server rules on storage.objects):
--   member photo   : the same people who see that member's details (47):
--                    yourself; Owner, Organization Admin, Head Coach and
--                    Staff Manager; every member sees staff photos
--                    (athletes and parents do not see other athletes').
--   athlete and progress photos: exactly the people who see the athlete
--                    (the same rule as the athlete's records; an archived
--                    athlete's photos are hidden like the athlete).
-- Who may ADD or DELETE a photo:
--   member photo   : yourself; Owner or Organization Admin (only an
--                    Owner for an Owner).
--   athlete and progress photos: the staff who may change that athlete
--                    (a coach of an Inactive athlete may not). A photo for
--                    an athlete that is being added (not saved yet) may be
--                    added by staff of that academy (not Viewer).
--   Nobody can change another academy's photos. Files are never
--   overwritten: a new photo is a new file, the old one is deleted.
-- Limits: JPG, PNG or WebP, at most 1 MB a file.
-- A member photo change goes through save_member_details() and writes
-- one audit line, like the other details.
--
-- Part 5 copies the member photos from the old backup (legacy_import)
-- into member_details. The app of an Owner or Organization Admin then
-- moves those, and the athlete and progress photos still stored in the
-- rows, into the bucket by itself (a few at a time, on each save).
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.member_details') is null or to_regprocedure('public.save_member_details(uuid,jsonb)') is null then
    raise exception 'Run 47_member_details.sql first. Nothing was changed.';
  end if;
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception 'Storage is not set up on this project. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) The bucket: private, 1 MB, pictures only
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('academy-photos', 'academy-photos', false, 1048576, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------
-- 2) The member photo column (holds "sb:<path>", or an old picture
--    copied from the backup until the app moves it)
-- ---------------------------------------------------------------------
alter table public.member_details add column if not exists photo text not null default '';

-- the app asks this to know that photos go to the bucket
create or replace function public.photos_ready() returns boolean
language sql stable as $$ select true $$;
revoke all on function public.photos_ready() from public, anon;
grant execute on function public.photos_ready() to authenticated;

-- "sb:<academy>/<kind>/<owner>/<file>" with a safe file name
create or replace function public.photo_ref_ok(p_ref text, p_org uuid, p_kind text, p_owner text) returns boolean
language plpgsql immutable as $$
declare x text[] := string_to_array(substr(coalesce(p_ref, ''), 4), '/');
begin
  return left(coalesce(p_ref, ''), 3) = 'sb:' and coalesce(array_length(x, 1), 0) = 4
     and x[1] = p_org::text and x[2] = p_kind and x[3] = p_owner
     and x[4] ~ '^[A-Za-z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$';
end $$;

-- ---------------------------------------------------------------------
-- 3) Who may see / add / delete a file in academy-photos
-- ---------------------------------------------------------------------
create or replace function public.photo_can(p_name text, p_write boolean) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  x text[] := string_to_array(coalesce(p_name, ''), '/');
  o uuid; a uuid; t_role text; my text;
begin
  if auth.uid() is null or coalesce(array_length(x, 1), 0) <> 4 then return false; end if;
  if x[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  if x[3] !~ '^[A-Za-z0-9_.-]{1,80}$' or x[4] !~ '^[A-Za-z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$' then return false; end if;
  o := x[1]::uuid;
  if o not in (select my_orgs()) then return false; end if;
  my := my_role_in(o);

  if x[2] = 'members' then
    if x[3] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
    select role into t_role from org_members where org_id = o and user_id = x[3]::uuid;
    if t_role is null then return false; end if;
    if x[3]::uuid = auth.uid() then return true; end if;
    if p_write then return my in ('Owner','Organization Admin') and (t_role <> 'Owner' or my = 'Owner'); end if;
    return o in (select wide_orgs()) or t_role not in ('Athlete','Parent');

  elsif x[2] in ('athletes','progress') then
    select id into a from athletes where org_id = o and legacy_id = x[3];
    if a is null then                       -- an athlete being added in this save
      return o in (select staff_orgs());
    end if;
    if p_write then return a in (select editable_athletes()); end if;
    return a in (select visible_athletes());
  end if;
  return false;
end $$;
revoke all on function public.photo_can(text, boolean) from public, anon;
grant execute on function public.photo_can(text, boolean) to authenticated;

drop policy if exists "academy-photos: read"   on storage.objects;
drop policy if exists "academy-photos: upload" on storage.objects;
drop policy if exists "academy-photos: delete" on storage.objects;
create policy "academy-photos: read" on storage.objects for select to authenticated
  using (bucket_id = 'academy-photos' and public.photo_can(name, false));
create policy "academy-photos: upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'academy-photos' and public.photo_can(name, true));
create policy "academy-photos: delete" on storage.objects for delete to authenticated
  using (bucket_id = 'academy-photos' and public.photo_can(name, true));
-- no update rule: a file is never overwritten

-- ---------------------------------------------------------------------
-- 4) save_member_details() also takes "photo" (as in 47, plus the photo)
-- ---------------------------------------------------------------------
create or replace function public.save_member_details(p_org uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); my_role text; r jsonb; u uuid; t_role text; res jsonb := '[]'::jsonb;
  d member_details; c member_contacts; nt text; nb text; nd jsonb; np text; nph text; k text; v text;
  o jsonb; n jsonb; ok_d boolean; ok_c boolean;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  my_role := my_role_in(p_org);
  if my_role = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'p_rows must be a list'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    begin
      u := nullif(r ->> 'user_id', '')::uuid;
      select role into t_role from org_members where org_id = p_org and user_id = u;
      if u is null or t_role is null then
        res := res || jsonb_build_object('user_id', r ->> 'user_id', 'result', 'failed', 'why', 'not a member of this academy'); continue;
      end if;
      if u <> me and my_role not in ('Owner','Organization Admin') then
        res := res || jsonb_build_object('user_id', u, 'result', 'denied', 'why', 'only the Owner or an Organization Admin can change another member'); continue;
      end if;
      if u <> me and t_role = 'Owner' and my_role <> 'Owner' then
        res := res || jsonb_build_object('user_id', u, 'result', 'denied', 'why', 'only an Owner can change an Owner'); continue;
      end if;

      select * into d from member_details  where org_id = p_org and user_id = u;
      select * into c from member_contacts where org_id = p_org and user_id = u;
      nt := coalesce(d.title, ''); nb := coalesce(d.bio, ''); nd := coalesce(d.data, '{}'::jsonb); np := coalesce(c.phone, ''); nph := coalesce(d.photo, '');
      if r ? 'title' then nt := left(btrim(coalesce(r ->> 'title', '')), 120); end if;
      if r ? 'bio'   then nb := left(btrim(coalesce(r ->> 'bio', '')), 2000); end if;
      if jsonb_typeof(r -> 'data') = 'object' then
        foreach k in array member_detail_keys() loop
          if (r -> 'data') ? k then
            v := left(btrim(coalesce(r -> 'data' ->> k, '')), 500);
            nd := case when v = '' then nd - k else nd || jsonb_build_object(k, v) end;
          end if;
        end loop;
      end if;
      -- Stage 4 step 2: the photo is a file in the academy-photos bucket, in this member's own folder
      if r ? 'photo' then
        nph := btrim(coalesce(r ->> 'photo', ''));
        if nph <> '' and not public.photo_ref_ok(nph, p_org, 'members', u::text) then
          res := res || jsonb_build_object('user_id', u, 'result', 'failed', 'why', 'check the photo'); continue;
        end if;
      end if;
      if r ? 'phone' then
        np := left(btrim(coalesce(r ->> 'phone', '')), 40);
        if np <> '' and (np !~ '^[0-9+()\-. ]+$' or length(regexp_replace(np, '\D', '', 'g')) < 7) then
          res := res || jsonb_build_object('user_id', u, 'result', 'failed', 'why', 'check the phone number'); continue;
        end if;
      end if;

      ok_d := nt is distinct from coalesce(d.title, '') or nb is distinct from coalesce(d.bio, '') or nd is distinct from coalesce(d.data, '{}'::jsonb)
              or nph is distinct from coalesce(d.photo, '');
      ok_c := np is distinct from coalesce(c.phone, '');
      if not ok_d and not ok_c then
        res := res || jsonb_build_object('user_id', u, 'result', 'no_change'); continue;
      end if;

      o := '{}'::jsonb; n := '{}'::jsonb;
      if nt is distinct from coalesce(d.title, '') then o := o || jsonb_build_object('title', coalesce(d.title, '')); n := n || jsonb_build_object('title', nt); end if;
      if nb is distinct from coalesce(d.bio, '')   then o := o || jsonb_build_object('bio', coalesce(d.bio, ''));     n := n || jsonb_build_object('bio', nb); end if;
      if nd is distinct from coalesce(d.data, '{}'::jsonb) then o := o || jsonb_build_object('data', coalesce(d.data, '{}'::jsonb)); n := n || jsonb_build_object('data', nd); end if;
      if nph is distinct from coalesce(d.photo, '') then o := o || jsonb_build_object('photo', case when coalesce(d.photo, '') = '' or left(d.photo, 3) = 'sb:' then coalesce(d.photo, '') else '(old picture stored in the row)' end); n := n || jsonb_build_object('photo', nph); end if;
      if ok_c then o := o || jsonb_build_object('phone', coalesce(c.phone, '')); n := n || jsonb_build_object('phone', np); end if;

      if ok_d then
        insert into member_details (org_id, user_id, title, bio, data, photo, updated_at, updated_by)
        values (p_org, u, nt, nb, nd, nph, now(), me)
        on conflict (org_id, user_id) do update set title = excluded.title, bio = excluded.bio, data = excluded.data, photo = excluded.photo,
                                                   updated_at = now(), updated_by = me;
      end if;
      if ok_c then
        insert into member_contacts (org_id, user_id, phone, updated_at, updated_by)
        values (p_org, u, np, now(), me)
        on conflict (org_id, user_id) do update set phone = excluded.phone, updated_at = now(), updated_by = me;
      end if;
      perform bm_log(p_org, 'people_change', 'member_details', u::text, 'member_details', o, n);
      res := res || jsonb_build_object('user_id', u, 'result', 'saved');
    exception when others then
      res := res || jsonb_build_object('user_id', r ->> 'user_id', 'result', 'failed', 'why', left(sqlerrm, 200));
    end;
  end loop;
  return res;
end $$;
revoke all on function public.save_member_details(uuid, jsonb) from public, anon;
grant execute on function public.save_member_details(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 5) Member photos from the old backup (legacy_import), SQL editor only.
--    Matched by login email, like 47. Fills only an empty photo.
-- ---------------------------------------------------------------------
create or replace function public.bm_copy_member_photos(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid; p jsonb; n_ph int := 0; n_copy int := 0;
begin
  if auth.uid() is not null then raise exception 'run this from the SQL Editor only' using errcode = '42501'; end if;
  select coalesce(p_org, org_id), payload into v_org, p from legacy_import
   where org_id is not null and (p_org is null or org_id = p_org) order by imported_at desc nulls last limit 1;
  if v_org is null then return jsonb_build_object('copied', 0, 'note', 'no imported backup on this project'); end if;

  create temp table if not exists _mp (user_id uuid, photo text) on commit drop;
  truncate _mp;
  insert into _mp
  select distinct on (m.user_id) m.user_id, u ->> 'photo'
    from jsonb_array_elements(coalesce(p -> 'users', '[]'::jsonb)) u
    join auth.users au on lower(au.email) = lower(btrim(coalesce(u ->> 'email', ''))) and coalesce(btrim(u ->> 'email'), '') <> ''
    join org_members m on m.org_id = v_org and m.user_id = au.id
   where jsonb_typeof(u) = 'object' and coalesce(u ->> 'photo', '') ~ '^data:image/(jpeg|png|webp);base64,'
     and length(u ->> 'photo') <= 1400000
   order by m.user_id, (u ->> 'status' = 'Active') desc;
  select count(*) into n_ph from _mp;

  insert into member_details (org_id, user_id, photo)
  select v_org, user_id, photo from _mp
  on conflict (org_id, user_id) do update set photo = excluded.photo, updated_at = now()
   where member_details.photo = '';
  get diagnostics n_copy = row_count;
  return jsonb_build_object('org_id', v_org, 'old_photos', n_ph, 'photos_copied', n_copy,
    'note', 'Open the app as the Owner (table mode): it moves these photos into the bucket.');
end $$;
revoke all on function public.bm_copy_member_photos(uuid) from public, anon, authenticated;

select 'Done: photos go to the academy-photos bucket.' as result, public.bm_copy_member_photos() as member_photos_from_backup;


-- ======================================================================
-- 51_messages.sql
-- ======================================================================
-- =====================================================================
-- 51_messages.sql   (Stage 4, step 3)
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 47_member_details.sql (49 may be run before or after).
-- Safe to run more than once.
--
-- Messages move from one device into the academy's tables, so a coach's
-- message reaches the athlete's own login, and the rules below are kept
-- by the server, whatever the app does.
--
-- The rules (Shubham, Dec 13):
--   1. Athletes and parents may message only the coaches and staff of
--      their own academy (Owner included). No athlete-to-athlete or
--      parent-to-parent private chat. Only staff start group chats and
--      announcements (not a Viewer).
--   2. No private chat between an adult and a minor: every conversation
--      that has an athlete under 18 in it is also shown to that athlete's
--      parents / guardians (linked logins). They see the whole history.
--      An athlete with no date of birth is treated as under 18.
--      If an under-18 athlete has no linked parent, the conversation is
--      refused with a clear note ("link a parent first").
--   3. The Owner and Organization Admin can list every conversation of the
--      academy (who and when, not the text). Opening one to read it writes
--      one audit line each time (action "message_view").
--   4. Athletes and parents see only their own conversations and the
--      announcements meant for them. They never see other athletes'
--      or parents' member rows (already the rule since Stage 1).
-- The app cannot write these tables directly: every change goes through
-- the functions below, which check the rules.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.member_details') is null then
    raise exception 'Run 47_member_details.sql first. Nothing was changed.';
  end if;
  if to_regprocedure('public.athlete_is_adult(uuid)') is null or to_regclass('public.athlete_links') is null then
    raise exception 'Run the Stage 1 and Dec 12 files first (athlete_links, athlete_is_adult). Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Tables
-- ---------------------------------------------------------------------
create table if not exists public.msg_threads (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations(id) on delete cascade,
  kind       text not null check (kind in ('direct','group')),
  title      text not null default '' check (length(title) <= 120),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_at    timestamptz not null default now()
);
create index if not exists msg_threads_org on public.msg_threads (org_id, last_at desc);

create table if not exists public.msg_members (
  thread_id    uuid not null references public.msg_threads(id) on delete cascade,
  org_id       uuid not null references public.organizations(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  reason       text not null default 'member' check (reason in ('member','guardian')),
  for_athlete  uuid,                                   -- guardian: the under-18 athlete
  last_read_at timestamptz not null default 'epoch',
  archived     boolean not null default false,
  added_at     timestamptz not null default now(),
  primary key (thread_id, user_id)
);
create index if not exists msg_members_user on public.msg_members (user_id);

create table if not exists public.msg_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references public.msg_threads(id) on delete cascade,
  org_id     uuid not null references public.organizations(id) on delete cascade,
  sender     uuid references auth.users(id) on delete set null,
  body       text not null check (length(btrim(body)) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index if not exists msg_messages_thread on public.msg_messages (thread_id, created_at);

create table if not exists public.msg_announcements (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations(id) on delete cascade,
  audience   text not null check (audience in ('all','athletes','staff')
                                  or audience ~ '^team:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  subject    text not null default '' check (length(subject) <= 200),
  body       text not null check (length(btrim(body)) between 1 and 5000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists msg_ann_org on public.msg_announcements (org_id, created_at desc);

alter table public.msg_threads       enable row level security;
alter table public.msg_members       enable row level security;
alter table public.msg_messages      enable row level security;
alter table public.msg_announcements enable row level security;
revoke all on public.msg_threads, public.msg_members, public.msg_messages, public.msg_announcements from public, anon, authenticated;
grant select on public.msg_threads, public.msg_members, public.msg_messages, public.msg_announcements to authenticated;

-- the audit log learns one more action: "message_view" (Owner / Org Admin opened a conversation)
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in
  ('open','close','view','insert','update','delete','archive','restore','purge','permission','submit','approve','reject','ranking',
   'share','unshare','people_add','people_change','people_remove','inactive','activate','message_view'));

-- ---------------------------------------------------------------------
-- 2) Helpers
-- ---------------------------------------------------------------------
-- the conversations I am in (as a member or as a parent / guardian)
create or replace function public.msg_my_threads() returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.thread_id from msg_members m where m.user_id = auth.uid() and m.org_id in (select my_orgs())
$$;

-- an Active member's role in an academy ('' if none)
create or replace function public.msg_role_of(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select role from org_members where org_id = p_org and user_id = p_user and status = 'Active'), '')
$$;

-- the under-18 athletes this login is (its "self" links)
create or replace function public.msg_minors_of(p_org uuid, p_user uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.athlete_id from athlete_links l join athletes a on a.id = l.athlete_id and a.deleted_at is null
   where l.org_id = p_org and l.user_id = p_user and l.relation = 'self' and l.status = 'Active'
     and not athlete_is_adult(l.athlete_id)
$$;

-- the parents / guardians (Active logins) of an athlete
create or replace function public.msg_guardians_of(p_org uuid, p_athlete uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.user_id from athlete_links l join org_members m on m.org_id = l.org_id and m.user_id = l.user_id and m.status = 'Active'
   where l.org_id = p_org and l.athlete_id = p_athlete and l.relation in ('parent','guardian') and l.status = 'Active'
$$;

-- '' when p_user may be in a conversation, else why not (an under-18 athlete with no parent linked)
create or replace function public.msg_minor_block(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select 'an athlete under 18 (' || coalesce(nullif(btrim(m.display_name), ''), 'no name') ||
                          ') has no parent linked: link a parent first, so the parent can see the conversation'
                     from msg_minors_of(p_org, p_user) a, org_members m
                    where m.org_id = p_org and m.user_id = p_user
                      and not exists (select 1 from msg_guardians_of(p_org, a)) limit 1), '')
$$;

-- '' when "me" (with my_role) may start a conversation with p_to, else why not
create or replace function public.msg_pair_block(p_org uuid, p_me uuid, p_my_role text, p_to uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare t_role text := msg_role_of(p_org, p_to);
begin
  if p_to is null or t_role = '' then return 'this person is not an active member of the academy'; end if;
  if p_to = p_me then return 'you cannot message yourself'; end if;
  if p_my_role in ('Athlete','Parent') and t_role in ('Athlete','Parent') then
    return 'athletes and parents can message only the coaches and staff of the academy';
  end if;
  return coalesce(nullif(msg_minor_block(p_org, p_to), ''), msg_minor_block(p_org, p_me));
end $$;

-- the login of an athlete card (its "self" link). A coach cannot see the athletes' member rows, so a message to an
-- athlete is sent by the athlete card; the server finds the login.
create or replace function public.msg_athlete_login(p_org uuid, p_athlete uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select l.user_id from athlete_links l join org_members m on m.org_id = l.org_id and m.user_id = l.user_id and m.status = 'Active'
   where l.org_id = p_org and l.athlete_id = p_athlete and l.relation = 'self' and l.status = 'Active'
   order by l.user_id limit 1
$$;

-- add the parents / guardians of every under-18 athlete in a conversation (and take out a parent whose link was removed)
create or replace function public.msg_add_guardians(p_thread uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid; r record;
begin
  select org_id into v_org from msg_threads where id = p_thread;
  -- a parent whose link was removed stops seeing new messages of this conversation
  delete from msg_members x where x.thread_id = p_thread and x.reason = 'guardian'
     and x.user_id not in (select msg_guardians_of(v_org, x.for_athlete));
  for r in select distinct a as ath, g as uid
             from msg_members m, msg_minors_of(v_org, m.user_id) a, msg_guardians_of(v_org, a) g
            where m.thread_id = p_thread and m.reason = 'member' loop
    insert into msg_members (thread_id, org_id, user_id, reason, for_athlete)
    values (p_thread, v_org, r.uid, 'guardian', r.ath)
    on conflict (thread_id, user_id) do nothing;
  end loop;
end $$;

-- may I see this announcement?
create or replace function public.msg_ann_ok(p_org uuid, p_audience text, p_by uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare r text;
begin
  if p_org not in (select my_orgs()) then return false; end if;
  if p_by = auth.uid() then return true; end if;
  r := my_role_in(p_org);
  if r not in ('Athlete','Parent') then return true; end if;     -- staff see every announcement of the academy
  if p_audience in ('all','athletes') then return true; end if;
  if p_audience like 'team:%' then
    return exists (select 1 from team_members tm where tm.org_id = p_org and tm.team_id::text = substr(p_audience, 6)
                                                   and tm.athlete_id in (select linked_athletes()));
  end if;
  return false;
end $$;

drop policy if exists msg_threads_read on public.msg_threads;
drop policy if exists msg_members_read on public.msg_members;
drop policy if exists msg_messages_read on public.msg_messages;
drop policy if exists msg_ann_read on public.msg_announcements;
create policy msg_threads_read  on public.msg_threads  for select to authenticated using (id in (select msg_my_threads()));
create policy msg_members_read  on public.msg_members  for select to authenticated using (thread_id in (select msg_my_threads()));
create policy msg_messages_read on public.msg_messages for select to authenticated using (thread_id in (select msg_my_threads()));
create policy msg_ann_read      on public.msg_announcements for select to authenticated using (msg_ann_ok(org_id, audience, created_by));

-- ---------------------------------------------------------------------
-- 3) Sending (the only way in)
-- ---------------------------------------------------------------------
create or replace function public.msg_check_body(p_body text) returns text
language plpgsql immutable as $$
begin
  if length(btrim(coalesce(p_body, ''))) = 0 then raise exception 'write a message first' using errcode = '22023'; end if;
  if length(p_body) > 5000 then raise exception 'a message is 5000 characters at most' using errcode = '22023'; end if;
  return btrim(p_body);
end $$;

-- a message in a conversation I am in
create or replace function public.msg_post(p_thread uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_org uuid; b text := msg_check_body(p_body); why text; mid uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  select org_id into v_org from msg_threads where id = p_thread;
  if v_org is null or not exists (select 1 from msg_members where thread_id = p_thread and user_id = me)
     or my_role_in(v_org) = '' then
    raise exception 'you are not in this conversation' using errcode = '42501';
  end if;
  -- no private chat with an under-18 athlete: every athlete in it needs a linked parent
  select msg_minor_block(v_org, m.user_id) into why from msg_members m
   where m.thread_id = p_thread and m.reason = 'member' and msg_minor_block(v_org, m.user_id) <> '' limit 1;
  if coalesce(why, '') <> '' then raise exception '%', why using errcode = '42501'; end if;
  perform msg_add_guardians(p_thread);
  insert into msg_messages (thread_id, org_id, sender, body) values (p_thread, v_org, me, b) returning id into mid;
  update msg_threads set last_at = now() where id = p_thread;
  update msg_members set archived = false where thread_id = p_thread;
  update msg_members set last_read_at = now() where thread_id = p_thread and user_id = me;
  return jsonb_build_object('thread_id', p_thread, 'message_id', mid);
end $$;

-- a direct message: the same conversation between the same two people is reused
create or replace function public.msg_direct(p_org uuid, p_to uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); my text := my_role_in(p_org); why text; t uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if my = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  perform msg_check_body(p_body);
  why := msg_pair_block(p_org, me, my, p_to);
  if why <> '' then raise exception '%', why using errcode = '42501'; end if;
  select th.id into t from msg_threads th
   where th.org_id = p_org and th.kind = 'direct'
     and exists (select 1 from msg_members a where a.thread_id = th.id and a.user_id = me and a.reason = 'member')
     and exists (select 1 from msg_members b where b.thread_id = th.id and b.user_id = p_to and b.reason = 'member')
     and (select count(*) from msg_members c where c.thread_id = th.id and c.reason = 'member') = 2
   order by th.created_at limit 1;
  if t is null then
    insert into msg_threads (org_id, kind, created_by) values (p_org, 'direct', me) returning id into t;
    insert into msg_members (thread_id, org_id, user_id) values (t, p_org, me), (t, p_org, p_to);
  end if;
  return msg_post(t, p_body);
end $$;

-- a direct message to an athlete card (staff only): goes to that athlete's own login
create or replace function public.msg_direct_athlete(p_org uuid, p_athlete uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare my text := my_role_in(p_org); u uuid;
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if my = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  if my in ('Athlete','Parent') then raise exception 'athletes and parents can message only the coaches and staff of the academy' using errcode = '42501'; end if;
  if p_athlete is null or p_athlete not in (select visible_athletes()) then raise exception 'this athlete is not one of yours' using errcode = '42501'; end if;
  u := msg_athlete_login(p_org, p_athlete);
  if u is null then raise exception 'this athlete has no login yet: send an invite first' using errcode = '22023'; end if;
  return msg_direct(p_org, u, p_body);
end $$;

-- a group chat: started by staff only (not a Viewer). p_members: logins; p_athletes: athlete cards (their logins are found here)
drop function if exists public.msg_group(uuid, text, uuid[], text);
create or replace function public.msg_group(p_org uuid, p_title text, p_members uuid[], p_body text, p_athletes uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); my text := my_role_in(p_org); u uuid; a uuid; why text; t uuid; n int;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if my = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  if my in ('Athlete','Parent','Viewer') then raise exception 'only coaches and staff can start a group chat' using errcode = '42501'; end if;
  perform msg_check_body(p_body);
  foreach a in array coalesce(p_athletes, '{}') loop
    if a not in (select visible_athletes()) then raise exception 'one of the athletes is not one of yours' using errcode = '42501'; end if;
    u := msg_athlete_login(p_org, a);
    if u is null then raise exception 'the athlete % has no login yet: send an invite first',
      coalesce((select nullif(btrim(name), '') from athletes where id = a), '') using errcode = '22023'; end if;
    p_members := coalesce(p_members, '{}') || u;
  end loop;
  if length(coalesce(p_title, '')) > 120 then raise exception 'a group name is 120 characters at most' using errcode = '22023'; end if;
  select count(distinct x) into n from unnest(coalesce(p_members, '{}')) x where x <> me;
  if n = 0 then raise exception 'choose at least one person' using errcode = '22023'; end if;
  if n > 200 then raise exception 'a group has 200 people at most' using errcode = '22023'; end if;
  for u in select distinct x from unnest(p_members) x where x <> me loop
    why := msg_pair_block(p_org, me, my, u);
    if why <> '' then raise exception '%', why using errcode = '42501'; end if;
  end loop;
  insert into msg_threads (org_id, kind, title, created_by) values (p_org, 'group', coalesce(nullif(btrim(p_title), ''), 'Group'), me) returning id into t;
  insert into msg_members (thread_id, org_id, user_id)
  select t, p_org, x from (select me x union select distinct y from unnest(p_members) y) z;
  return msg_post(t, p_body);
end $$;

-- an announcement: staff only (not a Viewer)
create or replace function public.msg_announce(p_org uuid, p_audience text, p_subject text, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); my text := my_role_in(p_org); b text; aid uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if my = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  if my in ('Athlete','Parent','Viewer') then raise exception 'only coaches and staff can send announcements' using errcode = '42501'; end if;
  b := msg_check_body(p_body);
  if p_audience like 'team:%' and not exists (select 1 from teams where org_id = p_org and id::text = substr(p_audience, 6)) then
    raise exception 'this team is not in the academy' using errcode = '22023';
  end if;
  insert into msg_announcements (org_id, audience, subject, body, created_by)
  values (p_org, coalesce(p_audience, 'all'), left(btrim(coalesce(p_subject, '')), 200), b, me) returning id into aid;
  return jsonb_build_object('id', aid);
end $$;

-- delete an announcement: whoever sent it, or Owner / Organization Admin
create or replace function public.msg_announce_delete(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_by uuid;
begin
  select org_id, created_by into v_org, v_by from msg_announcements where id = p_id;
  if v_org is null then return false; end if;
  if v_by is distinct from auth.uid() and v_org not in (select admin_orgs()) then
    raise exception 'only the sender, the Owner or an Organization Admin can delete an announcement' using errcode = '42501';
  end if;
  delete from msg_announcements where id = p_id;
  return true;
end $$;

-- read / archive marks (for me only)
create or replace function public.msg_read(p_thread uuid) returns void
language sql security definer set search_path = public as $$
  update msg_members set last_read_at = now() where thread_id = p_thread and user_id = auth.uid()
$$;
create or replace function public.msg_archive(p_thread uuid, p_on boolean) returns void
language sql security definer set search_path = public as $$
  update msg_members set archived = coalesce(p_on, true) where thread_id = p_thread and user_id = auth.uid()
$$;

-- ---------------------------------------------------------------------
-- 4) Reading: everything I may see, in one call
-- ---------------------------------------------------------------------
create or replace function public.msg_inbox(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); my text := my_role_in(p_org);
begin
  if me is null or my = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  return jsonb_build_object(
    'role', my,
    'threads', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'kind', t.kind, 'title', t.title, 'last_at', t.last_at, 'created_by', t.created_by,
        'archived', mm.archived, 'last_read_at', mm.last_read_at, 'reason', mm.reason,
        'members', (select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'reason', x.reason,
                        'name', coalesce(nullif(btrim(om.display_name), ''), 'Member'), 'role', coalesce(om.role, ''))
                        order by x.reason, om.display_name)
                      from msg_members x left join org_members om on om.org_id = x.org_id and om.user_id = x.user_id
                     where x.thread_id = t.id),
        'messages', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'sender', z.sender, 'body', z.body, 'at', z.created_at) order by z.created_at)
                      from (select * from msg_messages w where w.thread_id = t.id order by w.created_at desc limit 300) z), '[]'::jsonb))
        order by t.last_at desc)
      from msg_members mm join msg_threads t on t.id = mm.thread_id
     where mm.user_id = me and mm.org_id = p_org), '[]'::jsonb),
    'announcements', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'audience', a.audience, 'subject', a.subject, 'body', a.body,
        'by', a.created_by, 'at', a.created_at,
        'by_name', coalesce((select nullif(btrim(display_name), '') from org_members where org_id = a.org_id and user_id = a.created_by), '')) order by a.created_at desc)
      from (select * from msg_announcements where org_id = p_org order by created_at desc limit 300) a
     where msg_ann_ok(a.org_id, a.audience, a.created_by)), '[]'::jsonb));
end $$;

-- a short fingerprint, so the app asks for the inbox only when something changed
create or replace function public.msg_version(p_org uuid) returns text
language sql stable security definer set search_path = public as $$
  select md5(concat_ws('|',
    (select count(*) || ':' || coalesce(md5(string_agg(t.id::text || t.last_at::text || mm.archived::text || mm.last_read_at::text, ',' order by t.id)), '')
       from msg_members mm join msg_threads t on t.id = mm.thread_id where mm.user_id = auth.uid() and mm.org_id = p_org),
    (select count(*) || ':' || coalesce(max(created_at)::text, '') from msg_announcements a
      where a.org_id = p_org and msg_ann_ok(a.org_id, a.audience, a.created_by))))
$$;

-- the app asks this to know that 51 is on the project
create or replace function public.msgs_ready() returns boolean language sql stable as $$ select true $$;

-- ---------------------------------------------------------------------
-- 5) Owner / Organization Admin: list every conversation, open one with an audit line
-- ---------------------------------------------------------------------
create or replace function public.msg_admin_threads(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_org not in (select admin_orgs()) then
    raise exception 'only the Owner or an Organization Admin can see all conversations' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'title', t.title, 'last_at', t.last_at,
      'messages', (select count(*) from msg_messages w where w.thread_id = t.id),
      'members', (select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'reason', x.reason,
                     'name', coalesce(nullif(btrim(om.display_name), ''), 'Member'), 'role', coalesce(om.role, '')) order by x.reason, om.display_name)
                    from msg_members x left join org_members om on om.org_id = x.org_id and om.user_id = x.user_id where x.thread_id = t.id))
      order by t.last_at desc)
    from msg_threads t where t.org_id = p_org), '[]'::jsonb);
end $$;

create or replace function public.msg_admin_read(p_org uuid, p_thread uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid; n int;
begin
  if p_org not in (select admin_orgs()) then
    raise exception 'only the Owner or an Organization Admin can open other conversations' using errcode = '42501';
  end if;
  select org_id into v_org from msg_threads where id = p_thread;
  if v_org is distinct from p_org then raise exception 'this conversation is not in the academy' using errcode = '22023'; end if;
  select count(*) into n from msg_messages where thread_id = p_thread;
  -- every opening of someone else's conversation is one audit line
  if not exists (select 1 from msg_members where thread_id = p_thread and user_id = auth.uid()) then
    perform bm_log(p_org, 'message_view', 'msg_threads', p_thread::text, 'Owner / Organization Admin opened a conversation to read it', null,
      jsonb_build_object('members', (select jsonb_agg(coalesce(nullif(btrim(om.display_name), ''), x.user_id::text) order by om.display_name)
                                       from msg_members x left join org_members om on om.org_id = x.org_id and om.user_id = x.user_id
                                      where x.thread_id = p_thread), 'messages', n));
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'sender', w.sender, 'body', w.body, 'at', w.created_at,
      'name', coalesce((select nullif(btrim(display_name), '') from org_members where org_id = w.org_id and user_id = w.sender), 'Member')) order by w.created_at)
    from msg_messages w where w.thread_id = p_thread), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 6) Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.msg_my_threads(), public.msg_role_of(uuid, uuid), public.msg_minors_of(uuid, uuid),
  public.msg_guardians_of(uuid, uuid), public.msg_minor_block(uuid, uuid), public.msg_pair_block(uuid, uuid, text, uuid),
  public.msg_add_guardians(uuid), public.msg_ann_ok(uuid, text, uuid), public.msg_check_body(text),
  public.msg_athlete_login(uuid, uuid), public.msg_direct_athlete(uuid, uuid, text),
  public.msg_post(uuid, text), public.msg_direct(uuid, uuid, text), public.msg_group(uuid, text, uuid[], text, uuid[]),
  public.msg_announce(uuid, text, text, text), public.msg_announce_delete(uuid), public.msg_read(uuid), public.msg_archive(uuid, boolean),
  public.msg_inbox(uuid), public.msg_version(uuid), public.msgs_ready(), public.msg_admin_threads(uuid), public.msg_admin_read(uuid, uuid)
  from public, anon;
-- used inside the row rules: callable, they only answer about the caller
grant execute on function public.msg_my_threads(), public.msg_ann_ok(uuid, text, uuid) to authenticated;
-- internal helpers: not callable from the app
revoke all on function public.msg_role_of(uuid, uuid), public.msg_minors_of(uuid, uuid), public.msg_guardians_of(uuid, uuid), public.msg_athlete_login(uuid, uuid),
  public.msg_minor_block(uuid, uuid), public.msg_pair_block(uuid, uuid, text, uuid), public.msg_add_guardians(uuid) from authenticated;
grant execute on function public.msg_check_body(text), public.msg_post(uuid, text), public.msg_direct(uuid, uuid, text),
  public.msg_direct_athlete(uuid, uuid, text), public.msg_group(uuid, text, uuid[], text, uuid[]), public.msg_announce(uuid, text, text, text), public.msg_announce_delete(uuid),
  public.msg_read(uuid), public.msg_archive(uuid, boolean), public.msg_inbox(uuid), public.msg_version(uuid), public.msgs_ready(),
  public.msg_admin_threads(uuid), public.msg_admin_read(uuid, uuid) to authenticated;

select 'Done: messages are kept by the server for this academy.' as result;


-- ======================================================================
-- 53_account_help.sql
-- ======================================================================
-- =====================================================================
-- 53_account_help.sql   (Stage 4 follow-up, Dec 13)
-- Run on the TEST project only, in the Supabase SQL editor, after the
-- Stage 1 files (org_members, admin_orgs, bm_log). Safe to run more than once.
--
-- Why: in Coaches & Users the app asks the server, for each account,
-- whether the email is confirmed and when the person last signed in
-- (admin_login_info), and offers "Confirm email" and "Set password".
-- On the old setup these came from supabase/account-help.sql, which uses
-- the old profiles roles. The test project (new tables) did not have
-- them, so the Owner's browser console showed
-- "rpc/admin_login_info : 404".
--
-- This file makes the same three functions, with the same names, for the
-- new tables, so the app works the same way in table mode:
--   admin_login_info(p_org)   Owner / Organization Admin: email confirmed?
--                             and last sign-in for the members of their
--                             academy (all their academies if p_org is empty).
--   admin_confirm_email(id)   Owner / Organization Admin of an academy the
--                             person belongs to. Nobody else confirms an
--                             Owner. One audit line per real change.
--   admin_set_password(id,pw) A password is for the whole login, so the
--                             caller must be Owner / Organization Admin in
--                             EVERY academy the person belongs to.
--                             Only the Owner sets their own password.
--                             Only an Owner sets an Organization Admin's.
--                             At least 8 characters. One audit line
--                             (the password itself is never written).
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.org_members') is null or to_regprocedure('public.admin_orgs()') is null
     or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null then
    raise exception 'Run the Stage 1 files first (org_members, admin_orgs, bm_log). Nothing was changed.';
  end if;
end $$;

create extension if not exists pgcrypto with schema extensions;

-- The old version took no argument. Drop it, so a call with no argument
-- finds exactly one function (the new one) and never two.
drop function if exists public.admin_login_info();

create or replace function public.admin_login_info(p_org uuid default null)
returns table (id uuid, confirmed boolean, last_sign_in timestamptz, created timestamptz)
language sql stable security definer set search_path = public, auth as $$
  select u.id, u.email_confirmed_at is not null, u.last_sign_in_at, u.created_at
  from auth.users u
  where u.id in (select m.user_id from org_members m
                 where m.org_id in (select admin_orgs())
                   and (p_org is null or m.org_id = p_org));
$$;

create or replace function public.admin_confirm_email(target uuid) returns text
language plpgsql security definer set search_path = public, auth as $$
declare v_orgs uuid[]; v_was timestamptz; o uuid;
begin
  select array_agg(distinct m.org_id) into v_orgs from org_members m
   where m.user_id = target and m.org_id in (select admin_orgs());
  if v_orgs is null then return 'not-allowed'; end if;
  if target <> auth.uid() and exists (select 1 from org_members where user_id = target and role = 'Owner') then
    return 'not-allowed';
  end if;
  select email_confirmed_at into v_was from auth.users where id = target;
  if not found then return 'no-user'; end if;
  if v_was is not null then return 'ok'; end if;          -- already confirmed: no change, no line
  update auth.users set email_confirmed_at = now(), updated_at = now() where id = target;
  foreach o in array v_orgs loop
    perform bm_log(o, 'people_change', 'auth.users', target::text, 'Email confirmed by an admin', null, null);
  end loop;
  return 'ok';
end $$;

create or replace function public.admin_set_password(target uuid, pw text) returns text
language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_orgs uuid[]; o uuid;
begin
  -- every academy the person belongs to (not removed) must be one the caller runs
  if not exists (select 1 from org_members where user_id = target and status <> 'Removed') then return 'not-allowed'; end if;
  if exists (select 1 from org_members m where m.user_id = target and m.status <> 'Removed'
              and m.org_id not in (select admin_orgs())) then
    return 'not-allowed';
  end if;
  -- nobody else sets an Owner's password
  if target <> auth.uid() and exists (select 1 from org_members where user_id = target and role = 'Owner') then
    return 'not-allowed';
  end if;
  -- only an Owner of that academy sets an Organization Admin's password
  if exists (select 1 from org_members m where m.user_id = target and m.role = 'Organization Admin'
              and m.status <> 'Removed'
              and not exists (select 1 from my_memberships() x where x.org_id = m.org_id and x.role = 'Owner')) then
    return 'not-allowed';
  end if;
  if length(coalesce(pw, '')) < 8 then return 'too-short'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf', 10)),
         email_confirmed_at = coalesce(email_confirmed_at, now()),
         updated_at = now()
   where id = target;
  if not found then return 'no-user'; end if;
  select array_agg(distinct m.org_id) into v_orgs from org_members m where m.user_id = target and m.status <> 'Removed';
  foreach o in array v_orgs loop
    perform bm_log(o, 'people_change', 'auth.users', target::text, 'Temporary password set by an admin', null, null);
  end loop;
  return 'ok';
end $$;

revoke all on function public.admin_login_info(uuid)           from public, anon;
revoke all on function public.admin_confirm_email(uuid)        from public, anon;
revoke all on function public.admin_set_password(uuid, text)   from public, anon;
grant execute on function public.admin_login_info(uuid)          to authenticated;
grant execute on function public.admin_confirm_email(uuid)       to authenticated;
grant execute on function public.admin_set_password(uuid, text)  to authenticated;

select 'Done: login help (email confirmed, last sign-in, Confirm email, Set password) works for the new tables.' as result;


-- ======================================================================
-- 55_comm_items.sql
-- ======================================================================
-- =====================================================================
-- 55_comm_items.sql   (Stage 4 step 3, part 2, Dec 13)
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 51_messages.sql. Safe to run more than once.
--
-- Before this file, in table mode the staff's message templates, drafts,
-- scheduled messages, the Sent list and the email / WhatsApp delivery
-- queue stayed on one device. On the live site they sit inside the old
-- org_data record (and so in the backup), but the new tables did not
-- have them, so after go-live the app would not show them.
--
-- This file:
--   1. keeps them on the server, in one table (comm_items), with these rules:
--        templates      every coach / staff member of the academy sees and
--                       uses them; anyone of the staff may add or change
--                       one; only whoever made it, the Owner or an
--                       Organization Admin deletes one
--        drafts         only the person who wrote the draft
--        scheduled      the person who scheduled it, plus Owner / Org Admin
--        sent, delivery the person who sent it, plus Owner / Org Admin
--      Athletes, parents and Viewers see none of these. Nobody sees
--      another academy's items.
--   2. sends a scheduled in-app message at its time on the server, as the
--      person who scheduled it and with the same rules as a message sent
--      by hand (51). If pg_cron is on, this happens every minute even
--      when nobody has the app open; otherwise the sender's own app sends
--      it the next time it is open.
--   3. copies the old messages from the backup (legacy_import), SQL
--      editor only: conversations, announcements, templates, drafts,
--      scheduled, Sent and the delivery queue. See part 5.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.msg_direct(uuid,uuid,text)') is null then
    raise exception 'Run 51_messages.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) The table
-- ---------------------------------------------------------------------
create table if not exists public.comm_items (
  org_id     uuid not null references public.organizations(id) on delete cascade,
  kind       text not null check (kind in ('template','draft','scheduled','sent','delivery')),
  item_id    text not null check (length(item_id) between 1 and 80),
  owner      uuid references auth.users(id) on delete set null,
  data       jsonb not null default '{}'::jsonb,
  status     text not null default '' check (status in ('','waiting','held','failed')),
  due_at     timestamptz,
  note       text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, kind, item_id)
);
create index if not exists comm_items_due on public.comm_items (due_at) where kind = 'scheduled' and status = 'waiting';
alter table public.comm_items enable row level security;
revoke all on public.comm_items from public, anon, authenticated;
grant select on public.comm_items to authenticated;

-- old conversations and announcements copied from the backup keep their old id, so a second copy adds nothing
alter table public.msg_threads add column if not exists legacy_id text;
alter table public.msg_announcements add column if not exists legacy_id text;
create unique index if not exists msg_threads_legacy on public.msg_threads (org_id, legacy_id) where legacy_id is not null;
create unique index if not exists msg_ann_legacy on public.msg_announcements (org_id, legacy_id) where legacy_id is not null;

-- coach / staff of the academy (not an athlete, parent or Viewer)
create or replace function public.comm_staff(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role_in(p_org), '') not in ('', 'Athlete', 'Parent', 'Viewer')
$$;

create or replace function public.comm_can_see(p_org uuid, p_kind text, p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select comm_staff(p_org) and (p_kind = 'template' or p_owner = auth.uid()
                                or (p_kind <> 'draft' and p_org in (select admin_orgs())))
$$;

drop policy if exists comm_items_read on public.comm_items;
create policy comm_items_read on public.comm_items for select to authenticated using (comm_can_see(org_id, kind, owner));

-- ---------------------------------------------------------------------
-- 2) Changes, only through these functions
-- ---------------------------------------------------------------------
create or replace function public.comm_save(p_org uuid, p_kind text, p_id text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); r comm_items; v_status text := ''; v_due timestamptz; v_note text := '';
begin
  if me is null or not comm_staff(p_org) then
    raise exception 'only coaches and staff keep templates, drafts and scheduled messages' using errcode = '42501';
  end if;
  if p_kind not in ('template','draft','scheduled','sent','delivery') then raise exception 'unknown kind' using errcode = '22023'; end if;
  if p_id is null or length(p_id) not between 1 and 80 then raise exception 'bad id' using errcode = '22023'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'bad data' using errcode = '22023'; end if;
  if octet_length(p_data::text) > 60000 then raise exception 'this item is too large (60 KB at most)' using errcode = '22023'; end if;
  select * into r from comm_items where org_id = p_org and kind = p_kind and item_id = p_id for update;
  if found then
    if p_kind = 'template' then null;                                        -- any staff member may change a template
    elsif p_kind = 'delivery' and (r.owner = me or p_org in (select admin_orgs())) then null;   -- marking a delivery as sent
    elsif r.owner is distinct from me then
      raise exception 'this item belongs to someone else' using errcode = '42501';
    end if;
  end if;
  if p_kind = 'scheduled' then
    begin v_due := (p_data ->> 'at')::timestamptz; exception when others then v_due := null; end;
    if v_due is null then raise exception 'a scheduled message needs a time' using errcode = '22023'; end if;
    -- the app sends the recipients it resolved ("srv"); without them the message waits for a person to check it
    if jsonb_typeof(p_data -> 'srv') = 'object' then v_status := 'waiting';
    else v_status := 'held'; v_note := 'Copied from an older version: open it, check the recipients and schedule it again'; end if;
  end if;
  if found then
    update comm_items set data = p_data, status = v_status, due_at = v_due, note = v_note, updated_at = now()
     where org_id = p_org and kind = p_kind and item_id = p_id;
  else
    insert into comm_items (org_id, kind, item_id, owner, data, status, due_at, note)
    values (p_org, p_kind, p_id, me, p_data, v_status, v_due, v_note);
  end if;
  return jsonb_build_object('ok', true, 'status', v_status);
end $$;

create or replace function public.comm_delete(p_org uuid, p_kind text, p_id text) returns boolean
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_owner uuid;
begin
  if me is null or not comm_staff(p_org) then raise exception 'only coaches and staff' using errcode = '42501'; end if;
  select owner into v_owner from comm_items where org_id = p_org and kind = p_kind and item_id = p_id for update;
  if not found then return false; end if;
  if v_owner is distinct from me and (p_kind = 'draft' or p_org not in (select admin_orgs())) then
    raise exception 'only whoever made it, the Owner or an Organization Admin can delete this' using errcode = '42501';
  end if;
  delete from comm_items where org_id = p_org and kind = p_kind and item_id = p_id;
  return true;
end $$;

-- everything this login may see, in one call
create or replace function public.comm_list(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null or not comm_staff(p_org) then return jsonb_build_object('staff', false); end if;
  return jsonb_build_object('staff', true, 'me', me,
    'auto_send', exists (select 1 from pg_extension where extname = 'pg_cron'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('kind', c.kind, 'id', c.item_id, 'data', c.data, 'status', c.status,
        'note', c.note, 'mine', c.owner = me,
        'by', coalesce((select nullif(btrim(display_name), '') from org_members where org_id = c.org_id and user_id = c.owner), ''))
        order by c.created_at)
      from comm_items c where c.org_id = p_org and comm_can_see(c.org_id, c.kind, c.owner)), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 3) Scheduled messages go out on the server
-- ---------------------------------------------------------------------
-- The app stores what it resolved when the message was scheduled, in data.srv:
--   kind: direct | group | announcement, subject, body, title,
--   direct: [{u: login} or {a: athlete card}, body],  users / athletes (group),
--   audiences (announcement), delivery: [the email / WhatsApp rows to queue], to_label
-- Each send runs as the person who scheduled it, through the same checked functions as a message sent by hand.
create or replace function public.msg_send_item(p_org uuid, p_kind text, p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r comm_items; s jsonb; k text; x jsonb; n int := 0; errs text[] := '{}'; v_sub text; v_claims text; v_body text; v_role text; dl jsonb; i int := 0;
begin
  select * into r from comm_items where org_id = p_org and kind = p_kind and item_id = p_id and status = 'waiting' for update skip locked;
  if not found then return jsonb_build_object('sent', 0, 'skipped', true); end if;
  s := r.data -> 'srv'; k := coalesce(s ->> 'kind', '');
  v_role := msg_role_of(p_org, r.owner);
  if r.owner is null or v_role in ('', 'Athlete', 'Parent', 'Viewer') then
    update comm_items set status = 'failed', note = 'Not sent: the person who scheduled it is no longer active staff of the academy', updated_at = now()
     where org_id = p_org and kind = p_kind and item_id = p_id;
    return jsonb_build_object('sent', 0, 'failed', true);
  end if;
  -- act as the person who scheduled it (the checked functions read auth.uid())
  v_sub := current_setting('request.jwt.claim.sub', true); v_claims := current_setting('request.jwt.claims', true);
  perform set_config('request.jwt.claim.sub', r.owner::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', r.owner::text, 'role', 'authenticated')::text, true);
  begin
    if k = 'announcement' then
      for x in select * from jsonb_array_elements(coalesce(s -> 'audiences', '[]')) loop
        begin perform msg_announce(p_org, x #>> '{}', coalesce(s ->> 'subject', ''), coalesce(s ->> 'body', '')); n := n + 1;
        exception when others then errs := errs || sqlerrm; end;
      end loop;
    elsif k = 'group' then
      begin
        perform msg_group(p_org, coalesce(s ->> 'title', 'Group'),
          coalesce((select array_agg(v::uuid) from jsonb_array_elements_text(coalesce(s -> 'users', '[]')) v), '{}'),
          coalesce(s ->> 'body', ''),
          coalesce((select array_agg(v::uuid) from jsonb_array_elements_text(coalesce(s -> 'athletes', '[]')) v), '{}'));
        n := jsonb_array_length(coalesce(s -> 'users', '[]')) + jsonb_array_length(coalesce(s -> 'athletes', '[]'));
      exception when others then errs := errs || sqlerrm; end;
    else
      for x in select * from jsonb_array_elements(coalesce(s -> 'direct', '[]')) loop
        v_body := coalesce(x ->> 'body', s ->> 'body', '');
        begin
          if x ? 'u' then perform msg_direct(p_org, (x ->> 'u')::uuid, v_body);
          else perform msg_direct_athlete(p_org, (x ->> 'a')::uuid, v_body); end if;
          n := n + 1;
        exception when others then errs := errs || (coalesce(nullif(x ->> 'name', '') || ': ', '') || sqlerrm); end;
      end loop;
    end if;
  exception when others then errs := errs || sqlerrm;
  end;
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);

  if n = 0 and jsonb_array_length(coalesce(s -> 'delivery', '[]')) = 0 then
    update comm_items set status = 'failed', note = left('Not sent: ' || coalesce(array_to_string(errs, '; '), 'no recipient'), 500), updated_at = now()
     where org_id = p_org and kind = p_kind and item_id = p_id;
    return jsonb_build_object('sent', 0, 'failed', true, 'errors', to_jsonb(errs));
  end if;
  -- sent: it leaves Scheduled and goes to Sent (and the email / WhatsApp rows to Delivery), all for the same person
  delete from comm_items where org_id = p_org and kind = p_kind and item_id = p_id;
  insert into comm_items (org_id, kind, item_id, owner, data, note)
  values (p_org, 'sent', 'se_' || left(md5(p_id || clock_timestamp()::text), 16), r.owner,
          jsonb_build_object('kind', k, 'toLabel', coalesce(s ->> 'to_label', ''), 'subject', coalesce(r.data ->> 'subject', ''),
                             'body', coalesce(s ->> 'body', ''), 'date', now(), 'count', n,
                             'note', coalesce(array_to_string(errs, '; '), '')), '')
  on conflict do nothing;
  for dl in select * from jsonb_array_elements(coalesce(s -> 'delivery', '[]')) loop
    i := i + 1;
    insert into comm_items (org_id, kind, item_id, owner, data)
    values (p_org, 'delivery', 'dl_' || left(md5(p_id || i::text || clock_timestamp()::text), 16), r.owner,
            dl || jsonb_build_object('date', now()))
    on conflict do nothing;
  end loop;
  return jsonb_build_object('sent', n, 'errors', to_jsonb(errs));
end $$;

-- send what is due. From the app: only my own (p_id: send this one now, even before its time).
-- From pg_cron (no login): everything that is due, in every academy.
create or replace function public.msg_send_due(p_org uuid default null, p_id text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); r record; n int := 0;
begin
  for r in select org_id, kind, item_id from comm_items
            where kind = 'scheduled' and status = 'waiting'
              and (p_org is null or org_id = p_org)
              and (case when p_id is not null then item_id = p_id else due_at <= now() end)
              and (me is null or owner = me)
            order by due_at limit 200 loop
    if me is not null and not comm_staff(r.org_id) then continue; end if;
    perform msg_send_item(r.org_id, r.kind, r.item_id); n := n + 1;
  end loop;
  return jsonb_build_object('handled', n);
end $$;

-- every minute on the server, when pg_cron can be turned on (Supabase: Database > Extensions > pg_cron)
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron could not be turned on here (%). Scheduled messages then go out when the sender opens the app. To send them on time, turn on pg_cron in Database > Extensions and run this file again.', sqlerrm;
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$ select cron.unschedule(jobid) from cron.job where jobname = 'bm-send-scheduled' $q$;
    execute $q$ select cron.schedule('bm-send-scheduled', '* * * * *', 'select public.msg_send_due()') $q$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 4) Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.comm_staff(uuid), public.comm_can_see(uuid, text, uuid), public.comm_save(uuid, text, text, jsonb),
  public.comm_delete(uuid, text, text), public.comm_list(uuid), public.msg_send_item(uuid, text, text), public.msg_send_due(uuid, text) from public, anon;
revoke all on function public.msg_send_item(uuid, text, text) from authenticated;
grant execute on function public.comm_staff(uuid), public.comm_can_see(uuid, text, uuid), public.comm_save(uuid, text, text, jsonb),
  public.comm_delete(uuid, text, text), public.comm_list(uuid), public.msg_send_due(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 5) Copy the old messages from the backup (legacy_import), SQL editor only.
--    People are matched by login email (staff) and by athlete card (athletes).
--    In the old app the academy had one shared message box, so a message
--    "from me" there is copied as sent by the Owner.
--    A conversation is copied as a normal conversation only if it follows
--    today's rules (51): every person has a login in the academy, no
--    private chat between athletes / parents, and every athlete under 18
--    has a linked parent (who is added to it). Any other old conversation
--    is copied for the Owner / Organization Admin only: it shows in the
--    Review tab, read-only, named after its people (or "Unknown (old)"),
--    with each message's old sender name.
--    Old scheduled messages are copied as "held": they are not sent until
--    someone opens them, checks the recipients and schedules them again.
--    Run it again: nothing is copied twice.
-- ---------------------------------------------------------------------
-- The title of an old conversation kept for review: the names of the people in it
-- (old members and old senders, from the backup, else their academy name), or "Unknown (old)".
create or replace function public.bm_old_title(p_org uuid, t jsonb, kn jsonb, km jsonb) returns text
language plpgsql stable security definer set search_path = public as $$
declare k text; nm text; names text[] := '{}'; seen text[] := '{}'; known int := 0;
begin
  for k in select v from jsonb_array_elements_text(coalesce(t -> 'members', '[]')) v
           union all select coalesce(e ->> 'from', 'me') from jsonb_array_elements(coalesce(t -> 'messages', '[]')) e loop
    continue when k is null or k = 'me' or k = any(seen);
    seen := seen || k;
    nm := nullif(btrim(coalesce(kn ->> k, '')), '');
    if nm is null and km ? k then
      select nullif(btrim(display_name), '') into nm from org_members where org_id = p_org and user_id = (km ->> k)::uuid;
    end if;
    if nm is not null then known := known + 1; end if;
    names := names || coalesce(nm, 'Unknown');
  end loop;
  if known = 0 then return 'Unknown (old)'; end if;
  return left(case when coalesce(btrim(t ->> 'name'), '') <> '' then btrim(t ->> 'name') || ': ' || array_to_string(names, ', ')
                   else array_to_string(names, ' & ') end, 110) || ' (old)';
end $$;
revoke all on function public.bm_old_title(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.bm_copy_old_messages(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid; p jsonb; c jsonb; v_owner uuid; t jsonb; m jsonb; a jsonb; it jsonb;
        km jsonb := '{}'::jsonb; kn jsonb := '{}'::jsonb; keys text[]; k text; u uuid; mem uuid[]; ok boolean; why text;
        th uuid; v_first timestamptz; v_last timestamptz; aud text[]; x text; nm text; v_kind text; v_list text;
        n_conv int := 0; n_rev int := 0; n_fix int := 0; n_ann int := 0; n_items int := 0; n_skip int := 0; i int;
begin
  if auth.uid() is not null then raise exception 'run this from the SQL Editor only' using errcode = '42501'; end if;
  select coalesce(p_org, org_id), payload into v_org, p from legacy_import
   where org_id is not null and (p_org is null or org_id = p_org) order by imported_at desc nulls last limit 1;
  if v_org is null then return jsonb_build_object('copied', 0, 'note', 'no imported backup on this project'); end if;
  c := coalesce(p -> 'comms', '{}'::jsonb);
  select user_id into v_owner from org_members where org_id = v_org and role = 'Owner' and status = 'Active' order by joined_at nulls last, user_id limit 1;
  if v_owner is null then return jsonb_build_object('copied', 0, 'note', 'the academy has no active Owner'); end if;

  -- old keys -> logins: u:<old user id> by email, a:<old athlete id> by the athlete card's own login
  for it in select * from jsonb_array_elements(coalesce(p -> 'users', '[]')) loop
    continue when jsonb_typeof(it) <> 'object';
    kn := kn || jsonb_build_object('u:' || (it ->> 'id'), coalesce(it ->> 'name', it ->> 'email', ''));
    select m2.user_id into u from auth.users au join org_members m2 on m2.user_id = au.id and m2.org_id = v_org and m2.status = 'Active'
     where lower(au.email) = lower(btrim(coalesce(it ->> 'email', ''))) and coalesce(btrim(it ->> 'email'), '') <> '' limit 1;
    if u is not null then km := km || jsonb_build_object('u:' || (it ->> 'id'), u); end if;
  end loop;
  for it in select * from jsonb_array_elements(coalesce(p -> 'athletes', '[]')) loop
    continue when jsonb_typeof(it) <> 'object';
    kn := kn || jsonb_build_object('a:' || (it ->> 'id'), coalesce(it ->> 'name', ''));
    select msg_athlete_login(v_org, at.id) into u from athletes at where at.org_id = v_org and at.legacy_id = it ->> 'id';
    if u is not null then km := km || jsonb_build_object('a:' || (it ->> 'id'), u); end if;
  end loop;

  -- athletes the backup does not list by name: their card's name
  kn := coalesce((select jsonb_object_agg('a:' || legacy_id, name) from athletes where org_id = v_org and legacy_id is not null and coalesce(btrim(name), '') <> ''), '{}'::jsonb) || kn;

  -- conversations
  for t in select * from jsonb_array_elements(coalesce(c -> 'threads', '[]')) loop
    continue when jsonb_typeof(t) <> 'object' or coalesce(t ->> 'id', '') = ''
               or not exists (select 1 from jsonb_array_elements(coalesce(t -> 'messages', '[]')) e where coalesce(btrim(e ->> 'body'), '') <> '');
    select id into th from msg_threads where org_id = v_org and legacy_id = t ->> 'id';
    if th is not null then
      -- copied before: a conversation kept for review gets the names of its people (run 55 again to fix the old titles)
      if not exists (select 1 from msg_members where thread_id = th) then
        update msg_threads set title = bm_old_title(v_org, t, kn, km) where id = th and title is distinct from bm_old_title(v_org, t, kn, km);
        if found then n_fix := n_fix + 1; end if;
      end if;
      n_skip := n_skip + 1; continue;
    end if;
    select array_agg(v) into keys from jsonb_array_elements_text(coalesce(t -> 'members', '[]')) v;
    mem := array[v_owner]; ok := true;
    foreach k in array coalesce(keys, '{}') loop
      if km ? k then mem := mem || (km ->> k)::uuid; else ok := false; end if;
    end loop;
    select array_agg(distinct z) into mem from unnest(mem) z;
    if array_length(mem, 1) < 2 then ok := false; end if;
    -- every sender must be known
    for m in select * from jsonb_array_elements(coalesce(t -> 'messages', '[]')) loop
      if coalesce(m ->> 'from', 'me') <> 'me' and not (km ? (m ->> 'from')) then ok := false; end if;
    end loop;
    -- today's rules, as if the Owner started it now (51)
    if ok then
      foreach u in array mem loop
        continue when u = v_owner;
        why := msg_pair_block(v_org, v_owner, 'Owner', u);
        if why <> '' then ok := false; end if;
      end loop;
    end if;
    select min((mm ->> 'date')::timestamptz), max((mm ->> 'date')::timestamptz) into v_first, v_last
      from jsonb_array_elements(coalesce(t -> 'messages', '[]')) mm where (mm ->> 'date') ~ '^\d{4}-\d{2}-\d{2}';
    v_kind := case when t ->> 'type' = 'group' or coalesce(array_length(keys, 1), 0) > 1 then 'group' else 'direct' end;
    insert into msg_threads (org_id, kind, title, created_by, created_at, last_at, legacy_id)
    values (v_org, v_kind,
            left(case when ok then coalesce(t ->> 'name', '') else bm_old_title(v_org, t, kn, km) end, 120),
            v_owner, coalesce(v_first, now()), coalesce(v_last, v_first, now()), t ->> 'id')
    returning id into th;
    if ok then
      insert into msg_members (thread_id, org_id, user_id, archived, last_read_at)
      select th, v_org, z, z = v_owner and coalesce((t ->> 'archived')::boolean, false), now() from unnest(mem) z;
    end if;
    for m in select * from jsonb_array_elements(coalesce(t -> 'messages', '[]')) loop
      continue when coalesce(btrim(m ->> 'body'), '') = '';
      k := coalesce(m ->> 'from', 'me');
      u := case when k = 'me' then v_owner when km ? k then (km ->> k)::uuid else null end;
      nm := case when k = 'me' then 'Academy' else coalesce(nullif(kn ->> k, ''), 'Unknown') end;
      insert into msg_messages (thread_id, org_id, sender, body, created_at)
      values (th, v_org, case when ok then u end,
              left(case when ok then m ->> 'body' else nm || ': ' || (m ->> 'body') end, 5000),
              case when (m ->> 'date') ~ '^\d{4}-\d{2}-\d{2}' then (m ->> 'date')::timestamptz else coalesce(v_first, now()) end);
    end loop;
    if ok then
      perform msg_add_guardians(th);
      update msg_members set last_read_at = now() where thread_id = th;
      n_conv := n_conv + 1;
    else n_rev := n_rev + 1; end if;
  end loop;

  -- announcements (the old app also had an older list, "messages", with To = Everyone / Coaches / Athletes / Parents)
  for a in select * from jsonb_array_elements(coalesce(c -> 'announcements', '[]')) union all
           select jsonb_build_object('id', x2 ->> 'id', 'subject', x2 ->> 'subject', 'body', x2 ->> 'body', 'date', x2 ->> 'date',
                    'to', case x2 ->> 'audience' when 'Coaches' then '["all:staff"]'::jsonb when 'Athletes' then '["all:athletes"]'::jsonb
                                                   when 'Parents' then '["all:athletes"]'::jsonb else '["all"]'::jsonb end
                          || case when coalesce(x2 ->> 'team', '') <> '' then jsonb_build_array('team:' || (x2 ->> 'team')) else '[]'::jsonb end)
             from jsonb_array_elements(coalesce(p -> 'messages', '[]')) x2
            where not exists (select 1 from jsonb_array_elements(coalesce(c -> 'announcements', '[]')) y where y ->> 'id' = x2 ->> 'id') loop
    continue when jsonb_typeof(a) <> 'object' or coalesce(a ->> 'id', '') = '' or coalesce(btrim(a ->> 'body'), '') = '';
    aud := '{}';
    for x in select v from jsonb_array_elements_text(coalesce(a -> 'to', '["all"]')) v loop
      if x = 'all' then aud := aud || 'all'::text;
      elsif x = 'all:athletes' then aud := aud || 'athletes'::text;
      elsif x = 'all:staff' then aud := aud || 'staff'::text;
      elsif x like 'team:%' then
        select 'team:' || tm.id into nm from teams tm where tm.org_id = v_org and tm.legacy_id = substr(x, 6);
        aud := aud || coalesce(nm, 'staff');
      else aud := aud || 'staff'::text;    -- an old announcement to single people: staff only
      end if;
    end loop;
    if 'all' = any(aud) then aud := array['all']; end if;
    i := 0;
    foreach x in array (select array_agg(distinct z) from unnest(case when cardinality(aud) = 0 then array['all'] else aud end) z) loop
      i := i + 1;
      insert into msg_announcements (org_id, audience, subject, body, created_by, created_at, legacy_id)
      values (v_org, x, left(coalesce(a ->> 'subject', ''), 200), left(a ->> 'body', 5000), v_owner,
              case when (a ->> 'date') ~ '^\d{4}-\d{2}-\d{2}' then (a ->> 'date')::timestamptz else now() end,
              (a ->> 'id') || '#' || x)
      on conflict do nothing;
      if found then n_ann := n_ann + 1; end if;
    end loop;
  end loop;

  -- templates, drafts, scheduled (held), Sent and the delivery queue: kept as the Owner's
  foreach v_list in array array['templates','drafts','scheduled','sent','delivery'] loop
    for it in select * from jsonb_array_elements(coalesce(c -> v_list, '[]')) loop
      continue when jsonb_typeof(it) <> 'object' or coalesce(it ->> 'id', '') = '' or length(it ->> 'id') > 80;
      insert into comm_items (org_id, kind, item_id, owner, data, status, due_at, note)
      values (v_org, case v_list when 'templates' then 'template' when 'drafts' then 'draft' when 'scheduled' then 'scheduled' else v_list end,
              it ->> 'id', v_owner, it - 'srv',
              case when v_list = 'scheduled' then 'held' else '' end,
              case when v_list = 'scheduled' and (it ->> 'at') ~ '^\d{4}-\d{2}-\d{2}' then (it ->> 'at')::timestamptz end,
              case when v_list = 'scheduled' then 'Copied from the old app: open it, check the recipients and schedule it again' else '' end)
      on conflict do nothing;
      if found then n_items := n_items + 1; end if;
    end loop;
  end loop;

  return jsonb_build_object('org_id', v_org, 'conversations', n_conv, 'kept_for_review', n_rev, 'announcements', n_ann,
                            'templates_drafts_scheduled_sent_delivery', n_items, 'already_copied', n_skip, 'review_names_fixed', n_fix);
end $$;
revoke all on function public.bm_copy_old_messages(uuid) from public, anon, authenticated;

select 'Done: templates, drafts, scheduled, Sent and Delivery are kept by the server.' as result,
       public.bm_copy_old_messages() as copied_from_backup;


-- ======================================================================
-- 57_motion_lab.sql
-- ======================================================================
-- =====================================================================
-- 57_motion_lab.sql   (Stage 4 step 4, Dec 13)
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 55_comm_items.sql. Safe to run more than once.
--
-- 3D Motion Lab: online (NVIDIA / cloud CPU) use, paid from one wallet per
-- academy. Before this file, in table mode the deposits and the usage
-- stayed on one device, the balance was worked out in the browser, and a
-- coach could not save a server switch-on at all.
--
-- Rules (Shubham, Dec 13):
--   1. Only the BIOMOTOR Owner verifies or rejects a deposit. The academy
--      Owner and Organization Admin see the balance and the history.
--   2. One balance (wallet) per academy. The academy Owner or an
--      Organization Admin sends a deposit (paid by UPI, with its UPI
--      reference); the coaches and staff use that balance. The academy
--      Owner may set a monthly limit for each coach / staff member
--      (0 = no online use; no limit set = only the wallet counts).
--   3. When the balance reaches 0, a session that is running finishes
--      (the balance may go a little below 0), but no new session starts.
--      The app warns about a low balance before a session starts.
--
-- How the money stays safe:
--   - every deposit, charge and correction is one line in motion_ledger;
--     a line can never be changed or deleted (a correction is a new line);
--   - the balance is the sum of the lines, worked out on the server;
--   - amounts are whole paise (no rounding errors);
--   - start and stop times come from the server clock; the price, markup
--     and fee are saved on the session when it starts;
--   - prices are set by the BIOMOTOR Owner only; the app's own numbers are
--     never used for a charge;
--   - one UPI reference can be sent only once;
--   - every request, verify, reject, correction, limit and price change
--     writes one audit line (who, when, how much);
--   - no academy sees another academy's wallet; the app has no card or
--     bank details: the money moves in the UPI app, this only records it.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.comm_items') is null then
    raise exception 'Run 55_comm_items.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Tables
-- ---------------------------------------------------------------------
-- prices: one row per academy, plus the default row (org_id = all zeros)
create table if not exists public.motion_prices (
  org_id          uuid primary key,
  gpu_rate        bigint not null default 0 check (gpu_rate >= 0),          -- paise per hour
  cpu_rate        bigint not null default 0 check (cpu_rate >= 0),          -- paise per hour
  markup_pct      numeric(6,2) not null default 0 check (markup_pct between 0 and 500),
  fee             bigint not null default 0 check (fee >= 0),               -- paise per online processing
  storage_per_gb  bigint not null default 0 check (storage_per_gb >= 0),    -- paise per GB stored online
  gst_pct         numeric(5,2) not null default 0 check (gst_pct between 0 and 50),
  max_hours       numeric(5,2) not null default 2 check (max_hours between 0.5 and 24),
  low_balance     bigint not null default 50000 check (low_balance >= 0),   -- paise: warn below this
  service_on      boolean not null default true,
  updated_by      uuid,
  updated_at      timestamptz not null default now()
);
insert into public.motion_prices (org_id) values ('00000000-0000-0000-0000-000000000000') on conflict do nothing;

create table if not exists public.motion_deposits (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations(id) on delete cascade,
  amount        bigint not null check (amount > 0),                         -- paise
  upi_ref       text not null check (length(upi_ref) between 1 and 40),
  status        text not null default 'pending' check (status in ('pending','verified','rejected')),
  requested_by  uuid,
  requested_at  timestamptz not null default now(),
  decided_by    uuid,
  decided_at    timestamptz,
  note          text not null default '',
  legacy_id     text
);
create index if not exists motion_deposits_org on public.motion_deposits (org_id, requested_at desc);
create index if not exists motion_deposits_pending on public.motion_deposits (requested_at) where status = 'pending';
-- one UPI reference only once (copied old deposits are kept as they were)
create unique index if not exists motion_deposits_ref on public.motion_deposits (upi_ref) where status <> 'rejected' and legacy_id is null;
create unique index if not exists motion_deposits_legacy on public.motion_deposits (org_id, legacy_id) where legacy_id is not null;

create table if not exists public.motion_ledger (
  id          bigint generated always as identity primary key,
  org_id      uuid not null references public.organizations(id) on delete cascade,
  at          timestamptz not null default now(),
  kind        text not null check (kind in ('deposit','adjust','session','processing_gpu','processing_cpu','storage')),
  amount      bigint not null,                                              -- paise: + money in, - money used
  user_id     uuid,                                                         -- who used it / who asked for the deposit
  ref         text,
  note        text not null default '',
  detail      jsonb not null default '{}'::jsonb,
  created_by  uuid,
  check ((kind = 'deposit' and amount > 0) or (kind = 'adjust' and amount <> 0) or (kind not in ('deposit','adjust') and amount <= 0))
);
create index if not exists motion_ledger_org on public.motion_ledger (org_id, at desc);
create index if not exists motion_ledger_user on public.motion_ledger (org_id, user_id, at);
create unique index if not exists motion_ledger_once on public.motion_ledger (org_id, kind, ref) where ref is not null;

create table if not exists public.motion_sessions (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations(id) on delete cascade,
  mode         text not null check (mode in ('gpu','cpu')),
  user_id      uuid not null,
  started_at   timestamptz not null default now(),
  planned_end  timestamptz,
  ended_at     timestamptz,
  stop_reason  text not null default '',
  rate         bigint not null default 0,                                   -- paise per hour, saved at start
  markup_pct   numeric(6,2) not null default 0,
  free         boolean not null default false,                              -- BIOMOTOR Owner: no charge
  charged      bigint not null default 0                                    -- paise, set when it ends
);
create unique index if not exists motion_sessions_open on public.motion_sessions (org_id, mode) where ended_at is null;
create index if not exists motion_sessions_due on public.motion_sessions (planned_end) where ended_at is null;
create index if not exists motion_sessions_org on public.motion_sessions (org_id, started_at desc);

create table if not exists public.motion_limits (
  org_id   uuid not null references public.organizations(id) on delete cascade,
  user_id  uuid not null,
  monthly  bigint not null check (monthly between 0 and 10000000),          -- paise per month
  set_by   uuid,
  set_at   timestamptz not null default now(),
  primary key (org_id, user_id)
);

-- the ledger is written once: no change, no delete (a correction is a new line)
create or replace function public.motion_ledger_lock() returns trigger
language plpgsql as $$
begin
  raise exception 'The Motion Lab ledger cannot be changed or deleted. Add a correction line instead.' using errcode = '42501';
end $$;
drop trigger if exists motion_ledger_lock on public.motion_ledger;
create trigger motion_ledger_lock before update or delete on public.motion_ledger for each row execute function public.motion_ledger_lock();

-- a deposit keeps its amount and reference; only a waiting one is decided, once; never deleted
create or replace function public.motion_deposit_lock() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'A Motion Lab deposit cannot be deleted.' using errcode = '42501'; end if;
  if new.amount <> old.amount or new.upi_ref <> old.upi_ref or new.org_id <> old.org_id or old.status <> 'pending'
     or new.requested_by is distinct from old.requested_by or new.requested_at <> old.requested_at then
    raise exception 'A Motion Lab deposit cannot be changed after it is decided.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists motion_deposit_lock on public.motion_deposits;
create trigger motion_deposit_lock before update or delete on public.motion_deposits for each row execute function public.motion_deposit_lock();

-- a session is closed once, never deleted
create or replace function public.motion_session_lock() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'A Motion Lab session cannot be deleted.' using errcode = '42501'; end if;
  if old.ended_at is not null or new.started_at <> old.started_at or new.rate <> old.rate or new.markup_pct <> old.markup_pct
     or new.user_id <> old.user_id or new.org_id <> old.org_id or new.free <> old.free then
    raise exception 'A Motion Lab session cannot be changed after it ended.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists motion_session_lock on public.motion_sessions;
create trigger motion_session_lock before update or delete on public.motion_sessions for each row execute function public.motion_session_lock();

-- the audit log learns the Motion Lab actions
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in
  ('open','close','view','insert','update','delete','archive','restore','purge','permission','submit','approve','reject','ranking',
   'share','unshare','people_add','people_change','people_remove','inactive','activate','message_view',
   'motion_deposit','motion_verify','motion_reject','motion_adjust','motion_limit','motion_prices','motion_view'));

-- ---------------------------------------------------------------------
-- 2) Row rules: read only (every change goes through the functions below)
--    Owner / Organization Admin: the academy's wallet, deposits, sessions, limits
--    everyone else on the staff: their own lines and sessions only
-- ---------------------------------------------------------------------
alter table public.motion_prices   enable row level security;
alter table public.motion_deposits enable row level security;
alter table public.motion_ledger   enable row level security;
alter table public.motion_sessions enable row level security;
alter table public.motion_limits   enable row level security;
revoke all on public.motion_prices, public.motion_deposits, public.motion_ledger, public.motion_sessions, public.motion_limits from public, anon, authenticated;
grant select on public.motion_prices, public.motion_deposits, public.motion_ledger, public.motion_sessions, public.motion_limits to authenticated;

drop policy if exists mp_read on public.motion_prices;
create policy mp_read on public.motion_prices for select to authenticated
  using (org_id in (select staff_orgs()) or org_id = '00000000-0000-0000-0000-000000000000'::uuid);
drop policy if exists md_read on public.motion_deposits;
create policy md_read on public.motion_deposits for select to authenticated using (org_id in (select admin_orgs()));
drop policy if exists ml_read on public.motion_ledger;
create policy ml_read on public.motion_ledger for select to authenticated
  using (org_id in (select admin_orgs()) or (user_id = auth.uid() and org_id in (select staff_orgs())));
drop policy if exists ms_read on public.motion_sessions;
create policy ms_read on public.motion_sessions for select to authenticated
  using (org_id in (select admin_orgs()) or (user_id = auth.uid() and org_id in (select staff_orgs())));
drop policy if exists mlim_read on public.motion_limits;
create policy mlim_read on public.motion_limits for select to authenticated
  using (org_id in (select admin_orgs()) or (user_id = auth.uid() and org_id in (select staff_orgs())));

-- ---------------------------------------------------------------------
-- 3) Helpers (inside only)
-- ---------------------------------------------------------------------
-- the prices for an academy: its own row, else the default row
create or replace function public.mc_prices(p_org uuid) returns public.motion_prices
language sql stable security definer set search_path = public as $$
  select * from motion_prices where org_id in (p_org, '00000000-0000-0000-0000-000000000000'::uuid)
   order by (org_id = p_org) desc limit 1
$$;

create or replace function public.mc_balance(p_org uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0)::bigint from motion_ledger where org_id = p_org
$$;

-- first moment of this month, India time
create or replace function public.mc_month_start() returns timestamptz
language sql stable as $$
  select (date_trunc('month', now() at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata'
$$;

-- what a person used this month (paise, positive), finished sessions and processing / storage
create or replace function public.mc_spent_month(p_org uuid, p_user uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(-sum(amount), 0)::bigint from motion_ledger
   where org_id = p_org and user_id = p_user and kind in ('session','processing_gpu','processing_cpu','storage') and at >= mc_month_start()
$$;

create or replace function public.mc_name(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(btrim(display_name), '') from org_members where org_id = p_org and user_id = p_user),
                  (select nullif(btrim(name), '') from profiles where id = p_user), 'Member')
$$;

-- the charge of a session that ran from a to b (paise)
create or replace function public.mc_session_cost(a timestamptz, b timestamptz, p_rate bigint, p_markup numeric) returns bigint
language sql immutable as $$
  select round(greatest(extract(epoch from (b - a)), 0) / 3600.0 * p_rate * (1 + p_markup / 100.0))::bigint
$$;

-- close one session: end = the planned end if it has passed, else now; one charge line
create or replace function public.mc_close(p_id uuid, p_why text) returns bigint
language plpgsql security definer set search_path = public as $$
declare s motion_sessions; v_end timestamptz; v_cost bigint;
begin
  select * into s from motion_sessions where id = p_id and ended_at is null for update;
  if not found then return 0; end if;
  v_end := least(now(), coalesce(s.planned_end, now()));
  v_cost := case when s.free then 0 else mc_session_cost(s.started_at, v_end, s.rate, s.markup_pct) end;
  update motion_sessions set ended_at = v_end, stop_reason = left(coalesce(p_why, ''), 60), charged = v_cost where id = p_id;
  if v_cost > 0 then
    insert into motion_ledger (org_id, at, kind, amount, user_id, ref, note, detail, created_by)
    values (s.org_id, v_end, 'session', -v_cost, s.user_id, s.id::text, s.mode || ' server on',
            jsonb_build_object('mode', s.mode, 'start', s.started_at, 'end', v_end, 'rate', s.rate, 'markup_pct', s.markup_pct, 'stop', p_why),
            auth.uid())
    on conflict do nothing;
  end if;
  return v_cost;
end $$;

-- close every session whose time is up (pg_cron, every minute; also each time the app reads its state)
create or replace function public.mc_close_due(p_org uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from motion_sessions where ended_at is null and planned_end is not null and planned_end <= now()
             and (p_org is null or org_id = p_org) limit 500 loop
    perform mc_close(r.id, 'auto-off'); n := n + 1;
  end loop;
  return n;
end $$;

-- can this person start an online session now? '' = yes, else why not
create or replace function public.mc_block(p_org uuid, p_user uuid, p_role text, p_po boolean) returns text
language plpgsql stable security definer set search_path = public as $$
declare pr motion_prices; lim bigint;
begin
  if p_role in ('', 'Athlete', 'Parent', 'Viewer') then return 'Online processing is for the academy''s coaches and staff'; end if;
  pr := mc_prices(p_org);
  if not pr.service_on then return 'Online processing is paused by BIOMOTOR. Use Offline (this device), it is free.'; end if;
  if p_po then return ''; end if;
  if mc_balance(p_org) <= 0 then return 'The academy''s Motion Lab balance is used up. The academy Owner or an Organization Admin can add a deposit.'; end if;
  select monthly into lim from motion_limits where org_id = p_org and user_id = p_user;
  if lim is not null and lim = 0 then return 'The academy Owner has not allowed online processing for you'; end if;
  if lim is not null and mc_spent_month(p_org, p_user) >= lim then return 'Your monthly limit is reached. Ask the academy Owner to raise it.'; end if;
  return '';
end $$;

-- ---------------------------------------------------------------------
-- 4) What the app calls
-- ---------------------------------------------------------------------
-- everything the Motion Lab pages need, for the person who asks
create or replace function public.mc_state(p_org uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text := my_role_in(p_org); v_po boolean := is_platform_owner(); v_admin boolean; v_staff boolean;
        pr motion_prices; bal bigint; why text; lim bigint; out jsonb;
begin
  v_admin := v_role in ('Owner', 'Organization Admin');
  v_staff := v_role not in ('', 'Athlete', 'Parent', 'Viewer');
  if not v_staff then return jsonb_build_object('ok', false, 'why', 'Online processing is for the academy''s coaches and staff'); end if;
  perform mc_close_due(p_org);
  pr := mc_prices(p_org); bal := mc_balance(p_org);
  why := mc_block(p_org, auth.uid(), v_role, v_po);
  select monthly into lim from motion_limits where org_id = p_org and user_id = auth.uid();
  out := jsonb_build_object('ok', true, 'role', v_role, 'po', v_po, 'admin', v_admin, 'now', now(),
    'prices', jsonb_build_object('gpu_rate', pr.gpu_rate, 'cpu_rate', pr.cpu_rate, 'markup_pct', pr.markup_pct, 'fee', pr.fee,
                                 'storage_per_gb', pr.storage_per_gb, 'gst_pct', pr.gst_pct, 'max_hours', pr.max_hours,
                                 'low_balance', pr.low_balance, 'service_on', pr.service_on, 'own_row', pr.org_id = p_org),
    'can_start', why = '', 'why', why, 'low', bal < pr.low_balance,
    -- may use a server that is already running for the academy (the running session finishes even at a balance below 0)
    'can_use', why = '' or (pr.service_on and lim is distinct from 0
                 and exists (select 1 from motion_sessions s where s.org_id = p_org and s.ended_at is null and not s.free)),
    'balance', case when v_admin or v_po then bal end,
    'me', jsonb_build_object('spent_month', mc_spent_month(p_org, auth.uid()), 'limit', lim,
            'lines', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'kind', kind, 'amount', amount, 'note', note, 'detail', detail) order by at desc)
                                 from (select * from motion_ledger where org_id = p_org and user_id = auth.uid() and kind not in ('deposit','adjust') order by at desc limit 50) x), '[]'::jsonb)),
    'open', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'mode', s.mode, 'user_id', s.user_id, 'name', mc_name(p_org, s.user_id),
                        'started_at', s.started_at, 'planned_end', s.planned_end, 'rate', s.rate, 'markup_pct', s.markup_pct, 'free', s.free,
                        'mine', s.user_id = auth.uid()))
                      from motion_sessions s where s.org_id = p_org and s.ended_at is null), '[]'::jsonb));
  if v_admin then
    out := out || jsonb_build_object(
      'deposits', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'upi_ref', upi_ref, 'status', status,
                     'requested_by', mc_name(p_org, requested_by), 'requested_at', requested_at, 'decided_at', decided_at, 'note', note,
                     'copied', legacy_id is not null) order by requested_at desc)
                   from (select * from motion_deposits where org_id = p_org order by requested_at desc limit 100) d), '[]'::jsonb),
      'ledger', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'kind', kind, 'amount', amount, 'note', note,
                     'name', case when user_id is null then coalesce(detail ->> 'name', '') else mc_name(p_org, user_id) end, 'detail', detail) order by at desc, id desc)
                   from (select * from motion_ledger where org_id = p_org order by at desc, id desc limit 300) l), '[]'::jsonb),
      'members', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', mc_name(p_org, m.user_id), 'role', m.role,
                     'limit', (select monthly from motion_limits x where x.org_id = p_org and x.user_id = m.user_id),
                     'spent_month', mc_spent_month(p_org, m.user_id)) order by m.role <> 'Owner', m.display_name)
                   from org_members m where m.org_id = p_org and m.status = 'Active' and m.role not in ('Athlete','Parent','Viewer')), '[]'::jsonb));
  end if;
  return out;
end $$;

-- switch a server on (one session per academy and server at a time)
create or replace function public.mc_start(p_org uuid, p_mode text, p_hours numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text := my_role_in(p_org); v_po boolean := is_platform_owner(); pr motion_prices; why text; h numeric; v_id uuid; v_end timestamptz;
begin
  if p_mode not in ('gpu','cpu') then raise exception 'Unknown server' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('mc:' || p_org::text));
  perform mc_close_due(p_org);
  why := mc_block(p_org, auth.uid(), v_role, v_po);
  if why <> '' then raise exception '%', why using errcode = '42501'; end if;
  if exists (select 1 from motion_sessions where org_id = p_org and mode = p_mode and ended_at is null) then
    raise exception 'This server is already switched on for the academy' using errcode = '23505';
  end if;
  pr := mc_prices(p_org);
  h := coalesce(p_hours, 0);
  if not v_po then
    if h <= 0 or h > pr.max_hours then h := pr.max_hours; end if;
  elsif h < 0 or h > 24 then h := 24;
  end if;
  v_end := case when h > 0 then now() + make_interval(secs => round(h * 3600)::int) end;
  insert into motion_sessions (org_id, mode, user_id, planned_end, rate, markup_pct, free)
  values (p_org, p_mode, auth.uid(), v_end, case p_mode when 'gpu' then pr.gpu_rate else pr.cpu_rate end, pr.markup_pct, v_po)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'planned_end', v_end, 'low', mc_balance(p_org) < pr.low_balance);
end $$;

-- switch it off: the person who switched it on, the Owner / an Organization Admin, or the BIOMOTOR Owner
create or replace function public.mc_stop(p_org uuid, p_mode text, p_why text default 'manual') returns jsonb
language plpgsql security definer set search_path = public as $$
declare s motion_sessions; v_cost bigint;
begin
  perform pg_advisory_xact_lock(hashtext('mc:' || p_org::text));
  select * into s from motion_sessions where org_id = p_org and mode = p_mode and ended_at is null;
  if not found then return jsonb_build_object('ok', true, 'charged', 0, 'none', true); end if;
  if s.user_id <> auth.uid() and p_org not in (select admin_orgs()) and not is_platform_owner() then
    raise exception 'Only the person who switched it on, the Owner or an Organization Admin can switch it off' using errcode = '42501';
  end if;
  v_cost := mc_close(s.id, coalesce(nullif(btrim(p_why), ''), 'manual'));
  return jsonb_build_object('ok', true, 'charged', v_cost);
end $$;

-- one online processing or one stored video: the server works out the price.
-- Free for the BIOMOTOR Owner, and while the academy pays for that server's running time (an open session
-- started by its own staff). When the BIOMOTOR Owner switched it on (no charge), each processing is charged.
create or replace function public.mc_usage(p_org uuid, p_kind text, p_qty numeric, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text := my_role_in(p_org); pr motion_prices; v_cost bigint; v_ref text := left(btrim(coalesce(p_ref, '')), 80);
begin
  if v_role in ('', 'Athlete', 'Parent', 'Viewer') then raise exception 'Online processing is for the academy''s coaches and staff' using errcode = '42501'; end if;
  if p_kind not in ('processing_gpu','processing_cpu','storage') then raise exception 'Unknown kind' using errcode = '22023'; end if;
  if v_ref = '' then raise exception 'A reference is needed' using errcode = '22023'; end if;
  if p_qty is null or p_qty < 0 or (p_kind = 'storage' and p_qty > 50000) or (p_kind <> 'storage' and p_qty > 21600) then
    raise exception 'The amount used is out of range' using errcode = '22023';
  end if;
  if is_platform_owner() then return jsonb_build_object('ok', true, 'charged', 0, 'free', true); end if;
  pr := mc_prices(p_org);
  if p_kind = 'storage' then
    v_cost := round(p_qty / 1024.0 * pr.storage_per_gb)::bigint;
  elsif exists (select 1 from motion_sessions where org_id = p_org and mode = substr(p_kind, 12) and ended_at is null and not free) then
    return jsonb_build_object('ok', true, 'charged', 0, 'session', true);
  else
    v_cost := round(p_qty / 3600.0 * (case p_kind when 'processing_gpu' then pr.gpu_rate else pr.cpu_rate end) * (1 + pr.markup_pct / 100.0) + pr.fee)::bigint;
  end if;
  if v_cost <= 0 then return jsonb_build_object('ok', true, 'charged', 0); end if;
  insert into motion_ledger (org_id, kind, amount, user_id, ref, note, detail, created_by)
  values (p_org, p_kind, -v_cost, auth.uid(), v_ref,
          case when p_kind = 'storage' then 'Online storage' else 'Online ' || substr(p_kind, 12) || ' processing' end,
          jsonb_build_object('qty', p_qty, 'unit', case when p_kind = 'storage' then 'MB' else 'seconds' end), auth.uid())
  on conflict do nothing;
  return jsonb_build_object('ok', true, 'charged', case when found then v_cost else 0 end);
end $$;

-- the academy Owner or an Organization Admin sends a deposit paid by UPI
create or replace function public.mc_deposit_request(p_org uuid, p_paise bigint, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '[^A-Za-z0-9]', '', 'g')); v_id uuid;
begin
  if my_role_in(p_org) not in ('Owner', 'Organization Admin') then
    raise exception 'Only the academy Owner or an Organization Admin can send a deposit' using errcode = '42501';
  end if;
  if p_paise is null or p_paise < 100 or p_paise > 10000000 then raise exception 'The amount must be between Rs 1 and Rs 1,00,000' using errcode = '22023'; end if;
  if length(v_ref) < 6 or length(v_ref) > 30 then raise exception 'Enter the UPI reference (UTR) from your payment app' using errcode = '22023'; end if;
  if exists (select 1 from motion_deposits where upi_ref = v_ref and status <> 'rejected') then
    raise exception 'This UPI reference was already sent' using errcode = '23505';
  end if;
  begin
    insert into motion_deposits (org_id, amount, upi_ref, requested_by) values (p_org, p_paise, v_ref, auth.uid()) returning id into v_id;
  exception when unique_violation then
    raise exception 'This UPI reference was already sent' using errcode = '23505';
  end;
  perform bm_log(p_org, 'motion_deposit', 'motion_deposits', v_id::text, 'Motion Lab deposit sent for checking', null,
                 jsonb_build_object('amount_paise', p_paise, 'upi_ref', v_ref));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- the BIOMOTOR Owner: every academy's deposits waiting for a check (one audit line per academy shown)
create or replace function public.mc_pending_all() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if not is_platform_owner() then raise exception 'Only the BIOMOTOR Owner checks deposits' using errcode = '42501'; end if;
  for r in select org_id, count(*) n from motion_deposits where status = 'pending' group by org_id loop
    perform bm_log(r.org_id, 'motion_view', 'motion_deposits', null, 'BIOMOTOR Owner listed the Motion Lab deposits waiting for a check', null,
                   jsonb_build_object('waiting', r.n));
  end loop;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'org_id', d.org_id, 'academy', coalesce(o.name, ''), 'amount', d.amount,
                     'upi_ref', d.upi_ref, 'requested_by', mc_name(d.org_id, d.requested_by), 'requested_at', d.requested_at,
                     'balance', mc_balance(d.org_id)) order by d.requested_at)
                   from motion_deposits d left join organizations o on o.id = d.org_id where d.status = 'pending'), '[]'::jsonb);
end $$;

-- the BIOMOTOR Owner verifies (money in the wallet) or rejects a deposit
create or replace function public.mc_deposit_decide(p_id uuid, p_ok boolean, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare d motion_deposits;
begin
  if not is_platform_owner() then raise exception 'Only the BIOMOTOR Owner verifies or rejects a deposit' using errcode = '42501'; end if;
  select * into d from motion_deposits where id = p_id for update;
  if not found then raise exception 'Deposit not found' using errcode = '22023'; end if;
  if d.status <> 'pending' then raise exception 'This deposit was already %', d.status using errcode = '23505'; end if;
  update motion_deposits set status = case when p_ok then 'verified' else 'rejected' end, decided_by = auth.uid(), decided_at = now(),
         note = left(coalesce(p_note, ''), 300) where id = p_id;
  if p_ok then
    insert into motion_ledger (org_id, kind, amount, user_id, ref, note, detail, created_by)
    values (d.org_id, 'deposit', d.amount, d.requested_by, d.id::text, 'Deposit verified', jsonb_build_object('upi_ref', d.upi_ref), auth.uid());
  end if;
  perform bm_log(d.org_id, case when p_ok then 'motion_verify' else 'motion_reject' end, 'motion_deposits', d.id::text,
                 left(coalesce(nullif(btrim(p_note), ''), case when p_ok then 'Deposit verified' else 'Deposit rejected' end), 300),
                 jsonb_build_object('status', 'pending'), jsonb_build_object('status', case when p_ok then 'verified' else 'rejected' end,
                 'amount_paise', d.amount, 'upi_ref', d.upi_ref));
  return jsonb_build_object('ok', true, 'balance', mc_balance(d.org_id));
end $$;

-- the BIOMOTOR Owner: a correction line (+ or -), with a reason
create or replace function public.mc_adjust(p_org uuid, p_paise bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_owner() then raise exception 'Only the BIOMOTOR Owner can correct a balance' using errcode = '42501'; end if;
  if p_paise is null or p_paise = 0 or abs(p_paise) > 10000000 then raise exception 'The correction must be between Rs 0.01 and Rs 1,00,000' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Write the reason for the correction' using errcode = '22023'; end if;
  if not exists (select 1 from organizations where id = p_org) then raise exception 'Academy not found' using errcode = '22023'; end if;
  insert into motion_ledger (org_id, kind, amount, note, created_by) values (p_org, 'adjust', p_paise, left(btrim(p_note), 300), auth.uid());
  perform bm_log(p_org, 'motion_adjust', 'motion_ledger', null, left(btrim(p_note), 300), null, jsonb_build_object('amount_paise', p_paise));
  return jsonb_build_object('ok', true, 'balance', mc_balance(p_org));
end $$;

-- the academy Owner: a monthly limit for one coach / staff member (null = no limit, 0 = no online use)
create or replace function public.mc_set_limit(p_org uuid, p_user uuid, p_paise bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old bigint;
begin
  if my_role_in(p_org) <> 'Owner' then raise exception 'Only the academy Owner sets the monthly limits' using errcode = '42501'; end if;
  if not exists (select 1 from org_members where org_id = p_org and user_id = p_user and status = 'Active' and role not in ('Athlete','Parent','Viewer')) then
    raise exception 'This person is not on the academy''s staff' using errcode = '22023';
  end if;
  if p_paise is not null and (p_paise < 0 or p_paise > 10000000) then raise exception 'The limit must be between Rs 0 and Rs 1,00,000' using errcode = '22023'; end if;
  select monthly into v_old from motion_limits where org_id = p_org and user_id = p_user;
  if p_paise is null then delete from motion_limits where org_id = p_org and user_id = p_user;
  else
    insert into motion_limits (org_id, user_id, monthly, set_by, set_at) values (p_org, p_user, p_paise, auth.uid(), now())
    on conflict (org_id, user_id) do update set monthly = excluded.monthly, set_by = excluded.set_by, set_at = now();
  end if;
  if v_old is distinct from p_paise then
    perform bm_log(p_org, 'motion_limit', 'motion_limits', p_user::text, 'Motion Lab monthly limit set', jsonb_build_object('monthly_paise', v_old),
                   jsonb_build_object('monthly_paise', p_paise, 'member', mc_name(p_org, p_user)));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- the BIOMOTOR Owner: prices for one academy (p_org) or for every academy without its own row (p_org null)
create or replace function public.mc_set_prices(p_org uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid := coalesce(p_org, '00000000-0000-0000-0000-000000000000'::uuid); o motion_prices; n motion_prices;
begin
  if not is_platform_owner() then raise exception 'Only the BIOMOTOR Owner sets the Motion Lab prices' using errcode = '42501'; end if;
  if p_org is not null and not exists (select 1 from organizations where id = p_org) then raise exception 'Academy not found' using errcode = '22023'; end if;
  o := mc_prices(v_org);
  insert into motion_prices (org_id) values (v_org) on conflict do nothing;
  if p_org is not null and o.org_id <> v_org then   -- a new row for the academy starts from the default prices
    update motion_prices set gpu_rate = o.gpu_rate, cpu_rate = o.cpu_rate, markup_pct = o.markup_pct, fee = o.fee, storage_per_gb = o.storage_per_gb,
           gst_pct = o.gst_pct, max_hours = o.max_hours, low_balance = o.low_balance, service_on = o.service_on where org_id = v_org;
  end if;
  update motion_prices set
    gpu_rate       = coalesce((p ->> 'gpu_rate')::bigint, gpu_rate),
    cpu_rate       = coalesce((p ->> 'cpu_rate')::bigint, cpu_rate),
    markup_pct     = coalesce((p ->> 'markup_pct')::numeric, markup_pct),
    fee            = coalesce((p ->> 'fee')::bigint, fee),
    storage_per_gb = coalesce((p ->> 'storage_per_gb')::bigint, storage_per_gb),
    gst_pct        = coalesce((p ->> 'gst_pct')::numeric, gst_pct),
    max_hours      = coalesce((p ->> 'max_hours')::numeric, max_hours),
    low_balance    = coalesce((p ->> 'low_balance')::bigint, low_balance),
    service_on     = coalesce((p ->> 'service_on')::boolean, service_on),
    updated_by = auth.uid(), updated_at = now()
   where org_id = v_org returning * into n;
  if (to_jsonb(o) - 'updated_by' - 'updated_at' - 'org_id') is distinct from (to_jsonb(n) - 'updated_by' - 'updated_at' - 'org_id') or o.org_id <> v_org then
  perform bm_log(p_org, 'motion_prices', 'motion_prices', v_org::text, case when p_org is null then 'Default Motion Lab prices changed' else 'Academy Motion Lab prices changed' end,
                 to_jsonb(o) - 'updated_by' - 'updated_at', to_jsonb(n) - 'updated_by' - 'updated_at');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- the server closes sessions whose time is up every minute (when pg_cron is available)
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron is not available here: sessions are closed when the app next reads the Motion Lab state.';
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$ select cron.unschedule(jobid) from cron.job where jobname = 'bm-motion-close' $q$;
    execute $q$ select cron.schedule('bm-motion-close', '* * * * *', 'select public.mc_close_due()') $q$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5) Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.mc_prices(uuid), public.mc_balance(uuid), public.mc_spent_month(uuid, uuid), public.mc_name(uuid, uuid),
  public.mc_close(uuid, text), public.mc_close_due(uuid), public.mc_block(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.mc_state(uuid), public.mc_start(uuid, text, numeric), public.mc_stop(uuid, text, text), public.mc_usage(uuid, text, numeric, text),
  public.mc_deposit_request(uuid, bigint, text), public.mc_pending_all(), public.mc_deposit_decide(uuid, boolean, text), public.mc_adjust(uuid, bigint, text),
  public.mc_set_limit(uuid, uuid, bigint), public.mc_set_prices(uuid, jsonb) from public, anon;
grant execute on function public.mc_state(uuid), public.mc_start(uuid, text, numeric), public.mc_stop(uuid, text, text), public.mc_usage(uuid, text, numeric, text),
  public.mc_deposit_request(uuid, bigint, text), public.mc_pending_all(), public.mc_deposit_decide(uuid, boolean, text), public.mc_adjust(uuid, bigint, text),
  public.mc_set_limit(uuid, uuid, bigint), public.mc_set_prices(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 6) Copy the old Motion Lab data from the backup (legacy_import), SQL editor only.
--    In the old app each coach had their own deposits; now the academy has
--    one wallet, so every old verified deposit goes into it and every old
--    charge comes out of it. Old waiting deposits wait for the BIOMOTOR
--    Owner's check. The old prices become the academy's prices (if it has
--    none yet). Run it again: nothing is copied twice.
-- ---------------------------------------------------------------------
create or replace function public.bm_copy_old_motion(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid; p jsonb; c jsonb; a jsonb; d jsonb; s jsonb; u jsonb; it jsonb; k text; v_owner uuid; who uuid; v_id uuid; v_ref text;
        km jsonb := '{}'::jsonb; kn jsonb := '{}'::jsonb; v_key text; v_at timestamptz; v_old text;
        n_dep int := 0; n_ses int := 0; n_use int := 0; n_pr int := 0; v_amt bigint; h numeric; v_kind text; i int;
begin
  if auth.uid() is not null then raise exception 'run this from the SQL Editor only' using errcode = '42501'; end if;
  select coalesce(p_org, org_id), payload into v_org, p from legacy_import
   where org_id is not null and (p_org is null or org_id = p_org) order by imported_at desc nulls last limit 1;
  if v_org is null then return jsonb_build_object('copied', 0, 'note', 'no imported backup on this project'); end if;
  c := p -> 'motionCompute';
  select user_id into v_owner from org_members where org_id = v_org and role = 'Owner' and status = 'Active' order by joined_at nulls last, user_id limit 1;

  -- old person keys (user id, email or name, as the old app used) -> logins, by email
  for it in select * from jsonb_array_elements(coalesce(p -> 'users', '[]')) loop
    continue when jsonb_typeof(it) <> 'object';
    who := null;
    select m.user_id into who from auth.users au join org_members m on m.user_id = au.id and m.org_id = v_org
     where lower(au.email) = lower(btrim(coalesce(it ->> 'email', ''))) and coalesce(btrim(it ->> 'email'), '') <> '' limit 1;
    foreach k in array array[it ->> 'id', it ->> 'email', it ->> 'name'] loop
      continue when coalesce(btrim(k), '') = '';
      kn := kn || jsonb_build_object(k, coalesce(nullif(it ->> 'name', ''), it ->> 'email', ''));
      if who is not null then km := km || jsonb_build_object(k, who); end if;
    end loop;
  end loop;

  -- old prices (rupees) -> the academy's prices (paise), only if the backup has them and the academy has no row yet
  if jsonb_typeof(c) = 'object' and not exists (select 1 from motion_prices where org_id = v_org) then
    insert into motion_prices (org_id, gpu_rate, cpu_rate, markup_pct, fee, storage_per_gb, gst_pct, max_hours, service_on)
    values (v_org,
            greatest(round(coalesce((c #>> '{gpu,rate}')::numeric, 0) * 100), 0)::bigint,
            greatest(round(coalesce((c #>> '{cpu,rate}')::numeric, 0) * 100), 0)::bigint,
            least(greatest(coalesce((c ->> 'markup')::numeric, 0), 0), 500),
            greatest(round(coalesce((c ->> 'fee')::numeric, 0) * 100), 0)::bigint,
            greatest(round(coalesce((c #>> '{acc,storageRate}')::numeric, 0) * 100), 0)::bigint,
            least(greatest(coalesce((c ->> 'gst')::numeric, 0), 0), 50),
            least(greatest(coalesce(nullif((c #>> '{acc,maxHours}')::numeric, 0), 2), 0.5), 24),
            coalesce((c #>> '{service,on}')::boolean, true));
    n_pr := 1;
  end if;

  -- old deposits (per person) -> the academy's deposits; verified ones into the wallet
  for v_key, a in select key, value from jsonb_each(case when jsonb_typeof(p -> 'motionAccess') = 'object' then p -> 'motionAccess' else '{}'::jsonb end) loop
    continue when jsonb_typeof(a) <> 'object' or jsonb_typeof(a -> 'deposits') <> 'array';
    who := case when km ? v_key then (km ->> v_key)::uuid end;
    i := 0;
    for d in select * from jsonb_array_elements(a -> 'deposits') loop
      i := i + 1;
      continue when jsonb_typeof(d) <> 'object' or coalesce((d ->> 'amount') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$', false) is not true or (d ->> 'amount')::numeric <= 0;
      v_old := coalesce(nullif(d ->> 'id', ''), v_key || '#' || i);
      continue when exists (select 1 from motion_deposits where org_id = v_org and legacy_id = v_old);
      v_amt := round((d ->> 'amount')::numeric * 100)::bigint;
      continue when v_amt > 10000000;
      v_ref := coalesce(nullif(left(upper(regexp_replace(coalesce(d ->> 'ref', ''), '[^A-Za-z0-9]', '', 'g')), 40), ''), 'OLD');
      v_at := case when (d ->> 'at') ~ '^\d{10,13}$' then to_timestamp((d ->> 'at')::bigint / 1000.0) else now() end;
      insert into motion_deposits (org_id, amount, upi_ref, status, requested_by, requested_at, decided_at, note, legacy_id)
      values (v_org, v_amt, v_ref, case when d ->> 'status' in ('verified','rejected') then d ->> 'status' else 'pending' end,
              coalesce(who, v_owner), v_at,
              case when d ->> 'status' in ('verified','rejected') then
                case when (d ->> 'verifiedAt') ~ '^\d{10,13}$' then to_timestamp((d ->> 'verifiedAt')::bigint / 1000.0) else v_at end end,
              left('Copied from the old app (' || coalesce(nullif(a ->> 'name', ''), kn ->> v_key, 'Unknown') || ')', 300),
              v_old)
      returning id into v_id;
      if d ->> 'status' = 'verified' then
        insert into motion_ledger (org_id, at, kind, amount, user_id, ref, note, detail)
        select v_org, coalesce(decided_at, requested_at), 'deposit', v_amt, who, v_id::text, 'Deposit (copied from the old app)',
               jsonb_build_object('upi_ref', v_ref, 'name', coalesce(nullif(a ->> 'name', ''), kn ->> v_key, ''), 'copied', true)
          from motion_deposits where id = v_id;
      end if;
      n_dep := n_dep + 1;
    end loop;
  end loop;

  -- old server sessions switched on by a coach (not by the owner): their charge
  if jsonb_typeof(c) = 'object' and jsonb_typeof(c -> 'sessions') = 'array' then
    for s in select * from jsonb_array_elements(c -> 'sessions') loop
      continue when jsonb_typeof(s) <> 'object' or coalesce((s ->> 'byOwner')::boolean, false)
                 or (s ->> 'start') !~ '^\d{10,13}$' or (s ->> 'end') !~ '^\d{10,13}$';
      h := greatest(((s ->> 'end')::numeric - (s ->> 'start')::numeric) / 3600000.0, 0);
      v_amt := round(h * coalesce((s ->> 'rate')::numeric, 0) * 100 * (1 + coalesce((c ->> 'markup')::numeric, 0) / 100.0))::bigint;
      continue when v_amt <= 0;
      v_key := coalesce(s ->> 'byUid', '');
      who := case when km ? v_key then (km ->> v_key)::uuid end;
      insert into motion_ledger (org_id, at, kind, amount, user_id, ref, note, detail)
      values (v_org, to_timestamp((s ->> 'end')::bigint / 1000.0), 'session', -v_amt, who, 'old:' || coalesce(nullif(s ->> 'id', ''), md5(s::text)),
              case when s ->> 'mode' = 'cpu' then 'cpu' else 'gpu' end || ' server on (copied from the old app)',
              jsonb_build_object('copied', true, 'name', coalesce(nullif(s ->> 'by', ''), kn ->> v_key, ''), 'hours', round(h, 3)))
      on conflict do nothing;
      if found then n_ses := n_ses + 1; end if;
    end loop;
  end if;

  -- old online processing and storage charges
  for u in select * from jsonb_array_elements(case when jsonb_typeof(p -> 'motionUsage') = 'array' then p -> 'motionUsage' else '[]'::jsonb end) loop
    continue when jsonb_typeof(u) <> 'object' or coalesce((u ->> 'amount') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$', false) is not true or (u ->> 'amount')::numeric <= 0;
    v_kind := case u ->> 'mode' when 'storage' then 'storage' when 'cpu' then 'processing_cpu' else 'processing_gpu' end;
    v_key := coalesce(u ->> 'uid', '');
    who := case when km ? v_key then (km ->> v_key)::uuid when km ? coalesce(u ->> 'email', '') then (km ->> (u ->> 'email'))::uuid end;
    insert into motion_ledger (org_id, at, kind, amount, user_id, ref, note, detail)
    values (v_org,
            case when (u ->> 'ts') ~ '^\d{10,13}$' then to_timestamp((u ->> 'ts')::bigint / 1000.0)
                 when (u ->> 'ts') ~ '^\d{4}-\d{2}-\d{2}' then ((u ->> 'ts')::timestamp at time zone 'Asia/Kolkata')
                 else now() end,
            v_kind, -round((u ->> 'amount')::numeric * 100)::bigint, who, 'old:' || coalesce(nullif(u ->> 'id', ''), md5(u::text)),
            case when v_kind = 'storage' then 'Online storage (copied from the old app)' else 'Online processing (copied from the old app)' end,
            jsonb_build_object('copied', true, 'name', coalesce(nullif(u ->> 'uname', ''), kn ->> v_key, '')))
    on conflict do nothing;
    if found then n_use := n_use + 1; end if;
  end loop;

  return jsonb_build_object('org_id', v_org, 'prices', n_pr, 'deposits', n_dep, 'sessions', n_ses, 'processing_and_storage', n_use,
                            'balance_rupees', round(mc_balance(v_org) / 100.0, 2));
end $$;
revoke all on function public.bm_copy_old_motion(uuid) from public, anon, authenticated;

select 'Done: the Motion Lab wallet, deposits and charges are kept by the server.' as result,
       public.bm_copy_old_motion() as copied_from_backup;


-- ======================================================================
-- go-live: the logins copy (copy-logins.mjs) is done before this file, so its helper is removed now
-- ======================================================================
drop function if exists public.bm_load_logins(jsonb);
