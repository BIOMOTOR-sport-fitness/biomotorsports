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
