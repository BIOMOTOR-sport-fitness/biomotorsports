-- =====================================================================
-- 75_attendance_photo.sql  (Dec 25 – check-in with a camera photo, place and time; approval by the Owner / organization)
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 73_attendance.sql.
-- Safe to run twice. Deletes nothing. Adds 4 tables, one private Storage bucket ("attendance-photos") with its rules and
-- 15 functions, and replaces 8 functions of file 73 (marked "changed" below).
--
-- HOW A PHOTO CHECK-IN WORKS
--   1) att_photo_open  : the server checks who is asking and gives a ticket (10 minutes, one photo) and its own time.
--   2) the app opens the camera (never the gallery), writes place and time on the picture and uploads it under the ticket's
--      number. The Storage rules accept only that one file name, from that one login, while the ticket is open.
--   3) att_photo_send  : the server checks that the file is really there, keeps its own time and the place, makes the entry.
--   4) the Owner and the Organization Admins see it (att_photo_wait) and approve it or not (att_photo_decide).
--
-- WHO MAY SEND  : the athlete's own login, a parent for their child, a coach for athletes they may mark, a coach for themselves.
-- WHO APPROVES  : Owner and Organization Admin. Nobody approves a photo they sent or a photo of themselves.
-- WHO SEES the picture and the exact place: the Owner and the Organization Admins, the athlete, their parent; a coach their own.
--                 Other staff only see "waiting for approval / approved / not approved".
-- WHAT COUNTS   : an own check-in (photo, or a coach's "I am here") counts as present only after somebody agrees with it.
--                 A mark made by a coach counts as before; an approved photo makes it "verified".
--                 The Owner's own check-in has nobody above it: it counts, as "one person's word".
-- UNDER 18      : no parent permission is needed (decided by the BIOMOTOR Owner on Dec 25). The switch is in
--                 attendance_settings.minor_need_parent: when an academy turns it on, the server refuses a photo of an athlete
--                 under 18 (or without a date of birth) until a parent has allowed it.
-- STORAGE       : a picture is about 50 to 90 KB (the bucket refuses more than 200 KB). The picture and the exact place are
--                 removed 30 days after the decision (7, 30 or 90, set by the academy), and with every clean-up. SQL cannot
--                 remove a stored file, so the app of an Owner / Organization Admin removes the files named by att_photo_trash.
-- WHAT IT CANNOT PROVE: a phone can be given a false place by a special app, and a camera can be held in front of another
--                 photo. The place is what the phone says; the time is the server's. That is why a person approves.
-- Rollback: see the last lines of this file.
-- =====================================================================
do $$ begin
  if to_regclass('public.attendance') is null or to_regprocedure('public.att_eval(uuid,date,date,boolean)') is null then
    raise exception 'Run 73_attendance.sql first. Nothing was changed.'; end if;
  if to_regprocedure('public.athlete_is_adult(uuid)') is null then raise exception 'Run 2_rules.sql first. Nothing was changed.'; end if;
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then raise exception 'Storage is not set up on this project. Nothing was changed.'; end if;
  if not exists (select 1 from pg_roles where rolname = current_user and (rolbypassrls or rolsuper)) then
    raise exception 'Run this in the Supabase SQL Editor (role postgres). Nothing was changed.'; end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Tables. No direct reads or writes: the app uses only the functions below.
-- ---------------------------------------------------------------------
create table if not exists public.attendance_settings (
  org_id            uuid primary key references public.organizations (id) on delete cascade,
  photo_on          boolean not null default true,
  minor_need_parent boolean not null default false,          -- under 18: only after a parent allowed it
  keep_days         integer not null default 30 check (keep_days in (7, 30, 90)),
  places            jsonb not null default '[]'::jsonb,       -- training places: [{n: name, lat, lng, r: metres around it}]
  changed_by        uuid,
  changed_at        timestamptz
);
create table if not exists public.attendance_consents (
  athlete_id uuid primary key,
  org_id     uuid not null,
  allowed    boolean not null,
  by_user    uuid not null,
  at         timestamptz not null default now(),
  foreign key (org_id, athlete_id) references public.athletes (org_id, id) on delete cascade
);
create table if not exists public.attendance_tickets (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations (id) on delete cascade,
  user_id    uuid not null,
  athlete_id uuid,
  staff_id   uuid,
  slot       text not null default '',
  at         timestamptz not null default now(),
  used       boolean not null default false
);
create index if not exists attendance_tickets_user on public.attendance_tickets (user_id, at);
-- the newest photo of an entry
create table if not exists public.attendance_photos (
  entry_id   uuid primary key references public.attendance (id) on delete cascade,
  org_id     uuid not null,
  path       text unique,                                     -- file in the bucket; empty after it was removed
  bytes      integer,
  at         timestamptz not null default now(),              -- server time it arrived
  opened_at  timestamptz,                                     -- server time the camera was opened
  loc        text not null check (loc in ('ok','denied','off','none')),   -- ok / not allowed / switched off or not found / not possible here
  lat        double precision,
  lng        double precision,
  acc        integer,                                         -- metres, as the phone says
  place      text not null default '',                        -- nearest training place of the academy
  dist       integer,                                         -- metres to it
  inside     boolean,
  sent_by    uuid not null,
  tries      integer not null default 1,
  state      text not null default 'wait' check (state in ('wait','ok','no')),
  by_user    uuid,
  decided_at timestamptz,
  note       text not null default '',
  removed_at timestamptz
);
create index if not exists attendance_photos_wait on public.attendance_photos (org_id, at) where state = 'wait';

do $$
declare t text;
begin
  foreach t in array array['attendance_settings','attendance_consents','attendance_tickets','attendance_photos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;
-- the story of an entry also tells about its photo
alter table public.attendance_log drop constraint if exists attendance_log_action_check;
alter table public.attendance_log add constraint attendance_log_action_check check (action in ('change','checkin','answer','verdict','photo'));

-- ---------------------------------------------------------------------
-- 2) Small helpers
-- ---------------------------------------------------------------------
-- nearest training place of the academy and whether the phone was there (its own inaccuracy is allowed, up to 150 m)
create or replace function public.att_place(p_org uuid, p_lat double precision, p_lng double precision, p_acc integer, out place text, out dist integer, out inside boolean)
language sql stable security definer set search_path = public as $$
  select q.n, q.d::integer, q.d <= q.r + least(coalesce(p_acc, 0), 150)
    from (select x->>'n' as n, (x->>'r')::numeric as r,
                 2 * 6371000 * asin(sqrt(least(1, power(sin(radians((x->>'lat')::float8 - p_lat) / 2), 2)
                   + cos(radians(p_lat)) * cos(radians((x->>'lat')::float8)) * power(sin(radians((x->>'lng')::float8 - p_lng) / 2), 2)))) as d
            from attendance_settings s, jsonb_array_elements(s.places) x where s.org_id = p_org and p_lat is not null and p_lng is not null) q
   order by q.d limit 1
$$;

-- who is asking? 'staff' = marks this person, 'own' = the athlete, their parent, or a coach about themselves, '' = not allowed
create or replace function public.att_photo_as(p_org uuid, p_athlete uuid, p_staff uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when (p_athlete is null) = (p_staff is null) or p_org is null then ''
    when p_staff is not null then case when p_staff = auth.uid() and p_org in (select staff_orgs()) then 'own' else '' end
    when not exists (select 1 from athletes a where a.id = p_athlete and a.org_id = p_org and a.deleted_at is null) then ''
    when p_org in (select staff_orgs()) and p_athlete in (select editable_athletes()) then 'staff'
    when p_athlete in (select linked_athletes()) then 'own' else '' end
$$;

-- why a photo is not possible now ('' = it is possible)
create or replace function public.att_photo_why(p_org uuid, p_athlete uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when not coalesce((select photo_on from attendance_settings where org_id = p_org), true) then 'off'
    when p_athlete is null then ''
    when exists (select 1 from athletes a where a.id = p_athlete and a.status = 'Inactive') then 'inactive'
    when coalesce((select minor_need_parent from attendance_settings where org_id = p_org), false) and not athlete_is_adult(p_athlete)
     and not coalesce((select allowed from attendance_consents where athlete_id = p_athlete), false) then 'parent'
    else '' end
$$;

-- ---------------------------------------------------------------------
-- 3) The bucket: private, 200 KB, JPG only. File name: <academy>/<ticket>.jpg
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attendance-photos', 'attendance-photos', false, 204800, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.att_photo_file(p_name text, p_do text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare o uuid; t uuid;
begin
  if auth.uid() is null or coalesce(p_name, '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$' then return false; end if;
  o := split_part(p_name, '/', 1)::uuid; t := replace(split_part(p_name, '/', 2), '.jpg', '')::uuid;
  if p_do = 'add' then      -- only the login that holds the open ticket
    return exists (select 1 from attendance_tickets k where k.id = t and k.org_id = o and k.user_id = auth.uid() and not k.used and k.at > now() - interval '10 minutes');
  elsif p_do = 'see' then
    return o in (select admin_orgs())
        or exists (select 1 from attendance_tickets k where k.id = t and k.org_id = o and k.user_id = auth.uid() and not k.used and k.at > now() - interval '10 minutes')   -- the sender, until it is sent
        or exists (select 1 from attendance_photos p join attendance a on a.id = p.entry_id
                    where p.path = p_name and (a.athlete_id in (select linked_athletes()) or (a.staff_id = auth.uid() and a.org_id in (select my_orgs()))));
  elsif p_do = 'remove' then   -- only files that no entry uses any more, and not one that is just being sent
    return o in (select admin_orgs()) and not exists (select 1 from attendance_photos p where p.path = p_name)
       and not exists (select 1 from attendance_tickets k where k.id = t and not k.used and k.at > now() - interval '15 minutes');
  end if;
  return false;
end $$;
drop policy if exists "attendance-photos: add"    on storage.objects;
drop policy if exists "attendance-photos: see"    on storage.objects;
drop policy if exists "attendance-photos: remove" on storage.objects;
create policy "attendance-photos: add" on storage.objects for insert to authenticated
  with check (bucket_id = 'attendance-photos' and public.att_photo_file(name, 'add'));
create policy "attendance-photos: see" on storage.objects for select to authenticated
  using (bucket_id = 'attendance-photos' and public.att_photo_file(name, 'see'));
create policy "attendance-photos: remove" on storage.objects for delete to authenticated
  using (bucket_id = 'attendance-photos' and public.att_photo_file(name, 'remove'));
-- no update rule: a file is never overwritten

-- ---------------------------------------------------------------------
-- 4) Real or fake: changed (file 73). An own check-in waits until somebody agrees and is not counted before that;
--    the place and time of a photo are told only to the people who approve.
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
      -- an own check-in (a photo from the athlete's / parent's login, or a coach about themselves) counts only after somebody agrees
      (e.source = 'self' and ((e.athlete_id is not null and e.check_at is null) or (e.staff_id is not null and e.marked_by = e.staff_id))) as own,
      exists (select 1 from org_members m where m.org_id = p_org and m.user_id = e.staff_id and m.role = 'Owner') as boss,
      array_remove(array[
        case when e.athlete_id is not null and e.pres and e.check_at is not null and not e.check_same and ph.day is null then 'code' end,
        case when e.staff_id is not null and e.pres and e.check_at is not null and e.marked_by is distinct from e.staff_id then 'own' end,
        case when e.staff_id is not null and e.pres and backed.day is not null then 'athletes' end,
        case when not (e.source = 'self' and e.athlete_id is not null and e.check_at is null) and (e.answer = 'there' and e.pres) or (e.answer = 'not' and not e.pres) then 'said' end,
        case when e.pres and e.live_at is not null then 'live' end], null) as ev,
      array_remove(array[
        case when p_admin and ((e.answer = 'not' and e.pres) or (e.answer = 'there' and not e.pres)) then 'said_no' end,
        case when not e.pres and e.check_at is not null then 'came' end,
        case when not e.pres and e.live_at is not null then 'joined' end,
        case when not e.pres and p.state <> 'no' then 'photo_in' end,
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
        case when e.changes > 0 then 'changed' end,
        -- place and time of the photo: only for the people who approve
        case when p_admin and p.state <> 'no' and p.loc <> 'ok' then 'no_loc' end,
        case when p_admin and p.state <> 'no' and p.loc = 'ok' and p.inside is false then 'far' end,
        case when p_admin and p.state <> 'no' and p.loc = 'ok' and p.acc > 300 then 'weak_loc' end,
        case when p_admin and p.state <> 'no' and e.starts_at is not null and p.at < e.starts_at - interval '60 minutes' then 'photo_early' end], null) as nt
    from e
    left join ph on ph.day = e.day and ph.check_phone = e.check_phone and e.athlete_id is not null
    left join off on off.day = e.day and off.staff_id = e.marked_by and e.athlete_id is not null
    left join backed on backed.day = e.day and backed.check_coach = e.staff_id
    left join attendance_photos p on p.entry_id = e.id
  )
  select f.id,
    case when f.verdict = 'fake' then 'fake' when f.verdict = 'real' then 'ok'
         when f.own and cardinality(f.ev) = 0 and not f.boss then 'wait'
         when cardinality(f.hard) > 0 then 'check' when cardinality(f.ev) > 0 then 'ok'
         when cardinality(f.soft) > 0 then 'check' else 'one' end,
    f.ev, f.hard || f.soft, f.nt
  from f
$$;

-- changed: + the state of the photo
create or replace function public.att_json(a public.attendance, p_lv text, p_ev text[], p_fl text[], p_nt text[], p_admin boolean) returns jsonb
language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object('id', a.id, 'a', a.athlete_id, 's', a.staff_id, 'd', a.day, 'sl', nullif(a.slot, ''), 't', nullif(a.title, ''),
    'st', a.status, 'src', nullif(a.source, 'mark'), 'by', a.marked_by, 'at', a.marked_at, 'dv', a.device_at, 'b', nullif(a.bulk, false),
    'n', nullif(a.changes, 0), 'cb', a.changed_by, 'ca', a.changed_at, 'ci', a.check_at, 'cy', a.check_by, 'li', a.live_at, 'cc', a.check_coach,
    'an', case when p_admin or a.staff_id = auth.uid() then a.answer end, 'v', a.verdict, 'vb', a.verdict_by, 'vn', nullif(a.verdict_note, ''),
    'ph', (select p.state from attendance_photos p where p.entry_id = a.id),
    'lv', p_lv, 'ev', nullif(p_ev, '{}'), 'fl', nullif(p_fl, '{}'), 'nt', nullif(p_nt, '{}')))
$$;

-- ---------------------------------------------------------------------
-- 5) Sending a photo
-- ---------------------------------------------------------------------
create or replace function public.att_photo_open(p_org uuid, p_athlete uuid default null, p_staff uuid default null, p_slot text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_as text := att_photo_as(p_org, p_athlete, p_staff); v_why text; v_slot text := case when p_staff is not null then '' else coalesce(p_slot, '') end; v_id uuid; v_t text; v_state text; v_tries integer;
begin
  if v_as = '' then raise exception 'you can send a photo only for yourself, your child, or an athlete you coach' using errcode = '42501'; end if;
  if v_slot !~ '^$|^(cal|co):[A-Za-z0-9_.-]{1,80}$' then raise exception 'unknown session' using errcode = '22023'; end if;
  v_why := att_photo_why(p_org, p_athlete);
  if v_why = '' then
    select p.state, p.tries into v_state, v_tries from attendance a join attendance_photos p on p.entry_id = a.id
     where a.org_id = p_org and a.day = att_today() and a.slot = v_slot and (a.athlete_id = p_athlete or a.staff_id = p_staff) and a.status <> 'none';
    v_why := case when v_state = 'ok' then 'done' when v_tries >= 3 then 'many'
                  when (select count(*) from attendance_tickets k where k.user_id = auth.uid() and k.at > now() - interval '1 hour' and (k.athlete_id = p_athlete or k.staff_id = p_staff)) >= 10 then 'wait' else '' end;
  end if;
  if v_why <> '' then return jsonb_build_object('ok', false, 'why', v_why); end if;
  if v_slot <> '' then select q.title into v_t from att_slot(p_org, v_slot, att_today()) q; if v_t = '' then v_slot := ''; end if; end if;   -- a session the server does not know: the whole day
  delete from attendance_tickets where at < now() - interval '2 days';
  insert into attendance_tickets (org_id, user_id, athlete_id, staff_id, slot) values (p_org, auth.uid(), p_athlete, p_staff, v_slot) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'path', p_org::text || '/' || v_id::text || '.jpg', 'now', now(), 't', coalesce(v_t, ''),
    'name', case when p_athlete is not null then (select name from athletes where id = p_athlete) else att_name(p_org, p_staff) end,
    'again', v_state = 'wait', 'keep', coalesce((select keep_days from attendance_settings where org_id = p_org), 30));
end $$;

-- the name of the training place, to write it on the picture
create or replace function public.att_photo_where(p_ticket uuid, p_lat double precision, p_lng double precision, p_acc double precision) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('place', q.place, 'dist', q.dist, 'inside', q.inside)
    from attendance_tickets k, att_place(k.org_id, p_lat, p_lng, least(p_acc, 1e6)::integer) q
   where k.id = p_ticket and k.user_id = auth.uid() and not k.used and k.at > now() - interval '10 minutes'
$$;

create or replace function public.att_photo_send(p_ticket uuid, p_loc text, p_lat double precision default null, p_lng double precision default null, p_acc double precision default null, p_phone text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); k attendance_tickets; a attendance; p attendance_photos; v_as text; v_why text; v_path text; v_bytes integer; v_phone text := left(coalesce(p_phone, ''), 40);
  v_place text; v_dist integer; v_in boolean; v_loc text; v_t text; v_start timestamptz; v_auto boolean; v_was text; v_acc integer; v_own boolean;
begin
  select * into k from attendance_tickets where id = p_ticket and user_id = me for update;
  if not found then raise exception 'open the camera again' using errcode = '42501'; end if;
  if k.used then return jsonb_build_object('ok', false, 'why', 'used'); end if;
  if k.at < now() - interval '10 minutes' or (k.at at time zone 'Asia/Kolkata')::date <> att_today() then return jsonb_build_object('ok', false, 'why', 'old'); end if;
  v_as := att_photo_as(k.org_id, k.athlete_id, k.staff_id);
  if v_as = '' then raise exception 'you can send a photo only for yourself, your child, or an athlete you coach' using errcode = '42501'; end if;
  v_why := att_photo_why(k.org_id, k.athlete_id); if v_why <> '' then return jsonb_build_object('ok', false, 'why', v_why); end if;
  v_path := k.org_id::text || '/' || k.id::text || '.jpg'; v_own := v_as = 'own';
  select case when o.metadata->>'size' ~ '^\d{1,9}$' then (o.metadata->>'size')::integer else 0 end into v_bytes from storage.objects o where o.bucket_id = 'attendance-photos' and o.name = v_path;
  if not found then return jsonb_build_object('ok', false, 'why', 'nofile'); end if;
  -- the place is what the phone says: kept only when it is a real position
  v_loc := case when p_loc in ('ok','denied','off','none') then p_loc else 'none' end;
  if v_loc = 'ok' and not coalesce(p_lat between -90 and 90 and p_lng between -180 and 180 and p_acc >= 0 and not (p_lat = 0 and p_lng = 0), false) then v_loc := 'none'; end if;
  if v_loc = 'ok' then v_acc := least(p_acc, 1e6)::integer; select q.place, q.dist, q.inside into v_place, v_dist, v_in from att_place(k.org_id, p_lat, p_lng, v_acc) q; end if;
  -- nobody stands above the Owner, and an approver who takes the athlete's photo has seen the athlete
  v_auto := case when v_own then k.staff_id = me and exists (select 1 from org_members m where m.org_id = k.org_id and m.user_id = me and m.role = 'Owner' and m.status = 'Active') else k.org_id in (select admin_orgs()) end;

  select q.title, q.starts_at into v_t, v_start from att_slot(k.org_id, k.slot, att_today()) q;
  insert into attendance (org_id, athlete_id, staff_id, day, slot, title, starts_at, status, source, marked_by, phone, check_at, check_by, check_phone)
  values (k.org_id, k.athlete_id, k.staff_id, att_today(), k.slot, coalesce(v_t, ''), v_start, 'present', case when v_own then 'self' else 'mark' end, me, v_phone,
          case when k.staff_id is not null then now() end, case when v_own then me end, case when v_own then v_phone else '' end)
  on conflict do nothing returning * into a;
  if a.id is null then
    select * into a from attendance t where t.org_id = k.org_id and t.day = att_today() and t.slot = k.slot and (t.athlete_id = k.athlete_id or t.staff_id = k.staff_id) for update;
    select * into p from attendance_photos where entry_id = a.id for update;
    if a.status <> 'none' and p.state = 'ok' then return jsonb_build_object('ok', false, 'why', 'done'); end if;
    if a.status <> 'none' and p.tries >= 3 then return jsonb_build_object('ok', false, 'why', 'many'); end if;
    if a.verdict is not null and p.state is distinct from 'no' and not v_auto and not v_own then return jsonb_build_object('ok', false, 'why', 'decided'); end if;   -- the Owner decided this entry
    v_was := a.status;
    if a.status = 'none' or (p.state = 'no' and a.source = 'self') then        -- taken back, or the photo before was not approved: start again
      update attendance set status = 'present', source = case when v_own then 'self' else 'mark' end, marked_by = me, marked_at = now(), phone = v_phone, device_at = null, bulk = false,
             check_at = case when k.staff_id is not null then now() else check_at end, check_by = case when v_own then me else check_by end, check_phone = case when v_own then v_phone else check_phone end,
             verdict = null, verdict_by = null, verdict_at = null, verdict_note = '' where id = a.id;
    elsif v_own then                                                           -- a coach marked it: that mark and any decision stay, the photo stands beside it
      update attendance set check_at = case when k.staff_id is not null then coalesce(check_at, now()) else check_at end, check_by = coalesce(check_by, me), check_phone = case when check_phone = '' then v_phone else check_phone end where id = a.id;
    else                                                                       -- the coach takes the photo: that is the coach's mark "present"
      update attendance set status = case when status in ('present','late') then status else 'present' end, source = 'mark', marked_by = me, phone = v_phone,
             marked_at = case when source <> 'mark' then now() else marked_at end, changes = changes + case when status in ('present','late') then 0 else 1 end,
             changed_by = case when status in ('present','late') then changed_by else me end, changed_at = case when status in ('present','late') then changed_at else now() end,
             -- after "not approved" the day stays uncounted until somebody approves the new photo
             verdict = case when v_auto and verdict = 'fake' then null else verdict end, verdict_by = case when v_auto and verdict = 'fake' then null else verdict_by end,
             verdict_at = case when v_auto and verdict = 'fake' then null else verdict_at end, verdict_note = case when v_auto and verdict = 'fake' then '' else verdict_note end where id = a.id;
      if v_was not in ('present','late') then insert into attendance_log (entry_id, org_id, by_user, action, was, now_is) values (a.id, k.org_id, me, 'change', v_was, 'present'); end if;
    end if;
  end if;
  insert into attendance_photos as t (entry_id, org_id, path, bytes, opened_at, loc, lat, lng, acc, place, dist, inside, sent_by, state, by_user, decided_at)
  values (a.id, k.org_id, v_path, v_bytes, k.at, v_loc, case when v_loc = 'ok' then round(p_lat::numeric, 6)::float8 end, case when v_loc = 'ok' then round(p_lng::numeric, 6)::float8 end, v_acc, coalesce(v_place, ''), v_dist, v_in, me,
          case when v_auto then 'ok' else 'wait' end, case when v_auto then me end, case when v_auto then now() end)
  on conflict (entry_id) do update set path = excluded.path, bytes = excluded.bytes, at = now(), opened_at = excluded.opened_at, loc = excluded.loc, lat = excluded.lat, lng = excluded.lng, acc = excluded.acc,
          place = excluded.place, dist = excluded.dist, inside = excluded.inside, sent_by = excluded.sent_by, state = excluded.state, by_user = excluded.by_user, decided_at = excluded.decided_at, note = '', removed_at = null,
          tries = t.tries + 1;                                                  -- the file before is no longer used: att_photo_trash names it
  update attendance_tickets set used = true where id = k.id;
  insert into attendance_log (entry_id, org_id, by_user, action, now_is) values (a.id, k.org_id, me, 'photo', 'sent');
  select * into a from attendance where id = a.id;
  return jsonb_build_object('ok', true, 'id', a.id, 'st', a.status, 'ph', case when v_auto then 'ok' else 'wait' end, 'day', a.day);
end $$;

-- ---------------------------------------------------------------------
-- 6) Approval (Owner / Organization Admin)
-- ---------------------------------------------------------------------
create or replace function public.att_photo_json(p public.attendance_photos) returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object('path', p.path, 'at', p.at, 'op', p.opened_at, 'loc', p.loc, 'lat', p.lat, 'lng', p.lng, 'acc', p.acc, 'place', nullif(p.place, ''), 'dist', p.dist, 'in', p.inside,
    'by', p.sent_by, 'n', p.tries, 'st', p.state, 'db', p.by_user, 'da', p.decided_at, 'note', nullif(p.note, ''), 'gone', p.removed_at, 'kb', round(p.bytes / 1024.0)))
$$;

-- the photos that wait. p_full = false: only the number and the newest five (asked every 20 seconds for the bell)
create or replace function public.att_photo_wait(p_org uuid, p_full boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_from date; v_to date; r jsonb;
begin
  if p_org is null or p_org not in (select admin_orgs()) then raise exception 'only the Owner or an Organization Admin sees the check-in photos' using errcode = '42501'; end if;
  with w as (select p.entry_id, p.at, a.day, coalesce((select name from athletes where id = a.athlete_id), nullif(att_name(p_org, a.staff_id), ''), 'A coach') as nm
               from attendance_photos p join attendance a on a.id = p.entry_id
              where p.org_id = p_org and p.state = 'wait' and a.status <> 'none' and p.sent_by <> auth.uid() and a.staff_id is distinct from auth.uid())
  select jsonb_build_object('n', count(*), 'L', coalesce((select jsonb_agg(jsonb_build_object('id', q.entry_id, 'at', q.at, 'nm', q.nm) order by q.at desc) from (select * from w order by at desc limit 5) q), '[]'::jsonb)), min(w.day), max(w.day)
    into r, v_from, v_to from w;
  if not coalesce(p_full, false) or v_from is null then return r || jsonb_build_object('rows', '[]'::jsonb); end if;
  return r || jsonb_build_object('rows', (select coalesce(jsonb_agg(q.j order by q.at desc), '[]'::jsonb) from (
      select p.at, att_json(a, coalesce(e.lv, 'one'), coalesce(e.ev, '{}'), coalesce(e.fl, '{}'), coalesce(e.nt, '{}'), true) || jsonb_build_object('P', att_photo_json(p),
             'nm', coalesce((select name from athletes where id = a.athlete_id), nullif(att_name(p_org, a.staff_id), ''), 'Unknown'), 'bn', att_name(p_org, p.sent_by), 'br', coalesce((select role from org_members m where m.org_id = p_org and m.user_id = p.sent_by limit 1), '')) as j
        from attendance_photos p join attendance a on a.id = p.entry_id left join att_eval(p_org, v_from, v_to, true) e on e.id = a.id
       where p.org_id = p_org and p.state = 'wait' and a.status <> 'none' and p.sent_by <> auth.uid() and a.staff_id is distinct from auth.uid()
       order by p.at desc limit 60) q));
end $$;

create or replace function public.att_photo_decide(p_entry uuid, p_ok boolean, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare a attendance; p attendance_photos; e record; v_note text := left(btrim(coalesce(p_note, '')), 200); v_pres boolean;
begin
  select * into a from attendance where id = p_entry for update;
  if not found or a.org_id not in (select admin_orgs()) then raise exception 'only the Owner or an Organization Admin can approve a photo' using errcode = '42501'; end if;
  select * into p from attendance_photos where entry_id = p_entry for update;
  if not found or p_ok is null or a.status = 'none' then raise exception 'there is no photo to approve here' using errcode = '22023'; end if;
  if a.staff_id = auth.uid() or p.sent_by = auth.uid() then raise exception 'you sent this photo yourself: somebody else has to approve it' using errcode = '42501'; end if;
  v_pres := a.status in ('present','late');
  if p_ok then       -- approved: present, also when a coach had marked something else (that change is kept in the story)
    update attendance set status = case when v_pres then status else 'present' end, changes = changes + case when v_pres then 0 else 1 end, changed_by = case when v_pres then changed_by else auth.uid() end,
           changed_at = case when v_pres then changed_at else now() end, verdict = 'real', verdict_by = auth.uid(), verdict_at = now(), verdict_note = '' where id = p_entry;
    if not v_pres then insert into attendance_log (entry_id, org_id, by_user, action, was, now_is) values (p_entry, a.org_id, auth.uid(), 'change', a.status, 'present'); end if;
  elsif v_pres then  -- not approved: not counted. A coach's "absent" simply stays
    update attendance set verdict = 'fake', verdict_by = auth.uid(), verdict_at = now(), verdict_note = v_note where id = p_entry;
  end if;
  update attendance_photos set state = case when p_ok then 'ok' else 'no' end, by_user = auth.uid(), decided_at = now(), note = case when p_ok then '' else v_note end where entry_id = p_entry;
  insert into attendance_log (entry_id, org_id, by_user, action, now_is, note) values (p_entry, a.org_id, auth.uid(), 'photo', case when p_ok then 'ok' else 'no' end, case when p_ok then '' else v_note end);
  if not p_ok then
    perform bm_log(a.org_id, 'reject', 'attendance', p_entry::text, 'Check-in photo was not approved' || case when v_note <> '' then ': ' || v_note else '' end, null,
      jsonb_build_object('day', a.day, 'status', a.status, 'athlete', a.athlete_id, 'staff', a.staff_id, 'sent_by', p.sent_by, 'sent_at', p.at));
  end if;
  select * into a from attendance where id = p_entry; select * into e from att_eval(a.org_id, a.day, a.day, true) q where q.id = p_entry;
  return att_json(a, coalesce(e.lv, 'one'), coalesce(e.ev, '{}'), coalesce(e.fl, '{}'), coalesce(e.nt, '{}'), true);
end $$;

-- one photo with its place and time: the people who approve, the athlete, their parent, or the coach it shows
create or replace function public.att_photo(p_entry uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a attendance; p attendance_photos;
begin
  select * into a from attendance where id = p_entry;
  if not found or not (a.org_id in (select admin_orgs()) or coalesce(a.athlete_id in (select linked_athletes()), false) or coalesce(a.staff_id = auth.uid() and a.org_id in (select my_orgs()), false)) then
    raise exception 'you cannot see this photo' using errcode = '42501'; end if;
  select * into p from attendance_photos where entry_id = p_entry;
  if not found then return null; end if;
  return att_photo_json(p) || jsonb_build_object('bn', att_name(a.org_id, p.sent_by), 'dn', case when p.by_user is not null then att_name(a.org_id, p.by_user) end);
end $$;

-- changed: an entry with a photo is decided by the Owner / Organization Admin only, and its photo follows the decision
create or replace function public.att_verdict(p_entry uuid, p_verdict text, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare a attendance; v_admin boolean; e record; v_note text := left(btrim(coalesce(p_note, '')), 200);
begin
  select * into a from attendance where id = p_entry for update;
  if not found or not ((a.athlete_id is not null and a.org_id in (select admin_orgs())) or (a.staff_id is not null and a.org_id in (select wide_orgs()))) then
    raise exception 'only the Owner or an Organization Admin can decide this' using errcode = '42501'; end if;
  if exists (select 1 from attendance_photos p where p.entry_id = p_entry) and a.org_id not in (select admin_orgs()) then
    raise exception 'an entry with a photo is approved by the Owner or an Organization Admin' using errcode = '42501'; end if;
  if exists (select 1 from attendance_photos p where p.entry_id = p_entry and p.sent_by = auth.uid()) or a.staff_id = auth.uid() or a.marked_by = auth.uid() or a.changed_by = auth.uid() or a.check_by = auth.uid() then
    raise exception 'you made this entry yourself: somebody else has to confirm it' using errcode = '42501'; end if;
  if p_verdict is not null and p_verdict not in ('real','fake') then raise exception 'choose real or not real' using errcode = '22023'; end if;
  update attendance set verdict = p_verdict, verdict_by = case when p_verdict is not null then auth.uid() end, verdict_at = case when p_verdict is not null then now() end,
         verdict_note = case when p_verdict is null then '' else v_note end where id = p_entry returning * into a;
  -- the photo of this entry follows the decision
  update attendance_photos p set state = q.st, by_user = case when q.st <> 'wait' then auth.uid() end, decided_at = case when q.st <> 'wait' then now() end, note = case when q.st = 'no' then v_note else '' end
    from (select case when p_verdict is null then 'wait' when (p_verdict = 'real') = (a.status in ('present','late')) then 'ok' else 'no' end as st) q
   where p.entry_id = p_entry and p.state <> q.st;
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
-- 7) Settings of the academy, and the parent's permission (used only when the academy asks for it)
-- ---------------------------------------------------------------------
create or replace function public.att_photo_info(p_org uuid, p_athlete uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s attendance_settings; v_minor boolean := false;
begin
  if p_org is null or p_org not in (select my_orgs()) then raise exception 'only members of this academy' using errcode = '42501'; end if;
  select * into s from attendance_settings where org_id = p_org;
  if p_athlete is not null then
    if p_athlete not in (select linked_athletes()) then raise exception 'you can see only your own or your child''s attendance' using errcode = '42501'; end if;
    v_minor := coalesce(s.minor_need_parent, false) and not athlete_is_adult(p_athlete);
  end if;
  return jsonb_build_object('on', coalesce(s.photo_on, true), 'keep', coalesce(s.keep_days, 30), 'ask', v_minor,
    'allowed', case when v_minor then (select allowed from attendance_consents where athlete_id = p_athlete) end,
    'parent', v_minor and exists (select 1 from athlete_links l where l.athlete_id = p_athlete and l.user_id = auth.uid() and l.relation in ('parent','guardian') and l.status = 'Active'));
end $$;

create or replace function public.att_photo_allow(p_athlete uuid, p_allow boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select l.org_id into o from athlete_links l where l.user_id = auth.uid() and l.athlete_id = p_athlete and l.status = 'Active' and l.relation in ('parent','guardian') and l.org_id in (select my_orgs()) limit 1;
  if o is null or p_allow is null then raise exception 'only a parent can decide this' using errcode = '42501'; end if;
  if athlete_is_adult(p_athlete) then raise exception 'this athlete is 18 or older and decides this themselves' using errcode = '42501'; end if;
  insert into attendance_consents (athlete_id, org_id, allowed, by_user) values (p_athlete, o, p_allow, auth.uid())
  on conflict (athlete_id) do update set org_id = excluded.org_id, allowed = excluded.allowed, by_user = excluded.by_user, at = now();
  perform bm_log(o, 'permission', 'attendance_consents', p_athlete::text, 'check-in photo and place of a child', null, jsonb_build_object('allowed', p_allow));
  return p_allow;
end $$;

-- read (p_set empty) or change the settings. Only the keys that are sent change.
create or replace function public.att_photo_settings(p_org uuid, p_set jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s attendance_settings; b jsonb; v_pl jsonb;
begin
  if p_org is null or p_org not in (select admin_orgs()) then raise exception 'only the Owner or an Organization Admin can change this' using errcode = '42501'; end if;
  if p_set is not null then
    if jsonb_typeof(p_set) <> 'object' then raise exception 'wrong settings' using errcode = '22023'; end if;
    if p_set ? 'places' then
      if jsonb_typeof(p_set->'places') is distinct from 'array' or jsonb_array_length(p_set->'places') > 20 then raise exception 'at most 20 training places' using errcode = '22023'; end if;
      select coalesce(jsonb_agg(jsonb_build_object('n', left(btrim(x->>'n'), 60), 'lat', round((x->>'lat')::numeric, 6), 'lng', round((x->>'lng')::numeric, 6), 'r', greatest(30, least(2000, (x->>'r')::integer)))), '[]'::jsonb) into v_pl
        from jsonb_array_elements(p_set->'places') x
       where btrim(coalesce(x->>'n', '')) <> '' and jsonb_typeof(x->'lat') = 'number' and jsonb_typeof(x->'lng') = 'number' and jsonb_typeof(x->'r') = 'number' and (x->>'lat')::numeric between -90 and 90 and (x->>'lng')::numeric between -180 and 180;
      if jsonb_array_length(v_pl) <> jsonb_array_length(p_set->'places') then raise exception 'a training place needs a name and a position' using errcode = '22023'; end if;
    end if;
    select jsonb_build_object('photo_on', x.photo_on, 'minor_need_parent', x.minor_need_parent, 'keep_days', x.keep_days, 'places', jsonb_array_length(x.places)) into b from attendance_settings x where x.org_id = p_org;
    insert into attendance_settings (org_id) values (p_org) on conflict do nothing;
    update attendance_settings set photo_on = coalesce((p_set->>'photo_on')::boolean, photo_on), minor_need_parent = coalesce((p_set->>'minor_need_parent')::boolean, minor_need_parent),
           keep_days = coalesce((p_set->>'keep_days')::integer, keep_days), places = coalesce(v_pl, places), changed_by = auth.uid(), changed_at = now() where org_id = p_org returning * into s;
    perform bm_log(p_org, 'permission', 'attendance_settings', p_org::text, 'check-in photo settings', b,
      jsonb_build_object('photo_on', s.photo_on, 'minor_need_parent', s.minor_need_parent, 'keep_days', s.keep_days, 'places', jsonb_array_length(s.places)));
  else select * into s from attendance_settings where org_id = p_org; end if;
  return jsonb_build_object('photo_on', coalesce(s.photo_on, true), 'minor_need_parent', coalesce(s.minor_need_parent, false), 'keep_days', coalesce(s.keep_days, 30), 'places', coalesce(s.places, '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 8) The person's own page. Changed: + the state of a photo; an own check-in is not something to answer "I was there" to
-- ---------------------------------------------------------------------
create or replace function public.att_my(p_org uuid, p_athlete uuid, p_from date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_athlete is null or p_athlete not in (select linked_athletes()) then raise exception 'you can see only your own or your child''s attendance' using errcode = '42501'; end if;
  return jsonb_build_object('today', att_today(), 'rows', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', a.id, 'd', a.day, 't', nullif(a.title, ''), 'st', a.status,
      'by', case when a.source = 'mark' then nullif(att_name(p_org, a.marked_by), '') end, 'ci', a.check_at, 'an', a.answer, 'q', a.day >= att_today() - 31 and a.check_at is null and a.source <> 'self',
      'ph', p.state, 'pn', case when p.state = 'no' then nullif(p.note, '') end, 'own', case when a.source = 'self' and a.check_at is null then true end)) order by a.day desc, a.marked_at desc)
    from attendance a left join attendance_photos p on p.entry_id = a.id where a.org_id = p_org and a.athlete_id = p_athlete and a.day >= greatest(p_from, att_today() - 400) and a.status <> 'none'), '[]'::jsonb),
    'totals', coalesce((select jsonb_agg(jsonb_build_object('m', to_char(m.month, 'YYYY-MM'), 'p', m.present, 'l', m.late, 'ab', m.absent, 'e', m.excused) order by m.month desc)
      from attendance_months m where m.org_id = p_org and m.athlete_id = p_athlete), '[]'::jsonb));
end $$;

-- changed: an own check-in cannot be confirmed by the same person
create or replace function public.att_answer(p_entry uuid, p_there boolean) returns text
language plpgsql security definer set search_path = public as $$
declare a attendance; v text := case when p_there then 'there' else 'not' end;
begin
  select * into a from attendance where id = p_entry for update;
  if not found or p_there is null or not coalesce(case when a.athlete_id is not null then a.athlete_id in (select linked_athletes())
       else a.staff_id = auth.uid() and a.marked_by <> auth.uid() and a.org_id in (select my_orgs()) end, false) then
    raise exception 'you can answer only for your own or your child''s attendance' using errcode = '42501'; end if;
  if a.athlete_id is not null and a.marked_by = auth.uid() and a.source = 'mark' then raise exception 'you marked this entry yourself: somebody else has to confirm it' using errcode = '42501'; end if;
  if a.athlete_id is not null and a.source = 'self' and a.check_at is null then raise exception 'this is your own check-in: the Owner or an Organization Admin approves it' using errcode = '42501'; end if;
  if a.day < att_today() - 31 then raise exception 'entries older than 31 days can no longer be answered' using errcode = '22023'; end if;
  if a.answer is distinct from v then
    update attendance set answer = v, answer_by = auth.uid(), answer_at = now() where id = p_entry;
    insert into attendance_log (entry_id, org_id, by_user, action, was, now_is) values (p_entry, a.org_id, auth.uid(), 'answer', coalesce(a.answer, ''), v);
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- 9) Reports and clean-up
-- ---------------------------------------------------------------------
-- changed: an entry that still waits is not counted as present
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
       select t.athlete_id a, t.staff_id s, date_trunc('month', t.day)::date m, (t.status = 'present' and e.lv not in ('fake','wait'))::int p, (t.status = 'late' and e.lv not in ('fake','wait'))::int l,
              (t.status = 'absent')::int ab, (t.status = 'excused')::int e, (e.lv = 'ok')::int ok, (e.lv in ('check','wait'))::int ck, (e.lv = 'fake')::int fk
         from att_eval(p_org, v_from, v_to, v_admin) e join attendance t on t.id = e.id
       union all
       select athlete_id, staff_id, month, present, late, absent, excused, attendance_months.ok, to_check, fake from attendance_months where org_id = p_org and month between v_from and v_to) u
     where u.a = any (v_vis) or (u.s is not null and (v_wide or u.s = auth.uid()))
     group by 1, 2, 3) q), '[]'::jsonb);
end $$;

-- changed: + the picture files
create or replace function public.att_usage(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_org is null or p_org not in (select admin_orgs()) then raise exception 'only the Owner or an Organization Admin can do this' using errcode = '42501'; end if;
  return jsonb_build_object(
    'bytes', (select coalesce(sum(pg_column_size(a.*)), 0) + count(*) * 190 from attendance a where a.org_id = p_org)     -- the row and its three index entries
           + (select coalesce(sum(pg_column_size(l.*)), 0) + count(*) * 60 from attendance_log l where l.org_id = p_org)
           + (select coalesce(sum(pg_column_size(p.*)), 0) + count(*) * 60 from attendance_photos p where p.org_id = p_org),
    -- the picture files, counted from the storage itself (also files that are only waiting to be removed)
    'photos', (select jsonb_build_object('n', count(*), 'bytes', coalesce(sum(case when o.metadata->>'size' ~ '^\d{1,12}$' then (o.metadata->>'size')::bigint end), 0),
                 'done', (select count(*) from attendance_photos p where p.org_id = p_org and p.path is not null and p.state <> 'wait'))
                 from storage.objects o where o.bucket_id = 'attendance-photos' and o.name like p_org::text || '/%'),
    'months', coalesce((select jsonb_agg(jsonb_build_object('m', to_char(q.m, 'YYYY-MM'), 'n', q.n, 't', q.t) order by q.m desc) from (
        select u.m, sum(u.n) n, sum(u.t) t from (
          select date_trunc('month', a.day)::date m, count(*) n, 0::bigint t from attendance a where a.org_id = p_org and a.status <> 'none' group by 1
          union all select month, 0, count(*) from attendance_months where org_id = p_org group by 1) u group by 1) q), '[]'::jsonb));
end $$;

-- changed: + photos (they go with their entries), and an entry that still waits is not counted as present in the totals that stay
create or replace function public.att_clean(p_org uuid, p_what text, p_month date default null, p_keep boolean default true, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_from date; v_to date; v_m date := date_trunc('month', p_month)::date; v_n integer; v_check integer; v_wait integer; v_people integer; v_tot integer := 0; v_months jsonb; v_ph integer;
begin
  if p_org is null or p_org not in (select admin_orgs()) then raise exception 'only the Owner or an Organization Admin can delete attendance history' using errcode = '42501'; end if;
  if p_what is null or p_what not in ('month','before','all') or (p_what <> 'all' and v_m is null) then raise exception 'choose what to delete' using errcode = '22023'; end if;
  v_from := case when p_what = 'month' then v_m else date '1900-01-01' end;
  v_to := case p_what when 'month' then (v_m + interval '1 month - 1 day')::date when 'before' then v_m - 1 else date '2999-12-31' end;
  perform att_live_stamp(p_org, greatest(v_from, att_today() - 400), v_to);
  select count(*), count(*) filter (where e.lv = 'check'), count(*) filter (where e.lv = 'wait'), count(distinct coalesce(a.athlete_id, a.staff_id)),
         coalesce(jsonb_agg(distinct to_char(a.day, 'YYYY-MM')), '[]'::jsonb)
    into v_n, v_check, v_wait, v_people, v_months from att_eval(p_org, v_from, v_to, true) e join attendance a on a.id = e.id;
  select count(*) into v_ph from attendance_photos p join attendance a on a.id = p.entry_id where a.org_id = p_org and a.day between v_from and v_to and p.path is not null;
  if not coalesce(p_keep, true) then select count(*) into v_tot from attendance_months where org_id = p_org and month between v_from and v_to; end if;
  if not coalesce(p_dry, true) and (v_n > 0 or v_tot > 0 or exists (select 1 from attendance where org_id = p_org and day between v_from and v_to)) then
    if coalesce(p_keep, true) then
      insert into attendance_months as t (org_id, month, athlete_id, staff_id, present, late, absent, excused, ok, to_check, fake)
      select p_org, date_trunc('month', a.day)::date, a.athlete_id, null, count(*) filter (where a.status = 'present' and e.lv not in ('fake','wait')), count(*) filter (where a.status = 'late' and e.lv not in ('fake','wait')),
             count(*) filter (where a.status = 'absent'), count(*) filter (where a.status = 'excused'), count(*) filter (where e.lv = 'ok'), count(*) filter (where e.lv in ('check','wait')), count(*) filter (where e.lv = 'fake')
        from att_eval(p_org, v_from, v_to, true) e join attendance a on a.id = e.id where a.athlete_id is not null group by 2, 3
      on conflict (org_id, month, athlete_id) where athlete_id is not null do update set present = t.present + excluded.present, late = t.late + excluded.late, absent = t.absent + excluded.absent,
             excused = t.excused + excluded.excused, ok = t.ok + excluded.ok, to_check = t.to_check + excluded.to_check, fake = t.fake + excluded.fake;
      insert into attendance_months as t (org_id, month, athlete_id, staff_id, present, late, absent, excused, ok, to_check, fake)
      select p_org, date_trunc('month', a.day)::date, null, a.staff_id, count(*) filter (where a.status = 'present' and e.lv not in ('fake','wait')), count(*) filter (where a.status = 'late' and e.lv not in ('fake','wait')),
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
      jsonb_build_object('entries', v_n, 'people', v_people, 'months', v_months, 'photos', v_ph, 'still_to_check', v_check + v_wait, 'monthly_totals_kept', coalesce(p_keep, true)), null);
  end if;
  return jsonb_build_object('n', v_n, 'check', v_check, 'wait', v_wait, 'people', v_people, 'totals', v_tot, 'photos', v_ph, 'months', v_months);
end $$;

-- Removes pictures and exact places that are old enough (p_now: every decided one now), and names the files that no entry uses
-- any more. The app then removes exactly these files; asked again, it gets only what is still there.
create or replace function public.att_photo_trash(p_org uuid, p_now boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_keep integer; n integer;
begin
  if p_org is null or p_org not in (select admin_orgs()) then raise exception 'only the Owner or an Organization Admin can do this' using errcode = '42501'; end if;
  v_keep := coalesce((select keep_days from attendance_settings where org_id = p_org), 30);
  update attendance_photos p set path = null, lat = null, lng = null, acc = null, removed_at = now()
   where p.org_id = p_org and p.path is not null
     and case when p.state = 'wait' then p.at < now() - interval '90 days'          -- never decided
              else coalesce(p_now, false) or coalesce(p.decided_at, p.at) < now() - make_interval(days => v_keep) end;
  get diagnostics n = row_count;
  if coalesce(p_now, false) and n > 0 then perform bm_log(p_org, 'purge', 'attendance_photos', null, 'Decided check-in photos deleted', jsonb_build_object('photos', n), null); end if;
  return jsonb_build_object('n', n, 'files', coalesce((select jsonb_agg(q.name) from (
     select o.name from storage.objects o where o.bucket_id = 'attendance-photos' and o.name like p_org::text || '/%'
        and not exists (select 1 from attendance_photos p where p.path = o.name)
        and not exists (select 1 from attendance_tickets k where o.name = k.org_id::text || '/' || k.id::text || '.jpg' and not k.used and k.at > now() - interval '15 minutes')
      order by o.name limit 500) q), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 10) Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.att_place(uuid,double precision,double precision,integer), public.att_photo_as(uuid,uuid,uuid), public.att_photo_why(uuid,uuid), public.att_photo_file(text,text),
  public.att_photo_json(public.attendance_photos), public.att_photo_open(uuid,uuid,uuid,text), public.att_photo_where(uuid,double precision,double precision,double precision),
  public.att_photo_send(uuid,text,double precision,double precision,double precision,text), public.att_photo_wait(uuid,boolean), public.att_photo_decide(uuid,boolean,text), public.att_photo(uuid),
  public.att_photo_info(uuid,uuid), public.att_photo_allow(uuid,boolean), public.att_photo_settings(uuid,jsonb), public.att_photo_trash(uuid,boolean) from public, anon, authenticated;
grant execute on function public.att_photo_file(text,text), public.att_photo_open(uuid,uuid,uuid,text), public.att_photo_where(uuid,double precision,double precision,double precision),
  public.att_photo_send(uuid,text,double precision,double precision,double precision,text), public.att_photo_wait(uuid,boolean), public.att_photo_decide(uuid,boolean,text), public.att_photo(uuid),
  public.att_photo_info(uuid,uuid), public.att_photo_allow(uuid,boolean), public.att_photo_settings(uuid,jsonb), public.att_photo_trash(uuid,boolean) to authenticated;

select 'Done: check-in photos are ready. The bucket attendance-photos is private.' as result;

-- rollback: first run 73_attendance.sql again (it puts its 8 functions back; it changes no entries), then:
-- drop policy if exists "attendance-photos: add" on storage.objects; drop policy if exists "attendance-photos: see" on storage.objects; drop policy if exists "attendance-photos: remove" on storage.objects;
-- drop function if exists public.att_photo_trash(uuid,boolean), public.att_photo_settings(uuid,jsonb), public.att_photo_allow(uuid,boolean), public.att_photo_info(uuid,uuid), public.att_photo(uuid),
--   public.att_photo_decide(uuid,boolean,text), public.att_photo_wait(uuid,boolean), public.att_photo_send(uuid,text,double precision,double precision,double precision,text),
--   public.att_photo_where(uuid,double precision,double precision,double precision), public.att_photo_open(uuid,uuid,uuid,text), public.att_photo_json(public.attendance_photos), public.att_photo_file(text,text),
--   public.att_photo_why(uuid,uuid), public.att_photo_as(uuid,uuid,uuid), public.att_place(uuid,double precision,double precision,integer);
-- drop table if exists public.attendance_photos, public.attendance_tickets, public.attendance_consents, public.attendance_settings;
-- (empty the bucket in the Storage page of Supabase, then delete it there)
