-- =====================================================================
-- 88_night_and_minute_bell.sql  (Dec 31, v319)
-- 1) The attendance approval bell of athletes and parents is silent from 10 PM to 7 AM (Indian time). The question stays open and rings again at 7 AM.
-- 2) Phones with the newer Android app (label ends with "app 2") get the approval bell as data, so Google does not slow it down (Edge Function "bell").
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 87_attendance_approval.sql. Safe to run twice. Changes no record.
-- UNDO: run 87_attendance_approval.sql again, then: drop function if exists public.bell_night();
-- =====================================================================
create or replace function public.bell_night() returns boolean language sql stable set search_path = public as
$$ select extract(hour from now() at time zone 'Asia/Kolkata')::integer not between 7 and 21 $$;
revoke all on function public.bell_night() from public, anon, authenticated;

-- three small changes inside functions of file 87. Each one is made only if its text is there exactly once; otherwise nothing at all is changed.
do $do$
declare r record; d text;
begin
  for r in select * from (values
    ('public.att_ask_ring(text,uuid,uuid,uuid)', 'declare v_kick boolean;
begin
', 'declare v_kick boolean;
begin
  if p_kind = ''ask'' and bell_night() then return; end if;                        -- 88: silent at night
'),
    ('public.att_ask_remind()', 'where q.state = ''open'' and q.side = ''family'' and', 'where not bell_night() and q.state = ''open'' and q.side = ''family'' and'),
    ('public.bell_take(text,boolean)', 'd.kind as via, d.address,', 'd.kind as via, d.label, d.address,'),
    ('public.bell_take(text,boolean)', '''via'', t.via, ''a'', t.address,', '''via'', t.via, ''dt'', t.kind = ''ask'' and t.via = ''fcm'' and t.label ~ '' app 2$'', ''a'', t.address,')
  ) v(f, a, b) loop
    d := replace(pg_get_functiondef(r.f::regprocedure), E'\r', '');
    if position(r.b in d) > 0 then continue; end if;                              -- already done
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception 'text not found once in %', r.f; end if;
    execute replace(d, r.a, r.b);
  end loop;
end $do$;
select 'Done: night pause and minute bell are ready.' as result;
