-- =====================================================================
-- 86_bell_take_fix.sql  (Dec 27, v306)
-- Lets the server write down that the BIOMOTOR Android app can be reached, so the app offers its closed-app bells.
-- Reason: Supabase refuses an UPDATE without WHERE when a function is called over its API ("UPDATE requires a WHERE clause").
--   bell_take (85_closed_app_bells.sql) had one. Until this ran, the bells of browsers and iPhone work, the Android app's do not.
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 85_closed_app_bells.sql. Safe to run twice.
-- One function, one word changed ("where one"). Deletes nothing, changes no record. UNDO: run section 5 of 85_closed_app_bells.sql again.
-- =====================================================================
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
