-- =====================================================================
-- 73_attendance.sql  (Dec 25 – attendance for athletes and coaches)
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 71_live_history_delete.sql.
-- Safe to run twice. Deletes nothing. Adds 6 tables and their functions, and COPIES the attendance that is already
-- saved in the calendar and in Sport Coaching sessions into the new table (the old marks also stay where they are).
--
-- One record per person, day and session: attendance.
--   who     : an athlete, or a coach / staff member
--   session : '' = the whole day, 'cal:<id>' = a calendar item, 'co:<id>' = a Sport Coaching session
--   status  : present / late / absent / excused ('none' = the mark was taken back; the line and its history stay)
--
-- WHO MAY DO WHAT (checked here on the server, not only on the screen)
--   mark athletes  : staff who may change that athlete (editable_athletes()); not Viewer, athlete or parent
--   mark coaches   : Owner, Organization Admin, Head Coach, Staff Manager. Every coach can check in themselves, for today
--                    (yesterday only so that a phone without internet can still send it; it is then shown as sent late).
--   how far back   : 7 days for coaches; Owner / Organization Admin any day. Never a day in the future.
--   see            : athletes you may see; the coaches' list for the four roles above; a coach sees their own line.
--                    An athlete or parent sees their own attendance only.
--   delete history : Owner / Organization Admin only, one audit line per delete (the audit log cannot be changed or deleted)
--
-- REAL OR FAKE: every entry gets a level from what the server knows
--   ok    : a second person or phone agrees (the coach's changing code entered on the athlete's or parent's own login,
--           the athlete's / parent's "I was there", joined that day's live session, or the Owner checked it)
--   one   : only one person's word (normal, not suspicious, but nobody else backs it)
--   wait  : a coach checked in themselves and nobody has confirmed it yet
--   check : something does not fit (see the reasons in att_eval)
--   fake  : the Owner / Organization Admin decided it is not real; it is then not counted as present
--   Nobody can confirm an entry they made themselves. Times are the server's, not the phone's.
--
-- Days are Indian days. "On time" = marked before 6 AM of the next day.
-- Rollback: see the last lines of this file.
-- =====================================================================
do $$ begin
  if to_regprocedure('public.editable_athletes()') is null or to_regprocedure('public.wide_orgs()') is null
     or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null or to_regclass('public.live_session_athletes') is null then
    raise exception 'Run 2_rules.sql, 63_live_training.sql and 65_live_group.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Tables. No direct reads or writes: the app uses only the functions below.
-- ---------------------------------------------------------------------
create table if not exists public.attendance (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  athlete_id  uuid,
  staff_id    uuid references auth.users (id) on delete cascade,
  day         date not null,
  slot        text not null default '' check (slot ~ '^$|^(cal|co):[A-Za-z0-9_.-]{1,80}$'),
  title       text not null default '',
  starts_at   timestamptz,                                   -- start of the calendar item (from the server's copy)
  status      text not null check (status in ('present','late','absent','excused','none')),
  source      text not null default 'mark' check (source in ('mark','self','old')),   -- marked by staff / checked in themselves / copied from before
  marked_by   uuid,
  marked_at   timestamptz not null default now(),            -- server time
  device_at   timestamptz,                                   -- the phone's clock, only when it was marked without internet
  phone       text not null default '',                      -- random app id of the phone that marked it (no hardware id)
  bulk        boolean not null default false,                -- "everyone else present" in one press
  changes     integer not null default 0,
  changed_by  uuid,
  changed_at  timestamptz,
  check_at    timestamptz,                                   -- own check-in: the athlete with the coach's code, or the coach themselves
  check_by    uuid,
  check_phone text not null default '',
  check_coach uuid,                                          -- whose code it was
  check_same  boolean not null default false,                -- the check-in came from the coach's own phone
  live_at     timestamptz,                                   -- joined a BIOMOTOR Live Session that day
  answer      text check (answer in ('there','not')),        -- the athlete / parent (or the coach about their own line)
  answer_by   uuid,
  answer_at   timestamptz,
  verdict     text check (verdict in ('real','fake')),
  verdict_by  uuid,
  verdict_at  timestamptz,
  verdict_note text not null default '',
  check ((athlete_id is null) <> (staff_id is null)),
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create unique index if not exists attendance_one_ath   on public.attendance (org_id, day, slot, athlete_id) where athlete_id is not null;
create unique index if not exists attendance_one_staff on public.attendance (org_id, day, slot, staff_id)   where staff_id is not null;
create index if not exists attendance_ath on public.attendance (athlete_id, day);

-- every later change of an entry (the first mark is on the entry itself)
create table if not exists public.attendance_log (
  id        bigint generated always as identity primary key,
  entry_id  uuid not null references public.attendance (id) on delete cascade,
  org_id    uuid not null,
  at        timestamptz not null default now(),
  by_user   uuid,
  action    text not null check (action in ('change','checkin','answer','verdict')),
  was       text not null default '',
  now_is    text not null default '',
  note      text not null default ''
);
create index if not exists attendance_log_entry on public.attendance_log (entry_id, id);

-- the coach's live check-in code (4 digits, new every minute, open for 15 minutes)
create table if not exists public.attendance_rounds (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations (id) on delete cascade,
  day        date not null,
  slot       text not null default '',
  title      text not null default '',
  starts_at  timestamptz,
  secret     text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  phone      text not null default '',
  opened_by  uuid not null,
  opened_at  timestamptz not null default now(),
  closes_at  timestamptz not null default now() + interval '15 minutes'
);
create index if not exists attendance_rounds_org on public.attendance_rounds (org_id, closes_at);
-- wrong codes (at most 8 in 10 minutes for one login)
create table if not exists public.attendance_tries (user_id uuid not null, at timestamptz not null default now());
create index if not exists attendance_tries_user on public.attendance_tries (user_id, at);

-- after a clean-up: small monthly totals (one line per person and month), and which months were cleaned
create table if not exists public.attendance_months (
  org_id     uuid not null references public.organizations (id) on delete cascade,
  month      date not null,
  athlete_id uuid,
  staff_id   uuid references auth.users (id) on delete cascade,
  present    integer not null default 0,
  late       integer not null default 0,
  absent     integer not null default 0,
  excused    integer not null default 0,
  ok         integer not null default 0,
  to_check   integer not null default 0,
  fake       integer not null default 0,
  check ((athlete_id is null) <> (staff_id is null)),
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create unique index if not exists attendance_months_ath   on public.attendance_months (org_id, month, athlete_id) where athlete_id is not null;
create unique index if not exists attendance_months_staff on public.attendance_months (org_id, month, staff_id)   where staff_id is not null;
create table if not exists public.attendance_cleared (
  org_id     uuid not null references public.organizations (id) on delete cascade,
  month      date not null,
  cleared_at timestamptz not null default now(),
  cleared_by uuid,
  entries    integer not null default 0,
  totals     boolean not null default false,
  primary key (org_id, month)
);

do $$
declare t text;
begin
  foreach t in array array['attendance','attendance_log','attendance_rounds','attendance_tries','attendance_months','attendance_cleared'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
  -- the BIOMOTOR Owner's changes in another academy are written to the audit log, like in every other table
  drop trigger if exists bm_audit on public.attendance;
  create trigger bm_audit after insert or update or delete on public.attendance for each row execute function public.bm_audit();
end $$;

-- ---------------------------------------------------------------------
-- 2) Small helpers
-- ---------------------------------------------------------------------
create or replace function public.att_today() returns date language sql stable as
$$ select (now() at time zone 'Asia/Kolkata')::date $$;
create or replace function public.att_cutoff(p_day date) returns timestamptz language sql stable as
$$ select ((p_day + 1)::timestamp + interval '6 hours') at time zone 'Asia/Kolkata' $$;
create or replace function public.att_date(p text) returns date language plpgsql stable as
$$ begin return case when p ~ '^\d{4}-\d{2}-\d{2}$' then p::date end; exception when others then return null; end $$;
create or replace function public.att_name(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(btrim(display_name), '') from org_members where org_id = p_org and user_id = p_user limit 1), '')
$$;
-- is this athlete one of this coach's? (same scope as editable_athletes(), for another login than the caller's)
create or replace function public.att_coach_has(p_org uuid, p_user uuid, p_athlete uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_members m where m.org_id = p_org and m.user_id = p_user and m.status = 'Active'
                   and m.role in ('Owner','Organization Admin','Head Coach','Staff Manager'))
      or exists (select 1 from team_members tm join team_staff ts on ts.team_id = tm.team_id and ts.user_id = p_user where tm.athlete_id = p_athlete and ts.org_id = p_org)
      or exists (select 1 from coach_assignments ca where ca.org_id = p_org and ca.coach_id = p_user and ca.athlete_id = p_athlete and ca.status = 'Active')
$$;
-- title and start of a session, from the server's own copy (never from the phone)
create or replace function public.att_slot(p_org uuid, p_slot text, p_day date, out title text, out starts_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare d jsonb; hhmm text;
begin
  if p_slot like 'cal:%' then
    select r.data into d from org_records r where r.org_id = p_org and r.kind = 'schedule' and r.deleted_at is null
      and (r.legacy_id = substr(p_slot, 5) or r.id::text = substr(p_slot, 5)) limit 1;
    title := d->>'title'; hhmm := substr(d->>'start', 12, 5);
    if hhmm ~ '^[0-2]\d:[0-5]\d$' and hhmm < '24' and coalesce(d->>'allDay', '') <> 'true' then starts_at := (p_day::text || ' ' || hhmm)::timestamp at time zone 'Asia/Kolkata'; end if;
  elsif p_slot like 'co:%' then
    select x into d from org_settings s, jsonb_array_elements(case when jsonb_typeof(s.value->'sessions') = 'array' then s.value->'sessions' else '[]' end) x
      where s.org_id = p_org and s.key = 'coach' and x->>'id' = substr(p_slot, 4) limit 1;
    title := d->>'title';
  end if;
  title := left(coalesce(title, ''), 120);
end $$;
-- the 4-digit code of a round for one minute
create or replace function public.att_code(p_secret text, p_minute bigint) returns text language sql immutable as
$$ select lpad(((('x' || substr(md5(p_secret || ':' || p_minute::text), 1, 8))::bit(32)::bigint) % 10000)::text, 4, '0') $$;

-- ---------------------------------------------------------------------
-- 3) Real or fake: the level and the reasons of every entry in a range (internal)
--    ev = what backs the entry, hard / soft = what does not fit, nt = only worth knowing
--    p_admin: an athlete's "I was not there" is told to Owner / Organization Admin only, never to the coach
-- ---------------------------------------------------------------------
create or replace function public.att_eval(p_org uuid, p_from date, p_to date, p_admin boolean)
returns table (id uuid, lv text, ev text[], fl text[], nt text[])
language sql stable security definer set search_path = public as $$
  with e as (
    select a.*, a.status in ('present','late') as pres, att_cutoff(a.day) as cut
      from attendance a where a.org_id = p_org and a.day between p_from and p_to and a.status <> 'none'
  ), ph as (            -- one phone, several logins, on the same day
    select day, check_phone from e where athlete_id is not null and check_phone <> '' group by 1, 2 having count(distinct check_by) > 1
  ), off as (           -- coaches marked absent / excused for the whole day
    select distinct day, staff_id from e where staff_id is not null and slot = '' and status in ('absent','excused')
  ), backed as (        -- coaches whose code was entered on an athlete's or parent's own phone that day
    select distinct day, check_coach from e where athlete_id is not null and check_coach is not null and not check_same and check_by <> check_coach
  ), f as (
    select e.id, e.verdict, e.staff_id, e.marked_by, e.source,
      array_remove(array[
        case when e.athlete_id is not null and e.pres and e.check_at is not null and not e.check_same and ph.day is null then 'code' end,
        case when e.staff_id is not null and e.pres and e.check_at is not null and e.marked_by is distinct from e.staff_id then 'own' end,
        case when e.staff_id is not null and e.pres and backed.day is not null then 'athletes' end,
        case when (e.answer = 'there' and e.pres) or (e.answer = 'not' and not e.pres) then 'said' end,
        case when e.pres and e.live_at is not null then 'live' end], null) as ev,
      array_remove(array[
        case when p_admin and ((e.answer = 'not' and e.pres) or (e.answer = 'there' and not e.pres)) then 'said_no' end,
        case when not e.pres and e.check_at is not null then 'came' end,
        case when not e.pres and e.live_at is not null then 'joined' end,
        case when e.pres and e.check_same then 'coach_phone' end,
        case when e.pres and ph.day is not null then 'same_phone' end], null) as hard,
      array_remove(array[
        case when e.pres and e.source <> 'old' and e.marked_at > e.cut then case when e.device_at <= e.cut then 'late_sent' else 'late' end end,
        case when e.changed_at > e.cut then 'changed_late' end,
        case when e.source = 'mark' and e.pres and e.starts_at is not null and e.marked_at < e.starts_at - interval '60 minutes' then 'early' end,
        case when e.athlete_id is not null and e.pres and off.day is not null then 'marker_off' end], null) as soft,
      array_remove(array[
        case when e.source = 'old' then 'old' end,
        case when e.bulk then 'bulk' end,
        case when e.device_at is not null and e.source <> 'old' then 'offline' end,
        case when e.changes > 0 then 'changed' end], null) as nt
    from e
    left join ph on ph.day = e.day and ph.check_phone = e.check_phone and e.athlete_id is not null
    left join off on off.day = e.day and off.staff_id = e.marked_by and e.athlete_id is not null
    left join backed on backed.day = e.day and backed.check_coach = e.staff_id
  )
  select f.id,
    case when f.verdict = 'fake' then 'fake' when f.verdict = 'real' then 'ok'
         when cardinality(f.hard) > 0 then 'check' when cardinality(f.ev) > 0 then 'ok'
         when cardinality(f.soft) > 0 then 'check'
         when f.staff_id is not null and f.marked_by = f.staff_id then 'wait' else 'one' end,
    f.ev, f.hard || f.soft, f.nt
  from f
$$;

-- one entry as the app reads it
create or replace function public.att_json(a public.attendance, p_lv text, p_ev text[], p_fl text[], p_nt text[], p_admin boolean) returns jsonb
language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object('id', a.id, 'a', a.athlete_id, 's', a.staff_id, 'd', a.day, 'sl', nullif(a.slot, ''), 't', nullif(a.title, ''),
    'st', a.status, 'src', nullif(a.source, 'mark'), 'by', a.marked_by, 'at', a.marked_at, 'dv', a.device_at, 'b', nullif(a.bulk, false),
    'n', nullif(a.changes, 0), 'cb', a.changed_by, 'ca', a.changed_at, 'ci', a.check_at, 'cy', a.check_by, 'li', a.live_at, 'cc', a.check_coach,
    'an', case when p_admin or a.staff_id = auth.uid() then a.answer end, 'v', a.verdict, 'vb', a.verdict_by, 'vn', nullif(a.verdict_note, ''),
    'lv', p_lv, 'ev', nullif(p_ev, '{}'), 'fl', nullif(p_fl, '{}'), 'nt', nullif(p_nt, '{}')))
$$;

-- ---------------------------------------------------------------------
-- 4) Reading
-- ---------------------------------------------------------------------
-- did this person join a live session that day? (kept on the entry, so clearing the live session history does not lose it)
create or replace function public.att_live_stamp(p_org uuid, p_from date, p_to date) returns void
language sql security definer set search_path = public as $$
  update attendance a set live_at = x.at
    from (select a2.id, min(l.at) as at
            from attendance a2
            join live_session_log l on l.org_id = a2.org_id and l.action = 'join'
             and l.at >= (a2.day::timestamp at time zone 'Asia/Kolkata') and l.at < ((a2.day + 1)::timestamp at time zone 'Asia/Kolkata')
            left join live_session_athletes sa on sa.session_id = l.session_id and sa.athlete_id = a2.athlete_id
           where a2.org_id = p_org and a2.day between p_from and p_to and a2.live_at is null
             and ((a2.staff_id is not null and l.role = 'coach' and l.user_id = a2.staff_id)
               or (sa.athlete_id is not null and l.role = 'client'
                   and exists (select 1 from athlete_links k where k.athlete_id = a2.athlete_id and k.user_id = l.user_id and k.relation = 'self')))
           group by a2.id) x
   where x.id = a.id
$$;

-- one month, for staff and Viewer
create or replace function public.att_month(p_org uuid, p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_from date := date_trunc('month', p_month)::date; v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_admin boolean; v_wide boolean; v_vis uuid[]; r jsonb;
begin
  if p_org is null or p_org not in (select read_staff_orgs()) then raise exception 'only staff of this academy can open the attendance list' using errcode = '42501'; end if;
  v_admin := p_org in (select admin_orgs()); v_wide := p_org in (select wide_orgs());
  select coalesce(array_agg(x), '{}') into v_vis from (select x from visible_athletes() x except select linked_athletes() where not v_wide) q(x);
  perform att_live_stamp(p_org, v_from, v_to);
  select jsonb_build_object('month', v_from, 'today', att_today(), 'admin', v_admin, 'wide', v_wide, 'mark', p_org in (select staff_orgs()),
    'rows', coalesce((select jsonb_agg(att_json(a, e.lv, e.ev, e.fl, e.nt, v_admin) order by a.day, a.marked_at)
        from att_eval(p_org, v_from, v_to, v_admin) e join attendance a on a.id = e.id
       where a.athlete_id = any (v_vis) or (a.staff_id is not null and (v_wide or a.staff_id = auth.uid()))), '[]'::jsonb),
    'totals', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('a', m.athlete_id, 's', m.staff_id, 'p', m.present, 'l', m.late, 'ab', m.absent, 'e', m.excused,
         'ok', m.ok, 'ck', m.to_check, 'fk', m.fake))) from attendance_months m where m.org_id = p_org and m.month = v_from
         and (m.athlete_id = any (v_vis) or (m.staff_id is not null and (v_wide or m.staff_id = auth.uid())))), '[]'::jsonb),
    'cleared', (select jsonb_build_object('at', c.cleared_at, 'by', att_name(p_org, c.cleared_by), 'n', c.entries, 'totals', c.totals)
                  from attendance_cleared c where c.org_id = p_org and c.month = v_from),
    'names', coalesce((select jsonb_object_agg(q.id, q.name) from (
         select a.id, a.name from athletes a where a.org_id = p_org and a.id = any (v_vis)
          and (exists (select 1 from attendance t where t.athlete_id = a.id and t.day between v_from and v_to) or exists (select 1 from attendance_months t where t.athlete_id = a.id and t.month = v_from))
         union all select m.user_id, m.display_name from org_members m where m.org_id = p_org and btrim(m.display_name) <> ''
          and (v_wide or m.role not in ('Athlete','Parent'))) q), '{}'::jsonb),
    'round', (select jsonb_build_object('id', q.id, 'sl', q.slot) from attendance_rounds q where q.org_id = p_org and q.opened_by = auth.uid() and q.closes_at > now() order by q.opened_at desc limit 1))
  into r;
  return r;
end $$;

-- several months, counted per person (month by month report)
create or replace function public.att_months(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_from date := date_trunc('month', p_from)::date; v_to date := (date_trunc('month', p_to) + interval '1 month - 1 day')::date; v_admin boolean; v_wide boolean; v_vis uuid[];
begin
  if p_org is null or p_org not in (select read_staff_orgs()) then raise exception 'only staff of this academy can open the attendance list' using errcode = '42501'; end if;
  if v_to - v_from > 800 then raise exception 'choose 24 months or less' using errcode = '22023'; end if;
  v_admin := p_org in (select admin_orgs()); v_wide := p_org in (select wide_orgs());
  select coalesce(array_agg(x), '{}') into v_vis from (select x from visible_athletes() x except select linked_athletes() where not v_wide) q(x);
  return coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('a', q.a, 's', q.s, 'm', to_char(q.m, 'YYYY-MM'), 'p', q.p, 'l', q.l, 'ab', q.ab, 'e', q.e, 'ok', q.ok, 'ck', q.ck, 'fk', q.fk,
       'nm', coalesce((select name from athletes where id = q.a), att_name(p_org, q.s))))) from (
     select u.a, u.s, u.m, sum(u.p) p, sum(u.l) l, sum(u.ab) ab, sum(u.e) e, sum(u.ok) ok, sum(u.ck) ck, sum(u.fk) fk from (
       select t.athlete_id a, t.staff_id s, date_trunc('month', t.day)::date m, (t.status = 'present' and e.lv <> 'fake')::int p, (t.status = 'late' and e.lv <> 'fake')::int l,
              (t.status = 'absent')::int ab, (t.status = 'excused')::int e, (e.lv = 'ok')::int ok, (e.lv in ('check','wait'))::int ck, (e.lv = 'fake')::int fk
         from att_eval(p_org, v_from, v_to, v_admin) e join attendance t on t.id = e.id
       union all
       select athlete_id, staff_id, month, present, late, absent, excused, attendance_months.ok, to_check, fake from attendance_months where org_id = p_org and month between v_from and v_to) u
     where u.a = any (v_vis) or (u.s is not null and (v_wide or u.s = auth.uid()))
     group by 1, 2, 3) q), '[]'::jsonb);
end $$;

-- the story of one entry: first mark and every later change
create or replace function public.att_history(p_entry uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a attendance; v_admin boolean;
begin
  select * into a from attendance where id = p_entry;
  if not found or a.org_id not in (select read_staff_orgs())
     or not coalesce(case when a.athlete_id is not null then a.athlete_id in (select visible_athletes()) else a.staff_id = auth.uid() or a.org_id in (select wide_orgs()) end, false) then
    raise exception 'you cannot see this entry' using errcode = '42501'; end if;
  v_admin := a.org_id in (select admin_orgs());
  return coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('at', l.at, 'by', coalesce(nullif(att_name(a.org_id, l.by_user), ''), case when l.by_user is null then null else 'Unknown' end),
      'ac', l.action, 'was', nullif(l.was, ''), 'now', nullif(l.now_is, ''), 'note', nullif(l.note, ''))) order by l.id)
    from attendance_log l where l.entry_id = p_entry and (v_admin or l.action <> 'answer' or l.by_user = auth.uid())), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 5) Marking (staff). p_rows: [{a|s, d, sl, t, st, was, dv, b}], up to 500. Each row answers for itself.
--    was = what the phone showed before the press; if somebody else changed the entry since, theirs stays.
-- ---------------------------------------------------------------------
create or replace function public.att_save(p_org uuid, p_rows jsonb, p_phone text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_edit uuid[]; v_wide boolean; v_admin boolean; v_today date := att_today(); v_phone text := left(coalesce(p_phone, ''), 40);
  x jsonb; i integer := -1; cur attendance; v_ath uuid; v_staff uuid; v_day date; v_slot text; v_st text; v_was text; v_dev timestamptz; v_raw timestamptz; v_why text; v_id uuid; v_t text; v_start timestamptz;
  v_out jsonb := '[]'::jsonb; v_ids uuid[] := '{}'; v_from date; v_to date;
begin
  if p_org is null or p_org not in (select staff_orgs()) then raise exception 'only coaches and staff of this academy can mark attendance' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'too many entries at once' using errcode = '22023'; end if;
  select coalesce(array_agg(a.id), '{}') into v_edit from athletes a where a.org_id = p_org and a.deleted_at is null and a.id in (select editable_athletes());
  v_wide := p_org in (select wide_orgs()); v_admin := p_org in (select admin_orgs());
  for x in select * from jsonb_array_elements(p_rows) loop
    i := i + 1; v_why := null; v_id := null; cur := null; v_ath := null; v_staff := null; v_dev := null;
    begin
      v_ath := nullif(x->>'a', '')::uuid; v_staff := nullif(x->>'s', '')::uuid; v_dev := nullif(x->>'dv', '')::timestamptz;
    exception when others then v_why := 'bad'; end;
    v_raw := v_dev; v_day := att_date(x->>'d'); v_slot := coalesce(x->>'sl', ''); v_st := x->>'st'; v_was := coalesce(nullif(x->>'was', ''), 'none');
    if v_why is null then
      v_why := case
        when v_day is null or (v_ath is null) = (v_staff is null) or v_st is null or v_st not in ('present','late','absent','excused','none')
          or v_slot !~ '^$|^(cal|co):[A-Za-z0-9_.-]{1,80}$' then 'bad'
        when v_day > v_today then 'future'
        when v_ath is not null and not v_ath = any (v_edit) then 'not_yours'
        when v_staff is not null and v_staff <> me and not v_wide then 'not_yours'
        when v_staff is not null and not exists (select 1 from org_members m where m.org_id = p_org and m.user_id = v_staff and m.status = 'Active' and m.role not in ('Athlete','Parent','Viewer')) then 'not_yours'
        when v_staff = me and v_day < v_today - 1 then 'self_today'
        when not v_admin and v_day < v_today - 7 then 'too_old' end;
    end if;
    if v_why is null then
      -- the phone's clock is only a claim: kept when it is before now and not before the day
      if v_dev is not null and (v_dev > now() or v_dev < (v_day::timestamp at time zone 'Asia/Kolkata') or v_dev > now() - interval '10 minutes') then v_dev := null; end if;
      select * into cur from attendance t where t.org_id = p_org and t.day = v_day and t.slot = v_slot and (t.athlete_id = v_ath or t.staff_id = v_staff) for update;
      if not found then
        if v_st <> 'none' then
          select q.title, q.starts_at into v_t, v_start from att_slot(p_org, v_slot, v_day) q;
          insert into attendance (org_id, athlete_id, staff_id, day, slot, title, starts_at, status, source, marked_by, device_at, phone, bulk, check_at, check_by, check_phone)
          values (p_org, v_ath, v_staff, v_day, v_slot, coalesce(nullif(v_t, ''), case when v_slot = '' then '' else left(coalesce(x->>'t', ''), 120) end), v_start, v_st,
                  case when v_staff = me then 'self' else 'mark' end, me, v_dev, v_phone, coalesce((x->>'b')::boolean, false),
                  case when v_staff = me and v_st in ('present','late') then now() end, case when v_staff = me and v_st in ('present','late') then me end, case when v_staff = me then v_phone else '' end)
          on conflict do nothing returning id into v_id;
          if v_id is null then v_why := 'changed'; end if;     -- somebody marked it in the same moment
        end if;
      else
        v_id := cur.id;
        if cur.staff_id = me and cur.source = 'mark' and cur.marked_by <> me and cur.status <> 'none' then
          -- a senior already marked this coach: their own press is a check-in, it does not overwrite the mark
          if cur.check_at is null and v_st in ('present','late') then
            update attendance set check_at = now(), check_by = me, check_phone = v_phone where id = cur.id;
            insert into attendance_log (entry_id, org_id, by_user, action, was, now_is) values (cur.id, p_org, me, 'checkin', cur.status, cur.status);
          elsif v_st <> cur.status then v_why := 'senior'; end if;
        elsif cur.status = v_st then
          -- the same mark from a second person: a self check-in or an old entry is now marked by this coach
          if cur.marked_by is distinct from me and cur.source in ('self','old') and v_st <> 'none' then
            update attendance set source = 'mark', marked_by = me, marked_at = now(), device_at = v_dev, phone = v_phone, bulk = coalesce((x->>'b')::boolean, false) where id = cur.id;
            insert into attendance_log (entry_id, org_id, by_user, action, was, now_is) values (cur.id, p_org, me, 'change', cur.status, v_st);
          end if;
        elsif cur.status <> v_was and not (coalesce(cur.changed_by, cur.marked_by) = me and v_raw between coalesce(cur.changed_at, cur.marked_at) and now()) is true then
          v_why := 'changed';                                                       -- another person's mark is never overwritten unseen; this coach's own earlier mark is
        elsif cur.verdict is not null and not v_admin then v_why := 'decided';     -- the Owner decided this entry: a coach cannot undo that
        else
          update attendance set status = v_st, verdict = null, verdict_by = null, verdict_at = null, verdict_note = '', bulk = false,
                 changes = changes + 1, changed_by = me, changed_at = now(),
                 source = case when staff_id = me then 'self' else 'mark' end, marked_by = me,
                 marked_at = case when status = 'none' or source <> 'mark' then now() else marked_at end,
                 device_at = case when status = 'none' or source <> 'mark' then v_dev else device_at end, phone = v_phone,
                 check_at = case when staff_id = me then case when v_st in ('present','late') then coalesce(check_at, now()) end else check_at end,
                 check_by = case when staff_id = me then case when v_st in ('present','late') then me end else check_by end
           where id = cur.id;
          insert into attendance_log (entry_id, org_id, by_user, action, was, now_is) values (cur.id, p_org, me, 'change', cur.status, v_st);
        end if;
      end if;
      if v_id is null and v_why is null then v_out := v_out || jsonb_build_object('i', i, 'ok', true); continue; end if;
      if v_id is null then select t.id into v_id from attendance t where t.org_id = p_org and t.day = v_day and t.slot = v_slot and (t.athlete_id = v_ath or t.staff_id = v_staff); end if;
      v_ids := v_ids || v_id; v_from := least(v_from, v_day); v_to := greatest(v_to, v_day);
    end if;
    v_out := v_out || jsonb_strip_nulls(jsonb_build_object('i', i, 'ok', v_why is null, 'why', v_why, 'id', v_id));
  end loop;
  -- send the saved entries back with their level, so the phone shows exactly what the server has
  if cardinality(v_ids) > 0 then
    perform att_live_stamp(p_org, v_from, v_to);
    return jsonb_build_object('res', v_out, 'rows', coalesce((select jsonb_agg(att_json(a, coalesce(e.lv, 'one'), coalesce(e.ev, '{}'), coalesce(e.fl, '{}'), coalesce(e.nt, '{}'), v_admin))
        from attendance a left join att_eval(p_org, v_from, v_to, v_admin) e on e.id = a.id where a.id = any (v_ids)), '[]'::jsonb));
  end if;
  return jsonb_build_object('res', v_out, 'rows', '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 6) Check-in with the coach's live code
-- ---------------------------------------------------------------------
create or replace function public.att_open_round(p_org uuid, p_slot text default '', p_phone text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_t text; v_start timestamptz;
begin
  if p_org is null or p_org not in (select staff_orgs()) then raise exception 'only coaches and staff of this academy can open a check-in' using errcode = '42501'; end if;
  if coalesce(p_slot, '') !~ '^$|^(cal|co):[A-Za-z0-9_.-]{1,80}$' then raise exception 'unknown session' using errcode = '22023'; end if;
  delete from attendance_rounds where org_id = p_org and closes_at < now() - interval '1 day';
  update attendance_rounds set closes_at = now() where org_id = p_org and opened_by = auth.uid() and closes_at > now();
  select q.title, q.starts_at into v_t, v_start from att_slot(p_org, coalesce(p_slot, ''), att_today()) q;
  insert into attendance_rounds (org_id, day, slot, title, starts_at, phone, opened_by)
  values (p_org, att_today(), coalesce(p_slot, ''), coalesce(v_t, ''), v_start, left(coalesce(p_phone, ''), 40), auth.uid()) returning id into v_id;
  return v_id;
end $$;
create or replace function public.att_round(p_round uuid, p_close boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r attendance_rounds; m bigint := floor(extract(epoch from now()) / 60)::bigint;
begin
  select * into r from attendance_rounds where id = p_round and opened_by = auth.uid();
  if not found or r.org_id not in (select staff_orgs()) then raise exception 'only the coach who opened this check-in sees its code' using errcode = '42501'; end if;
  if p_close then update attendance_rounds set closes_at = least(closes_at, now()) where id = p_round; return jsonb_build_object('open', false); end if;
  if r.closes_at <= now() then return jsonb_build_object('open', false); end if;
  return jsonb_build_object('open', true, 'code', att_code(r.secret, m), 'next', 60 - floor(extract(epoch from now()))::bigint % 60, 'left', ceil(extract(epoch from r.closes_at - now())),
    'in', coalesce((select jsonb_agg(a.athlete_id order by a.check_at) from attendance a where a.org_id = r.org_id and a.day = r.day and a.slot = r.slot and a.check_coach = r.opened_by and a.check_at >= r.opened_at), '[]'::jsonb));
end $$;

-- the athlete (or their parent) enters the code on their own login. A wrong code is an answer, not an error (so the try is counted).
create or replace function public.att_checkin(p_org uuid, p_athlete uuid, p_code text, p_phone text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); r attendance_rounds; hit attendance_rounds; m bigint := floor(extract(epoch from now()) / 60)::bigint; a attendance; v_same boolean; v_phone text := left(coalesce(p_phone, ''), 40);
begin
  if p_athlete is null or p_athlete not in (select linked_athletes()) or not exists (select 1 from athletes x where x.id = p_athlete and x.org_id = p_org and x.deleted_at is null) then
    raise exception 'you can check in only yourself or your child' using errcode = '42501'; end if;
  if exists (select 1 from athletes x where x.id = p_athlete and x.status = 'Inactive') then return jsonb_build_object('ok', false, 'why', 'inactive'); end if;
  delete from attendance_tries where at < now() - interval '1 day';
  if (select count(*) from attendance_tries t where t.user_id = me and t.at > now() - interval '10 minutes') >= 8 then return jsonb_build_object('ok', false, 'why', 'wait'); end if;
  for r in select * from attendance_rounds q where q.org_id = p_org and q.closes_at > now() and q.day = att_today() order by q.opened_at desc loop
    if btrim(coalesce(p_code, '')) in (att_code(r.secret, m), att_code(r.secret, m - 1)) and att_coach_has(p_org, r.opened_by, p_athlete) then hit := r; exit; end if;
  end loop;
  if hit.id is null then insert into attendance_tries (user_id) values (me); return jsonb_build_object('ok', false, 'why', 'wrong'); end if;
  delete from attendance_tries t where t.user_id = me;
  v_same := me = hit.opened_by or (v_phone <> '' and v_phone = hit.phone);
  insert into attendance (org_id, athlete_id, day, slot, title, starts_at, status, source, marked_by, check_at, check_by, check_phone, check_coach, check_same)
  values (p_org, p_athlete, hit.day, hit.slot, hit.title, hit.starts_at, 'present', 'self', me, now(), me, v_phone, hit.opened_by, v_same)
  on conflict do nothing returning * into a;
  if a.id is null then
    select * into a from attendance t where t.org_id = p_org and t.day = hit.day and t.slot = hit.slot and t.athlete_id = p_athlete for update;
    if a.check_at is null then
      update attendance set check_at = now(), check_by = me, check_phone = v_phone, check_coach = hit.opened_by, check_same = v_same,
             status = case when status = 'none' then 'present' else status end, source = case when status = 'none' then 'self' else source end,
             marked_by = case when status = 'none' then me else marked_by end, marked_at = case when status = 'none' then now() else marked_at end where id = a.id;
      insert into attendance_log (entry_id, org_id, by_user, action, was, now_is) values (a.id, p_org, me, 'checkin', a.status, case when a.status = 'none' then 'present' else a.status end);
      select * into a from attendance where id = a.id;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'st', a.status, 't', a.title);
end $$;

-- ---------------------------------------------------------------------
-- 7) The athlete's / parent's own page, and their answer
-- ---------------------------------------------------------------------
create or replace function public.att_my(p_org uuid, p_athlete uuid, p_from date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_athlete is null or p_athlete not in (select linked_athletes()) then raise exception 'you can see only your own or your child''s attendance' using errcode = '42501'; end if;
  return jsonb_build_object('today', att_today(), 'rows', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', a.id, 'd', a.day, 't', nullif(a.title, ''), 'st', a.status,
      'by', case when a.source = 'mark' then nullif(att_name(p_org, a.marked_by), '') end, 'ci', a.check_at, 'an', a.answer, 'q', a.day >= att_today() - 31 and a.check_at is null)) order by a.day desc, a.marked_at desc)
    from attendance a where a.org_id = p_org and a.athlete_id = p_athlete and a.day >= greatest(p_from, att_today() - 400) and a.status <> 'none'), '[]'::jsonb),
    'totals', coalesce((select jsonb_agg(jsonb_build_object('m', to_char(m.month, 'YYYY-MM'), 'p', m.present, 'l', m.late, 'ab', m.absent, 'e', m.excused) order by m.month desc)
      from attendance_months m where m.org_id = p_org and m.athlete_id = p_athlete), '[]'::jsonb));
end $$;

-- "I was there" / "I was not there": the athlete, a parent, or a coach about a line somebody else marked for them
create or replace function public.att_answer(p_entry uuid, p_there boolean) returns text
language plpgsql security definer set search_path = public as $$
declare a attendance; v text := case when p_there then 'there' else 'not' end;
begin
  select * into a from attendance where id = p_entry for update;
  if not found or p_there is null or not coalesce(case when a.athlete_id is not null then a.athlete_id in (select linked_athletes())
       else a.staff_id = auth.uid() and a.marked_by <> auth.uid() and a.org_id in (select my_orgs()) end, false) then
    raise exception 'you can answer only for your own or your child''s attendance' using errcode = '42501'; end if;
  if a.athlete_id is not null and a.marked_by = auth.uid() and a.source = 'mark' then raise exception 'you marked this entry yourself: somebody else has to confirm it' using errcode = '42501'; end if;
  if a.day < att_today() - 31 then raise exception 'entries older than 31 days can no longer be answered' using errcode = '22023'; end if;
  if a.answer is distinct from v then
    update attendance set answer = v, answer_by = auth.uid(), answer_at = now() where id = p_entry;
    insert into attendance_log (entry_id, org_id, by_user, action, was, now_is) values (p_entry, a.org_id, auth.uid(), 'answer', coalesce(a.answer, ''), v);
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- 8) The decision: real or not real. Athletes' entries: Owner / Organization Admin. Coaches' entries: also Head Coach and
--    Staff Manager. Nobody decides about an entry they made, or about themselves.
-- ---------------------------------------------------------------------
create or replace function public.att_verdict(p_entry uuid, p_verdict text, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare a attendance; v_admin boolean; e record; v_note text := left(btrim(coalesce(p_note, '')), 200);
begin
  select * into a from attendance where id = p_entry for update;
  if not found or not ((a.athlete_id is not null and a.org_id in (select admin_orgs())) or (a.staff_id is not null and a.org_id in (select wide_orgs()))) then
    raise exception 'only the Owner or an Organization Admin can decide this' using errcode = '42501'; end if;
  if a.staff_id = auth.uid() or a.marked_by = auth.uid() or a.changed_by = auth.uid() or a.check_by = auth.uid() then
    raise exception 'you made this entry yourself: somebody else has to confirm it' using errcode = '42501'; end if;
  if p_verdict is not null and p_verdict not in ('real','fake') then raise exception 'choose real or not real' using errcode = '22023'; end if;
  update attendance set verdict = p_verdict, verdict_by = case when p_verdict is not null then auth.uid() end, verdict_at = case when p_verdict is not null then now() end,
         verdict_note = case when p_verdict is null then '' else v_note end where id = p_entry returning * into a;
  insert into attendance_log (entry_id, org_id, by_user, action, now_is, note) values (p_entry, a.org_id, auth.uid(), 'verdict', coalesce(p_verdict, 'open'), v_note);
  -- "not real" also goes to the audit log, which stays after a clean-up
  if p_verdict = 'fake' then
    perform bm_log(a.org_id, 'reject', 'attendance', p_entry::text, 'Attendance entry is not real' || case when v_note <> '' then ': ' || v_note else '' end, null,
      jsonb_build_object('day', a.day, 'status', a.status, 'athlete', a.athlete_id, 'staff', a.staff_id, 'marked_by', a.marked_by, 'marked_at', a.marked_at));
  end if;
  v_admin := a.org_id in (select admin_orgs());
  select * into e from att_eval(a.org_id, a.day, a.day, v_admin) q where q.id = p_entry;
  return att_json(a, coalesce(e.lv, 'one'), coalesce(e.ev, '{}'), coalesce(e.fl, '{}'), coalesce(e.nt, '{}'), v_admin);
end $$;

-- ---------------------------------------------------------------------
-- 9) Clean-up (Owner / Organization Admin). p_what: 'month' (that month) | 'before' (every month before it) | 'all'
--    p_keep: keep one small total line per person and month. p_dry only counts. Never deletes athletes, coaches, calendar
--    items, training data or the audit log. Old marks inside calendar items of those days are removed too.
-- ---------------------------------------------------------------------
create or replace function public.att_usage(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_org is null or p_org not in (select admin_orgs()) then raise exception 'only the Owner or an Organization Admin can do this' using errcode = '42501'; end if;
  return jsonb_build_object(
    'bytes', (select coalesce(sum(pg_column_size(a.*)), 0) + count(*) * 190 from attendance a where a.org_id = p_org)     -- the row and its three index entries
           + (select coalesce(sum(pg_column_size(l.*)), 0) + count(*) * 60 from attendance_log l where l.org_id = p_org),
    'months', coalesce((select jsonb_agg(jsonb_build_object('m', to_char(q.m, 'YYYY-MM'), 'n', q.n, 't', q.t) order by q.m desc) from (
        select u.m, sum(u.n) n, sum(u.t) t from (
          select date_trunc('month', a.day)::date m, count(*) n, 0::bigint t from attendance a where a.org_id = p_org and a.status <> 'none' group by 1
          union all select month, 0, count(*) from attendance_months where org_id = p_org group by 1) u group by 1) q), '[]'::jsonb));
end $$;

create or replace function public.att_clean(p_org uuid, p_what text, p_month date default null, p_keep boolean default true, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_from date; v_to date; v_m date := date_trunc('month', p_month)::date; v_n integer; v_check integer; v_wait integer; v_people integer; v_tot integer := 0; v_months jsonb;
begin
  if p_org is null or p_org not in (select admin_orgs()) then raise exception 'only the Owner or an Organization Admin can delete attendance history' using errcode = '42501'; end if;
  if p_what is null or p_what not in ('month','before','all') or (p_what <> 'all' and v_m is null) then raise exception 'choose what to delete' using errcode = '22023'; end if;
  v_from := case when p_what = 'month' then v_m else date '1900-01-01' end;
  v_to := case p_what when 'month' then (v_m + interval '1 month - 1 day')::date when 'before' then v_m - 1 else date '2999-12-31' end;
  perform att_live_stamp(p_org, greatest(v_from, att_today() - 400), v_to);
  select count(*), count(*) filter (where e.lv = 'check'), count(*) filter (where e.lv = 'wait'), count(distinct coalesce(a.athlete_id, a.staff_id)),
         coalesce(jsonb_agg(distinct to_char(a.day, 'YYYY-MM')), '[]'::jsonb)
    into v_n, v_check, v_wait, v_people, v_months from att_eval(p_org, v_from, v_to, true) e join attendance a on a.id = e.id;
  if not coalesce(p_keep, true) then select count(*) into v_tot from attendance_months where org_id = p_org and month between v_from and v_to; end if;
  if not coalesce(p_dry, true) and (v_n > 0 or v_tot > 0 or exists (select 1 from attendance where org_id = p_org and day between v_from and v_to)) then
    if coalesce(p_keep, true) then
      insert into attendance_months as t (org_id, month, athlete_id, staff_id, present, late, absent, excused, ok, to_check, fake)
      select p_org, date_trunc('month', a.day)::date, a.athlete_id, null, count(*) filter (where a.status = 'present' and e.lv <> 'fake'), count(*) filter (where a.status = 'late' and e.lv <> 'fake'),
             count(*) filter (where a.status = 'absent'), count(*) filter (where a.status = 'excused'), count(*) filter (where e.lv = 'ok'), count(*) filter (where e.lv in ('check','wait')), count(*) filter (where e.lv = 'fake')
        from att_eval(p_org, v_from, v_to, true) e join attendance a on a.id = e.id where a.athlete_id is not null group by 2, 3
      on conflict (org_id, month, athlete_id) where athlete_id is not null do update set present = t.present + excluded.present, late = t.late + excluded.late, absent = t.absent + excluded.absent,
             excused = t.excused + excluded.excused, ok = t.ok + excluded.ok, to_check = t.to_check + excluded.to_check, fake = t.fake + excluded.fake;
      insert into attendance_months as t (org_id, month, athlete_id, staff_id, present, late, absent, excused, ok, to_check, fake)
      select p_org, date_trunc('month', a.day)::date, null, a.staff_id, count(*) filter (where a.status = 'present' and e.lv <> 'fake'), count(*) filter (where a.status = 'late' and e.lv <> 'fake'),
             count(*) filter (where a.status = 'absent'), count(*) filter (where a.status = 'excused'), count(*) filter (where e.lv = 'ok'), count(*) filter (where e.lv in ('check','wait')), count(*) filter (where e.lv = 'fake')
        from att_eval(p_org, v_from, v_to, true) e join attendance a on a.id = e.id where a.staff_id is not null group by 2, 4
      on conflict (org_id, month, staff_id) where staff_id is not null do update set present = t.present + excluded.present, late = t.late + excluded.late, absent = t.absent + excluded.absent,
             excused = t.excused + excluded.excused, ok = t.ok + excluded.ok, to_check = t.to_check + excluded.to_check, fake = t.fake + excluded.fake;
    else
      delete from attendance_months where org_id = p_org and month between v_from and v_to;
    end if;
    insert into attendance_cleared as c (org_id, month, cleared_by, entries, totals)
    select p_org, date_trunc('month', a.day)::date, auth.uid(), count(*), coalesce(p_keep, true) from attendance a where a.org_id = p_org and a.day between v_from and v_to group by 2
    on conflict (org_id, month) do update set cleared_at = now(), cleared_by = excluded.cleared_by, entries = c.entries + excluded.entries, totals = excluded.totals;
    if not coalesce(p_keep, true) then update attendance_cleared set totals = false where org_id = p_org and month between v_from and v_to; end if;
    delete from attendance where org_id = p_org and day between v_from and v_to;           -- their log lines go with them
    delete from attendance_rounds where org_id = p_org and day between v_from and v_to and closes_at < now();
    update org_records r set data = jsonb_set(r.data, '{attendance}', coalesce((select jsonb_object_agg(k.key, k.value) from jsonb_each(r.data->'attendance') k
             where att_date(k.key) is null or att_date(k.key) not between v_from and v_to), '{}'::jsonb))
     where r.org_id = p_org and r.kind = 'schedule' and jsonb_typeof(r.data->'attendance') = 'object'
       and exists (select 1 from jsonb_object_keys(r.data->'attendance') k where att_date(k) between v_from and v_to);
    perform bm_log(p_org, 'purge', 'attendance', null, 'Attendance history deleted: ' || case p_what when 'month' then to_char(v_m, 'YYYY-MM') when 'before' then 'before ' || to_char(v_m, 'YYYY-MM') else 'all' end,
      jsonb_build_object('entries', v_n, 'people', v_people, 'months', v_months, 'still_to_check', v_check + v_wait, 'monthly_totals_kept', coalesce(p_keep, true)), null);
  end if;
  return jsonb_build_object('n', v_n, 'check', v_check, 'wait', v_wait, 'people', v_people, 'totals', v_tot, 'months', v_months);
end $$;

-- ---------------------------------------------------------------------
-- 10) Copy what was already marked in the calendar and in Sport Coaching. Adds only what is missing, changes nothing else.
--     Who marked it and when was never saved there, so these entries say so ('old').
-- ---------------------------------------------------------------------
create or replace function public.att_copy_old(p_org uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer; k integer;
begin
  insert into attendance (org_id, athlete_id, day, slot, title, status, source, marked_by, marked_at)
  select r.org_id, a.id, att_date(d.key), 'cal:' || coalesce(r.legacy_id, r.id::text), left(coalesce(r.data->>'title', ''), 120), m.value #>> '{}', 'old', null, r.updated_at
    from org_records r
    cross join lateral jsonb_each(case when jsonb_typeof(r.data->'attendance') = 'object' then r.data->'attendance' else '{}'::jsonb end) d
    cross join lateral jsonb_each(case when jsonb_typeof(d.value) = 'object' then d.value else '{}'::jsonb end) m
    join athletes a on a.org_id = r.org_id and (a.legacy_id = m.key or a.id::text = m.key)
   where r.org_id = p_org and r.kind = 'schedule' and r.deleted_at is null and att_date(d.key) is not null and m.value #>> '{}' in ('present','late','absent','excused')
     and coalesce(r.legacy_id, r.id::text) ~ '^[A-Za-z0-9_.-]{1,80}$'
     and not exists (select 1 from attendance_cleared c where c.org_id = p_org and c.month = date_trunc('month', att_date(d.key))::date)
  on conflict do nothing;
  get diagnostics n = row_count;
  insert into attendance (org_id, athlete_id, day, slot, title, status, source, marked_by, marked_at)
  select s.org_id, a.id, att_date(x->>'date'), 'co:' || (x->>'id'), left(coalesce(x->>'title', ''), 120), case when (m.value->>'p') = 'true' then 'present' else 'absent' end, 'old', null, s.updated_at
    from org_settings s
    cross join lateral jsonb_array_elements(case when jsonb_typeof(s.value->'sessions') = 'array' then s.value->'sessions' else '[]'::jsonb end) x
    cross join lateral jsonb_each(case when jsonb_typeof(x->'rpe') = 'object' then x->'rpe' else '{}'::jsonb end) m
    join athletes a on a.org_id = s.org_id and (a.legacy_id = m.key or a.id::text = m.key)
   where s.org_id = p_org and s.key = 'coach' and x->>'status' = 'done' and att_date(x->>'date') is not null and x->>'id' ~ '^[A-Za-z0-9_.-]{1,80}$' and m.value->>'p' in ('true','false')
     and not exists (select 1 from attendance_cleared c where c.org_id = p_org and c.month = date_trunc('month', att_date(x->>'date'))::date)
  on conflict do nothing;
  get diagnostics k = row_count;
  return n + k;
end $$;
-- the app asks for this once per day, for marks saved by a phone that still had the older version
create or replace function public.att_catch_up(p_org uuid) returns integer
language plpgsql security definer set search_path = public as $$
begin
  if p_org is null or p_org not in (select staff_orgs()) then raise exception 'only staff of this academy' using errcode = '42501'; end if;
  return att_copy_old(p_org);
end $$;

-- ---------------------------------------------------------------------
-- 11) Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.att_today(), public.att_cutoff(date), public.att_date(text), public.att_name(uuid,uuid), public.att_coach_has(uuid,uuid,uuid), public.att_slot(uuid,text,date),
  public.att_code(text,bigint), public.att_eval(uuid,date,date,boolean), public.att_json(public.attendance,text,text[],text[],text[],boolean), public.att_live_stamp(uuid,date,date),
  public.att_month(uuid,date), public.att_months(uuid,date,date), public.att_history(uuid), public.att_save(uuid,jsonb,text), public.att_open_round(uuid,text,text), public.att_round(uuid,boolean),
  public.att_checkin(uuid,uuid,text,text), public.att_my(uuid,uuid,date), public.att_answer(uuid,boolean), public.att_verdict(uuid,text,text), public.att_usage(uuid),
  public.att_clean(uuid,text,date,boolean,boolean), public.att_copy_old(uuid), public.att_catch_up(uuid) from public, anon, authenticated;
grant execute on function public.att_month(uuid,date), public.att_months(uuid,date,date), public.att_history(uuid), public.att_save(uuid,jsonb,text), public.att_open_round(uuid,text,text),
  public.att_round(uuid,boolean), public.att_checkin(uuid,uuid,text,text), public.att_my(uuid,uuid,date), public.att_answer(uuid,boolean), public.att_verdict(uuid,text,text), public.att_usage(uuid),
  public.att_clean(uuid,text,date,boolean,boolean), public.att_catch_up(uuid) to authenticated;

select 'Done: attendance is ready. Old marks copied: ' || coalesce(sum(att_copy_old(id)), 0) as result from public.organizations;

-- rollback (removes only what this file added; the old marks in the calendar and in Sport Coaching are still there):
-- drop function if exists public.att_catch_up(uuid), public.att_copy_old(uuid), public.att_clean(uuid,text,date,boolean,boolean), public.att_usage(uuid), public.att_verdict(uuid,text,text),
--   public.att_answer(uuid,boolean), public.att_my(uuid,uuid,date), public.att_checkin(uuid,uuid,text,text), public.att_round(uuid,boolean), public.att_open_round(uuid,text,text), public.att_save(uuid,jsonb,text),
--   public.att_history(uuid), public.att_months(uuid,date,date), public.att_month(uuid,date), public.att_live_stamp(uuid,date,date), public.att_json(public.attendance,text,text[],text[],text[],boolean),
--   public.att_eval(uuid,date,date,boolean), public.att_code(text,bigint), public.att_slot(uuid,text,date), public.att_coach_has(uuid,uuid,uuid), public.att_name(uuid,uuid), public.att_date(text), public.att_cutoff(date), public.att_today();
-- drop table if exists public.attendance_log, public.attendance, public.attendance_rounds, public.attendance_tries, public.attendance_months, public.attendance_cleared;
