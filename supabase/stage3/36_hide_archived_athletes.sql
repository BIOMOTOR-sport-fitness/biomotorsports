-- =====================================================================
-- 36_hide_archived_athletes.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 14_archive_speed_rankings.sql, 18_share_reports_programs.sql
-- and 21_athlete_private_notes.sql. Safe to run more than once.
--
-- Your rule (Dec 12): an archived athlete is hidden from the coach on the
-- server too, not only in the app. The Owner's Restore works as before.
--
-- After this file, an archived athlete (Delete = archive for 30 days) and
-- everything that hangs on them (test results, records, notes, team
-- places, permissions, ranking settings) can be read and changed only by:
--   * the academy Owner and Organization Admins (they see the Archived
--     athletes list; only the Owner can restore, as before),
--   * the BIOMOTOR Owner, through the existing audited access.
-- Nobody else reads or changes them: not the assigned coach, not a Head
-- Coach or Staff Manager, not a team coach, not the athlete's own login
-- or a parent. As soon as the Owner restores the athlete, everything is
-- visible again to the same people as before.
--
-- Coach links, athlete links and parent links are NOT changed, so a
-- restore brings the coach, the athlete login and the parent back too.
-- Nothing is deleted. Changes no data, only who can see it.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.self_athletes()') is null or to_regprocedure('public.archived_athletes(uuid)') is null then
    raise exception 'Run 14_archive_speed_rankings.sql first. Nothing was changed.';
  end if;
  if to_regclass('public.record_shares') is null then
    raise exception 'Run 18_share_reports_programs.sql first. Nothing was changed.';
  end if;
  if to_regclass('public.athlete_private') is null or to_regprocedure('public.staff_athletes()') is null then
    raise exception 'Run 21_athlete_private_notes.sql first. Nothing was changed.';
  end if;
end $$;

-- Athletes the signed-in user sees. Owner / Organization Admin: all of the
-- academy, archived ones included. Everyone else: only athletes that are
-- not archived.
create or replace function public.visible_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select admin_orgs())
  union
  select a.id from athletes a where a.org_id in (select wide_orgs()) and a.deleted_at is null
  union
  select tm.athlete_id from team_members tm join athletes a on a.id = tm.athlete_id and a.deleted_at is null
   where tm.team_id in (select my_staff_teams())
  union
  select ca.athlete_id from coach_assignments ca join athletes a on a.id = ca.athlete_id and a.deleted_at is null
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select read_staff_orgs())
  union
  select linked_athletes()
$$;

-- Athletes the signed-in user may change (same rule for archived ones)
create or replace function public.editable_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select admin_orgs())
  union
  select a.id from athletes a where a.org_id in (select wide_orgs()) and a.deleted_at is null
  union
  select tm.athlete_id from team_members tm
    join team_staff ts on ts.team_id = tm.team_id and ts.user_id = auth.uid()
    join athletes a on a.id = tm.athlete_id and a.deleted_at is null
   where ts.org_id in (select staff_orgs())
  union
  select ca.athlete_id from coach_assignments ca join athletes a on a.id = ca.athlete_id and a.deleted_at is null
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select staff_orgs())
$$;

-- Staff who may read the staff-only notes (21): the same rule
create or replace function public.staff_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select admin_orgs())
  union
  select a.id from athletes a where a.org_id in (select wide_orgs()) and a.deleted_at is null
  union
  select tm.athlete_id from team_members tm join athletes a on a.id = tm.athlete_id and a.deleted_at is null
   where tm.team_id in (select my_staff_teams())
  union
  select ca.athlete_id from coach_assignments ca join athletes a on a.id = ca.athlete_id and a.deleted_at is null
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select read_staff_orgs())
$$;

-- The athlete's own login and their parents: not while the athlete is archived
create or replace function public.linked_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.athlete_id from athlete_links l join athletes a on a.id = l.athlete_id and a.deleted_at is null
   where l.user_id = auth.uid() and l.status = 'Active' and l.org_id in (select my_orgs())
$$;
create or replace function public.self_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.athlete_id from athlete_links l join athletes a on a.id = l.athlete_id and a.deleted_at is null
   where l.user_id = auth.uid() and l.status = 'Active' and l.relation = 'self' and l.org_id in (select my_orgs())
$$;

-- The athlete row itself: the "I added this athlete" rule no longer shows
-- an archived athlete to the staff member who added them
drop policy if exists ath_read on public.athletes;
create policy ath_read on public.athletes for select to authenticated
  using (id in (select visible_athletes())
         or (created_by = auth.uid() and org_id in (select staff_orgs()) and deleted_at is null));

-- Team places: a Head Coach / Staff Manager changed team places of the whole
-- academy through "all rows of my academy"; now only of athletes they may
-- change, so an archived athlete's team place is hidden from them too.
-- (Owner / Organization Admin and team coaches: as before.)
drop policy if exists tm_write on public.team_members;
create policy tm_write on public.team_members for all to authenticated
  using (athlete_id in (select editable_athletes()) and (org_id in (select wide_orgs()) or team_id in (select my_staff_teams())))
  with check (athlete_id in (select editable_athletes()) and (org_id in (select wide_orgs()) or team_id in (select my_staff_teams())));

grant execute on function public.visible_athletes(), public.editable_athletes(), public.staff_athletes(),
  public.linked_athletes(), public.self_athletes() to authenticated;

select 'Done: archived athletes are now hidden on the server from everyone except the academy Owner and Organization Admins. Restore brings them back.' as result;
