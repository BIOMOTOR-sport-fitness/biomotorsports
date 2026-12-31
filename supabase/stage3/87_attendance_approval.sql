-- =====================================================================
-- 87_attendance_approval.sql  (Dec 31, v318)
-- Attendance approval between coach and family, with a bell every minute, and athletes / parents who connect to a coach.
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 86_bell_take_fix.sql.
-- Safe to run twice. Deletes nothing and changes no attendance that is already saved. UNDO: 87_attendance_approval_UNDO.sql.
--
-- 1) A COACH MARKS AN ATHLETE  -> the athlete and the parents are asked to approve (attendance_asks, side 'family').
--    It rings at once and then every minute, also when BIOMOTOR is closed, until ONE of them answers, the coach takes the mark
--    back, or 31 days have passed (then an entry can no longer be answered). Rings only on devices where the bell is on.
--    Not asked: when nobody of the family has a login, or the athlete entered the coach's live code themselves.
-- 2) THE COACH FORGOT  -> the athlete or a parent marks present / absent (att_self: today or yesterday, only while no coach marked
--    that day). It is not counted until the connected coach, the Owner or an Organization Admin approves it (side 'staff').
-- 3) OWNER AND ORGANIZATION ADMINS are told about every one of these: own marks to approve, and every answer of a family.
--    "Not right" is still told to them only, never to the coach (rule of file 73).
-- 4) CONNECTING TO A COACH: an athlete or parent asks for a coach of the academy (coach_ask); that coach, the Owner or an
--    Organization Admin accepts (coach_ask_decide). It then is a normal coach assignment, the same as in Coaches & Users.
-- The message on a phone names the coach (asked for by the BIOMOTOR Owner on Dec 31), never the athlete.
-- =====================================================================
do $$ begin
  if to_regclass('public.bell_events') is null or to_regprocedure('public.att_photo_info(uuid,uuid)') is null or to_regprocedure('public.att_first_day(uuid)') is null then
    raise exception 'Run the files up to 86_bell_take_fix.sql first. Nothing was changed.'; end if;
end $$;

begin;
-- ---------------------------------------------------------------------
-- 1) Tables. No direct reads or writes: the app uses only the functions below.
-- ---------------------------------------------------------------------
create table if not exists public.attendance_asks (
  entry_id   uuid primary key references public.attendance (id) on delete cascade,
  org_id     uuid not null references public.organizations (id) on delete cascade,
  athlete_id uuid not null,
  side       text not null check (side in ('family','staff')),                  -- who has to answer
  state      text not null default 'open' check (state in ('open','yes','no')),
  asked_by   uuid,
  at         timestamptz not null default now(),
  rang_at    timestamptz not null default now(),
  rings      integer not null default 1,
  done_by    uuid,
  done_at    timestamptz
);
create index if not exists attendance_asks_open on public.attendance_asks (org_id, side) where state = 'open';
create table if not exists public.coach_requests (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null,
  athlete_id uuid not null,
  coach_id   uuid not null,
  by_user    uuid not null,
  state      text not null default 'open' check (state in ('open','yes','no','back')),
  at         timestamptz not null default now(),
  done_by    uuid,
  done_at    timestamptz,
  foreign key (org_id, coach_id)   references public.org_members (org_id, user_id) on delete cascade,
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create unique index if not exists coach_requests_one on public.coach_requests (coach_id, athlete_id) where state = 'open';
do $$ declare t text; begin
  foreach t in array array['attendance_asks','coach_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;
alter table public.bell_devices add column if not exists on_ask boolean not null default true;
alter table public.bell_events add column if not exists ref uuid;
alter table public.bell_events drop constraint if exists bell_events_kind_check;
alter table public.bell_events add constraint bell_events_kind_check check (kind in ('athlete','coach','backup','ask','own','said','join'));

-- ---------------------------------------------------------------------
-- 2) Who hears what (internal)
-- ---------------------------------------------------------------------
-- the athlete's own login and the parents' logins
create or replace function public.att_family(p_org uuid, p_athlete uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.user_id from athlete_links l join org_members m on m.org_id = l.org_id and m.user_id = l.user_id and m.status = 'Active' and m.role in ('Athlete','Parent')
   where l.org_id = p_org and l.athlete_id = p_athlete and l.status = 'Active'
$$;
-- the coaches this athlete is connected to: assigned one by one, or staff of the athlete's team
create or replace function public.att_coaches(p_org uuid, p_athlete uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.user_id from org_members m where m.org_id = p_org and m.status = 'Active' and m.role not in ('Athlete','Parent','Viewer')
     and (exists (select 1 from coach_assignments c where c.org_id = p_org and c.coach_id = m.user_id and c.athlete_id = p_athlete and c.status = 'Active')
       or exists (select 1 from team_staff s join team_members t on t.team_id = s.team_id and t.athlete_id = p_athlete where s.org_id = p_org and s.user_id = m.user_id))
$$;
-- ask : the family approves · own : somebody marked themselves · said : a family answered · join : somebody wants to connect to a coach
create or replace function public.bell_for(p_kind text, p_org uuid, p_entry uuid, p_ref uuid) returns table (device_id uuid, user_id uuid)
language sql stable security definer set search_path = public as $$
  with u as (
    select f as id from attendance_asks k cross join lateral att_family(k.org_id, k.athlete_id) f where p_kind = 'ask' and k.entry_id = p_entry and k.side = 'family' and k.state = 'open'
    union select c from attendance_asks k cross join lateral att_coaches(k.org_id, k.athlete_id) c where p_kind = 'own' and k.entry_id = p_entry and k.side = 'staff' and k.state = 'open'
    union select r.coach_id from coach_requests r where p_kind = 'join' and r.id = p_ref and r.state = 'open'
    union select m.user_id from org_members m where m.org_id = p_org and m.status = 'Active' and m.role in ('Owner','Organization Admin')
      and case p_kind when 'said' then true when 'own' then exists (select 1 from attendance_asks k where k.entry_id = p_entry and k.side = 'staff' and k.state = 'open')
                      when 'join' then exists (select 1 from coach_requests r where r.id = p_ref and r.state = 'open') else false end
  )
  select d.id, d.user_id from u join bell_devices d on d.user_id = u.id and d.on_all and d.on_ask
    join organizations o on o.id = p_org and o.status in ('Trial','Active')
$$;
create or replace function public.att_ask_ring(p_kind text, p_org uuid, p_entry uuid, p_ref uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_kick boolean;
begin
  if not exists (select 1 from bell_for(p_kind, p_org, p_entry, p_ref) w where w.user_id is distinct from auth.uid()) then return; end if;
  -- an older line about the same thing that was not sent yet is replaced, so nothing piles up
  delete from bell_events where kind = p_kind and device_id is null and done_at is null and taken_at is null and entry_id is not distinct from p_entry and ref is not distinct from p_ref;
  v_kick := not exists (select 1 from bell_events where at = now() and done_at is null and taken_at is null);    -- a whole team in one press wakes the function once
  insert into bell_events (kind, org_id, entry_id, ref, actor) values (p_kind, p_org, p_entry, p_ref, auth.uid());
  if v_kick then perform bell_kick(); end if;
exception when others then raise warning 'bell: %', sqlerrm;                     -- attendance is more important than its bell
end $$;
create or replace function public.att_ask_text(p_kind text, p_n integer, p_one uuid, p_user uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare a attendance; k attendance_asks; v text; v_who text;
begin
  if p_kind = 'join' then return case when p_n = 1 then 'An athlete or parent wants to connect to a coach. Open BIOMOTOR to accept.' else p_n || ' requests to connect to a coach wait.' end; end if;
  if p_n > 1 then return case p_kind when 'ask' then p_n || ' attendance marks wait for your approval.' when 'own' then p_n || ' athletes marked their own attendance. Please approve.' else p_n || ' answers from athletes or parents came in.' end; end if;
  if p_kind = 'own' then return '1 athlete marked their own attendance. Please approve.'; end if;
  select * into a from attendance where id = p_one; select * into k from attendance_asks where entry_id = p_one;
  if p_kind = 'said' then return case when k.state = 'no' then 'An athlete or parent says an attendance mark is NOT right.' else 'An athlete or parent approved an attendance mark.' end; end if;
  v_who := coalesce(nullif(att_name(a.org_id, k.asked_by), ''), 'Your coach');
  v := case when exists (select 1 from athlete_links l where l.athlete_id = a.athlete_id and l.user_id = p_user and l.relation = 'self' and l.status = 'Active') then 'you' else 'your child' end;
  return left(v_who, 60) || ' marked ' || v || ' ' || upper(a.status) || case when a.day = att_today() then ' today' else ' on ' || to_char(a.day, 'DD Mon') end || '. Please approve.';
end $$;

-- ---------------------------------------------------------------------
-- 3) When does an entry need an approval? (never stops the saving of the attendance)
-- ---------------------------------------------------------------------
create or replace function public.att_ask_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare k attendance_asks; v_pres boolean := new.status in ('present','late'); v_new boolean; v_state text;
begin
  if new.athlete_id is null or new.source = 'old' then return null; end if;
  select * into k from attendance_asks where entry_id = new.id;
  if new.status = 'none' then delete from attendance_asks where entry_id = new.id; return null; end if;
  -- the Owner (or the coach, for an own mark) decided
  if tg_op = 'UPDATE' and new.verdict is not null and new.verdict is distinct from old.verdict then
    update attendance_asks set state = case new.verdict when 'real' then 'yes' else 'no' end, done_by = new.verdict_by, done_at = now() where entry_id = new.id and state = 'open';
    return null; end if;
  if new.source <> 'mark' then return null; end if;
  -- the family answered
  if tg_op = 'UPDATE' and new.answer is not null and new.answer is distinct from old.answer then
    v_state := case when (new.answer = 'there') = v_pres then 'yes' else 'no' end;
    update attendance_asks set state = v_state, done_by = new.answer_by, done_at = now() where entry_id = new.id and side = 'family';
    if found then perform att_ask_ring('said', new.org_id, new.id, null); end if;
    return null; end if;
  -- the athlete entered the coach's live code: that is an approval
  if tg_op = 'UPDATE' and old.check_at is null and new.check_at is not null and v_pres then
    update attendance_asks set state = 'yes', done_by = new.check_by, done_at = now() where entry_id = new.id and state = 'open'; return null; end if;
  v_new := tg_op = 'INSERT' or old.status is distinct from new.status or old.source <> 'mark';
  if not v_new then return null; end if;
  -- the coach marked the same as the athlete or parent did before: both agree
  if tg_op = 'UPDATE' and old.source = 'self' and old.status = new.status then
    update attendance_asks set state = 'yes', done_by = auth.uid(), done_at = now() where entry_id = new.id; return null; end if;
  if auth.uid() is null or new.day < att_today() - 7 or (new.check_at is not null and v_pres)
     or not exists (select 1 from att_family(new.org_id, new.athlete_id) f where f <> auth.uid()) then
    delete from attendance_asks where entry_id = new.id; return null; end if;
  insert into attendance_asks as t (entry_id, org_id, athlete_id, side, asked_by) values (new.id, new.org_id, new.athlete_id, 'family', auth.uid())
  on conflict (entry_id) do update set side = 'family', state = 'open', asked_by = excluded.asked_by, at = now(), rang_at = now(), rings = 1, done_by = null, done_at = null;
  if new.answer is not null then update attendance set answer = null, answer_by = null, answer_at = null where id = new.id; end if;   -- it was about the mark before (the story keeps it)
  perform att_ask_ring('ask', new.org_id, new.id, null);
  return null;
exception when others then raise warning 'approval: %', sqlerrm; return null;
end $$;
drop trigger if exists att_ask_sync on public.attendance;
create trigger att_ask_sync after insert or update on public.attendance for each row execute function public.att_ask_sync();

-- every minute (pg_cron): ring again for the families that have not answered
create or replace function public.att_ask_remind() returns void
language plpgsql security definer set search_path = public as $$
declare k record;
begin
  for k in select q.* from attendance_asks q join attendance a on a.id = q.entry_id
            where q.state = 'open' and q.side = 'family' and q.rang_at <= now() - interval '50 seconds' and a.day >= att_today() - 31
              and exists (select 1 from bell_for('ask', q.org_id, q.entry_id, null)) order by q.at limit 500 loop
    update attendance_asks set rang_at = now(), rings = rings + 1 where entry_id = k.entry_id;
    perform att_ask_ring('ask', k.org_id, k.entry_id, null);
  end loop;
  if extract(minute from now()) = 0 then
    delete from attendance_asks where state <> 'open' and done_at < now() - interval '40 days';
    begin delete from cron.job_run_details where jobid in (select jobid from cron.job where jobname = 'bm-attendance-approval') and end_time < now() - interval '1 day';
    exception when others then null; end;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 4) The athlete or a parent marks present / absent, because the coach forgot. 'none' takes an own mark back.
-- ---------------------------------------------------------------------
create or replace function public.att_self(p_org uuid, p_athlete uuid, p_day date, p_status text, p_phone text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); a attendance; v_phone text := left(coalesce(p_phone, ''), 40);
begin
  if p_athlete is null or p_athlete not in (select linked_athletes()) or not exists (select 1 from athletes x where x.id = p_athlete and x.org_id = p_org and x.deleted_at is null) then
    raise exception 'you can mark only yourself or your child' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('present','absent','none') then raise exception 'choose present or absent' using errcode = '22023'; end if;
  if p_day is null or p_day > att_today() or p_day < att_today() - 1 then return jsonb_build_object('ok', false, 'why', 'day'); end if;
  if exists (select 1 from athletes x where x.id = p_athlete and x.status in ('Inactive','Archived')) then return jsonb_build_object('ok', false, 'why', 'inactive'); end if;
  if exists (select 1 from attendance t where t.org_id = p_org and t.athlete_id = p_athlete and t.day = p_day and t.status <> 'none' and (t.source <> 'self' or t.check_at is not null)) then
    return jsonb_build_object('ok', false, 'why', 'marked'); end if;                                            -- a coach marked this day, or the live code was used
  insert into attendance (org_id, athlete_id, day, slot, status, source, marked_by, phone)
  select p_org, p_athlete, p_day, '', p_status, 'self', me, v_phone where p_status <> 'none' on conflict do nothing returning * into a;
  if a.id is null then
    select * into a from attendance t where t.org_id = p_org and t.athlete_id = p_athlete and t.day = p_day and t.slot = '' for update;
    if not found then return jsonb_build_object('ok', true, 'st', 'none'); end if;
    if a.verdict is not null then return jsonb_build_object('ok', false, 'why', 'decided'); end if;
    if exists (select 1 from attendance_photos p where p.entry_id = a.id and p.state = 'wait') then return jsonb_build_object('ok', false, 'why', 'photo'); end if;
    if a.status = p_status then return jsonb_build_object('ok', true, 'st', a.status, 'id', a.id); end if;
    if a.changes >= 6 then return jsonb_build_object('ok', false, 'why', 'many'); end if;
    update attendance set status = p_status, source = 'self', marked_by = me, marked_at = case when status = 'none' then now() else marked_at end, phone = v_phone, device_at = null, bulk = false,
           answer = null, answer_by = null, answer_at = null, changes = changes + 1, changed_by = me, changed_at = now() where id = a.id;
    insert into attendance_log (entry_id, org_id, by_user, action, was, now_is) values (a.id, p_org, me, 'change', a.status, p_status);
    if p_status = 'none' then return jsonb_build_object('ok', true, 'st', 'none'); end if;
  end if;
  insert into attendance_asks as t (entry_id, org_id, athlete_id, side, asked_by) values (a.id, p_org, p_athlete, 'staff', me)
  on conflict (entry_id) do update set side = 'staff', state = 'open', asked_by = me, at = now(), rang_at = now(), rings = 1, done_by = null, done_at = null;
  perform att_ask_ring('own', p_org, a.id, null);
  return jsonb_build_object('ok', true, 'st', p_status, 'id', a.id);
end $$;

-- the connected coach, the Owner or an Organization Admin approves an own mark (or not: it is then not counted)
create or replace function public.att_ask_decide(p_entry uuid, p_ok boolean, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); a attendance; k attendance_asks; v_note text := left(btrim(coalesce(p_note, '')), 200);
begin
  select * into a from attendance where id = p_entry for update;
  if not found or p_ok is null or a.athlete_id is null or a.org_id not in (select staff_orgs())
     or not (a.org_id in (select admin_orgs()) or a.athlete_id in (select editable_athletes())) then
    raise exception 'only a coach of this athlete, the Owner or an Organization Admin can approve this' using errcode = '42501'; end if;
  if a.marked_by = me or a.athlete_id in (select linked_athletes()) then raise exception 'this is your own mark: somebody else has to approve it' using errcode = '42501'; end if;
  select * into k from attendance_asks where entry_id = p_entry for update;
  if not found or k.side <> 'staff' or a.source <> 'self' then raise exception 'there is nothing to approve here any more' using errcode = '22023'; end if;
  if k.state <> 'open' then return jsonb_build_object('ok', false, 'why', 'done', 'by', att_name(a.org_id, k.done_by), 'state', k.state); end if;
  update attendance set verdict = case when p_ok then 'real' else 'fake' end, verdict_by = me, verdict_at = now(), verdict_note = case when p_ok then '' else v_note end where id = p_entry;
  insert into attendance_log (entry_id, org_id, by_user, action, now_is, note) values (p_entry, a.org_id, me, 'verdict', case when p_ok then 'real' else 'fake' end, case when p_ok then '' else v_note end);
  if not p_ok then perform bm_log(a.org_id, 'reject', 'attendance', p_entry::text, 'Own attendance mark was not approved' || case when v_note <> '' then ': ' || v_note else '' end, null,
      jsonb_build_object('day', a.day, 'status', a.status, 'athlete', a.athlete_id, 'marked_by', a.marked_by, 'marked_at', a.marked_at)); end if;
  return jsonb_build_object('ok', true, 'state', case when p_ok then 'yes' else 'no' end, 'day', a.day);
end $$;

-- ---------------------------------------------------------------------
-- 5) What waits for me? One question for every login, asked every 20 seconds while BIOMOTOR is open.
-- ---------------------------------------------------------------------
create or replace function public.att_inbox(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); v_admin boolean := p_org in (select admin_orgs()); v_staff boolean := p_org in (select staff_orgs()); v_edit uuid[] := '{}';
begin
  if me is null or p_org is null or p_org not in (select my_orgs()) then raise exception 'not your academy' using errcode = '42501'; end if;
  if v_staff then select coalesce(array_agg(x), '{}') into v_edit from editable_athletes() x; end if;
  return jsonb_build_object('now', now(),
    'family', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'a', a.athlete_id, 'nm', t.name, 'st', a.status, 'd', a.day, 't', nullif(a.title, ''), 'by', nullif(att_name(p_org, k.asked_by), ''), 'at', k.at) order by k.at desc)
      from attendance_asks k join attendance a on a.id = k.entry_id join athletes t on t.id = a.athlete_id
     where k.org_id = p_org and k.side = 'family' and k.state = 'open' and k.asked_by is distinct from me and a.day >= att_today() - 31 and k.athlete_id in (select linked_athletes())), '[]'::jsonb),
    'staff', case when not v_staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'a', a.athlete_id, 'nm', t.name, 'st', a.status, 'd', a.day, 'by', nullif(att_name(p_org, k.asked_by), ''),
         'rl', (select m.role from org_members m where m.org_id = p_org and m.user_id = k.asked_by limit 1), 'at', k.at, 'mine', me in (select att_coaches(p_org, k.athlete_id))) order by k.at desc)
      from attendance_asks k join attendance a on a.id = k.entry_id join athletes t on t.id = a.athlete_id
     where k.org_id = p_org and k.side = 'staff' and k.state = 'open' and k.asked_by is distinct from me and (v_admin or k.athlete_id = any (v_edit))), '[]'::jsonb) end,
    'join', case when not v_staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'nm', t.name, 'co', att_name(p_org, r.coach_id), 'me', r.coach_id = me, 'by', nullif(att_name(p_org, r.by_user), ''), 'at', r.at) order by r.at desc)
      from coach_requests r join athletes t on t.id = r.athlete_id and t.deleted_at is null where r.org_id = p_org and r.state = 'open' and (v_admin or r.coach_id = me)), '[]'::jsonb) end,
    -- answers of the families: the Owner and the Organization Admins see all, a coach only the approved ones and those that wait, of their own marks
    'said', case when not v_staff then '[]'::jsonb else coalesce((select jsonb_agg(q.j) from (select jsonb_strip_nulls(jsonb_build_object('id', a.id, 'nm', t.name, 'st', a.status, 'd', a.day, 'co', nullif(att_name(p_org, k.asked_by), ''),
         's', case when k.state = 'no' and not v_admin then 'open' else k.state end, 'by', case when k.state = 'yes' or v_admin then nullif(att_name(p_org, k.done_by), '') end, 'at', case when k.state = 'yes' or v_admin then k.done_at end)) as j
      from attendance_asks k join attendance a on a.id = k.entry_id join athletes t on t.id = a.athlete_id
     where k.org_id = p_org and k.side = 'family' and a.day >= att_today() - 7 and (v_admin or k.asked_by = me) order by coalesce(k.done_at, k.at) desc limit 60) q), '[]'::jsonb) end);
end $$;

-- ---------------------------------------------------------------------
-- 6) Connecting to a coach
-- ---------------------------------------------------------------------
create or replace function public.my_coaches(p_org uuid, p_athlete uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_athlete is null or p_athlete not in (select linked_athletes()) or not exists (select 1 from athletes x where x.id = p_athlete and x.org_id = p_org) then
    raise exception 'you can see only your own or your child''s coaches' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', m.user_id, 'n', btrim(m.display_name), 'r', m.role,
       's', case when m.role in ('Owner','Organization Admin') then 'always' when m.user_id in (select att_coaches(p_org, p_athlete)) then 'yes'
                 when exists (select 1 from coach_requests r where r.athlete_id = p_athlete and r.coach_id = m.user_id and r.state = 'open') then 'open' else 'no' end)) order by m.role, m.display_name)
    from org_members m where m.org_id = p_org and m.status = 'Active' and btrim(coalesce(m.display_name, '')) <> '' and m.role in ('Owner','Organization Admin','Head Coach','Coach','Sport Scientist','Trainer','Assistant','Physio')), '[]'::jsonb);
end $$;
-- p_back: take the request back
create or replace function public.coach_ask(p_org uuid, p_athlete uuid, p_coach uuid, p_back boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if p_athlete is null or p_athlete not in (select linked_athletes()) or not exists (select 1 from athletes x where x.id = p_athlete and x.org_id = p_org and x.deleted_at is null) then
    raise exception 'you can do this only for yourself or your child' using errcode = '42501'; end if;
  if coalesce(p_back, false) then update coach_requests set state = 'back', done_by = auth.uid(), done_at = now() where athlete_id = p_athlete and coach_id = p_coach and state = 'open'; return jsonb_build_object('ok', true, 's', 'no'); end if;
  if not exists (select 1 from org_members m where m.org_id = p_org and m.user_id = p_coach and m.status = 'Active' and m.role in ('Head Coach','Coach','Sport Scientist','Trainer','Assistant','Physio')) then
    raise exception 'this coach is not in your academy' using errcode = '22023'; end if;
  if p_coach in (select att_coaches(p_org, p_athlete)) then return jsonb_build_object('ok', true, 's', 'yes'); end if;
  if (select count(*) from coach_requests r where r.athlete_id = p_athlete and r.at > now() - interval '1 day') >= 8 then return jsonb_build_object('ok', false, 'why', 'many'); end if;
  insert into coach_requests (org_id, athlete_id, coach_id, by_user) values (p_org, p_athlete, p_coach, auth.uid()) on conflict do nothing returning id into v;
  if v is not null then perform att_ask_ring('join', p_org, null, v); end if;
  return jsonb_build_object('ok', true, 's', 'open');
end $$;
create or replace function public.coach_ask_decide(p_id uuid, p_ok boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r coach_requests;
begin
  select * into r from coach_requests where id = p_id for update;
  if not found or p_ok is null or r.org_id not in (select staff_orgs()) or not (r.coach_id = auth.uid() or r.org_id in (select admin_orgs())) then
    raise exception 'only this coach, the Owner or an Organization Admin can accept' using errcode = '42501'; end if;
  if r.by_user = auth.uid() then raise exception 'you asked for this yourself: somebody else has to accept it' using errcode = '42501'; end if;
  if r.state <> 'open' then return jsonb_build_object('ok', false, 'why', 'done'); end if;
  update coach_requests set state = case when p_ok then 'yes' else 'no' end, done_by = auth.uid(), done_at = now() where id = p_id;
  if p_ok and not exists (select 1 from coach_assignments c where c.coach_id = r.coach_id and c.athlete_id = r.athlete_id and c.status = 'Active') then
    insert into coach_assignments (org_id, coach_id, athlete_id, notes) values (r.org_id, r.coach_id, r.athlete_id, 'Asked by the athlete or parent'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- 7) Changed functions
-- ---------------------------------------------------------------------
-- changed (file 85): every login of an open academy may switch its bells on, not only Owner and Organization Admin.
-- What a device hears is still decided at the moment of sending (bell_who, bell_for).
create or replace function public.bell_me(out ok boolean, out owner boolean)
language sql stable security definer set search_path = public as $$
  select count(*) > 0, coalesce(bool_or(role = 'Owner'), false) from real_memberships() where role <> 'Viewer'
$$;
create or replace function public.bell_info() returns jsonb
language plpgsql security definer set search_path = public as $$
declare m record; s bell_server;
begin
  select * into m from bell_me();
  if not m.ok then return jsonb_build_object('ok', false); end if;
  select * into s from bell_server;
  if s.vapid_pub is null then perform bell_kick(); end if;                       -- the function makes the key pair the first time
  return jsonb_build_object('ok', true, 'key', s.vapid_pub, 'fcm', s.fcm, 'owner', m.owner, 'boss', is_platform_owner(), 'asks', true);
end $$;
create or replace function public.bell_save(p_kind text, p_address text, p_p256dh text default '', p_auth text default '', p_label text default '', p_set jsonb default '{}', p_old text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m record; d bell_devices; v_sid uuid;
begin
  select * into m from bell_me();
  if me is null or not m.ok then raise exception 'sign in to a BIOMOTOR account first' using errcode = '42501'; end if;
  if p_kind = 'web' then       -- only the push services of the browsers: the server never sends anywhere else
    if length(coalesce(p_address, '')) not between 40 and 1200
       or p_address !~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[A-Za-z0-9_.~:/?=&%+-]+$'
       or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{87}$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{22}$' then raise exception 'this browser gave no usable push address' using errcode = '22023'; end if;
  elsif p_kind = 'fcm' then
    if length(coalesce(p_address, '')) not between 60 and 1200 or p_address !~ '^[A-Za-z0-9_:-]+$' then raise exception 'this phone gave no usable push address' using errcode = '22023'; end if;
  else raise exception 'unknown device' using errcode = '22023'; end if;
  begin v_sid := nullif(auth.jwt()->>'session_id', '')::uuid; exception when others then v_sid := null; end;
  delete from bell_devices where (address = p_address and user_id <> me) or (p_old is not null and p_old <> p_address and address = p_old and user_id = me);
  insert into bell_devices as b (user_id, kind, address, p256dh, auth, label, session_id, on_all, on_athlete, on_coach, on_backup, on_ask)
  values (me, p_kind, p_address, case when p_kind = 'web' then p_p256dh else '' end, case when p_kind = 'web' then p_auth else '' end, left(regexp_replace(coalesce(p_label, ''), '[^A-Za-z0-9 ._-]', '', 'g'), 40), v_sid,
          coalesce((p_set->>'all')::boolean, true), coalesce((p_set->>'athlete')::boolean, true), coalesce((p_set->>'coach')::boolean, true), m.owner and coalesce((p_set->>'backup')::boolean, is_platform_owner()), coalesce((p_set->>'ask')::boolean, true))
  on conflict (address) do update set p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, session_id = excluded.session_id, seen_at = now(), lost_at = null, fails = 0,
          on_all = coalesce((p_set->>'all')::boolean, b.on_all), on_athlete = coalesce((p_set->>'athlete')::boolean, b.on_athlete), on_coach = coalesce((p_set->>'coach')::boolean, b.on_coach),
          on_backup = m.owner and coalesce((p_set->>'backup')::boolean, b.on_backup), on_ask = coalesce((p_set->>'ask')::boolean, b.on_ask)
  returning * into d;
  delete from bell_devices where user_id = me and id not in (select id from bell_devices where user_id = me order by seen_at desc limit 10);
  return jsonb_build_object('ok', true, 'all', d.on_all, 'athlete', d.on_athlete, 'coach', d.on_coach, 'backup', d.on_backup, 'ask', d.on_ask, 'n', (select count(*) from bell_devices where user_id = me));
end $$;
create or replace function public.bell_test(p_address text, p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d bell_devices;
begin
  select * into d from bell_devices where address = p_address and user_id = auth.uid();
  if not found then return jsonb_build_object('ok', false, 'why', 'off'); end if;
  if p_kind is null or p_kind not in ('athlete','coach','backup','ask') then raise exception 'unknown bell' using errcode = '22023'; end if;
  if (select count(*) from bell_events e join bell_devices x on x.id = e.device_id where x.user_id = auth.uid() and e.at > now() - interval '10 minutes') >= 10 then return jsonb_build_object('ok', false, 'why', 'many'); end if;
  insert into bell_events (kind, device_id, due_at) values (p_kind, d.id, now() + interval '15 seconds');
  perform bell_kick();
  return jsonb_build_object('ok', true, 'in', 15);
end $$;
-- changed (file 86): + the four new kinds. On Android they use the channel "Athlete attendance", because its sound is already in the app.
create or replace function public.bell_take(p_key text, p_fcm boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s bell_server; v_ids bigint[]; v_jobs jsonb; v_today date := att_today();
begin
  select * into s from bell_server;
  if p_key is null or s.key is null or p_key <> s.key then return null; end if;
  if s.fcm is distinct from coalesce(p_fcm, false) then update bell_server set fcm = coalesce(p_fcm, false) where one; end if;       -- 86: with "where"
  if s.vapid_pub is null then return jsonb_build_object('vapid', null, 'jobs', '[]'::jsonb); end if;
  with q as (select id from bell_events where done_at is null and due_at <= now() and tries < 3 and (taken_at is null or taken_at < now() - interval '3 minutes') order by id limit 500 for update skip locked),
       u as (update bell_events e set taken_at = now(), tries = e.tries + 1 from q where e.id = q.id returning e.id)
  select coalesce(array_agg(id), '{}') into v_ids from u;

  with e as (select * from bell_events where id = any (v_ids)),
  -- one message for one device and one kind, however many people checked in at the same moment
  m as (
    select w.device_id, e.kind, e.org_id, false as test, count(distinct e.entry_id) as n, array_agg(e.id) as ids, null::uuid as one, null::uuid as usr
      from e join attendance a on a.id = e.entry_id and a.status <> 'none' cross join lateral bell_who(e.kind, e.org_id) w
     where e.kind in ('athlete','coach') and e.device_id is null and w.user_id is distinct from e.actor group by 1, 2, 3
    union all
    select w.device_id, e.kind, null, false, 1, array_agg(e.id), null, null from e cross join lateral bell_who('backup', null) w where e.kind = 'backup' and e.device_id is null group by 1, 2
    union all
    select e.device_id, e.kind, null, true, 1, array_agg(e.id), null, null from e where e.device_id is not null group by 1, 2
    union all    -- 87: approvals and connections
    select w.device_id, e.kind, e.org_id, false, count(distinct coalesce(e.entry_id, e.ref)), array_agg(e.id), (array_agg(coalesce(e.entry_id, e.ref)))[1], (array_agg(w.user_id))[1]
      from e cross join lateral bell_for(e.kind, e.org_id, e.entry_id, e.ref) w where e.kind in ('ask','own','said','join') and e.device_id is null and w.user_id is distinct from e.actor group by 1, 2, 3
  ), t as (
    select m.*, d.kind as via, d.address, d.p256dh, d.auth, o.name as org,
      (select count(*) from org_members x join organizations y on y.id = x.org_id and y.status in ('Trial','Active') where x.user_id = d.user_id and x.status = 'Active' and x.role in ('Owner','Organization Admin')) as orgs,
      case when m.kind = 'athlete' then (select count(distinct a.athlete_id) from attendance a where a.org_id = m.org_id and a.day = v_today and a.athlete_id is not null and a.check_by is not null and a.status in ('present','late'))
           when m.kind = 'coach' then (select count(distinct a.staff_id) from attendance a where a.org_id = m.org_id and a.day = v_today and a.staff_id is not null and a.check_by = a.staff_id and a.status in ('present','late')) end as today
      from m join bell_devices d on d.id = m.device_id left join organizations o on o.id = m.org_id)
  select coalesce(jsonb_agg(jsonb_build_object('d', t.device_id, 'k', case when t.via = 'fcm' and t.kind in ('ask','own','said','join') then 'athlete' else t.kind end, 'via', t.via, 'a', t.address, 'p', t.p256dh, 's', t.auth, 'ids', to_jsonb(t.ids),
      'ttl', case when t.test then 120 when t.kind = 'backup' then 86400 when t.kind = 'ask' then 180 else 43200 end,
      'title', case when t.test then 'Test: ' else '' end || case t.kind when 'athlete' then 'Athlete attendance' when 'coach' then 'Coach attendance' when 'ask' then 'Approve attendance' when 'own' then 'Attendance to approve' when 'said' then 'Attendance answered' when 'join' then 'Coach connection' else 'BIOMOTOR backup' end
               || case when t.orgs > 1 and t.org is not null then ' · ' || left(t.org, 40) else '' end,
      'body', case when t.test then 'This is how this bell rings when BIOMOTOR is closed.'
                   when t.kind in ('ask','own','said','join') then att_ask_text(t.kind, t.n::integer, t.one, t.usr)
                   when t.kind = 'backup' then 'It is Sunday. Take the weekly backup: Settings, Danger Zone, Export All Data.'
                   else t.n || case t.kind when 'athlete' then case when t.n = 1 then ' athlete' else ' athletes' end else case when t.n = 1 then ' coach' else ' coaches' end end || ' marked attendance.'
                        || case when t.today > t.n then ' ' || t.today || ' today.' else '' end end,
      'go', case when t.kind = 'backup' then 'backup' when t.kind = 'ask' then 'my-attendance' when t.kind in ('own','said','join') then 'approvals' else 'attendance' end)), '[]'::jsonb) into v_jobs from t;
  -- nobody to tell any more (switched off or removed meanwhile): finished
  update bell_events e set done_at = now() where e.id = any (v_ids) and not exists (select 1 from jsonb_array_elements(v_jobs) j where j->'ids' @> to_jsonb(e.id));
  return jsonb_build_object('vapid', jsonb_build_object('pub', s.vapid_pub, 'priv', s.vapid_priv), 'jobs', v_jobs,
    'next', (select ceil(extract(epoch from min(due_at) - now())) from bell_events where done_at is null and taken_at is null and due_at > now() and due_at < now() + interval '30 seconds'));
end $$;
-- changed (file 75): + the decision about an own mark, and if an approval is open
create or replace function public.att_my(p_org uuid, p_athlete uuid, p_from date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_athlete is null or p_athlete not in (select linked_athletes()) then raise exception 'you can see only your own or your child''s attendance' using errcode = '42501'; end if;
  return jsonb_build_object('today', att_today(), 'rows', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', a.id, 'd', a.day, 't', nullif(a.title, ''), 'st', a.status,
      'by', case when a.source = 'mark' then nullif(att_name(p_org, a.marked_by), '') end, 'ci', a.check_at, 'an', a.answer, 'q', a.day >= att_today() - 31 and a.check_at is null and a.source <> 'self',
      'ph', p.state, 'pn', case when p.state = 'no' then nullif(p.note, '') end, 'own', case when a.source = 'self' and a.check_at is null then true end,
      'vd', case when a.source = 'self' then a.verdict end, 'vn', case when a.source = 'self' then nullif(a.verdict_note, '') end, 'ask', (select k.state from attendance_asks k where k.entry_id = a.id))) order by a.day desc, a.marked_at desc)
    from attendance a left join attendance_photos p on p.entry_id = a.id where a.org_id = p_org and a.athlete_id = p_athlete and a.day >= greatest(p_from, att_today() - 400) and a.status <> 'none'), '[]'::jsonb),
    'totals', coalesce((select jsonb_agg(jsonb_build_object('m', to_char(m.month, 'YYYY-MM'), 'p', m.present, 'l', m.late, 'ab', m.absent, 'e', m.excused) order by m.month desc)
      from attendance_months m where m.org_id = p_org and m.athlete_id = p_athlete), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 8) Who may call what, and the clock
-- ---------------------------------------------------------------------
revoke all on function public.att_family(uuid,uuid), public.att_coaches(uuid,uuid), public.bell_for(text,uuid,uuid,uuid), public.att_ask_ring(text,uuid,uuid,uuid), public.att_ask_text(text,integer,uuid,uuid), public.att_ask_sync(), public.att_ask_remind(),
  public.att_self(uuid,uuid,date,text,text), public.att_ask_decide(uuid,boolean,text), public.att_inbox(uuid), public.my_coaches(uuid,uuid), public.coach_ask(uuid,uuid,uuid,boolean), public.coach_ask_decide(uuid,boolean) from public, anon, authenticated;
grant execute on function public.att_self(uuid,uuid,date,text,text), public.att_ask_decide(uuid,boolean,text), public.att_inbox(uuid), public.my_coaches(uuid,uuid), public.coach_ask(uuid,uuid,uuid,boolean), public.coach_ask_decide(uuid,boolean) to authenticated;
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'bm-attendance-approval';
  perform cron.schedule('bm-attendance-approval', '* * * * *', 'select public.att_ask_remind()');
end $$;
commit;
select 'Done: attendance approval is ready.' as result;
