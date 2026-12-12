-- =====================================================================
-- 43_move_old_submissions.sql
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 14_archive_speed_rankings.sql. Safe to run more than once.
--
-- Your request (Dec 12): the old academy-wide "To verify" card is gone
-- from Live Speed Testing (app v190). Its older pending sprint
-- submissions (for example Swara Avnish's) move into the new
-- "Athlete sprints waiting for approval" list.
--
-- What this file does, for each older submission that is still
-- Pending and is a sprint:
--   - adds the same sprint as a "Pending" sprint for that athlete, so
--     a coach approves or rejects it in the new list (every approval
--     is written to the audit log, as for any athlete sprint);
--   - marks the old submission "Moved" (it is kept, not deleted);
--   - writes one audit log line per moved sprint.
-- Older jump (CMJ) submissions are not sprints, so they stay as they
-- are. App v190 shows them in the same list with Approve and Reject.
--
-- It also closes the old way in: until now an athlete could still send
-- an "athlete submission" record (the old To verify path) without the
-- per-athlete permission. From now on only staff who may edit that
-- athlete can add or change a submission. Athletes send sprints only
-- through Live Speed Track, with permission, as Pending.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.sprint_rules()') is null or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null then
    raise exception 'Run 14_archive_speed_rankings.sql first. Nothing was changed.';
  end if;
end $$;

create or replace function public.submission_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind <> 'submission' or auth.uid() is null then return new; end if;
  if new.athlete_id in (select editable_athletes()) then return new; end if;
  raise exception 'athletes send sprints in Live Speed Track, after the coach gives permission' using errcode = '42501';
end $$;
drop trigger if exists submission_rules on public.athlete_records;
create trigger submission_rules before insert or update on public.athlete_records
  for each row execute function public.submission_rules();

do $$
declare r record; nid text; nd jsonb; n int := 0;
begin
  for r in
    select s.id, s.org_id, s.athlete_id, s.legacy_id, s.record_date, s.data,
           coalesce(nullif(s.data->>'athlete', ''), a.legacy_id, a.id::text) as app_ath
      from athlete_records s
      join athletes a on a.id = s.athlete_id
     where s.kind = 'submission'
       and s.deleted_at is null
       and s.data->>'status' = 'Pending'
       and coalesce(s.data->>'kind', 'sprint') = 'sprint'
     order by s.record_date, s.id
  loop
    nid := coalesce(nullif(r.legacy_id, ''), r.id::text) || '-sprint';
    nd := jsonb_strip_nulls(jsonb_build_object(
            'id', nid,
            'athlete', r.app_ath,
            'date', coalesce(nullif(r.data->>'date', ''), r.record_date::text),
            'drill', coalesce(nullif(r.data->>'drill', ''), 'Sprint'),
            'distance', r.data->'distance',
            'time', r.data->'time',
            'method', nullif(r.data->>'method', ''),
            'type', case when coalesce(r.data->>'drill', '') ~* 'fly' then 'Flying' else 'Standing' end,
            'note', nullif(r.data->>'note', ''),
            'selfRec', true,
            'status', 'Pending',
            'movedFrom', 'older submission ' || coalesce(nullif(r.legacy_id, ''), r.id::text),
            't', (extract(epoch from now()) * 1000)::bigint));
    insert into athlete_records (org_id, legacy_id, athlete_id, kind, record_date, data)
    values (r.org_id, nid, r.athlete_id, 'sprint', r.record_date, nd)
    on conflict (org_id, kind, legacy_id) where legacy_id is not null do nothing;
    update athlete_records
       set data = data || jsonb_build_object('status', 'Moved', 'movedTo', nid, 'movedAt', now())
     where id = r.id;
    perform bm_log(r.org_id, 'submit', 'athlete_records', nid,
                   'moved from the old To verify list to Athlete sprints waiting for approval', r.data, nd);
    n := n + 1;
  end loop;
  raise notice 'Moved % older sprint submission(s) to the waiting for approval list.', n;
end $$;

-- Check (read only): older submissions and where each one is now.
select o.name as academy, a.name as athlete, s.data->>'kind' as kind, s.data->>'status' as old_status,
       s.data->>'movedTo' as moved_to,
       (select p.data->>'status' from athlete_records p
         where p.org_id = s.org_id and p.kind = 'sprint' and p.legacy_id = s.data->>'movedTo') as sprint_status
  from athlete_records s
  join athletes a on a.id = s.athlete_id
  join organizations o on o.id = s.org_id
 where s.kind = 'submission' and s.deleted_at is null
 order by 1, 2;
