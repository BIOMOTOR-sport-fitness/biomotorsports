-- BIOMOTOR – UNDO for 77_calendar_names.sql: athletes and parents see the whole calendar list again, with all names.
-- Rules only; no saved record is touched.
begin;
alter policy or_read on public.org_records
  using (org_id in (select read_staff_orgs()) or (visibility = 'members' and org_id in (select my_orgs())));
create or replace function public.portal_records()
returns table (id uuid, org_id uuid, kind text, name text, record_date date, legacy_id text, data jsonb, source text)
language sql stable security definer set search_path = public as $$
  with mine as (
    select a.id, a.org_id, a.legacy_id from athletes a
     where a.id in (select linked_athletes()) and a.deleted_at is null
  )
  -- shared reports (the copy carries the athlete id, so the app links it to the right athlete)
  select o.id, o.org_id, o.kind, o.name, o.record_date, o.legacy_id,
         bm_jsonb_private_out(o.data) || jsonb_build_object('athlete', m.legacy_id),
         'shared'
    from record_shares s
    join org_records o on o.id = s.record_id and o.deleted_at is null
    join mine m on m.id = s.athlete_id and m.org_id = o.org_id
  union all
  -- Quick Programs with an active assignment for me
  select o.id, o.org_id, o.kind, o.name, o.record_date, o.legacy_id, bm_jsonb_private_out(o.data, false), 'program'
    from org_records o
   where o.kind = 'program' and o.deleted_at is null
     and exists (select 1 from athlete_records ar join mine m on m.id = ar.athlete_id
                  where ar.org_id = o.org_id and ar.kind = 'assignment' and ar.deleted_at is null
                    and coalesce(ar.data->>'status', '') <> 'Archived'
                    and ar.data->>'program' = o.legacy_id)
  union all
  -- season plans / periodisation programs linked to me by athlete id (others in the plan are cut out)
  select o.id, o.org_id, o.kind, o.name, o.record_date, o.legacy_id,
         case when jsonb_typeof(o.data->'assign'->'aids') = 'array'
              then jsonb_set(bm_jsonb_private_out(o.data, false), '{assign,aids}',
                     coalesce((select jsonb_agg(x) from jsonb_array_elements_text(o.data->'assign'->'aids') x
                                where x in (select m.legacy_id from mine m where m.org_id = o.org_id)), '[]'::jsonb))
              else bm_jsonb_private_out(o.data, false) end,
         'program'
    from org_records o
   where o.kind = 'pdPrograms' and o.deleted_at is null
     and exists (select 1 from mine m
                  where m.org_id = o.org_id and m.legacy_id is not null
                    and (o.data->>'athlete' = m.legacy_id or o.data#>>'{goal,aid}' = m.legacy_id
                         or (jsonb_typeof(o.data->'assign'->'aids') = 'array' and o.data->'assign'->'aids' ? m.legacy_id)))
$$;
revoke all on function public.portal_records() from public, anon;
grant execute on function public.portal_records() to authenticated;
drop function if exists public.bm_calendar_clean();
drop function if exists public.bm_calendar_rows();
drop function if exists public.bm_jsonb_names_out(jsonb, text);
drop function if exists public.bm_jsonb_mine(jsonb, text[]);
drop function if exists public.bm_names_out(text, text);
drop function if exists public.bm_name_rx(text);
drop function if exists public.bm_words(text);
commit;
