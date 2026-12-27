-- =====================================================================
-- 83_security_hardening_UNDO.sql  (Dec 27)
-- Takes back 83_security_hardening.sql. Run once in the SQL Editor of the PRODUCTION project, only if something stops working.
-- The rules are again exactly as they were after 81_attendance_lock.sql. Deletes no record. Safe to run twice.
-- =====================================================================
begin;
-- 1. invites and joining
CREATE OR REPLACE FUNCTION public.protect_members()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$;
drop trigger if exists invite_admin_rules on public.invites;
drop function if exists public.invite_admin_rules();
-- 2. health records
drop policy if exists ar_health_read on public.athlete_records;
drop policy if exists ar_health_add on public.athlete_records;
drop policy if exists ar_health_change on public.athlete_records;
drop function if exists public.med_cert_summaries(uuid);
drop function if exists public.med_orgs();
drop function if exists public.psy_orgs();
drop function if exists public.psy_conf_tests();
-- 3. plain text
do $$ declare t text; begin
  foreach t in array array['athlete_records','meal_logs','hr_logs','member_details','profiles'] loop
    execute format('drop trigger if exists a_plain on public.%I', t);
  end loop;
end $$;
drop function if exists public.bm_plain_rules();
drop function if exists public.bm_plain(jsonb);
drop function if exists public.bm_plain(text);
-- 4. 3D Motion Lab clips
drop policy if exists "motion-lab: academy read" on storage.objects;
create policy "motion-lab: academy read" on storage.objects for select to authenticated using (
  bucket_id = 'motion-lab' and public.path_org(name) in (select public.my_orgs()));
drop policy if exists "motion-lab: academy upload" on storage.objects;
create policy "motion-lab: academy upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'motion-lab' and public.path_org(name) in (select public.my_orgs()));
-- 5. members
grant insert on public.org_members to authenticated;
drop policy if exists mem_insert on public.org_members;
create policy mem_insert on public.org_members for insert to authenticated with check (org_id in (select admin_orgs()));
-- 6. temporary password
CREATE OR REPLACE FUNCTION public.admin_set_password(target uuid, pw text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions'
AS $function$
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
end $function$;
-- 7. rights and search paths
grant references, trigger, truncate on public.athlete_links, public.athlete_records, public.athletes, public.coach_assignments, public.hr_logs,
  public.invites, public.meal_logs, public.org_members, public.org_records, public.org_settings,
  public.organizations, public.payments, public.platform_admins, public.profiles, public.team_members,
  public.team_staff, public.teams, public.test_results to authenticated;
grant references, trigger on public.athlete_permissions, public.audit_log, public.owner_access, public.ranking_prefs, public.record_shares to authenticated;
grant execute on function bm_touch(), protect_members(), protect_orgs(), protect_profiles(), athlete_added(),
  handle_new_user(), bm_audit(), athlete_archive_rules(), sprint_rules(), people_rules(),
  people_audit(), athlete_status_rules(), submission_rules(), log_row_rules(), motion_ledger_lock(),
  motion_deposit_lock(), motion_session_lock() to public;
grant execute on function bm_touch(), protect_members(), protect_orgs(), protect_profiles(), athlete_added(),
  handle_new_user(), bm_audit(), athlete_archive_rules(), sprint_rules(), people_rules(),
  people_audit(), athlete_status_rules(), submission_rules(), log_row_rules(), motion_ledger_lock(),
  motion_deposit_lock(), motion_session_lock() to anon;
grant execute on function bm_touch(), protect_members(), protect_orgs(), protect_profiles(), athlete_added(),
  handle_new_user(), bm_audit(), athlete_archive_rules(), sprint_rules(), people_rules(),
  people_audit(), athlete_status_rules(), submission_rules(), log_row_rules(), motion_ledger_lock(),
  motion_deposit_lock(), motion_session_lock() to authenticated;
alter function att_code(text,bigint) reset search_path;
alter function att_cutoff(date) reset search_path;
alter function att_date(text) reset search_path;
alter function att_json(attendance,text,text[],text[],text[],boolean) reset search_path;
alter function att_photo_json(attendance_photos) reset search_path;
alter function att_today() reset search_path;
alter function bm_jsonb_private_out(jsonb,boolean) reset search_path;
alter function bm_legacy_key(jsonb) reset search_path;
alter function bm_legacy_kind(text) reset search_path;
alter function bm_nm(text) reset search_path;
alter function bm_roles() reset search_path;
alter function bm_touch() reset search_path;
alter function bm_try_date(text) reset search_path;
alter function bm_try_num(text) reset search_path;
alter function mc_month_start() reset search_path;
alter function mc_session_cost(timestamp with time zone,timestamp with time zone,bigint,numeric) reset search_path;
alter function member_detail_keys() reset search_path;
alter function motion_deposit_lock() reset search_path;
alter function motion_ledger_lock() reset search_path;
alter function motion_session_lock() reset search_path;
alter function msg_check_body(text) reset search_path;
alter function msgs_ready() reset search_path;
alter function path_org(text) reset search_path;
alter function photo_ref_ok(text,uuid,text,text) reset search_path;
alter function photos_ready() reset search_path;
alter function protect_profiles() reset search_path;
alter function self_log_kinds() reset search_path;
alter function shareable_kinds() reset search_path;
notify pgrst, 'reload schema';
commit;
