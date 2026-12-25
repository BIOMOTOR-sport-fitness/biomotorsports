-- BIOMOTOR – 77_calendar_names.sql
-- An athlete sees only their own tests and events in the Calendar, a parent only their child's.
-- Shared items (a team session, a camp) stay, without the names of other athletes.
-- Owner, admins, coaches and all other staff keep the view they have: nothing changes for them.
--
-- WHAT IT CHANGES (rules only; no saved record is changed or deleted)
--   1) policy or_read on org_records: an athlete / parent reads an event, calendar item or testing session directly
--      only when nothing in it is about another athlete
--   2) portal_records(): the app already asks this function for "my" records. It now also gives the shared items
--      that did name somebody, with those names taken out
-- The app needs no change: version 293 works before and after this file, and an open app reads its list again by itself.
-- Safe to run twice. Tested on a local copy with made-up people: every role before and after, 200 athletes and 2000 items.
-- UNDO: 77_calendar_names_UNDO.sql (puts the policy and portal_records() back as they were).
begin;

-- the words of a name as a search pattern: "Asha Rao" finds "asha  rao", "Asha-Rao", "Asha Rao's", "Asha Raochi"
create or replace function public.bm_name_rx(p text) returns text
language sql immutable set search_path = public as $$
  select string_agg(regexp_replace(w, '([][(){}.*+?^$|\\])', '\\\1', 'g'), '[^[:alnum:]]{1,3}' order by n)
         || '(?:ch(?:a|i|e|ya|yas)|la|ne|ni|ji|sathi|s)?'
    from regexp_split_to_table(btrim(coalesce(p, '')), '[[:space:].,]+') with ordinality as t(w, n)
   where w <> ''
$$;

-- the words of a text, also without an ending such as "chi" or "la" (a quick look before the slower name search)
create or replace function public.bm_words(t text) returns text[]
language sql immutable set search_path = public as $$
  select coalesce(array_agg(distinct w) || array_agg(distinct regexp_replace(w, '(ch(a|i|e|ya|yas)|la|ne|ni|ji|sathi|s)$', '')), '{}')
    from regexp_split_to_table(lower(coalesce(t, '')), '[][[:space:],.;:/|(){}<>"''`&+*#@!?=~^%$\\_–—‘’“”…•·-]+') w where w <> ''
$$;

-- a text without the names in pattern list p_rx
create or replace function public.bm_names_out(t text, p_rx text) returns text
language sql immutable set search_path = public as $$
  select case when p_rx is null or t is null then t
              else regexp_replace(t, '(^|[][[:space:],.;:/|(){}<>"''`&+*#@!?=~^%$\\_–—‘’“”…•·-])(?:' || p_rx || ')(?=$|[][[:space:],.;:/|(){}<>"''`&+*#@!?=~^%$\\_–—‘’“”…•·-])',
                                  '\1another athlete', 'gi') end
$$;

-- the same for every text inside a record
create or replace function public.bm_jsonb_names_out(j jsonb, p_rx text) returns jsonb
language plpgsql immutable set search_path = public as $$
begin
  case jsonb_typeof(j)
    when 'string' then return to_jsonb(bm_names_out(j #>> '{}', p_rx));
    when 'object' then return coalesce((select jsonb_object_agg(e.key, bm_jsonb_names_out(e.value, p_rx)) from jsonb_each(j) e), '{}'::jsonb);
    when 'array'  then return coalesce((select jsonb_agg(bm_jsonb_names_out(e.value, p_rx) order by e.n)
                                          from jsonb_array_elements(j) with ordinality as e(value, n)), '[]'::jsonb);
    else return j;
  end case;
end $$;

-- a list of athlete ids, only mine
create or replace function public.bm_jsonb_mine(j jsonb, p_mine text[]) returns jsonb
language sql immutable set search_path = public as $$
  select coalesce(jsonb_agg(e.value order by e.n), '[]'::jsonb)
    from jsonb_array_elements(case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end) with ordinality as e(value, n)
   where e.value #>> '{}' = any (p_mine)
$$;

-- events, calendar items and testing sessions as the signed-in athlete / parent may see them.
-- clean = the record itself is fine to read; otherwise data / name are the cleaned copy.
create or replace function public.bm_calendar_rows()
returns table (id uuid, org_id uuid, kind text, name text, record_date date, legacy_id text, data jsonb, clean boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  o uuid; r record; mine text[]; own_names text[]; own_words text[]; rx_full text; rx_all text; heads text[]; hit boolean; refs text[]; d jsonb; nm text; title text;
  -- words that are never taken for a name when they stand alone
  plain constant text[] := array['test','tests','demo','team','coach','athlete','player','trial','guest','admin','parent','sample','camp','match','final','new','the','and'];
begin
  for o in select m.org_id from my_memberships() m where m.role in ('Athlete', 'Parent') loop
    select coalesce(array_agg(x.i), '{}') into mine
      from (select unnest(array[a.legacy_id, a.id::text]) i from athletes a
             where a.org_id = o and a.id in (select linked_athletes())) x where x.i is not null;
    select coalesce(array_agg(lower(regexp_replace(btrim(a.name), '\s+', ' ', 'g'))), '{}') into own_names
      from athletes a where a.org_id = o and a.id in (select linked_athletes());
    own_words := regexp_split_to_array(array_to_string(own_names, ' '), '[[:space:].,]+');

    -- names of every other athlete of the academy, archived ones too: the full name (and first + last word of a long name) …
    with n as (select distinct lower(regexp_replace(btrim(a.name), '\s+', ' ', 'g')) x from athletes a
                where a.org_id = o and btrim(coalesce(a.name, '')) <> ''),
         f as (select x, regexp_split_to_array(x, '[[:space:].,]+') w from n where x <> all (own_names)),
         full_n as (select x p from f where cardinality(w) > 1 or (length(x) > 2 and x <> all (plain))
                    union select w[1] || ' ' || w[cardinality(w)] from f where cardinality(w) > 2),
         -- … and the first name alone, unless it is also a word of my own name, of a staff member, a team or the academy
         known as (select unnest(regexp_split_to_array(lower(concat_ws(' ', s.t)), '[^[:alnum:]]+')) w from (
                     select coalesce(om.display_name, '') || ' ' || coalesce(p.name, '') t from org_members om left join profiles p on p.id = om.user_id
                      where om.org_id = o and om.role not in ('Athlete', 'Parent')
                     union all select t.name from teams t where t.org_id = o
                     union all select g.name from organizations g where g.id = o) s),
         first_n as (select distinct w[1] p from f where cardinality(w) > 1 and length(w[1]) > 2 and w[1] <> all (plain)
                        and w[1] <> all (own_words) and not exists (select 1 from known k where k.w = f.w[1]))
    select (select string_agg(bm_name_rx(p), '|') from full_n where bm_name_rx(p) is not null),
           (select string_agg(bm_name_rx(p), '|') from (select p from full_n union select p from first_n) u where bm_name_rx(p) is not null),
           (select array_agg(distinct h) from (select p from full_n union select p from first_n) u,
                   lateral (select x h from regexp_split_to_table(p, '[][[:space:],.;:/|(){}<>"''`&+*#@!?=~^%$\\_–—‘’“”…•·-]+') with ordinality s(x, k) where x <> '' order by k limit 1) z)
      into rx_full, rx_all, heads;

    for r in select x.* from org_records x
              where x.org_id = o and x.visibility = 'members' and x.kind in ('event', 'schedule', 'session') and x.deleted_at is null loop
      d := r.data; nm := r.name;
      if jsonb_typeof(d) <> 'object' then
        if bm_words(d::text || ' ' || nm) && coalesce(heads, '{}') then continue; end if;
        id := r.id; org_id := r.org_id; kind := r.kind; name := nm; record_date := r.record_date; legacy_id := r.legacy_id; data := d; clean := true; return next; continue;
      end if;

      -- 1) made for one athlete (Live Speed, Live VBT, sport test, a session for chosen athletes): only for that athlete
      refs := array_remove(array[d->>'athlete', d->>'athleteId', d->>'athleteID', d->>'aid', d->>'athId', d->>'ath',
                split_part(coalesce(d->>'spSes', ''), '|', 1), split_part(coalesce(d->>'vbSes', ''), '|', 1)], null);
      if coalesce(d->>'st', '') <> '' then
        refs := refs || array(select t.data->>'athlete' from org_records t where t.org_id = o and t.kind = 'sportTests' and t.legacy_id = d->>'st' and t.data->>'athlete' is not null); end if;
      if coalesce(d->>'team', '') = '' and jsonb_typeof(d->'only') = 'array' then refs := refs || array(select jsonb_array_elements_text(d->'only')); end if;
      if jsonb_typeof(d->'athletes') = 'array' then refs := refs || array(select e #>> '{}' from jsonb_array_elements(d->'athletes') e where jsonb_typeof(e) = 'string'); end if;
      refs := array_remove(refs, '');
      if cardinality(refs) > 0 and not refs && mine then continue; end if;

      hit := bm_words(regexp_replace(d::text, '\\[nrtbf]', ' ', 'g') || ' ' || nm) && coalesce(heads, '{}');

      -- 2) the title is another athlete's name, for no team, and not mine: that athlete's own item
      title := concat_ws(' · ', nm, d->>'title', d->>'name');
      if hit and cardinality(refs) = 0 and coalesce(d->>'team', '') = '' and rx_full is not null and bm_names_out(title, rx_full) <> title
         and not exists (select 1 from unnest(own_names) x where bm_names_out(title, bm_name_rx(x)) <> title) then continue; end if;

      -- 3) shared, or mine: everything about other people goes out
      if d ? 'regs' and d->'regs' <> '[]'::jsonb then d := d || '{"regs": []}'; end if;                  -- people who registered for an event
      if jsonb_typeof(d->'extra') = 'array' then d := jsonb_set(d, '{extra}', bm_jsonb_mine(d->'extra', mine)); end if;
      if jsonb_typeof(d->'only') = 'array' then d := jsonb_set(d, '{only}', bm_jsonb_mine(d->'only', mine)); end if;
      if jsonb_typeof(d->'athletes') = 'array' then d := jsonb_set(d, '{athletes}', bm_jsonb_mine(d->'athletes', mine)); end if;
      if jsonb_typeof(d->'attendance') = 'object' then                                                   -- old marks kept inside the item
        d := jsonb_set(d, '{attendance}', coalesce((select jsonb_object_agg(q.key, q.v) from (
               select a.key, (select jsonb_object_agg(m.key, m.value) from jsonb_each(a.value) m where m.key = any (mine)) v
                 from jsonb_each(d->'attendance') a where jsonb_typeof(a.value) = 'object') q where q.v is not null), '{}'::jsonb)); end if;
      if hit then
        d := bm_jsonb_names_out(d, rx_all); nm := bm_names_out(nm, rx_all);
        -- 4) still a name in it (for example inside a field name): not sent at all
        title := regexp_replace(d::text, '\\[nrtbf]', ' ', 'g') || ' ' || nm;
        if bm_words(title) && heads and bm_names_out(title, rx_all) <> title then continue; end if;
      end if;

      id := r.id; org_id := r.org_id; kind := r.kind; name := nm; record_date := r.record_date; legacy_id := r.legacy_id; data := d;
      clean := (d = r.data and nm = r.name); return next;
    end loop;
  end loop;
end $$;

create or replace function public.bm_calendar_clean() returns setof uuid
language sql stable security definer set search_path = public as $$ select c.id from bm_calendar_rows() c where c.clean $$;

revoke all on function public.bm_words(text), public.bm_name_rx(text), public.bm_names_out(text, text), public.bm_jsonb_names_out(jsonb, text), public.bm_jsonb_mine(jsonb, text[]),
  public.bm_calendar_rows(), public.bm_calendar_clean() from public, anon, authenticated;
grant execute on function public.bm_calendar_clean() to authenticated;

-- staff as before; a member reads the shared lists, and of the calendar only what is fine for them
alter policy or_read on public.org_records
  using (org_id in (select read_staff_orgs())
         or (visibility = 'members' and org_id in (select my_orgs())
             and (kind not in ('event', 'schedule', 'session') or id in (select bm_calendar_clean()))));

-- the app's "my records" list: as before, plus the cleaned copies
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
  union all
  -- shared calendar items that named another athlete, without those names
  select c.id, c.org_id, c.kind, c.name, c.record_date, c.legacy_id, c.data, 'calendar' from bm_calendar_rows() c where not c.clean
$$;
revoke all on function public.portal_records() from public, anon;
grant execute on function public.portal_records() to authenticated;

commit;
