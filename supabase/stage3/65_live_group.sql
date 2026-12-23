-- =====================================================================
-- 65_live_group.sql  (Dec 23, v274 – BIOMOTOR Live Session: group training on one link)
-- Run once in the SQL Editor after 63_live_training.sql. Safe to run twice. Changes no existing data
-- (every existing session simply becomes a session with one athlete).
--
-- What this file adds: several athletes in one live session (one join link for the whole group).
--   - live_session_athletes: the athletes of each session (1 to 12).
--   - Who may join (same rules as 63, now for every athlete of the session):
--       coach  = staff who may change the records of at least one athlete of the session (editable_athletes())
--       client = the login of an athlete of the session (athlete_links 'self')
--       parent = a parent / guardian login of an UNDER-18 athlete of the session (watches)
--   - Under 18: a group can be created only when EVERY under-18 athlete in it has an Active parent login, and an
--     under-18 athlete can join only while a parent login is linked (as in 63). Their parent can watch the group.
--   - Athletes and parents see the session title and the group size, never the other athletes' names in the list.
--     (In the room they see the people who joined, as in any group class.)
--   - Every create / add / join / leave / end is written to live_session_log (as in 63).
-- =====================================================================
do $$ begin
  if to_regprocedure('public.live_role(uuid)') is null or to_regclass('public.live_sessions') is null then
    raise exception 'Run 63_live_training.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) The athletes of each session
-- ---------------------------------------------------------------------
create table if not exists public.live_session_athletes (
  session_id  uuid not null references public.live_sessions (id) on delete cascade,
  org_id      uuid not null,
  athlete_id  uuid not null,
  added_at    timestamptz not null default now(),
  primary key (session_id, athlete_id),
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create index if not exists live_sa_athlete on public.live_session_athletes (athlete_id);
alter table public.live_session_athletes enable row level security;
revoke all on public.live_session_athletes from public, anon, authenticated;

-- every existing (one-athlete) session gets its row
insert into public.live_session_athletes (session_id, org_id, athlete_id)
select id, org_id, athlete_id from public.live_sessions
on conflict do nothing;

-- the log learns one more action: 'add' (a coach added athletes to a session)
alter table public.live_session_log drop constraint if exists live_session_log_action_check;
alter table public.live_session_log add constraint live_session_log_action_check check (action in ('create','add','join','leave','end','cancel'));

-- ---------------------------------------------------------------------
-- 2) Who am I in this session? 'coach', 'client', 'parent' or ''   (replaces the one-athlete version)
-- ---------------------------------------------------------------------
create or replace function public.live_athletes(p_session uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select sa.athlete_id from live_session_athletes sa join athletes a on a.id = sa.athlete_id and a.deleted_at is null
   where sa.session_id = p_session
  union
  select s.athlete_id from live_sessions s join athletes a on a.id = s.athlete_id and a.deleted_at is null
   where s.id = p_session
$$;

create or replace function public.live_role(p_session uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_org uuid; a uuid;
begin
  if auth.uid() is null then return ''; end if;
  select org_id into v_org from live_sessions where id = p_session;
  if not found then return ''; end if;
  if exists (select 1 from live_athletes(p_session) x where x in (select editable_athletes())) then return 'coach'; end if;
  for a in select x from live_athletes(p_session) x where x in (select self_athletes()) loop
    -- an under-18 athlete joins only while a parent can see the session
    if athlete_is_adult(a) or live_has_guardian(v_org, a) then return 'client'; end if;
  end loop;
  if exists (select 1 from live_athletes(p_session) x
              where not athlete_is_adult(x) and live_guardian_ok(v_org, x, auth.uid())) then return 'parent'; end if;
  return '';
end $$;

-- ---------------------------------------------------------------------
-- 3) What the app calls
-- ---------------------------------------------------------------------
-- a coach creates a session for one or more athletes (1 to 12)
create or replace function public.live_create_group(p_org uuid, p_athletes uuid[], p_title text, p_starts_at timestamptz default now())
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_list uuid[]; a uuid; v_minor boolean := false; bad text;
begin
  select array_agg(distinct x) into v_list from unnest(coalesce(p_athletes, '{}')) x;
  if v_list is null or array_length(v_list, 1) is null then raise exception 'choose at least one athlete' using errcode = '22023'; end if;
  if array_length(v_list, 1) > 12 then raise exception 'a live session can have 12 athletes at most' using errcode = '22023'; end if;
  foreach a in array v_list loop
    if not exists (select 1 from athletes x where x.id = a and x.org_id = p_org and x.deleted_at is null) or a not in (select editable_athletes()) then
      raise exception 'only a coach or staff member of these athletes'' academy can start a live session for them' using errcode = '42501';
    end if;
    if not athlete_is_adult(a) then
      v_minor := true;
      if not live_has_guardian(p_org, a) then
        select name into bad from athletes where id = a;
        raise exception '% is under 18 (or has no date of birth) and has no parent linked: link a parent first, so the parent can see the live session', coalesce(bad, 'An athlete') using errcode = '22023';
      end if;
    end if;
  end loop;
  if (select count(*) from live_sessions where org_id = p_org and status in ('open','live')) >= 100 then
    raise exception 'too many open live sessions: end some first' using errcode = '22023';
  end if;
  if p_starts_at is null or p_starts_at < now() - interval '1 hour' or p_starts_at > now() + interval '120 days' then
    raise exception 'choose a start time between now and 120 days ahead' using errcode = '22023';
  end if;
  insert into live_sessions (org_id, athlete_id, title, starts_at, minor, created_by)
  values (p_org, v_list[1], coalesce(nullif(left(btrim(coalesce(p_title, '')), 120), ''), 'Live training'), p_starts_at, v_minor, auth.uid())
  returning id into v_id;
  insert into live_session_athletes (session_id, org_id, athlete_id) select v_id, p_org, x from unnest(v_list) x;
  insert into live_session_log (session_id, org_id, user_id, role, action) values (v_id, p_org, auth.uid(), 'coach', 'create');
  return v_id;
end $$;

-- a coach adds athletes to an open session (same checks)
create or replace function public.live_add_athletes(p_session uuid, p_athletes uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare s record; a uuid; n integer := 0; bad text;
begin
  if live_role(p_session) <> 'coach' then raise exception 'only a coach of this session can add athletes' using errcode = '42501'; end if;
  select * into s from live_sessions where id = p_session;
  if s.status not in ('open','live') then raise exception 'this live session has ended' using errcode = '22023'; end if;
  foreach a in array coalesce(p_athletes, '{}') loop
    if exists (select 1 from live_athletes(p_session) x where x = a) then continue; end if;
    if not exists (select 1 from athletes x where x.id = a and x.org_id = s.org_id and x.deleted_at is null) or a not in (select editable_athletes()) then
      raise exception 'you can add only athletes whose records you may change' using errcode = '42501';
    end if;
    if not athlete_is_adult(a) and not live_has_guardian(s.org_id, a) then
      select name into bad from athletes where id = a;
      raise exception '% is under 18 (or has no date of birth) and has no parent linked: link a parent first', coalesce(bad, 'An athlete') using errcode = '22023';
    end if;
    if (select count(*) from live_athletes(p_session)) >= 12 then raise exception 'a live session can have 12 athletes at most' using errcode = '22023'; end if;
    insert into live_session_athletes (session_id, org_id, athlete_id) values (p_session, s.org_id, a) on conflict do nothing;
    if not athlete_is_adult(a) then update live_sessions set minor = true where id = p_session; end if;
    n := n + 1;
  end loop;
  if n > 0 then insert into live_session_log (session_id, org_id, user_id, role, action) values (p_session, s.org_id, auth.uid(), 'coach', 'add'); end if;
  return n;
end $$;

-- the list: coaches see the athletes' names; athletes and parents see the title and the group size only
drop function if exists public.live_list(uuid);
create function public.live_list(p_org uuid)
returns table (id uuid, athlete_id uuid, athlete_name text, title text, starts_at timestamptz, status text, minor boolean,
               created_by_name text, started_at timestamptz, ended_at timestamptz, my_role text, joinable boolean,
               group_size integer, athlete_ids uuid[])
language sql stable security definer set search_path = public as $$
  select s.id, case when r.role = 'coach' then s.athlete_id end,
         case when r.role = 'coach' then (select string_agg(a.name, ', ' order by a.name) from athletes a where a.id in (select live_athletes(s.id)))
              when g.n > 1 then 'Group session (' || g.n || ' athletes)'
              else (select a.name from athletes a where a.id in (select live_athletes(s.id)) and (a.id in (select self_athletes()) or a.id in (select linked_athletes())) limit 1) end,
         s.title, s.starts_at,
         case when s.status in ('open','live') and coalesce(s.started_at, s.starts_at) < now() - interval '8 hours' then 'ended' else s.status end,
         s.minor,
         coalesce((select nullif(btrim(m.display_name), '') from org_members m where m.org_id = s.org_id and m.user_id = s.created_by limit 1), 'Coach'),
         s.started_at, s.ended_at, r.role, live_topic_ok('live:' || s.id::text),
         g.n, case when r.role = 'coach' then (select array_agg(x) from live_athletes(s.id) x) end
    from live_sessions s
    cross join lateral (select live_role(s.id) as role) r
    cross join lateral (select count(*)::integer as n from live_athletes(s.id)) g
   where s.org_id = p_org and p_org in (select my_orgs()) and r.role <> ''
     and (s.status in ('open','live') or s.starts_at > now() - interval '60 days')
   order by (s.status in ('open','live')) desc, s.starts_at desc
   limit 120
$$;

-- joining: also tells the app whether this is a group and, for an athlete, their own name
create or replace function public.live_join(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r text := live_role(p_session); s record; v_n integer;
begin
  if r = '' then raise exception 'you cannot join this live session' using errcode = '42501'; end if;
  if not live_topic_ok('live:' || p_session::text) then raise exception 'this live session has ended or is not open yet' using errcode = '22023'; end if;
  select * into s from live_sessions where id = p_session;
  select count(*) into v_n from live_athletes(p_session);
  if r = 'coach' and s.status = 'open' then
    update live_sessions set status = 'live', started_at = now() where id = p_session;
  end if;
  if not exists (select 1 from live_session_log where session_id = p_session and user_id = auth.uid() and action = 'join' and at > now() - interval '1 minute') then
    insert into live_session_log (session_id, org_id, user_id, role, action) values (p_session, s.org_id, auth.uid(), r, 'join');
  end if;
  return jsonb_build_object('role', r, 'title', s.title, 'size', v_n,
    'minor', exists (select 1 from live_athletes(p_session) x where not athlete_is_adult(x)),
    'athlete', case when r = 'coach' then case when v_n > 1 then 'Group · ' || v_n || ' athletes' else (select name from athletes where id = s.athlete_id) end
                    else coalesce((select a.name from athletes a where a.id in (select live_athletes(p_session)) and (a.id in (select self_athletes()) or a.id in (select linked_athletes())) limit 1), '') end,
    'name', coalesce((select nullif(btrim(m.display_name), '') from org_members m where m.org_id = s.org_id and m.user_id = auth.uid() limit 1), ''));
end $$;

revoke all on function public.live_athletes(uuid), public.live_create_group(uuid,uuid[],text,timestamptz),
  public.live_add_athletes(uuid,uuid[]), public.live_list(uuid) from public, anon;
grant execute on function public.live_create_group(uuid,uuid[],text,timestamptz), public.live_add_athletes(uuid,uuid[]),
  public.live_list(uuid) to authenticated;

-- quick check:  select count(*) from live_session_athletes;   (one row per athlete of every session)
