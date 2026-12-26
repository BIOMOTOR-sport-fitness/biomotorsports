-- =====================================================================
-- 83_security_hardening.sql  (Dec 27, v305)
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 81_attendance_lock.sql
-- and AFTER the app version v305 is live (older versions do not know med_cert_summaries).
-- Safe to run twice. Deletes nothing and changes no saved record. UNDO: 83_security_hardening_UNDO.sql.
--
-- WHAT IT CHANGES
--   1. Joining works again for people who were stopped by a rule meant for something else:
--        - a person invited as Organization Admin (only an Owner can send, change or re-open such an invite)
--        - a person who was removed from the academy and is invited again
--   2. Health records reach only the people the app shows them to:
--        - confidential psychology tests: Owner, Organization Admin, Doctor, Sport Psychologist
--        - an athlete or parent receives a psychology result only after it was shared with them, and a certificate only after it was signed
--        - signed medical certificates: other staff receive the decision, restrictions, injuries and signature, without the doctor's notes,
--          findings, vitals, advice and prescription (med_cert_summaries); only Owner, Organization Admin and Doctor change a signed one
--   3. Text in athletes' logs, sprints and member details is stored as plain text only
--   4. 3D Motion Lab clips: only the academy's staff, or the person who recorded the clip
--   5. People enter an academy only through an invite (no direct insert into org_members)
--   6. A temporary password set by an admin also signs the person out everywhere
--   7. Rights that the app never uses are taken away (truncate, triggers, direct calls of trigger functions)
-- =====================================================================
begin;
do $$ begin
  if to_regprocedure('public.att_first_day(uuid)') is null or to_regprocedure('public.staff_athletes()') is null
     or to_regprocedure('public.read_staff_orgs()') is null then
    raise exception 'Run the files up to 81_attendance_lock.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------- 1. invites and joining ----------
create or replace function public.protect_members() returns trigger
language plpgsql security definer set search_path = public as $$
declare me text; joining boolean := false;
begin
  if auth.uid() is null then return coalesce(new, old); end if;   -- SQL editor / service role
  -- create_academy(): BIOMOTOR staff may add the FIRST Owner of a brand-new, empty academy
  if tg_op = 'INSERT' and new.role = 'Owner' and is_platform_admin()
     and not exists (select 1 from org_members where org_id = new.org_id) then return new; end if;
  -- joining: my own row, exactly the role of an open invite for my email (accept_invite / join_my_invites)
  if tg_op in ('INSERT','UPDATE') and new.user_id = auth.uid() and new.status = 'Active' then
    joining := (tg_op = 'INSERT' or (old.user_id = new.user_id and old.org_id = new.org_id and old.role <> 'Owner' and old.status in ('Pending','Removed')))
      and exists (select 1 from invites i join auth.users u on u.id = auth.uid()
                   where i.org_id = new.org_id and i.role = new.role and i.status = 'Pending'
                     and lower(i.email) = lower(u.email) and i.expires_on >= (now() at time zone 'Asia/Kolkata')::date);
    if joining then return new; end if;
  end if;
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

-- an invite for an Organization Admin comes from an Owner, and only an Owner changes who it is for or opens it again
create or replace function public.invite_admin_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;                     -- SQL editor / import scripts
  if tg_op = 'INSERT' then new.created_by := auth.uid(); else new.created_by := old.created_by; end if;
  if new.role = 'Organization Admin'
     and (tg_op = 'INSERT' or new.role is distinct from old.role or lower(new.email) is distinct from lower(old.email) or new.token is distinct from old.token
          or new.expires_on is distinct from old.expires_on or (new.status = 'Pending' and old.status is distinct from 'Pending'))
     and not exists (select 1 from my_memberships() m where m.org_id = new.org_id and m.role = 'Owner') then
    raise exception 'only an Owner can invite an Organization Admin' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists invite_admin_rules on public.invites;
create trigger invite_admin_rules before insert or update on public.invites for each row execute function public.invite_admin_rules();

-- ---------- 2. health records ----------
create or replace function public.med_orgs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select org_id from my_memberships() where role in ('Owner','Organization Admin','Doctor')
$$;
create or replace function public.psy_orgs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select org_id from my_memberships() where role in ('Owner','Organization Admin','Doctor','Sport Psychologist')
$$;
-- the tests marked as confidential in the app (PSY_TESTS, conf:1)
create or replace function public.psy_conf_tests() returns text[]
language sql immutable set search_path = public as $$ select array['apsq','gad7','phq9','auditc','cage','bedaq'] $$;

drop policy if exists ar_health_read on public.athlete_records;
create policy ar_health_read on public.athlete_records as restrictive for select to authenticated using (
  kind not in ('psyTests','medCerts')
  or (kind = 'psyTests' and (org_id in (select psy_orgs())
      or (athlete_id in (select staff_athletes()) and coalesce(data->>'test','') <> all (psy_conf_tests()))
      or (athlete_id in (select linked_athletes()) and data->>'share' = 'true')))
  or (kind = 'medCerts' and (org_id in (select med_orgs())
      or (athlete_id in (select staff_athletes()) and data->>'status' = 'Draft')
      or (athlete_id in (select linked_athletes()) and data->>'status' in ('Signed','Revoked','Superseded')))));
drop policy if exists ar_health_add on public.athlete_records;
create policy ar_health_add on public.athlete_records as restrictive for insert to authenticated with check (
  kind <> 'medCerts' or data->>'status' = 'Draft' or org_id in (select med_orgs()));
drop policy if exists ar_health_change on public.athlete_records;
create policy ar_health_change on public.athlete_records as restrictive for update to authenticated
  using (kind <> 'medCerts' or data->>'status' = 'Draft' or org_id in (select med_orgs()))
  with check (kind <> 'medCerts' or data->>'status' = 'Draft' or org_id in (select med_orgs()));

-- signed certificates for the other staff: the clearance, without the confidential part
create or replace function public.med_cert_summaries(p_org uuid)
returns table (id uuid, org_id uuid, athlete_id uuid, kind text, legacy_id text, record_date date, data jsonb, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.org_id, r.athlete_id, r.kind, r.legacy_id, r.record_date,
         (r.data - 'notes' - 'exam' - 'rx' - 'advice' - 'vitals' - 'req' - 'reqLog') || '{"_lim":true}'::jsonb, r.created_at
    from athlete_records r
   where r.org_id = p_org and r.kind = 'medCerts' and r.deleted_at is null and r.data->>'status' is distinct from 'Draft'
     and p_org in (select read_staff_orgs()) and p_org not in (select med_orgs())
     and r.athlete_id in (select staff_athletes())
$$;

-- ---------- 3. plain text only ----------
create or replace function public.bm_plain(p jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select case when p is null then null when strpos(p::text, '<') = 0 then p
              else regexp_replace(p::text, '<(?=[A-Za-z/!?])', '‹', 'g')::jsonb end
$$;
create or replace function public.bm_plain(p text) returns text
language sql immutable set search_path = public as $$ select regexp_replace(p, '<(?=[A-Za-z/!?])', '‹', 'g') $$;

create or replace function public.bm_plain_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare a_app text; j jsonb;
begin
  if tg_table_name = 'athlete_records' then
    if new.kind <> 'sprint' and new.kind <> all (self_log_kinds()) then return new; end if;
    new.data := bm_plain(new.data);
    -- a record written by an athlete or parent: its id and athlete are the ones of the row
    if auth.uid() is not null and jsonb_typeof(new.data) = 'object' and new.athlete_id not in (select editable_athletes()) then
      new.legacy_id := regexp_replace(new.legacy_id, '["''<>\\`[:space:]]', '', 'g');
      select coalesce(a.legacy_id, a.id::text) into a_app from athletes a where a.id = new.athlete_id;
      if new.data ? 'id' and new.legacy_id is not null then new.data := new.data || jsonb_build_object('id', new.legacy_id); end if;
      if new.data ? 'athlete' then new.data := new.data || jsonb_build_object('athlete', a_app); end if;
      if new.data ? 'aid' then new.data := new.data || jsonb_build_object('aid', a_app); end if;
    end if;
    return new;
  end if;
  j := to_jsonb(new);
  if j ? 'data' then new.data := bm_plain(new.data); end if;
  if tg_table_name = 'hr_logs' then new.id := regexp_replace(new.id, '["''<>\\`[:space:]]', '', 'g'); new.kind := bm_plain(new.kind); end if;
  if tg_table_name = 'meal_logs' then new.meal := bm_plain(new.meal); end if;
  if tg_table_name = 'member_details' then new.title := bm_plain(new.title); new.bio := bm_plain(new.bio); end if;
  if tg_table_name = 'profiles' then new.name := bm_plain(new.name); end if;
  return new;
end $$;
-- the names start with "a_", so they run before the other rules of the same table
do $$ declare t text; begin
  foreach t in array array['athlete_records','meal_logs','hr_logs','member_details','profiles'] loop
    execute format('drop trigger if exists a_plain on public.%I', t);
    execute format('create trigger a_plain before insert or update on public.%I for each row execute function public.bm_plain_rules()', t);
  end loop;
end $$;

-- ---------- 4. 3D Motion Lab clips ----------
drop policy if exists "motion-lab: academy read" on storage.objects;
create policy "motion-lab: academy read" on storage.objects for select to authenticated using (
  bucket_id = 'motion-lab' and public.path_org(name) in (select public.my_orgs())
  and (public.path_org(name) in (select public.staff_orgs()) or owner = auth.uid()));
drop policy if exists "motion-lab: academy upload" on storage.objects;
create policy "motion-lab: academy upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'motion-lab' and public.path_org(name) in (select public.read_staff_orgs()));

-- ---------- 5. people enter only through an invite ----------
drop policy if exists mem_insert on public.org_members;
revoke insert on public.org_members from anon, authenticated;

-- ---------- 6. a temporary password signs the person out everywhere ----------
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
  -- phones and browsers that are still signed in with the old password have to sign in again
  if target <> auth.uid() then
    begin delete from auth.sessions where user_id = target; exception when others then null; end;
  end if;
  select array_agg(distinct m.org_id) into v_orgs from org_members m where m.user_id = target and m.status <> 'Removed';
  foreach o in array v_orgs loop
    perform bm_log(o, 'people_change', 'auth.users', target::text, 'Temporary password set by an admin', null, null);
  end loop;
  return 'ok';
end $$;

-- ---------- 7. rights that the app never uses ----------
do $$ declare r record; begin
  for r in select c.oid::regclass as t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') loop
    execute format('revoke truncate, references, trigger on %s from anon, authenticated', r.t);
  end loop;
  -- a trigger function runs by its trigger; nobody has to call it
  for r in select p.oid::regprocedure as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype = 'trigger'::regtype loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.f);
  end loop;
  -- a fixed search path for the small helper functions that had none
  for r in select p.oid::regprocedure as f from pg_proc p join pg_language l on l.oid = p.prolang
            where p.pronamespace = 'public'::regnamespace and l.lanname in ('sql','plpgsql') and p.prokind = 'f'
              and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
              and not exists (select 1 from pg_depend d where d.objid = p.oid and d.classid = 'pg_proc'::regclass and d.deptype = 'e') loop
    execute format('alter function %s set search_path = public', r.f);
  end loop;
end $$;
revoke all on function public.med_orgs(), public.psy_orgs(), public.psy_conf_tests(), public.med_cert_summaries(uuid),
  public.bm_plain(jsonb), public.bm_plain(text) from public, anon;
grant execute on function public.med_orgs(), public.psy_orgs(), public.psy_conf_tests(), public.med_cert_summaries(uuid) to authenticated;
revoke all on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.admin_set_password(uuid, text) to authenticated;
notify pgrst, 'reload schema';
commit;

-- check: 3 policies, 5 triggers, false
select (select count(*) from pg_policies where tablename = 'athlete_records' and policyname like 'ar_health_%') as health_policies,
       (select count(*) from pg_trigger where tgname = 'a_plain') as plain_triggers,
       has_table_privilege('authenticated', 'public.org_members', 'insert') as direct_member_insert;
