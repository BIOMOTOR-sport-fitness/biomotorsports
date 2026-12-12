-- =====================================================================
-- 41_archived_by_fallback.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 38_inactive_view_only.sql (and 40). Safe to run more than once.
-- Run it again after any re-run of 14 or 38 (both put back the old
-- Archived athletes list).
--
-- Your request (Dec 12): in the Archived athletes list, "Deleted by" is
-- empty for older archives (for example rati and Test Athlete). Fill it
-- from the audit log where possible, otherwise show "Unknown".
--
-- "Deleted by" now comes from, in this order:
--   1. who the app recorded when the athlete was deleted (as before);
--   2. the newest audit log line for that athlete that archived it
--      ("archive", or an audited change that set it deleted);
--   3. otherwise "Unknown".
-- A delete made in the SQL editor has no user, so it shows "Unknown".
-- Only the list changes. No data, roles or rules change.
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

-- The list itself, used by archived_athletes() below and by the check at
-- the end. Not callable from the app (no grant to app users).
create or replace function public.archived_athletes_list(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', x.id, 'app_id', x.app_id, 'name', x.name, 'archived_at', x.deleted_at,
             'purge_after', x.deleted_at + interval '30 days',
             'archived_by', coalesce(
                nullif(m.display_name, ''), nullif(p.name, ''), nullif(p.email, ''), 'Unknown'),
             'archived_by_from', case when x.app_by is not null and coalesce(m.user_id, p.id) is not null then 'app'
                                      when x.log_by is not null and coalesce(m.user_id, p.id) is not null then 'audit log'
                                      else 'unknown' end)
           order by x.deleted_at desc)
      from (
        select a.id, coalesce(a.legacy_id, a.id::text) as app_id, a.name, a.deleted_at, a.org_id,
               case when (a.data->>'archived_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    then (a.data->>'archived_by')::uuid end as app_by,
               (select l.user_id
                  from audit_log l
                 where l.table_name = 'athletes'
                   and l.row_id = a.id::text
                   and l.user_id is not null
                   and (l.action = 'archive'
                        or (l.action = 'update'
                            and l.old_data->>'deleted_at' is null
                            and l.new_data->>'deleted_at' is not null))
                 order by l.at desc, l.id desc
                 limit 1) as log_by
          from athletes a
         where a.org_id = p_org and a.deleted_at is not null
      ) x
      left join org_members m on m.org_id = x.org_id and m.user_id = coalesce(x.app_by, x.log_by)
      left join profiles p on p.id = coalesce(x.app_by, x.log_by)), '[]'::jsonb)
$$;
revoke all on function public.archived_athletes_list(uuid) from public, anon, authenticated;

create or replace function public.archived_athletes(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_org not in (select admin_orgs()) then
    raise exception 'only the academy Owner or an Organization Admin sees the archive' using errcode = '42501';
  end if;
  return archived_athletes_list(p_org);
end $$;

revoke all on function public.archived_athletes(uuid) from public, anon;
grant execute on function public.archived_athletes(uuid) to authenticated;

-- Check (read only): every archived athlete with who deleted them and
-- where that name came from ("app", "audit log" or "unknown").
select o.name as academy, r->>'name' as athlete, r->>'archived_by' as deleted_by,
       r->>'archived_by_from' as found_in, (r->>'archived_at')::timestamptz as deleted_on
  from organizations o
  cross join lateral jsonb_array_elements(public.archived_athletes_list(o.id)) r
 order by 1, 5 desc;
