-- =====================================================================
-- 47_member_details.sql   (Stage 4, step 1)
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 32_save_people.sql and 38_inactive_view_only.sql (45 is not needed).
-- Safe to run more than once. It never deletes or overwrites a detail
-- that is already saved.
--
-- Until now, in table mode, a member's title, bio, phone and the other
-- "Owner / Staff Profile" fields stayed on one device only. This file
-- keeps them in the academy's tables:
--   member_details  : title, bio and the other profile fields
--                     (department, certifications, specialties, sports
--                     coached, position groups, contact preferences,
--                     availability)
--   member_contacts : phone
-- One row per member of an academy (the same person can have a
-- different title in two academies). The photo is NOT here: photos move
-- to Storage in Stage 4 step 2.
--
-- Who may READ (server rules, RLS):
--   details : your own; Owner, Organization Admin, Head Coach and Staff
--             Manager see everyone's; every member of the academy sees
--             the details of staff (so an athlete sees "Coach Rahul,
--             Strength & Conditioning"), not of athletes or parents.
--   phone   : your own; staff of the academy (every role except Athlete
--             and Parent). Athletes and parents never see other phones.
-- Who may CHANGE:
--   your own details and phone: every member;
--   anyone's: Owner and Organization Admin. Only an Owner changes an
--   Owner's details (the same rule as roles in Stage 1).
--   Changes go through one server function, save_member_details(); the
--   app cannot write these tables directly.
-- Audit: every real change writes exactly one line (people_change,
--   table member_details) with the old and new values, in the same
--   transaction. Saving the same values again writes nothing.
--   Owner / Organization Admin can read these lines.
--
-- Part 3 copies the details from the old backup that Stage 2 left on
-- this project (legacy_import), matched by login email. It only fills
-- empty details; it never overwrites a saved one.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.save_people(uuid,jsonb)') is null or to_regprocedure('public.athlete_status_rules()') is null then
    raise exception 'Run 32_save_people.sql and 38_inactive_view_only.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Tables
-- ---------------------------------------------------------------------
create table if not exists public.member_details (
  org_id      uuid not null,
  user_id     uuid not null,
  title       text not null default '',
  bio         text not null default '',
  data        jsonb not null default '{}'::jsonb,     -- dept, certs, spec, sports, groups, contact, avail
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null,
  primary key (org_id, user_id),
  foreign key (org_id, user_id) references public.org_members (org_id, user_id) on delete cascade
);
create table if not exists public.member_contacts (
  org_id      uuid not null,
  user_id     uuid not null,
  phone       text not null default '',
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null,
  primary key (org_id, user_id),
  foreign key (org_id, user_id) references public.org_members (org_id, user_id) on delete cascade
);
alter table public.member_details  enable row level security;
alter table public.member_contacts enable row level security;

revoke all on public.member_details, public.member_contacts from anon, authenticated;
grant select on public.member_details, public.member_contacts to authenticated;

-- ---------------------------------------------------------------------
-- 2) Read rules
-- ---------------------------------------------------------------------
drop policy if exists md_read on public.member_details;
create policy md_read on public.member_details for select to authenticated
  using (user_id = auth.uid()
         or org_id in (select wide_orgs())
         or (org_id in (select my_orgs())
             and exists (select 1 from org_members m
                          where m.org_id = member_details.org_id and m.user_id = member_details.user_id
                            and m.role not in ('Athlete','Parent'))));
drop policy if exists mc_read on public.member_contacts;
create policy mc_read on public.member_contacts for select to authenticated
  using (user_id = auth.uid() or org_id in (select read_staff_orgs()));

drop trigger if exists bm_audit on public.member_details;
create trigger bm_audit after insert or update or delete on public.member_details
  for each row execute function public.bm_audit();
drop trigger if exists bm_audit on public.member_contacts;
create trigger bm_audit after insert or update or delete on public.member_contacts
  for each row execute function public.bm_audit();

-- other devices of the academy see a change straight away
do $$
declare t text;
begin
  foreach t in array array['member_details','member_contacts'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 3) Save: one call for a list of members
--    p_rows = [{ "user_id": "...", "title": "...", "bio": "...",
--               "data": {"dept": "...", ...}, "phone": "..." }, ...]
--    Only the keys sent are changed. Returns one result per row:
--    saved / no_change / denied / failed (with why).
-- ---------------------------------------------------------------------
create or replace function public.member_detail_keys() returns text[]
language sql immutable as $$ select array['dept','certs','spec','sports','groups','contact','avail'] $$;

create or replace function public.save_member_details(p_org uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); my_role text; r jsonb; u uuid; t_role text; res jsonb := '[]'::jsonb;
  d member_details; c member_contacts; nt text; nb text; nd jsonb; np text; k text; v text;
  o jsonb; n jsonb; ok_d boolean; ok_c boolean;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  my_role := my_role_in(p_org);
  if my_role = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'p_rows must be a list'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    begin
      u := nullif(r ->> 'user_id', '')::uuid;
      select role into t_role from org_members where org_id = p_org and user_id = u;
      if u is null or t_role is null then
        res := res || jsonb_build_object('user_id', r ->> 'user_id', 'result', 'failed', 'why', 'not a member of this academy'); continue;
      end if;
      if u <> me and my_role not in ('Owner','Organization Admin') then
        res := res || jsonb_build_object('user_id', u, 'result', 'denied', 'why', 'only the Owner or an Organization Admin can change another member'); continue;
      end if;
      if u <> me and t_role = 'Owner' and my_role <> 'Owner' then
        res := res || jsonb_build_object('user_id', u, 'result', 'denied', 'why', 'only an Owner can change an Owner'); continue;
      end if;

      select * into d from member_details  where org_id = p_org and user_id = u;
      select * into c from member_contacts where org_id = p_org and user_id = u;
      nt := coalesce(d.title, ''); nb := coalesce(d.bio, ''); nd := coalesce(d.data, '{}'::jsonb); np := coalesce(c.phone, '');
      if r ? 'title' then nt := left(btrim(coalesce(r ->> 'title', '')), 120); end if;
      if r ? 'bio'   then nb := left(btrim(coalesce(r ->> 'bio', '')), 2000); end if;
      if jsonb_typeof(r -> 'data') = 'object' then
        foreach k in array member_detail_keys() loop
          if (r -> 'data') ? k then
            v := left(btrim(coalesce(r -> 'data' ->> k, '')), 500);
            nd := case when v = '' then nd - k else nd || jsonb_build_object(k, v) end;
          end if;
        end loop;
      end if;
      if r ? 'phone' then
        np := left(btrim(coalesce(r ->> 'phone', '')), 40);
        if np <> '' and (np !~ '^[0-9+()\-. ]+$' or length(regexp_replace(np, '\D', '', 'g')) < 7) then
          res := res || jsonb_build_object('user_id', u, 'result', 'failed', 'why', 'check the phone number'); continue;
        end if;
      end if;

      ok_d := nt is distinct from coalesce(d.title, '') or nb is distinct from coalesce(d.bio, '') or nd is distinct from coalesce(d.data, '{}'::jsonb);
      ok_c := np is distinct from coalesce(c.phone, '');
      if not ok_d and not ok_c then
        res := res || jsonb_build_object('user_id', u, 'result', 'no_change'); continue;
      end if;

      o := '{}'::jsonb; n := '{}'::jsonb;
      if nt is distinct from coalesce(d.title, '') then o := o || jsonb_build_object('title', coalesce(d.title, '')); n := n || jsonb_build_object('title', nt); end if;
      if nb is distinct from coalesce(d.bio, '')   then o := o || jsonb_build_object('bio', coalesce(d.bio, ''));     n := n || jsonb_build_object('bio', nb); end if;
      if nd is distinct from coalesce(d.data, '{}'::jsonb) then o := o || jsonb_build_object('data', coalesce(d.data, '{}'::jsonb)); n := n || jsonb_build_object('data', nd); end if;
      if ok_c then o := o || jsonb_build_object('phone', coalesce(c.phone, '')); n := n || jsonb_build_object('phone', np); end if;

      if ok_d then
        insert into member_details (org_id, user_id, title, bio, data, updated_at, updated_by)
        values (p_org, u, nt, nb, nd, now(), me)
        on conflict (org_id, user_id) do update set title = excluded.title, bio = excluded.bio, data = excluded.data,
                                                   updated_at = now(), updated_by = me;
      end if;
      if ok_c then
        insert into member_contacts (org_id, user_id, phone, updated_at, updated_by)
        values (p_org, u, np, now(), me)
        on conflict (org_id, user_id) do update set phone = excluded.phone, updated_at = now(), updated_by = me;
      end if;
      perform bm_log(p_org, 'people_change', 'member_details', u::text, 'member_details', o, n);
      res := res || jsonb_build_object('user_id', u, 'result', 'saved');
    exception when others then
      res := res || jsonb_build_object('user_id', r ->> 'user_id', 'result', 'failed', 'why', left(sqlerrm, 200));
    end;
  end loop;
  return res;
end $$;
revoke all on function public.save_member_details(uuid, jsonb) from public, anon;
grant execute on function public.save_member_details(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 4) Copy from the old backup (legacy_import), SQL editor only.
--    Matches each old user to a member of the academy by login email.
--    Fills only details / phones that are still empty.
-- ---------------------------------------------------------------------
create or replace function public.bm_copy_member_details(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid; p jsonb; n_src int := 0; n_match int := 0; n_d int := 0; n_c int := 0;
begin
  if auth.uid() is not null then raise exception 'run this from the SQL Editor only' using errcode = '42501'; end if;
  select coalesce(p_org, org_id), payload into v_org, p from legacy_import
   where org_id is not null and (p_org is null or org_id = p_org) order by imported_at desc nulls last limit 1;
  if v_org is null then return jsonb_build_object('copied', 0, 'note', 'no imported backup on this project'); end if;

  create temp table if not exists _md (user_id uuid, title text, bio text, data jsonb, phone text) on commit drop;
  truncate _md;
  insert into _md
  select distinct on (m.user_id) m.user_id,
         left(btrim(coalesce(u ->> 'title', '')), 120), left(btrim(coalesce(u ->> 'bio', '')), 2000),
         (select coalesce(jsonb_object_agg(k, left(btrim(u ->> k), 500)), '{}'::jsonb)
            from unnest(member_detail_keys()) k where coalesce(btrim(u ->> k), '') <> ''),
         left(btrim(coalesce(u ->> 'phone', '')), 40)
    from jsonb_array_elements(coalesce(p -> 'users', '[]'::jsonb)) u
    join auth.users au on lower(au.email) = lower(btrim(coalesce(u ->> 'email', ''))) and coalesce(btrim(u ->> 'email'), '') <> ''
    join org_members m on m.org_id = v_org and m.user_id = au.id
   where jsonb_typeof(u) = 'object'
   order by m.user_id, (u ->> 'status' = 'Active') desc;
  select count(*) into n_src from jsonb_array_elements(coalesce(p -> 'users', '[]'::jsonb));
  select count(*) into n_match from _md;

  insert into member_details (org_id, user_id, title, bio, data)
  select v_org, user_id, title, bio, data from _md
   where (title <> '' or bio <> '' or data <> '{}'::jsonb)
  on conflict (org_id, user_id) do update set title = excluded.title, bio = excluded.bio, data = excluded.data, updated_at = now()
   where member_details.title = '' and member_details.bio = '' and member_details.data = '{}'::jsonb;
  get diagnostics n_d = row_count;
  insert into member_contacts (org_id, user_id, phone)
  select v_org, user_id, phone from _md where phone <> ''
  on conflict (org_id, user_id) do update set phone = excluded.phone, updated_at = now()
   where member_contacts.phone = '';
  get diagnostics n_c = row_count;
  return jsonb_build_object('org_id', v_org, 'old_users', n_src, 'matched_members', n_match, 'details_copied', n_d, 'phones_copied', n_c);
end $$;
revoke all on function public.bm_copy_member_details(uuid) from public, anon, authenticated;

select 'Done: member details are kept in the tables.' as result, public.bm_copy_member_details() as copied_from_backup;
