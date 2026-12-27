-- =====================================================================
-- 85_closed_app_bells_UNDO.sql  (Dec 27)
-- Takes back 85_closed_app_bells.sql. Run once in the SQL Editor of the PRODUCTION project, only if something stops working.
-- No attendance, photo or other record is changed. Only the list of devices that had a bell on is removed: people switch it on again later.
-- The extension pg_net stays on (it does nothing by itself). The Edge Function "bell" can be deleted in the dashboard.
-- Safe to run twice.
-- =====================================================================
begin;
do $$ begin
  if to_regclass('cron.job') is not null then perform cron.unschedule(jobid) from cron.job where jobname in ('bm-bell-backup','bm-bell-retry'); end if;
end $$;
drop trigger if exists bell_attendance on public.attendance;
drop trigger if exists bell_photo on public.attendance_photos;
drop function if exists public.bell_attendance(), public.bell_photo(), public.bell_ring(text,uuid,uuid,uuid,boolean), public.bell_backup_run(), public.bell_retry(), public.bell_info(),
  public.bell_save(text,text,text,text,text,jsonb,text), public.bell_drop(text), public.bell_test(text,text), public.bell_recent(uuid,timestamptz), public.bell_take(text,boolean),
  public.bell_vapid(text,text,text), public.bell_done(text,bigint[],uuid[],uuid[],uuid[]), public.bell_who(text,uuid), public.bell_me(), public.bell_kick();
drop table if exists public.bell_events, public.bell_devices, public.bell_server;
-- as in 75_attendance_photo.sql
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
notify pgrst, 'reload schema';
commit;

-- check: 0, 0
select (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'bell\_%') as functions, (select count(*) from pg_trigger where tgname in ('bell_attendance','bell_photo')) as triggers;
