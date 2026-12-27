-- =====================================================================
-- 85_closed_app_bells.sql  (Dec 27, v306)
-- Bells that ring also when BIOMOTOR is closed: athlete attendance, coach attendance, and the Sunday backup reminder.
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 83_security_hardening.sql
-- and after the Edge Function "bell" (supabase/functions/bell) was deployed. Safe to run twice.
-- Deletes nothing and changes no saved record. UNDO: 85_closed_app_bells_UNDO.sql.
--
-- HOW IT WORKS
--   1) A device switches its bells on (bell_save). The server keeps the push address of that device and its four switches.
--   2) An athlete, a parent or a coach marks their own attendance. A trigger writes one line in bell_events and wakes the
--      Edge Function. The attendance itself is saved in every case, also when the bell fails.
--   3) The function asks bell_take who has to be told, sends the messages, and answers with bell_done.
--   4) Every Sunday at 10:00 Indian time pg_cron does the same for the backup reminder.
--
-- WHO GETS A BELL: only a person who is Owner or Organization Admin of THAT academy at the moment of sending (org_members, Active,
--   academy open), on a device where they switched that bell on. Never the person who marked. The backup reminder: Owner only.
--   Removed people and people with another role get nothing from the next message on. A logout deletes the device.
-- WHAT IS IN IT: no names. Only "1 athlete checked in. 5 today."
-- KEYS: the function has no database key of its own. It uses a random key that is made here and never leaves the server, and the
--   push key pair (VAPID) that the function makes itself the first time.
-- =====================================================================
do $$ begin
  if to_regclass('public.attendance_photos') is null or to_regprocedure('public.att_first_day(uuid)') is null then
    raise exception 'Run the files up to 81_attendance_lock.sql first. Nothing was changed.'; end if;
  begin create extension if not exists pg_net with schema extensions;
  exception when others then raise notice 'pg_net could not be turned on here (%). Turn it on in Database > Extensions and run this file again.', sqlerrm; end;
  begin create extension if not exists pg_cron;
  exception when others then raise notice 'pg_cron could not be turned on here (%). Turn it on in Database > Extensions and run this file again.', sqlerrm; end;
  if to_regnamespace('net') is null or to_regnamespace('cron') is null then
    raise exception 'pg_net and pg_cron are needed (Database > Extensions). Nothing was changed.'; end if;
end $$;

begin;
-- ---------------------------------------------------------------------
-- 1) Tables. No direct reads or writes: the app and the function use only the functions below.
-- ---------------------------------------------------------------------
create table if not exists public.bell_server (
  one        boolean primary key default true check (one),
  url        text not null,                                                     -- address of the Edge Function
  key        text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  vapid_pub  text,
  vapid_priv text,
  fcm        boolean not null default false                                     -- the function has the Firebase key for the Android app
);
create table if not exists public.bell_devices (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('web','fcm')),                       -- browser / iPhone Home Screen app, or the Android app
  address    text not null unique,                                              -- push address (web) or token (fcm)
  p256dh     text not null default '',
  auth       text not null default '',
  label      text not null default '',
  session_id uuid,                                                              -- the login it was switched on with
  on_all     boolean not null default true,
  on_athlete boolean not null default true,
  on_coach   boolean not null default true,
  on_backup  boolean not null default false,
  created_at timestamptz not null default now(),
  seen_at    timestamptz not null default now(),
  lost_at    timestamptz,                                                       -- since when that login no longer exists
  sent_at    timestamptz,
  fails      integer not null default 0
);
create index if not exists bell_devices_user on public.bell_devices (user_id);
create table if not exists public.bell_events (
  id        bigint generated always as identity primary key,
  kind      text not null check (kind in ('athlete','coach','backup')),
  org_id    uuid references public.organizations (id) on delete cascade,
  entry_id  uuid references public.attendance (id) on delete cascade,
  actor     uuid,
  device_id uuid references public.bell_devices (id) on delete cascade,         -- only for "Test": this one device
  at        timestamptz not null default now(),
  due_at    timestamptz not null default now(),
  taken_at  timestamptz,
  tries     integer not null default 0,
  done_at   timestamptz
);
create index if not exists bell_events_open on public.bell_events (due_at) where done_at is null;
create index if not exists bell_events_entry on public.bell_events (entry_id);
do $$ declare t text; begin
  foreach t in array array['bell_server','bell_devices','bell_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;
-- the address of the function on this project (another project: change it here)
insert into public.bell_server (url) values ('https://cxlarohjhfzbzwwjrnvy.supabase.co/functions/v1/bell') on conflict (one) do nothing;

-- ---------------------------------------------------------------------
-- 2) Small helpers (internal)
-- ---------------------------------------------------------------------
-- wake the Edge Function. It never stops the work that called it.
create or replace function public.bell_kick() returns void
language plpgsql security definer set search_path = public as $$
declare s bell_server;
begin
  select * into s from bell_server;
  if s.url is null then return; end if;
  perform net.http_post(url := s.url, body := jsonb_build_object('key', s.key), timeout_milliseconds := 5000);
exception when others then raise warning 'bell: %', sqlerrm;
end $$;

-- every device that has to ring for this kind in this academy
create or replace function public.bell_who(p_kind text, p_org uuid) returns table (device_id uuid, user_id uuid)
language sql stable security definer set search_path = public as $$
  select distinct d.id, d.user_id
    from bell_devices d join org_members m on m.user_id = d.user_id and m.status = 'Active' join organizations o on o.id = m.org_id and o.status in ('Trial','Active')
   where d.on_all and case p_kind
           when 'athlete' then d.on_athlete and m.org_id = p_org and m.role in ('Owner','Organization Admin')
           when 'coach'   then d.on_coach   and m.org_id = p_org and m.role in ('Owner','Organization Admin')
           when 'backup'  then d.on_backup  and m.role = 'Owner' else false end
$$;

-- one line for the function. Nothing is written when nobody would hear it, or when this entry already rang in the last 10 minutes.
create or replace function public.bell_ring(p_kind text, p_org uuid, p_entry uuid, p_actor uuid, p_again boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from bell_who(p_kind, p_org) w where w.user_id is distinct from p_actor) then return; end if;
  if exists (select 1 from bell_events e where e.entry_id = p_entry and e.device_id is null and ((e.done_at is null and e.taken_at is null) or (not p_again and e.at > now() - interval '10 minutes'))) then return; end if;
  insert into bell_events (kind, org_id, entry_id, actor) values (p_kind, p_org, p_entry, p_actor);
  perform bell_kick();
exception when others then raise warning 'bell: %', sqlerrm;                     -- attendance is more important than its bell
end $$;

-- ---------------------------------------------------------------------
-- 3) When does it ring? Only when a person marks their OWN attendance (an athlete or their parent, or a coach), today or yesterday.
-- ---------------------------------------------------------------------
create or replace function public.bell_attendance() returns trigger
language plpgsql security definer set search_path = public as $$
declare v boolean;
begin
  if new.status = 'none' or new.source = 'old' or new.day < att_today() - 1 then return null; end if;
  if new.athlete_id is not null then
    v := new.check_by is not null and new.check_by = auth.uid()                  -- the coach's code, or a photo, on their own login
         and (tg_op = 'INSERT' or old.check_by is null or old.status = 'none');
    if v then perform bell_ring('athlete', new.org_id, new.id, auth.uid(), false); end if;
  elsif new.staff_id = auth.uid() then                                           -- a coach about themselves, also "absent"
    v := case when tg_op = 'INSERT' then true else old.status = 'none' or (old.check_at is null and new.check_at is not null) end;
    if v then perform bell_ring('coach', new.org_id, new.id, auth.uid(), false); end if;
  end if;
  return null;
exception when others then raise warning 'bell: %', sqlerrm; return null;
end $$;
drop trigger if exists bell_attendance on public.attendance;
create trigger bell_attendance after insert or update on public.attendance for each row execute function public.bell_attendance();

-- a new photo for the same entry (the first one was not approved) rings again: somebody has to look at it
create or replace function public.bell_photo() returns trigger
language plpgsql security definer set search_path = public as $$
declare a attendance;
begin
  if new.path is null or new.state <> 'wait' or (tg_op = 'UPDATE' and new.path is not distinct from old.path) then return null; end if;
  select * into a from attendance where id = new.entry_id;
  if a.check_by = new.sent_by and new.sent_by = auth.uid() then
    perform bell_ring(case when a.athlete_id is not null then 'athlete' else 'coach' end, a.org_id, a.id, new.sent_by, tg_op = 'UPDATE'); end if;
  return null;
exception when others then raise warning 'bell: %', sqlerrm; return null;
end $$;
drop trigger if exists bell_photo on public.attendance_photos;
create trigger bell_photo after insert or update on public.attendance_photos for each row execute function public.bell_photo();

-- Sunday 10:00 in India
create or replace function public.bell_backup_run() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from bell_who('backup', null)) and not exists (select 1 from bell_events where kind = 'backup' and device_id is null and at > now() - interval '12 hours') then
    insert into bell_events (kind) values ('backup'); perform bell_kick(); end if;
end $$;

-- every 10 minutes: wake the function again for messages that were not sent, and tidy up
create or replace function public.bell_retry() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from bell_events where done_at < now() - interval '2 days' or (done_at is null and at < now() - interval '6 hours');
  begin
    update bell_devices d set lost_at = now() where d.lost_at is null and d.session_id is not null and not exists (select 1 from auth.sessions s where s.id = d.session_id);
  exception when others then raise warning 'bell: %', sqlerrm; end;
  delete from bell_devices where lost_at < now() - interval '14 days' or fails >= 30;       -- signed out everywhere, or the address no longer works
  begin
    delete from cron.job_run_details where jobid in (select jobid from cron.job where jobname in ('bm-bell-backup','bm-bell-retry')) and end_time < now() - interval '3 days';
  exception when others then null; end;
  if exists (select 1 from bell_events where done_at is null and due_at < now() - interval '1 minute' and tries < 3 and (taken_at is null or taken_at < now() - interval '3 minutes')) then perform bell_kick(); end if;
end $$;

-- ---------------------------------------------------------------------
-- 4) The app: switch on, change, test, switch off. Only for Owners and Organization Admins, and only their own devices.
-- ---------------------------------------------------------------------
create or replace function public.bell_me(out ok boolean, out owner boolean)
language sql stable security definer set search_path = public as $$
  select count(*) > 0, coalesce(bool_or(role = 'Owner'), false) from real_memberships() where role in ('Owner','Organization Admin')
$$;

create or replace function public.bell_info() returns jsonb
language plpgsql security definer set search_path = public as $$
declare m record; s bell_server;
begin
  select * into m from bell_me();
  if not m.ok then return jsonb_build_object('ok', false); end if;
  select * into s from bell_server;
  if s.vapid_pub is null then perform bell_kick(); end if;                       -- the function makes the key pair the first time
  return jsonb_build_object('ok', true, 'key', s.vapid_pub, 'fcm', s.fcm, 'owner', m.owner, 'boss', is_platform_owner());
end $$;

create or replace function public.bell_save(p_kind text, p_address text, p_p256dh text default '', p_auth text default '', p_label text default '', p_set jsonb default '{}', p_old text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m record; d bell_devices; v_sid uuid;
begin
  select * into m from bell_me();
  if me is null or not m.ok then raise exception 'only the Owner or an Organization Admin gets these bells' using errcode = '42501'; end if;
  if p_kind = 'web' then       -- only the push services of the browsers: the server never sends anywhere else
    if length(coalesce(p_address, '')) not between 40 and 1200
       or p_address !~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[A-Za-z0-9_.~:/?=&%+-]+$'
       or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{87}$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{22}$' then raise exception 'this browser gave no usable push address' using errcode = '22023'; end if;
  elsif p_kind = 'fcm' then
    if length(coalesce(p_address, '')) not between 60 and 1200 or p_address !~ '^[A-Za-z0-9_:-]+$' then raise exception 'this phone gave no usable push address' using errcode = '22023'; end if;
  else raise exception 'unknown device' using errcode = '22023'; end if;
  begin v_sid := nullif(auth.jwt()->>'session_id', '')::uuid; exception when others then v_sid := null; end;
  delete from bell_devices where (address = p_address and user_id <> me) or (p_old is not null and p_old <> p_address and address = p_old and user_id = me);
  insert into bell_devices as b (user_id, kind, address, p256dh, auth, label, session_id, on_all, on_athlete, on_coach, on_backup)
  values (me, p_kind, p_address, case when p_kind = 'web' then p_p256dh else '' end, case when p_kind = 'web' then p_auth else '' end, left(regexp_replace(coalesce(p_label, ''), '[^A-Za-z0-9 ._-]', '', 'g'), 40), v_sid,
          coalesce((p_set->>'all')::boolean, true), coalesce((p_set->>'athlete')::boolean, true), coalesce((p_set->>'coach')::boolean, true), m.owner and coalesce((p_set->>'backup')::boolean, is_platform_owner()))
  on conflict (address) do update set p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, session_id = excluded.session_id, seen_at = now(), lost_at = null, fails = 0,
          on_all = coalesce((p_set->>'all')::boolean, b.on_all), on_athlete = coalesce((p_set->>'athlete')::boolean, b.on_athlete), on_coach = coalesce((p_set->>'coach')::boolean, b.on_coach),
          on_backup = m.owner and coalesce((p_set->>'backup')::boolean, b.on_backup)
  returning * into d;
  delete from bell_devices where user_id = me and id not in (select id from bell_devices where user_id = me order by seen_at desc limit 10);
  return jsonb_build_object('ok', true, 'all', d.on_all, 'athlete', d.on_athlete, 'coach', d.on_coach, 'backup', d.on_backup, 'n', (select count(*) from bell_devices where user_id = me));
end $$;

create or replace function public.bell_drop(p_address text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from bell_devices where address = p_address and user_id = auth.uid();
  return found;
end $$;

-- "Test": this device rings in 15 seconds, so there is time to close BIOMOTOR
create or replace function public.bell_test(p_address text, p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d bell_devices;
begin
  select * into d from bell_devices where address = p_address and user_id = auth.uid();
  if not found then return jsonb_build_object('ok', false, 'why', 'off'); end if;
  if p_kind is null or p_kind not in ('athlete','coach','backup') then raise exception 'unknown bell' using errcode = '22023'; end if;
  if (select count(*) from bell_events e join bell_devices x on x.id = e.device_id where x.user_id = auth.uid() and e.at > now() - interval '10 minutes') >= 10 then return jsonb_build_object('ok', false, 'why', 'many'); end if;
  insert into bell_events (kind, device_id, due_at) values (p_kind, d.id, now() + interval '15 seconds');
  perform bell_kick();
  return jsonb_build_object('ok', true, 'in', 15);
end $$;

-- own check-ins without a photo since the last look, for a device where BIOMOTOR is open and closed-app bells are not on
create or replace function public.bell_recent(p_org uuid, p_after timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_org is null or p_org not in (select admin_orgs()) then raise exception 'only the Owner or an Organization Admin' using errcode = '42501'; end if;
  return (select jsonb_build_object('now', now(), 'athlete', count(*) filter (where a.athlete_id is not null), 'coach', count(*) filter (where a.staff_id is not null))
    from attendance a where a.org_id = p_org and a.day >= att_today() - 1 and a.status <> 'none' and a.check_by is not null and a.check_by is distinct from auth.uid() and a.staff_id is distinct from auth.uid()
     and (a.athlete_id is not null or a.check_by = a.staff_id) and a.check_at > greatest(p_after, now() - interval '1 hour') and not exists (select 1 from attendance_photos p where p.entry_id = a.id));
end $$;

-- ---------------------------------------------------------------------
-- 5) The Edge Function. Without the key every answer is empty.
-- ---------------------------------------------------------------------
create or replace function public.bell_take(p_key text, p_fcm boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s bell_server; v_ids bigint[]; v_jobs jsonb; v_today date := att_today();
begin
  select * into s from bell_server;
  if p_key is null or s.key is null or p_key <> s.key then return null; end if;
  if s.fcm is distinct from coalesce(p_fcm, false) then update bell_server set fcm = coalesce(p_fcm, false); end if;
  if s.vapid_pub is null then return jsonb_build_object('vapid', null, 'jobs', '[]'::jsonb); end if;
  with q as (select id from bell_events where done_at is null and due_at <= now() and tries < 3 and (taken_at is null or taken_at < now() - interval '3 minutes') order by id limit 500 for update skip locked),
       u as (update bell_events e set taken_at = now(), tries = e.tries + 1 from q where e.id = q.id returning e.id)
  select coalesce(array_agg(id), '{}') into v_ids from u;

  with e as (select * from bell_events where id = any (v_ids)),
  -- one message for one device and one kind, however many people checked in at the same moment
  m as (
    select w.device_id, e.kind, e.org_id, false as test, count(distinct e.entry_id) as n, array_agg(e.id) as ids
      from e join attendance a on a.id = e.entry_id and a.status <> 'none' cross join lateral bell_who(e.kind, e.org_id) w
     where e.kind in ('athlete','coach') and e.device_id is null and w.user_id is distinct from e.actor group by 1, 2, 3
    union all
    select w.device_id, e.kind, null, false, 1, array_agg(e.id) from e cross join lateral bell_who('backup', null) w where e.kind = 'backup' and e.device_id is null group by 1, 2
    union all
    select e.device_id, e.kind, null, true, 1, array_agg(e.id) from e where e.device_id is not null group by 1, 2
  ), t as (
    select m.*, d.kind as via, d.address, d.p256dh, d.auth, o.name as org,
      (select count(*) from org_members x join organizations y on y.id = x.org_id and y.status in ('Trial','Active') where x.user_id = d.user_id and x.status = 'Active' and x.role in ('Owner','Organization Admin')) as orgs,
      case when m.kind = 'athlete' then (select count(distinct a.athlete_id) from attendance a where a.org_id = m.org_id and a.day = v_today and a.athlete_id is not null and a.check_by is not null and a.status in ('present','late'))
           when m.kind = 'coach' then (select count(distinct a.staff_id) from attendance a where a.org_id = m.org_id and a.day = v_today and a.staff_id is not null and a.check_by = a.staff_id and a.status in ('present','late')) end as today
      from m join bell_devices d on d.id = m.device_id left join organizations o on o.id = m.org_id)
  select coalesce(jsonb_agg(jsonb_build_object('d', t.device_id, 'k', t.kind, 'via', t.via, 'a', t.address, 'p', t.p256dh, 's', t.auth, 'ids', to_jsonb(t.ids),
      'ttl', case when t.test then 120 when t.kind = 'backup' then 86400 else 43200 end,
      'title', case when t.test then 'Test: ' else '' end || case t.kind when 'athlete' then 'Athlete attendance' when 'coach' then 'Coach attendance' else 'BIOMOTOR backup' end
               || case when t.orgs > 1 and t.org is not null then ' · ' || left(t.org, 40) else '' end,
      'body', case when t.test then 'This is how this bell rings when BIOMOTOR is closed.'
                   when t.kind = 'backup' then 'It is Sunday. Take the weekly backup: Settings, Danger Zone, Export All Data.'
                   else t.n || case t.kind when 'athlete' then case when t.n = 1 then ' athlete' else ' athletes' end else case when t.n = 1 then ' coach' else ' coaches' end end || ' marked attendance.'
                        || case when t.today > t.n then ' ' || t.today || ' today.' else '' end end,
      'go', case when t.kind = 'backup' then 'backup' else 'attendance' end)), '[]'::jsonb) into v_jobs from t;
  -- nobody to tell any more (switched off or removed meanwhile): finished
  update bell_events e set done_at = now() where e.id = any (v_ids) and not exists (select 1 from jsonb_array_elements(v_jobs) j where j->'ids' @> to_jsonb(e.id));
  return jsonb_build_object('vapid', jsonb_build_object('pub', s.vapid_pub, 'priv', s.vapid_priv), 'jobs', v_jobs,
    'next', (select ceil(extract(epoch from min(due_at) - now())) from bell_events where done_at is null and taken_at is null and due_at > now() and due_at < now() + interval '30 seconds'));
end $$;

-- the key pair is kept only the first time; the answer is the public key that counts
create or replace function public.bell_vapid(p_key text, p_pub text, p_priv text) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if p_key is null or p_key is distinct from (select key from bell_server) then return null; end if;
  if p_pub !~ '^[A-Za-z0-9_-]{87}$' or p_priv !~ '^[A-Za-z0-9_-]{43}$' then return null; end if;
  update bell_server set vapid_pub = p_pub, vapid_priv = p_priv where vapid_pub is null;
  select vapid_pub into v from bell_server; return v;
end $$;

-- p_done: messages that are finished; p_ok / p_gone / p_bad: devices that got it, no longer exist, or could not be reached now
create or replace function public.bell_done(p_key text, p_done bigint[], p_ok uuid[], p_gone uuid[], p_bad uuid[]) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_key is null or p_key is distinct from (select key from bell_server) then return false; end if;
  update bell_events set done_at = now() where id = any (p_done) and done_at is null;
  update bell_devices set sent_at = now(), fails = 0 where id = any (p_ok);
  update bell_devices set fails = fails + 1 where id = any (p_bad);
  delete from bell_devices where id = any (p_gone);
  return true;
end $$;

-- ---------------------------------------------------------------------
-- 6) Changed (file 75): the photos that wait also say if they are of an athlete ('a') or a coach ('s'), so each has its own bell,
--    and if the person sent it themselves (o)
-- ---------------------------------------------------------------------
create or replace function public.att_photo_wait(p_org uuid, p_full boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_from date; v_to date; r jsonb;
begin
  if p_org is null or p_org not in (select admin_orgs()) then raise exception 'only the Owner or an Organization Admin sees the check-in photos' using errcode = '42501'; end if;
  with w as (select p.entry_id, p.at, a.day, case when a.staff_id is null then 'a' else 's' end as k, coalesce(a.check_by = p.sent_by, false) as o, coalesce((select name from athletes where id = a.athlete_id), nullif(att_name(p_org, a.staff_id), ''), 'A coach') as nm
               from attendance_photos p join attendance a on a.id = p.entry_id
              where p.org_id = p_org and p.state = 'wait' and a.status <> 'none' and p.sent_by <> auth.uid() and a.staff_id is distinct from auth.uid())
  select jsonb_build_object('n', count(*), 'L', coalesce((select jsonb_agg(jsonb_build_object('id', q.entry_id, 'at', q.at, 'nm', q.nm, 'k', q.k, 'o', q.o) order by q.at desc) from (select * from w order by at desc limit 5) q), '[]'::jsonb)), min(w.day), max(w.day)
    into r, v_from, v_to from w;
  if not coalesce(p_full, false) or v_from is null then return r || jsonb_build_object('rows', '[]'::jsonb); end if;
  return r || jsonb_build_object('rows', (select coalesce(jsonb_agg(q.j order by q.at desc), '[]'::jsonb) from (
      select p.at, att_json(a, coalesce(e.lv, 'one'), coalesce(e.ev, '{}'), coalesce(e.fl, '{}'), coalesce(e.nt, '{}'), true) || jsonb_build_object('P', att_photo_json(p),
             'nm', coalesce((select name from athletes where id = a.athlete_id), nullif(att_name(p_org, a.staff_id), ''), 'Unknown'), 'bn', att_name(p_org, p.sent_by), 'br', coalesce((select role from org_members m where m.org_id = p_org and m.user_id = p.sent_by limit 1), '')) as j
        from attendance_photos p join attendance a on a.id = p.entry_id left join att_eval(p_org, v_from, v_to, true) e on e.id = a.id
       where p.org_id = p_org and p.state = 'wait' and a.status <> 'none' and p.sent_by <> auth.uid() and a.staff_id is distinct from auth.uid()
       order by p.at desc limit 60) q));
end $$;

-- ---------------------------------------------------------------------
-- 7) Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.bell_kick(), public.bell_who(text,uuid), public.bell_ring(text,uuid,uuid,uuid,boolean), public.bell_attendance(), public.bell_photo(), public.bell_backup_run(), public.bell_retry(), public.bell_me(),
  public.bell_info(), public.bell_save(text,text,text,text,text,jsonb,text), public.bell_drop(text), public.bell_test(text,text), public.bell_recent(uuid,timestamptz),
  public.bell_take(text,boolean), public.bell_vapid(text,text,text), public.bell_done(text,bigint[],uuid[],uuid[],uuid[]) from public, anon, authenticated;
grant execute on function public.bell_info(), public.bell_save(text,text,text,text,text,jsonb,text), public.bell_drop(text), public.bell_test(text,text), public.bell_recent(uuid,timestamptz) to authenticated;
grant execute on function public.bell_take(text,boolean), public.bell_vapid(text,text,text), public.bell_done(text,bigint[],uuid[],uuid[],uuid[]) to anon;   -- the Edge Function; useless without the key

-- ---------------------------------------------------------------------
-- 8) The clock (pg_cron counts in UTC: 04:30 UTC = 10:00 in India)
-- ---------------------------------------------------------------------
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname in ('bm-bell-backup','bm-bell-retry');
  perform cron.schedule('bm-bell-backup', '30 4 * * 0', 'select public.bell_backup_run()');
  perform cron.schedule('bm-bell-retry', '*/10 * * * *', 'select public.bell_retry()');
end $$;
select public.bell_kick();                                                       -- the function makes its key pair now
notify pgrst, 'reload schema';
commit;

-- check: 3 tables, 2 triggers, 2 clocks, and false (nobody can read the devices directly)
select (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname in ('bell_server','bell_devices','bell_events')) as tables,
       (select count(*) from pg_trigger where tgname in ('bell_attendance','bell_photo')) as triggers,
       (select count(*) from cron.job where jobname in ('bm-bell-backup','bm-bell-retry')) as clocks,
       has_table_privilege('authenticated', 'public.bell_devices', 'select') as direct_read;
