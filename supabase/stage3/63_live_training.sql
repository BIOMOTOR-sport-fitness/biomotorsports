-- =====================================================================
-- 63_live_training.sql  (Dec 23, v271 – BIOMOTOR Live Session, step 1)
-- Run once in the SQL Editor of the TEST project first (biomotor-test), after 2_rules.sql.
-- Run it on the PRODUCTION project (biomotor-production) only after the test passes and Shubham says yes.
-- Safe to run twice. Changes no existing data. Adds 2 tables, 7 functions and 2 Realtime rules.
--
-- What this file adds: live video sessions between a coach (for example in Mumbai) and an athlete who
-- trains at home in another city, both on their own phone, inside the BIOMOTOR platform.
--   - The video goes straight between the phones (WebRTC). It is never stored, and it never passes
--     through Supabase. Supabase only carries the short "connect" messages, on a PRIVATE channel
--     named live:<session id>.
--   - The server decides who may open that channel (the Realtime rules at the end of this file):
--       coach  = a staff member who may change this athlete's records (editable_athletes())
--       client = the athlete's own login (athlete_links relation 'self')
--       parent = a parent / guardian login of the athlete, ONLY while the athlete is under 18
--     Nobody else can join, connect or listen, even with the session id.
--   - Under 18 (no date of birth = treated as under 18, same as messages): a session can be created only when
--     the athlete has an Active parent / guardian login. The parent sees every session of their child, can
--     join the live room to watch, and sees who joined and left (live_log). No private 1-to-1 video
--     between an adult and a minor.
--   - Every create / join / leave / end is written to live_session_log.
-- Not in this file (later steps): tap-to-track VBT and body markers send their numbers over the video
-- connection itself (WebRTC data channel), so they need no new tables.
--
-- AFTER RUNNING: do NOT switch off "Allow public access" in Realtime Settings. TV cast and table sync use
-- public channels. The private live:<id> channels are checked by the rules below either way.
-- =====================================================================
do $$ begin
  if to_regprocedure('public.editable_athletes()') is null or to_regprocedure('public.self_athletes()') is null
     or to_regprocedure('public.athlete_is_adult(uuid)') is null or to_regclass('public.athlete_links') is null then
    raise exception 'Run 1_tables.sql and 2_rules.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Tables
-- ---------------------------------------------------------------------
create table if not exists public.live_sessions (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  athlete_id  uuid not null,
  title       text not null default 'Live training' check (length(btrim(title)) between 1 and 120),
  starts_at   timestamptz not null default now(),
  status      text not null default 'open' check (status in ('open','live','ended','cancelled')),
  minor       boolean not null default true,              -- under 18 when created (shown in the list)
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  ended_at    timestamptz,
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create index if not exists live_sessions_org on public.live_sessions (org_id, starts_at desc);
create index if not exists live_sessions_ath on public.live_sessions (athlete_id);

create table if not exists public.live_session_log (
  id          bigint generated always as identity primary key,
  session_id  uuid not null references public.live_sessions (id) on delete cascade,
  org_id      uuid not null,
  user_id     uuid,
  role        text not null default '' check (role in ('','coach','client','parent')),
  action      text not null check (action in ('create','join','leave','end','cancel')),
  at          timestamptz not null default now()
);
create index if not exists live_log_session on public.live_session_log (session_id, at);

alter table public.live_sessions    enable row level security;
alter table public.live_session_log enable row level security;
revoke all on public.live_sessions, public.live_session_log from public, anon, authenticated;
-- no direct reads or writes: the app uses only the functions below, which check the rules

-- ---------------------------------------------------------------------
-- 2) Who am I in this session? 'coach', 'client', 'parent' or ''
-- ---------------------------------------------------------------------
create or replace function public.live_guardian_ok(p_org uuid, p_athlete uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from athlete_links l
                   join org_members m on m.org_id = l.org_id and m.user_id = l.user_id and m.status = 'Active'
                  where l.org_id = p_org and l.athlete_id = p_athlete and l.user_id = p_user
                    and l.relation in ('parent','guardian') and l.status = 'Active')
$$;

create or replace function public.live_has_guardian(p_org uuid, p_athlete uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from athlete_links l
                   join org_members m on m.org_id = l.org_id and m.user_id = l.user_id and m.status = 'Active'
                  where l.org_id = p_org and l.athlete_id = p_athlete
                    and l.relation in ('parent','guardian') and l.status = 'Active')
$$;

create or replace function public.live_role(p_session uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare s record;
begin
  if auth.uid() is null then return ''; end if;
  select ls.org_id, ls.athlete_id into s from live_sessions ls
    join athletes a on a.id = ls.athlete_id and a.deleted_at is null
   where ls.id = p_session;
  if not found then return ''; end if;
  if s.athlete_id in (select editable_athletes()) then return 'coach'; end if;
  if s.athlete_id in (select self_athletes()) then
    -- an under-18 athlete joins only while a parent can see the session
    if not athlete_is_adult(s.athlete_id) and not live_has_guardian(s.org_id, s.athlete_id) then return ''; end if;
    return 'client';
  end if;
  if not athlete_is_adult(s.athlete_id) and live_guardian_ok(s.org_id, s.athlete_id, auth.uid()) then return 'parent'; end if;
  return '';
end $$;

-- may I open the Realtime channel live:<id>? Only while the session is open / live and not stale.
create or replace function public.live_topic_ok(p_topic text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; s record;
begin
  if p_topic is null or p_topic !~ '^live:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  v_id := substr(p_topic, 6)::uuid;
  select status, starts_at, started_at into s from live_sessions where id = v_id;
  if not found or s.status not in ('open','live') then return false; end if;
  if coalesce(s.started_at, s.starts_at) < now() - interval '8 hours' then return false; end if;   -- forgotten session
  if s.starts_at > now() + interval '1 day' and s.started_at is null then return false; end if;      -- not today yet
  return live_role(v_id) <> '';
end $$;

-- ---------------------------------------------------------------------
-- 3) What the app calls
-- ---------------------------------------------------------------------
-- a coach creates a session for one athlete
create or replace function public.live_create(p_org uuid, p_athlete uuid, p_title text, p_starts_at timestamptz default now())
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_minor boolean;
begin
  if not exists (select 1 from athletes a where a.id = p_athlete and a.org_id = p_org and a.deleted_at is null)
     or p_athlete not in (select editable_athletes()) then
    raise exception 'only a coach or staff member of this athlete''s academy can start a live session for them' using errcode = '42501';
  end if;
  v_minor := not athlete_is_adult(p_athlete);
  if v_minor and not live_has_guardian(p_org, p_athlete) then
    raise exception 'this athlete is under 18 (or has no date of birth) and has no parent linked: link a parent first, so the parent can see the live session' using errcode = '22023';
  end if;
  if (select count(*) from live_sessions where org_id = p_org and status in ('open','live')) >= 100 then
    raise exception 'too many open live sessions: end some first' using errcode = '22023';
  end if;
  if p_starts_at is null or p_starts_at < now() - interval '1 hour' or p_starts_at > now() + interval '60 days' then
    raise exception 'choose a start time between now and 60 days ahead' using errcode = '22023';
  end if;
  insert into live_sessions (org_id, athlete_id, title, starts_at, minor, created_by)
  values (p_org, p_athlete, coalesce(nullif(left(btrim(coalesce(p_title, '')), 120), ''), 'Live training'), p_starts_at, v_minor, auth.uid())
  returning id into v_id;
  insert into live_session_log (session_id, org_id, user_id, role, action) values (v_id, p_org, auth.uid(), 'coach', 'create');
  return v_id;
end $$;

-- the sessions I may see in one academy (coach: athletes I can change; athlete: my own; parent: my under-18 child's)
create or replace function public.live_list(p_org uuid)
returns table (id uuid, athlete_id uuid, athlete_name text, title text, starts_at timestamptz, status text, minor boolean,
               created_by_name text, started_at timestamptz, ended_at timestamptz, my_role text, joinable boolean)
language sql stable security definer set search_path = public as $$
  select s.id, s.athlete_id, a.name, s.title, s.starts_at,
         case when s.status in ('open','live') and coalesce(s.started_at, s.starts_at) < now() - interval '8 hours' then 'ended' else s.status end,
         s.minor,
         coalesce((select nullif(btrim(m.display_name), '') from org_members m where m.org_id = s.org_id and m.user_id = s.created_by limit 1), 'Coach'),
         s.started_at, s.ended_at, r.role, live_topic_ok('live:' || s.id::text)
    from live_sessions s
    join athletes a on a.id = s.athlete_id and a.deleted_at is null
    cross join lateral (select live_role(s.id) as role) r
   where s.org_id = p_org and p_org in (select my_orgs()) and r.role <> ''
     and (s.status in ('open','live') or s.starts_at > now() - interval '60 days')
   order by (s.status in ('open','live')) desc, s.starts_at desc
   limit 80
$$;

-- I open the live room: returns my role; the first coach to join makes the session "live"
create or replace function public.live_join(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r text := live_role(p_session); s record;
begin
  if r = '' then raise exception 'you cannot join this live session' using errcode = '42501'; end if;
  if not live_topic_ok('live:' || p_session::text) then raise exception 'this live session has ended or is not open yet' using errcode = '22023'; end if;
  select * into s from live_sessions where id = p_session;
  if r = 'coach' and s.status = 'open' then
    update live_sessions set status = 'live', started_at = now() where id = p_session;
  end if;
  -- one "join" line per person per minute is enough (a weak network may reconnect often)
  if not exists (select 1 from live_session_log where session_id = p_session and user_id = auth.uid() and action = 'join' and at > now() - interval '1 minute') then
    insert into live_session_log (session_id, org_id, user_id, role, action) values (p_session, s.org_id, auth.uid(), r, 'join');
  end if;
  return jsonb_build_object('role', r, 'title', s.title, 'minor', not athlete_is_adult(s.athlete_id),
    'athlete', (select name from athletes where id = s.athlete_id),
    'name', coalesce((select nullif(btrim(m.display_name), '') from org_members m where m.org_id = s.org_id and m.user_id = auth.uid() limit 1), ''));
end $$;

create or replace function public.live_leave(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r text := live_role(p_session); v_org uuid;
begin
  if r = '' then return; end if;
  select org_id into v_org from live_sessions where id = p_session;
  insert into live_session_log (session_id, org_id, user_id, role, action) values (p_session, v_org, auth.uid(), r, 'leave');
end $$;

-- a coach ends (or cancels, if it never started) a session; the room closes for everyone
create or replace function public.live_end(p_session uuid) returns text
language plpgsql security definer set search_path = public as $$
declare s record; st text;
begin
  if live_role(p_session) <> 'coach' then raise exception 'only a coach of this athlete can end the session' using errcode = '42501'; end if;
  select * into s from live_sessions where id = p_session;
  if s.status in ('ended','cancelled') then return s.status; end if;
  st := case when s.status = 'live' then 'ended' else 'cancelled' end;
  update live_sessions set status = st, ended_at = now() where id = p_session;
  insert into live_session_log (session_id, org_id, user_id, role, action)
  values (p_session, s.org_id, auth.uid(), 'coach', case when st = 'ended' then 'end' else 'cancel' end);
  return st;
end $$;

-- who joined and left (for the coach and for the parent of an under-18 athlete)
create or replace function public.live_log(p_session uuid)
returns table (at timestamptz, action text, role text, who text)
language plpgsql stable security definer set search_path = public as $$
declare r text := live_role(p_session);
begin
  if r not in ('coach','parent') then raise exception 'only a coach or a parent can see this list' using errcode = '42501'; end if;
  return query
    select l.at, l.action, l.role,
           coalesce((select nullif(btrim(m.display_name), '') from org_members m where m.org_id = l.org_id and m.user_id = l.user_id limit 1), l.role)
      from live_session_log l where l.session_id = p_session order by l.at limit 200;
end $$;

revoke all on function public.live_guardian_ok(uuid,uuid,uuid), public.live_has_guardian(uuid,uuid), public.live_role(uuid),
  public.live_topic_ok(text), public.live_create(uuid,uuid,text,timestamptz), public.live_list(uuid), public.live_join(uuid),
  public.live_leave(uuid), public.live_end(uuid), public.live_log(uuid) from public, anon;
grant execute on function public.live_role(uuid), public.live_topic_ok(text), public.live_create(uuid,uuid,text,timestamptz),
  public.live_list(uuid), public.live_join(uuid), public.live_leave(uuid), public.live_end(uuid), public.live_log(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4) Realtime rules: only the people of a session can use its private channel live:<id>
--    (applies only to channels opened with { private: true }; public channels are not affected)
-- ---------------------------------------------------------------------
do $$ begin
  if to_regclass('realtime.messages') is null then
    raise notice 'realtime.messages not found: Realtime Authorization is not available on this project, the live room will not connect.';
    return;
  end if;
  execute 'drop policy if exists bm_live_room_read on realtime.messages';
  execute 'drop policy if exists bm_live_room_send on realtime.messages';
  execute $p$create policy bm_live_room_read on realtime.messages for select to authenticated
           using (realtime.messages.extension in ('broadcast') and (select public.live_topic_ok(realtime.topic())))$p$;
  execute $p$create policy bm_live_room_send on realtime.messages for insert to authenticated
           with check (realtime.messages.extension in ('broadcast') and (select public.live_topic_ok(realtime.topic())))$p$;
end $$;

-- quick check (should list 2 rules):
-- select policyname from pg_policies where schemaname = 'realtime' and policyname like 'bm_live_room_%';
