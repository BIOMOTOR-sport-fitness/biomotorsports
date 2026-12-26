-- UNDO of 81_attendance_lock.sql: back to 79_coach_locks.sql. Load Settings need the Owner's approval again, the attendance reports are open for
-- every coach again. No attendance entry, setting or team is changed. Lost: who had the attendance lock open (the audit log keeps it).
begin;
delete from public.setting_access where area = 'attendance';
alter table public.setting_access drop constraint if exists setting_access_area_check;
alter table public.setting_access add constraint setting_access_area_check check (area in ('recruiting','load','ready','analytics','teams'));
create or replace function public.sa_needs(p_role text, p_area text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p_role in ('Head Coach','Staff Manager','Coach','Sport Scientist','Trainer','Assistant','Physio')
                  and p_area in ('recruiting','load','ready','analytics','teams')
                  and not (p_area = 'teams' and p_role in ('Head Coach','Staff Manager')), false)
$$;

create or replace function public.sa_orgs(p_area text) returns setof uuid
language sql stable security definer set search_path = public as $$
  select s.org_id from setting_access s
   where s.user_id = auth.uid() and s.area = p_area and s.status = 'open'
     and s.org_id in (select my_orgs()) and sa_needs(my_role_in(s.org_id), p_area)
$$;

create or replace function public.setting_access_state(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ro text := my_role_in(p_org);
begin
  if ro = '' then raise exception 'not a member of this academy' using errcode = '42501'; end if;
  return jsonb_build_object('role', ro,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('u', s.user_id, 'a', s.area, 's', s.status, 'p', s.purpose, 'n', s.note, 'r', s.requested_at, 'd', s.decided_at)
                                       order by s.requested_at desc nulls last, s.area)
                        from setting_access s join org_members m on m.org_id = s.org_id and m.user_id = s.user_id
                       where s.org_id = p_org and m.status = 'Active' and sa_needs(m.role, s.area) and (s.user_id = auth.uid() or ro = 'Owner')), '[]'::jsonb),
    'fill', coalesce((select jsonb_agg(coalesce(t.legacy_id, t.id::text)) from teams t where t.org_id = p_org and t.id in (select my_staff_teams())), '[]'::jsonb));
end $$;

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
drop function if exists public.att_first_day(uuid);
commit;
