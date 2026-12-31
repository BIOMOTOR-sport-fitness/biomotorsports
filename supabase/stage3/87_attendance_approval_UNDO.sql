-- =====================================================================
-- 87_attendance_approval_UNDO.sql  (Dec 31)
-- Takes back 87_attendance_approval.sql. Run once in the SQL Editor of the PRODUCTION project, only if something stops working.
-- Attendance entries, answers, decisions and accepted coach connections stay. Open approval requests and open coach requests are removed.
-- Safe to run twice.
-- =====================================================================
begin;
do $$ begin perform cron.unschedule(jobid) from cron.job where jobname = 'bm-attendance-approval'; end $$;
drop trigger if exists att_ask_sync on public.attendance;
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
drop function if exists public.coach_ask_decide(uuid,boolean), public.coach_ask(uuid,uuid,uuid,boolean), public.my_coaches(uuid,uuid), public.att_inbox(uuid), public.att_ask_decide(uuid,boolean,text), public.att_self(uuid,uuid,date,text,text),
  public.att_ask_remind(), public.att_ask_sync(), public.att_ask_text(text,integer,uuid,uuid), public.att_ask_ring(text,uuid,uuid,uuid), public.bell_for(text,uuid,uuid,uuid), public.att_coaches(uuid,uuid), public.att_family(uuid,uuid);
drop table if exists public.attendance_asks, public.coach_requests;
delete from public.bell_events where kind in ('ask','own','said','join');
-- devices of people who only had the approval bell
delete from public.bell_devices d where not exists (select 1 from public.org_members m where m.user_id = d.user_id and m.status = 'Active' and m.role in ('Owner','Organization Admin'));
alter table public.bell_events drop constraint if exists bell_events_kind_check;
alter table public.bell_events add constraint bell_events_kind_check check (kind in ('athlete','coach','backup'));
alter table public.bell_events drop column if exists ref;
alter table public.bell_devices drop column if exists on_ask;
commit;
select 'Done: attendance approval was taken back.' as result;
