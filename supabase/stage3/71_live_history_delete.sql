-- =====================================================================
-- 71_live_history_delete.sql  (Dec 25, v285 – BIOMOTOR Live Session: delete old sessions)
-- Run after 65_live_group.sql. Safe to run twice. Deletes nothing by itself.
--
-- live_delete(org, what, session, dry): removes finished live sessions with their "Who joined" lines.
--   what: 'one' (the given session) | 'today' | 'week' (last 7 days, today included) |
--         'older' (older than 7 days) | 'all'. Days are Indian days.
--   dry = true only counts. Returns {"n": sessions, "minors": sessions with an under-18 athlete}.
--   - Only the Owner / Organization Admin of the academy.
--   - Open, scheduled and live sessions are never deleted. (A room left open for more than 8 hours counts as ended.)
--   - One audit line per delete. For sessions with an under-18 athlete it keeps date, athletes and coach,
--     because the parent's list loses them too.
--   - Workout sheets, results and training logs are not touched.
-- =====================================================================
do $$ begin
  if to_regclass('public.live_session_athletes') is null or to_regprocedure('public.admin_orgs()') is null
     or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null then
    raise exception 'Run 63_live_training.sql and 65_live_group.sql first. Nothing was changed.';
  end if;
end $$;

create or replace function public.live_delete(p_org uuid, p_what text, p_session uuid default null, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_minors int; v_keep jsonb; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if p_org is null or p_org not in (select public.admin_orgs()) then
    raise exception 'only the Owner or an Organization Admin can delete live sessions' using errcode = '42501';
  end if;
  if p_what is null or p_what not in ('one','today','week','older','all') or (p_what = 'one' and p_session is null) then
    raise exception 'choose what to delete' using errcode = '22023';
  end if;
  select coalesce(array_agg(x.id), '{}'), count(*) filter (where x.minor) into v_ids, v_minors
    from (select s.id, s.minor, (coalesce(s.started_at, s.starts_at) at time zone 'Asia/Kolkata')::date as d
            from public.live_sessions s
           where s.org_id = p_org
             and (s.status in ('ended','cancelled') or coalesce(s.started_at, s.starts_at) < now() - interval '8 hours')) x
   where case p_what when 'one' then x.id = p_session when 'today' then x.d = v_today when 'week' then x.d > v_today - 7
                     when 'older' then x.d <= v_today - 7 else true end;
  if not coalesce(p_dry, true) and cardinality(v_ids) > 0 then
    select jsonb_agg(jsonb_build_object('id', s.id, 'at', coalesce(s.started_at, s.starts_at), 'ended', s.ended_at, 'by', s.created_by,
             'athletes', (select jsonb_agg(sa.athlete_id) from public.live_session_athletes sa where sa.session_id = s.id)))
      into v_keep from public.live_sessions s where s.id = any (v_ids) and s.minor;
    delete from public.live_sessions s where s.id = any (v_ids);
    perform public.bm_log(p_org, 'purge', 'live_sessions', case when p_what = 'one' then p_session::text end, 'Live session history deleted: ' || p_what,
      jsonb_build_object('sessions', cardinality(v_ids), 'under18', coalesce(v_keep, '[]'::jsonb)), null);
  end if;
  return jsonb_build_object('n', cardinality(v_ids), 'minors', v_minors);
end $$;
revoke all on function public.live_delete(uuid, text, uuid, boolean) from public, anon;
grant execute on function public.live_delete(uuid, text, uuid, boolean) to authenticated;
