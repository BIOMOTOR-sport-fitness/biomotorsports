-- =====================================================================
-- 40_org_admin_restore.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 38_inactive_view_only.sql. Safe to run more than once.
-- Run it again after any re-run of 14 (14 puts back "Owner only").
--
-- Your rule (Dec 12): an Organization Admin may restore an archived
-- (deleted) athlete too, not only the academy Owner.
--
-- After this file, the academy Owner and Organization Admins (and the
-- BIOMOTOR Owner through the existing audited access) can restore an
-- archived athlete. Every restore is written to the audit log
-- ("restore", with who did it), as before. Nobody else can restore.
-- Changes no data, only who can restore.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.athlete_status_rules()') is null then
    raise exception 'Run 38_inactive_view_only.sql first. Nothing was changed.';
  end if;
end $$;

create or replace function public.athlete_archive_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare w tstzrange;
begin
  if old.deleted_at is null and new.deleted_at is not null then
    new.data := coalesce(new.data, '{}'::jsonb) || jsonb_build_object(
      'archived_by', auth.uid(), 'archived_at', new.deleted_at, 'purge_after', new.deleted_at + interval '30 days');
    perform bm_log(new.org_id, 'archive', 'athletes', new.id::text, 'deleted in the app: archived for 30 days',
                   jsonb_build_object('name', old.name), jsonb_build_object('purge_after', new.deleted_at + interval '30 days'));
  elsif old.deleted_at is not null and new.deleted_at is null then
    if auth.uid() is not null and new.org_id not in (select admin_orgs()) then
      raise exception 'only the academy Owner or an Organization Admin can restore an archived athlete' using errcode = '42501';
    end if;
    new.data := coalesce(new.data, '{}'::jsonb) - 'archived_by' - 'archived_at' - 'purge_after';
    -- records removed together with the athlete (same save, within 10 minutes) come back too
    w := tstzrange(old.deleted_at - interval '10 minutes', old.deleted_at + interval '10 minutes', '[]');
    update test_results    set deleted_at = null where athlete_id = new.id and deleted_at <@ w;
    update payments        set deleted_at = null where athlete_id = new.id and deleted_at <@ w;
    update athlete_records set deleted_at = null where athlete_id = new.id and deleted_at <@ w;
    perform bm_log(new.org_id, 'restore', 'athletes', new.id::text, '', null, jsonb_build_object('name', new.name));
  elsif old.deleted_at is not null and new.deleted_at is not null and auth.uid() is not null then
    raise exception 'this athlete is archived; the academy Owner or an Organization Admin can restore them first' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.restore_athlete(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select org_id into o from athletes where id = p_id and deleted_at is not null;
  if o is null then return false; end if;
  if o not in (select admin_orgs()) then
    raise exception 'only the academy Owner or an Organization Admin can restore an archived athlete' using errcode = '42501';
  end if;
  update athletes set deleted_at = null where id = p_id;
  return true;
end $$;
grant execute on function public.restore_athlete(uuid) to authenticated;

select 'Done: the academy Owner and Organization Admins can restore an archived athlete; each restore is in the audit log.' as result;
