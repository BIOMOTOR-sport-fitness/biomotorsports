-- =====================================================================
-- 81_attendance_lock.sql  (Dec 26, v295)
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 79_coach_locks.sql.
-- Safe to run twice. Changes no attendance entry, no setting and no team. UNDO: 81_attendance_lock_UNDO.sql.
--
-- WHAT IT CHANGES (decided by the BIOMOTOR Owner on Dec 26)
--   1. Load Settings (Quick Programs) are no longer locked: every coach and staff role of file 79 may save them without a request.
--      They still go through save_coach_setting(), so only that part of the settings is written, inside sensible limits, with an audit line.
--   2. New lock "attendance" for Coach, Sport Scientist, Trainer, Assistant and Physio: the attendance reports of the athletes.
--        open as before : marking athletes (today and the last 7 days), the live code, check-in photos, the coach's OWN attendance in every month
--        locked         : athletes' entries more than 7 days ago, Month report and Month by month
--      A coach asks with a purpose, the academy Owner opens it for that one person and can lock it again at any time, as in file 79.
--      Owner, Organization Admin, Head Coach, Staff Manager and Viewer see what they saw before.
--   The server decides: a locked login does not receive the locked entries at all.
-- =====================================================================
begin;
do $$ begin
  if to_regprocedure('public.sa_needs(text,text)') is null or to_regprocedure('public.att_photo_info(uuid,uuid)') is null then
    raise exception 'Run 75_attendance_photo.sql and 79_coach_locks.sql first. Nothing was changed.';
  end if;
end $$;

-- 'load' stays allowed here, because requests from yesterday may still be saved with it
alter table public.setting_access drop constraint if exists setting_access_area_check;
alter table public.setting_access add constraint setting_access_area_check check (area in ('recruiting','load','ready','analytics','teams','attendance'));

create or replace function public.sa_needs(p_role text, p_area text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p_role in ('Head Coach','Staff Manager','Coach','Sport Scientist','Trainer','Assistant','Physio')
                  and p_area in ('recruiting','ready','analytics','teams','attendance')
                  and not (p_area in ('teams','attendance') and p_role in ('Head Coach','Staff Manager')), false)
$$;

-- academies where this setting is open for me: the Owner opened it, or (Load Settings) it needs no approval
create or replace function public.sa_orgs(p_area text) returns setof uuid
language sql stable security definer set search_path = public as $$
  select s.org_id from setting_access s
   where s.user_id = auth.uid() and s.area = p_area and s.status = 'open'
     and s.org_id in (select my_orgs()) and sa_needs(my_role_in(s.org_id), p_area)
  union
  select o from my_orgs() o
   where p_area = 'load' and my_role_in(o) in ('Head Coach','Staff Manager','Coach','Sport Scientist','Trainer','Assistant','Physio')
$$;

-- what the app shows. Changed: 'areas' = the locks that this file knows (the app then does not lock Load Settings)
create or replace function public.setting_access_state(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ro text := my_role_in(p_org);
begin
  if ro = '' then raise exception 'not a member of this academy' using errcode = '42501'; end if;
  return jsonb_build_object('role', ro, 'areas', '["attendance","ready","analytics","teams","recruiting"]'::jsonb,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('u', s.user_id, 'a', s.area, 's', s.status, 'p', s.purpose, 'n', s.note, 'r', s.requested_at, 'd', s.decided_at)
                                       order by s.requested_at desc nulls last, s.area)
                        from setting_access s join org_members m on m.org_id = s.org_id and m.user_id = s.user_id
                       where s.org_id = p_org and m.status = 'Active' and sa_needs(m.role, s.area) and (s.user_id = auth.uid() or ro = 'Owner')), '[]'::jsonb),
    'fill', coalesce((select jsonb_agg(coalesce(t.legacy_id, t.id::text)) from teams t where t.org_id = p_org and t.id in (select my_staff_teams())), '[]'::jsonb));
end $$;

-- the first day of the athletes' entries that this login may see; null = every day
create or replace function public.att_first_day(p_org uuid) returns date
language sql stable security definer set search_path = public as $$
  select case when sa_needs(my_role_in(p_org), 'attendance') and not exists (select 1 from sa_orgs('attendance') o where o = p_org) then att_today() - 7 end
$$;

-- one month (file 73). Changed: with the lock on, athletes' entries only from the last 7 days; + 'lim' for the app
create or replace function public.att_month(p_org uuid, p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_from date := date_trunc('month', p_month)::date; v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_admin boolean; v_wide boolean; v_vis uuid[]; v_lim date; r jsonb;
begin
  if p_org is null or p_org not in (select read_staff_orgs()) then raise exception 'only staff of this academy can open the attendance list' using errcode = '42501'; end if;
  v_admin := p_org in (select admin_orgs()); v_wide := p_org in (select wide_orgs()); v_lim := att_first_day(p_org);
  select coalesce(array_agg(x), '{}') into v_vis from (select x from visible_athletes() x except select linked_athletes() where not v_wide) q(x);
  perform att_live_stamp(p_org, v_from, v_to);
  select jsonb_build_object('month', v_from, 'today', att_today(), 'admin', v_admin, 'wide', v_wide, 'mark', p_org in (select staff_orgs()), 'lim', v_lim,
    'rows', coalesce((select jsonb_agg(att_json(a, e.lv, e.ev, e.fl, e.nt, v_admin) order by a.day, a.marked_at)
        from att_eval(p_org, v_from, v_to, v_admin) e join attendance a on a.id = e.id
       where (a.athlete_id = any (v_vis) and (v_lim is null or a.day >= v_lim)) or (a.staff_id is not null and (v_wide or a.staff_id = auth.uid()))), '[]'::jsonb),
    'totals', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('a', m.athlete_id, 's', m.staff_id, 'p', m.present, 'l', m.late, 'ab', m.absent, 'e', m.excused,
         'ok', m.ok, 'ck', m.to_check, 'fk', m.fake))) from attendance_months m where m.org_id = p_org and m.month = v_from
         and ((m.athlete_id = any (v_vis) and v_lim is null) or (m.staff_id is not null and (v_wide or m.staff_id = auth.uid())))), '[]'::jsonb),
    'cleared', (select jsonb_build_object('at', c.cleared_at, 'by', att_name(p_org, c.cleared_by), 'n', c.entries, 'totals', c.totals)
                  from attendance_cleared c where c.org_id = p_org and c.month = v_from),
    'names', coalesce((select jsonb_object_agg(q.id, q.name) from (
         select a.id, a.name from athletes a where a.org_id = p_org and a.id = any (v_vis)
          and (exists (select 1 from attendance t where t.athlete_id = a.id and t.day between greatest(v_from, coalesce(v_lim, v_from)) and v_to)
            or (v_lim is null and exists (select 1 from attendance_months t where t.athlete_id = a.id and t.month = v_from)))
         union all select m.user_id, m.display_name from org_members m where m.org_id = p_org and btrim(m.display_name) <> ''
          and (v_wide or m.role not in ('Athlete','Parent'))) q), '{}'::jsonb),
    'round', (select jsonb_build_object('id', q.id, 'sl', q.slot) from attendance_rounds q where q.org_id = p_org and q.opened_by = auth.uid() and q.closes_at > now() order by q.opened_at desc limit 1))
  into r;
  return r;
end $$;

-- several months (file 75). Changed: with the lock on, only the coach's own line
create or replace function public.att_months(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_from date := date_trunc('month', p_from)::date; v_to date := (date_trunc('month', p_to) + interval '1 month - 1 day')::date; v_admin boolean; v_wide boolean; v_vis uuid[];
begin
  if p_org is null or p_org not in (select read_staff_orgs()) then raise exception 'only staff of this academy can open the attendance list' using errcode = '42501'; end if;
  if v_to - v_from > 800 then raise exception 'choose 24 months or less' using errcode = '22023'; end if;
  v_admin := p_org in (select admin_orgs()); v_wide := p_org in (select wide_orgs());
  if att_first_day(p_org) is null then
    select coalesce(array_agg(x), '{}') into v_vis from (select x from visible_athletes() x except select linked_athletes() where not v_wide) q(x);
  else v_vis := '{}'; end if;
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

-- the story of one entry (file 73). Changed: with the lock on, not for older entries of athletes
create or replace function public.att_history(p_entry uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a attendance; v_admin boolean;
begin
  select * into a from attendance where id = p_entry;
  if not found or a.org_id not in (select read_staff_orgs())
     or not coalesce(case when a.athlete_id is not null then a.athlete_id in (select visible_athletes()) and a.day >= coalesce(att_first_day(a.org_id), a.day)
                          else a.staff_id = auth.uid() or a.org_id in (select wide_orgs()) end, false) then
    raise exception 'you cannot see this entry' using errcode = '42501'; end if;
  v_admin := a.org_id in (select admin_orgs());
  return coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('at', l.at, 'by', coalesce(nullif(att_name(a.org_id, l.by_user), ''), case when l.by_user is null then null else 'Unknown' end),
      'ac', l.action, 'was', nullif(l.was, ''), 'now', nullif(l.now_is, ''), 'note', nullif(l.note, ''))) order by l.id)
    from attendance_log l where l.entry_id = p_entry and (v_admin or l.action <> 'answer' or l.by_user = auth.uid())), '[]'::jsonb);
end $$;

revoke all on function public.att_first_day(uuid) from public, anon, authenticated;
commit;
