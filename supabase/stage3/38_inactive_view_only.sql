-- =====================================================================
-- 38_inactive_view_only.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 36_hide_archived_athletes.sql (and 32_save_people.sql). Safe to run
-- more than once. Run it again after any re-run of 36.
-- Once 38 has written an "inactive" or "activate" line, re-running 14, 18 or
-- 32 stops with an audit_log_action_check error: run 38 instead of them.
--
-- Your rule (Dec 12):
--   * Inactive (a break) is its own status. Coaches still see an
--     inactive athlete, view only. Only the academy Owner and an
--     Organization Admin can set an athlete inactive or make them
--     active again.
--   * Delete / Archive ("Left academy") is not Inactive: it is the
--     30-day archive (deleted_at). An archived athlete is seen only by
--     the academy Owner and Organization Admins (36). The Owner restores,
--     as before.
--
-- After this file, for an athlete whose status is Inactive:
--   * the assigned coach, a team coach, a Head Coach and a Staff Manager
--     can still READ the athlete and everything about them, but cannot
--     change the athlete, add or change results, records, staff-only
--     notes or team places, delete (archive) the athlete, give the
--     athlete a permission, or share a report with them;
--   * only the academy Owner and Organization Admins (and the BIOMOTOR
--     Owner through the existing audited access) can change anything,
--     and only they can move the status to or from Inactive. Each such
--     change is written to the audit log ("inactive" / "activate").
-- Also: the Archived athletes list can now be read by Organization
-- Admins too (Restore stays Owner only), and a coach can no longer give
-- an archived athlete a permission or share a report with them.
-- Changes no data, only who can do what.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.archived_athletes(uuid)') is null or to_regprocedure('public.can_set_athlete_perm(uuid)') is null then
    raise exception 'Run 14_archive_speed_rankings.sql first. Nothing was changed.';
  end if;
  if to_regprocedure('public.staff_athletes()') is null
     or position('deleted_at is null' in pg_get_functiondef('public.visible_athletes()'::regprocedure)) = 0 then
    raise exception 'Run 36_hide_archived_athletes.sql first. Nothing was changed.';
  end if;
end $$;

-- Athletes the signed-in user may CHANGE. Owner / Organization Admin: all of
-- the academy, as before. Everyone else: only athletes that are not archived
-- and not inactive (an inactive athlete is view only for them).
create or replace function public.editable_athletes() returns setof uuid
language sql stable security definer set search_path = public as $$
  select a.id from athletes a where a.org_id in (select admin_orgs())
  union
  select a.id from athletes a where a.org_id in (select wide_orgs())
     and a.deleted_at is null and a.status not in ('Inactive','Archived')
  union
  select tm.athlete_id from team_members tm
    join team_staff ts on ts.team_id = tm.team_id and ts.user_id = auth.uid()
    join athletes a on a.id = tm.athlete_id and a.deleted_at is null and a.status not in ('Inactive','Archived')
   where ts.org_id in (select staff_orgs())
  union
  select ca.athlete_id from coach_assignments ca
    join athletes a on a.id = ca.athlete_id and a.deleted_at is null and a.status not in ('Inactive','Archived')
   where ca.coach_id = auth.uid() and ca.status = 'Active' and ca.org_id in (select staff_orgs())
$$;

-- Who may give the athlete a permission (Speed Track) or share a report with
-- them: Owner / Organization Admin, or the assigned coach while the athlete
-- is neither archived nor inactive.
create or replace function public.can_set_athlete_perm(p_athlete uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from athletes a where a.id = p_athlete and a.deleted_at is null and a.org_id in (select admin_orgs()))
      or exists (select 1 from coach_assignments ca
                   join athletes a on a.id = ca.athlete_id and a.deleted_at is null and a.status not in ('Inactive','Archived')
                  where ca.athlete_id = p_athlete and ca.coach_id = auth.uid() and ca.status = 'Active'
                    and ca.org_id in (select staff_orgs()))
$$;

-- Only Owner / Organization Admin move an athlete to or from Inactive
create or replace function public.athlete_status_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare was text := case when tg_op = 'UPDATE' then old.status end;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  if not (coalesce(was, '') in ('Inactive','Archived') or new.status in ('Inactive','Archived')) then return new; end if;
  if auth.uid() is null then return new; end if;                          -- SQL editor / copy script
  if new.org_id not in (select admin_orgs()) then
    raise exception 'only the academy Owner or an Organization Admin can set an athlete inactive or make them active again'
      using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    perform bm_log(new.org_id, case when new.status in ('Inactive','Archived') then 'inactive' else 'activate' end,
                   'athletes', new.id::text, '', jsonb_build_object('name', new.name, 'status', old.status),
                   jsonb_build_object('name', new.name, 'status', new.status));
  end if;
  return new;
end $$;
drop trigger if exists athlete_status_rules on public.athletes;
create trigger athlete_status_rules before insert or update on public.athletes
  for each row execute function public.athlete_status_rules();

-- The Archived athletes list: Owner and Organization Admins (Restore stays Owner only)
create or replace function public.archived_athletes(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_org not in (select admin_orgs()) then
    raise exception 'only the academy Owner or an Organization Admin sees the archive' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'app_id', coalesce(a.legacy_id, a.id::text), 'name', a.name, 'archived_at', a.deleted_at,
             'purge_after', a.deleted_at + interval '30 days',
             'archived_by', coalesce(nullif(m.display_name, ''), nullif(p.name, ''), p.email, ''))
           order by a.deleted_at desc)
      from athletes a
      left join org_members m on m.org_id = a.org_id and m.user_id = (a.data->>'archived_by')::uuid
      left join profiles p on p.id = (a.data->>'archived_by')::uuid
     where a.org_id = p_org and a.deleted_at is not null), '[]'::jsonb);
end $$;

-- Two new audit actions (all earlier ones kept), readable by Owner / Organization Admin
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in
  ('open','close','view','insert','update','delete',
   'archive','restore','purge','permission','submit','approve','reject','ranking','share','unshare',
   'people_add','people_change','people_remove','inactive','activate'));

drop policy if exists al_org_read on public.audit_log;
create policy al_org_read on public.audit_log for select to authenticated
  using (org_id in (select admin_orgs())
         and action in ('archive','restore','purge','permission','submit','approve','reject','ranking','share','unshare',
                        'people_add','people_change','people_remove','inactive','activate'));

grant execute on function public.editable_athletes(), public.can_set_athlete_perm(uuid), public.archived_athletes(uuid) to authenticated;

select 'Done: an inactive athlete is view only for coaches; only the Owner or an Organization Admin can set Inactive or make an athlete active again.' as result;
