-- =====================================================================
-- 79_coach_locks.sql  (Dec 25, v294)
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 67_staff_settings.sql.
-- Safe to run twice. Changes no existing record and no existing rule. UNDO: 79_coach_locks_UNDO.sql.
--
-- WHAT IT ADDS: locked settings for coaches (Coach, Sport Scientist, Trainer, Assistant, Physio; partly Head Coach and Staff Manager).
--   recruiting  Recruiting board: contacts, media review, content plan, module on / off   (org_settings: rc)
--   load        Load Settings                                                              (org_settings: meta.load)
--   ready       Ready / Watch / Modify limits                                              (org_settings: meta.ready)
--   analytics   Team Analytics sections                                                    (org_settings: anCfg)
--   teams       Create Team
--
-- THE RULES
--   - Locked is the normal state (no row = locked). Before this file the server refused these changes too.
--   - A coach asks for ONE setting for THEMSELVES and has to write the purpose. Five requests a day and setting at most.
--   - Only the academy OWNER decides, for one person and one setting, and can lock it again at any time. Locking works at once:
--     every save asks for the lock again.
--   - An open lock lets that person save that one setting and nothing else:
--       settings go through save_coach_setting(), which writes only that part of the row;
--       teams: create a team, change a team THEY created, and put athletes THEY may edit into it. Not delete it, not touch other teams.
--   - Owner and Organization Admin keep saving all five as before. Head Coach and Staff Manager keep creating and changing teams as before.
--   - When a person's role or status changes (inactive, archived, another role), their open locks and waiting requests close.
--   - Requests, decisions and saves are written to the audit log.
-- =====================================================================
begin;
do $$ begin
  if to_regprocedure('public.my_role_in(uuid)') is null or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null
     or to_regprocedure('public.editable_athletes()') is null then
    raise exception 'Run 2_rules.sql first';
  end if;
end $$;

create table if not exists public.setting_access (
  org_id       uuid not null,
  user_id      uuid not null,
  area         text not null check (area in ('recruiting','load','ready','analytics','teams')),
  status       text not null default 'requested' check (status in ('requested','open','refused','locked')),
  purpose      text not null default '' check (char_length(purpose) <= 300),
  note         text not null default '' check (char_length(note) <= 200),       -- what the Owner answered
  requested_at timestamptz,
  decided_by   uuid,
  decided_at   timestamptz,
  ask_day      date,
  ask_n        int not null default 0,
  primary key (org_id, user_id, area),
  foreign key (org_id, user_id) references public.org_members (org_id, user_id) on delete cascade
);
alter table public.setting_access enable row level security;
revoke all on public.setting_access from anon, authenticated;
grant select on public.setting_access to authenticated;              -- no direct writes: only the functions below
drop policy if exists sa_read on public.setting_access;
create policy sa_read on public.setting_access for select to authenticated
  using ((user_id = auth.uid() and org_id in (select my_orgs())) or my_role_in(org_id) = 'Owner');

-- does this role need the Owner's approval for this setting? (null / other roles: no)
-- Doctor, Nutritionist and Sport Psychologist have only their own pages in the app, so there is nothing to open for them: refused as before.
create or replace function public.sa_needs(p_role text, p_area text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p_role in ('Head Coach','Staff Manager','Coach','Sport Scientist','Trainer','Assistant','Physio')
                  and p_area in ('recruiting','load','ready','analytics','teams')
                  and not (p_area = 'teams' and p_role in ('Head Coach','Staff Manager')), false)
$$;

-- academies where the Owner opened this setting for me and my role still needs it
create or replace function public.sa_orgs(p_area text) returns setof uuid
language sql stable security definer set search_path = public as $$
  select s.org_id from setting_access s
   where s.user_id = auth.uid() and s.area = p_area and s.status = 'open'
     and s.org_id in (select my_orgs()) and sa_needs(my_role_in(s.org_id), p_area)
$$;

-- ---------------------------------------------------------------------
-- 1) Ask, take back, decide
-- ---------------------------------------------------------------------
create or replace function public.request_setting_access(p_org uuid, p_area text, p_purpose text) returns text
language plpgsql security definer set search_path = public as $$
declare r setting_access; why text := btrim(regexp_replace(coalesce(p_purpose, ''), '\s+', ' ', 'g')); d date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not sa_needs(my_role_in(p_org), p_area) then
    raise exception 'nothing to ask for: this login may not ask for this setting' using errcode = '42501';
  end if;
  if char_length(why) < 3 then raise exception 'write what you need it for' using errcode = '22023'; end if;
  if char_length(why) > 300 then raise exception 'the purpose is too long (300 letters at most)' using errcode = '22023'; end if;
  insert into setting_access (org_id, user_id, area, status) values (p_org, auth.uid(), p_area, 'locked') on conflict do nothing;
  select * into r from setting_access where org_id = p_org and user_id = auth.uid() and area = p_area for update;
  if r.status in ('open','requested') then return r.status; end if;
  if r.ask_day = d and r.ask_n >= 5 then raise exception 'too many requests today' using errcode = '22023'; end if;
  update setting_access set status = 'requested', purpose = why, note = '', requested_at = clock_timestamp(), decided_by = null, decided_at = null,
         ask_n = case when ask_day = d then ask_n + 1 else 1 end, ask_day = d
   where org_id = p_org and user_id = auth.uid() and area = p_area;
  perform bm_log(p_org, 'permission', 'setting_access', auth.uid()::text, 'asked for ' || p_area,
                 jsonb_build_object('status', r.status), jsonb_build_object('status', 'requested', 'purpose', why));
  return 'requested';
end $$;

create or replace function public.cancel_setting_request(p_org uuid, p_area text) returns text
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  update setting_access set status = 'locked', decided_by = null, decided_at = null
   where org_id = p_org and user_id = auth.uid() and area = p_area and status = 'requested' and org_id in (select my_orgs());
  if found then
    perform bm_log(p_org, 'permission', 'setting_access', auth.uid()::text, 'took back the request for ' || p_area,
                   '{"status":"requested"}', '{"status":"locked"}');
  end if;
  select status into st from setting_access where org_id = p_org and user_id = auth.uid() and area = p_area;
  return coalesce(st, 'locked');
end $$;

-- p_open true = lock off, false = lock on. p_seen: the time of the request the Owner had on the screen; if the coach asked
-- anew in the meantime (another purpose), nothing is decided and the page shows the new request first.
create or replace function public.set_setting_access(p_org uuid, p_user uuid, p_area text, p_open boolean, p_note text default '', p_seen timestamptz default null) returns text
language plpgsql security definer set search_path = public as $$
declare r setting_access; st text; ro text; nt text := left(btrim(coalesce(p_note, '')), 200);
begin
  if my_role_in(p_org) <> 'Owner' then
    raise exception 'only the academy Owner can open or lock a setting' using errcode = '42501';
  end if;
  select role into ro from org_members where org_id = p_org and user_id = p_user and status = 'Active';
  if not sa_needs(ro, p_area) and (p_open is true or not exists (select 1 from setting_access where org_id = p_org and user_id = p_user and area = p_area)) then
    raise exception 'this person is not an active coach or staff member who needs this lock' using errcode = '22023';
  end if;
  insert into setting_access (org_id, user_id, area, status) values (p_org, p_user, p_area, 'locked') on conflict do nothing;
  select * into r from setting_access where org_id = p_org and user_id = p_user and area = p_area for update;
  if p_seen is not null and (r.status <> 'requested' or r.requested_at is distinct from p_seen) then
    raise exception 'this request has changed' using errcode = '22023';
  end if;
  st := case when p_open is true then 'open' when r.status in ('requested','refused') then 'refused' else 'locked' end;
  if st = r.status and st <> 'refused' then return st; end if;
  update setting_access set status = st, note = case when st = 'open' then '' else nt end, decided_by = auth.uid(), decided_at = now()
   where org_id = p_org and user_id = p_user and area = p_area;
  perform bm_log(p_org, 'permission', 'setting_access', p_user::text, case st when 'open' then 'lock off: ' when 'refused' then 'kept locked: ' else 'lock on: ' end || p_area,
                 jsonb_build_object('status', r.status, 'purpose', r.purpose), jsonb_build_object('status', st, 'note', nt));
  return st;
end $$;

-- what the app shows. Owner: every person's locks. Staff: their own, and the teams they may fill.
create or replace function public.setting_access_state(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ro text := my_role_in(p_org);
begin
  if ro = '' then raise exception 'not a member of this academy' using errcode = '42501'; end if;
  return jsonb_build_object('role', ro,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('u', s.user_id, 'a', s.area, 's', s.status, 'p', s.purpose, 'n', s.note, 'r', s.requested_at, 'd', s.decided_at)
                                       order by s.requested_at desc nulls last, s.area)
                        from setting_access s join org_members m on m.org_id = s.org_id and m.user_id = s.user_id
                       where s.org_id = p_org and m.status = 'Active' and sa_needs(m.role, s.area) and (s.user_id = auth.uid() or ro = 'Owner')), '[]'::jsonb),
    'fill', coalesce((select jsonb_agg(coalesce(t.legacy_id, t.id::text)) from teams t where t.org_id = p_org and t.id in (select my_staff_teams())), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 2) Save one opened setting. Only its own part of the row is written, whatever the app sends.
-- ---------------------------------------------------------------------
-- a list of the recruiting board: plain values where the app shows them without a check (dates, status, ids), pictures only as pictures.
-- An entry that is already saved exactly like this (p_old) is not checked again.
create or replace function public.sa_board_ok(p_list jsonb, p_old jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(p_list) = 'array' and not exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(p_list) = 'array' then p_list else '[]'::jsonb end) x
     where not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_old) = 'array' then p_old else '[]'::jsonb end) o where o = x)
       and (jsonb_typeof(x) <> 'object'
        or exists (select 1 from jsonb_each(case when jsonb_typeof(x) = 'object' then x else '{}'::jsonb end) e
           where (e.key in ('id','athlete','ath','status','stage','tpl','fmt','date','next') and not (jsonb_typeof(e.value) = 'null' or (jsonb_typeof(e.value) in ('string','number') and e.value #>> '{}' ~ '^[A-Za-z0-9 _:./-]{0,80}$')))
              or (e.key = 'img' and not (jsonb_typeof(e.value) = 'null' or (jsonb_typeof(e.value) = 'string' and e.value #>> '{}' ~ '^(data:image/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]*)?$')))
              or (e.key = 'url' and not (jsonb_typeof(e.value) = 'null' or (jsonb_typeof(e.value) = 'string' and e.value #>> '{}' ~* '^(https?://[^[:space:]"''<>]+)?$')))
              or (e.key = 'aths' and jsonb_typeof(e.value) <> 'array')
              or (e.key = 'log' and (jsonb_typeof(e.value) <> 'array' or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(e.value) = 'array' then e.value else '[]'::jsonb end) l
                    where jsonb_typeof(l) <> 'object' or coalesce(l ->> 'date', '') !~ '^[0-9-]{0,10}$'))))))
$$;

create or replace function public.save_coach_setting(p_org uuid, p_area text, p_value jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k text; sub text; v jsonb := '{}'::jsonb; was jsonb; f text; j jsonb; n numeric; nums jsonb;
begin
  if p_area = 'teams' or not exists (select 1 from sa_orgs(p_area) o where o = p_org) then
    raise exception 'this setting is locked for you: ask the Owner' using errcode = '42501';
  end if;
  if jsonb_typeof(p_value) is distinct from 'object' then raise exception 'not a setting' using errcode = '22023'; end if;
  if octet_length(p_value::text) > 12000000 then raise exception 'too large to save' using errcode = '22023'; end if;
  k := case p_area when 'recruiting' then 'rc' when 'analytics' then 'anCfg' else 'meta' end;
  sub := case when k = 'meta' then p_area end;
  insert into org_settings (org_id, key, value, members_can_read) values (p_org, k, '{}'::jsonb, false) on conflict (org_id, key) do nothing;
  select value into was from org_settings where org_id = p_org and key = k for update;
  if jsonb_typeof(was) is distinct from 'object' then was := '{}'::jsonb; end if;

  if p_area = 'recruiting' then
    foreach f in array array['media','crm','posts'] loop
      if p_value ? f then
        if not sa_board_ok(p_value -> f, was -> f) then raise exception 'the recruiting board has a value that cannot be saved (%)', f using errcode = '22023'; end if;
        v := v || jsonb_build_object(f, p_value -> f);
      end if;
    end loop;
    if p_value ? 'on' then
      if jsonb_typeof(p_value -> 'on') <> 'boolean' then raise exception 'on must be yes or no' using errcode = '22023'; end if;
      v := v || jsonb_build_object('on', p_value -> 'on');
    end if;
  elsif p_area = 'analytics' then
    foreach f in array array['vbt','gps','fd','well','test','grow'] loop
      if p_value ? f then
        if coalesce(p_value ->> f, '') not in ('Auto','On','Off') then raise exception 'a section is Auto, On or Off' using errcode = '22023'; end if;
        v := v || jsonb_build_object(f, p_value ->> f);
      end if;
    end loop;
  else                                                                     -- numbers inside sensible limits; {} = back to the defaults
    nums := case p_area when 'load' then '{"prog":[0,20],"deloadVol":[0,200],"deloadInt":[0,60],"round":[0,50]}'::jsonb
                        else '{"minSess":[1,20],"wrWatch":[0.01,1],"wrModify":[0.01,1],"spWatch":[0.1,20],"spModify":[0.1,20],"ckWatch":[1,5]}'::jsonb end;
    for f, j in select key, value from jsonb_each(nums) loop
      if p_value ? f then
        if jsonb_typeof(p_value -> f) <> 'number' then raise exception '% must be a number', f using errcode = '22023'; end if;
        n := (p_value ->> f)::numeric;
        if n < (j ->> 0)::numeric or n > (j ->> 1)::numeric then raise exception '% must be between % and %', f, j ->> 0, j ->> 1 using errcode = '22023'; end if;
        v := v || jsonb_build_object(f, p_value -> f);
      end if;
    end loop;
    if p_area = 'ready' then
      if p_value ? 'show' then
        if jsonb_typeof(p_value -> 'show') <> 'boolean' then raise exception 'show must be yes or no' using errcode = '22023'; end if;
        v := v || jsonb_build_object('show', p_value -> 'show');
      end if;
      if (v ->> 'wrModify')::numeric <= (v ->> 'wrWatch')::numeric or (v ->> 'spModify')::numeric <= (v ->> 'spWatch')::numeric then
        raise exception 'Modify must be larger than Watch' using errcode = '22023';
      end if;
    end if;
  end if;

  if sub is not null then
    if was -> sub is not distinct from v then return jsonb_build_object('saved', false); end if;
    update org_settings set value = was || jsonb_build_object(sub, v) where org_id = p_org and key = k;
  else
    if was || v = was then return jsonb_build_object('saved', false); end if;
    update org_settings set value = was || v where org_id = p_org and key = k;
  end if;
  -- the board can hold contacts and pictures: the log gets the counts, not the content
  perform bm_log(p_org, 'permission', 'org_settings', k || coalesce('.' || sub, ''), 'saved with an open lock: ' || p_area,
    case p_area when 'recruiting' then (select jsonb_object_agg(e.key, case when jsonb_typeof(e.value) = 'array' then to_jsonb(jsonb_array_length(e.value)) else e.value end) from jsonb_each(was) e where e.key in ('on','media','crm','posts'))
                else case when sub is null then was else was -> sub end end,
    case p_area when 'recruiting' then (select jsonb_object_agg(e.key, case when jsonb_typeof(e.value) = 'array' then to_jsonb(jsonb_array_length(e.value)) else e.value end) from jsonb_each(was || v) e where e.key in ('on','media','crm','posts'))
                else v end);
  return jsonb_build_object('saved', true);
end $$;

-- ---------------------------------------------------------------------
-- 3) Teams: extra rules beside the old ones (team_write and tm_write stay as they are)
-- ---------------------------------------------------------------------
alter table public.teams add column if not exists created_by uuid;
alter table public.teams alter column created_by set default auth.uid();

create or replace function public.sa_my_teams() returns setof uuid
language sql stable security definer set search_path = public as $$
  select t.id from teams t where t.created_by = auth.uid() and t.org_id in (select sa_orgs('teams'))
$$;
drop policy if exists team_lock_ins on public.teams;
create policy team_lock_ins on public.teams for insert to authenticated
  with check (created_by = auth.uid() and org_id in (select sa_orgs('teams')));
drop policy if exists team_lock_upd on public.teams;
create policy team_lock_upd on public.teams for update to authenticated
  using (created_by = auth.uid() and org_id in (select sa_orgs('teams')))
  with check (created_by = auth.uid() and org_id in (select sa_orgs('teams')));
drop policy if exists tm_lock_ins on public.team_members;
create policy tm_lock_ins on public.team_members for insert to authenticated
  with check (athlete_id in (select editable_athletes()) and team_id in (select sa_my_teams()));
drop policy if exists tm_lock_del on public.team_members;
create policy tm_lock_del on public.team_members for delete to authenticated
  using (athlete_id in (select editable_athletes()) and team_id in (select sa_my_teams()));

-- ---------------------------------------------------------------------
-- 4) Another role, inactive or archived: open locks and waiting requests close (they stay closed when the person comes back)
-- ---------------------------------------------------------------------
create or replace function public.sa_member_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in update setting_access s set status = 'locked', note = '', decided_by = auth.uid(), decided_at = now()
            where s.org_id = new.org_id and s.user_id = new.user_id and s.status in ('open','requested') returning s.area loop
    perform bm_log(new.org_id, 'permission', 'setting_access', new.user_id::text, 'lock on, because role or status changed: ' || r.area, null, '{"status":"locked"}');
  end loop;
  return null;
end $$;
drop trigger if exists sa_member_changed on public.org_members;
create trigger sa_member_changed after update of role, status on public.org_members
  for each row when (new.role is distinct from old.role or new.status is distinct from old.status) execute function public.sa_member_changed();

revoke all on function public.sa_needs(text,text), public.sa_orgs(text), public.sa_my_teams(), public.sa_board_ok(jsonb,jsonb), public.sa_member_changed(),
  public.request_setting_access(uuid,text,text), public.cancel_setting_request(uuid,text), public.set_setting_access(uuid,uuid,text,boolean,text,timestamptz),
  public.setting_access_state(uuid), public.save_coach_setting(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.sa_orgs(text), public.sa_my_teams(),
  public.request_setting_access(uuid,text,text), public.cancel_setting_request(uuid,text), public.set_setting_access(uuid,uuid,text,boolean,text,timestamptz),
  public.setting_access_state(uuid), public.save_coach_setting(uuid,text,jsonb) to authenticated;
commit;
