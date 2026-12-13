-- =====================================================================
-- 49_photos.sql   (Stage 4, step 2)
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 47_member_details.sql. Safe to run more than once.
--
-- Photos move out of the table rows into a private Storage bucket,
-- "academy-photos", one folder per academy:
--   <academy id>/members/<login id>/<file>     a member's profile photo
--   <academy id>/athletes/<athlete id>/<file>  an athlete's photo
--   <academy id>/progress/<athlete id>/<file>  progress photos
-- A row then keeps only "sb:<path>" instead of the whole picture.
-- Before this step a member's photo stayed on one device only, and
-- athlete and progress photos were stored inside the rows.
--
-- Who may SEE a photo (server rules on storage.objects):
--   member photo   : the same people who see that member's details (47):
--                    yourself; Owner, Organization Admin, Head Coach and
--                    Staff Manager; every member sees staff photos
--                    (athletes and parents do not see other athletes').
--   athlete and progress photos: exactly the people who see the athlete
--                    (the same rule as the athlete's records; an archived
--                    athlete's photos are hidden like the athlete).
-- Who may ADD or DELETE a photo:
--   member photo   : yourself; Owner or Organization Admin (only an
--                    Owner for an Owner).
--   athlete and progress photos: the staff who may change that athlete
--                    (a coach of an Inactive athlete may not). A photo for
--                    an athlete that is being added (not saved yet) may be
--                    added by staff of that academy (not Viewer).
--   Nobody can change another academy's photos. Files are never
--   overwritten: a new photo is a new file, the old one is deleted.
-- Limits: JPG, PNG or WebP, at most 1 MB a file.
-- A member photo change goes through save_member_details() and writes
-- one audit line, like the other details.
--
-- Part 5 copies the member photos from the old backup (legacy_import)
-- into member_details. The app of an Owner or Organization Admin then
-- moves those, and the athlete and progress photos still stored in the
-- rows, into the bucket by itself (a few at a time, on each save).
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.member_details') is null or to_regprocedure('public.save_member_details(uuid,jsonb)') is null then
    raise exception 'Run 47_member_details.sql first. Nothing was changed.';
  end if;
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception 'Storage is not set up on this project. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) The bucket: private, 1 MB, pictures only
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('academy-photos', 'academy-photos', false, 1048576, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------
-- 2) The member photo column (holds "sb:<path>", or an old picture
--    copied from the backup until the app moves it)
-- ---------------------------------------------------------------------
alter table public.member_details add column if not exists photo text not null default '';

-- the app asks this to know that photos go to the bucket
create or replace function public.photos_ready() returns boolean
language sql stable as $$ select true $$;
revoke all on function public.photos_ready() from public, anon;
grant execute on function public.photos_ready() to authenticated;

-- "sb:<academy>/<kind>/<owner>/<file>" with a safe file name
create or replace function public.photo_ref_ok(p_ref text, p_org uuid, p_kind text, p_owner text) returns boolean
language plpgsql immutable as $$
declare x text[] := string_to_array(substr(coalesce(p_ref, ''), 4), '/');
begin
  return left(coalesce(p_ref, ''), 3) = 'sb:' and coalesce(array_length(x, 1), 0) = 4
     and x[1] = p_org::text and x[2] = p_kind and x[3] = p_owner
     and x[4] ~ '^[A-Za-z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$';
end $$;

-- ---------------------------------------------------------------------
-- 3) Who may see / add / delete a file in academy-photos
-- ---------------------------------------------------------------------
create or replace function public.photo_can(p_name text, p_write boolean) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  x text[] := string_to_array(coalesce(p_name, ''), '/');
  o uuid; a uuid; t_role text; my text;
begin
  if auth.uid() is null or coalesce(array_length(x, 1), 0) <> 4 then return false; end if;
  if x[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  if x[3] !~ '^[A-Za-z0-9_.-]{1,80}$' or x[4] !~ '^[A-Za-z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$' then return false; end if;
  o := x[1]::uuid;
  if o not in (select my_orgs()) then return false; end if;
  my := my_role_in(o);

  if x[2] = 'members' then
    if x[3] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
    select role into t_role from org_members where org_id = o and user_id = x[3]::uuid;
    if t_role is null then return false; end if;
    if x[3]::uuid = auth.uid() then return true; end if;
    if p_write then return my in ('Owner','Organization Admin') and (t_role <> 'Owner' or my = 'Owner'); end if;
    return o in (select wide_orgs()) or t_role not in ('Athlete','Parent');

  elsif x[2] in ('athletes','progress') then
    select id into a from athletes where org_id = o and legacy_id = x[3];
    if a is null then                       -- an athlete being added in this save
      return o in (select staff_orgs());
    end if;
    if p_write then return a in (select editable_athletes()); end if;
    return a in (select visible_athletes());
  end if;
  return false;
end $$;
revoke all on function public.photo_can(text, boolean) from public, anon;
grant execute on function public.photo_can(text, boolean) to authenticated;

drop policy if exists "academy-photos: read"   on storage.objects;
drop policy if exists "academy-photos: upload" on storage.objects;
drop policy if exists "academy-photos: delete" on storage.objects;
create policy "academy-photos: read" on storage.objects for select to authenticated
  using (bucket_id = 'academy-photos' and public.photo_can(name, false));
create policy "academy-photos: upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'academy-photos' and public.photo_can(name, true));
create policy "academy-photos: delete" on storage.objects for delete to authenticated
  using (bucket_id = 'academy-photos' and public.photo_can(name, true));
-- no update rule: a file is never overwritten

-- ---------------------------------------------------------------------
-- 4) save_member_details() also takes "photo" (as in 47, plus the photo)
-- ---------------------------------------------------------------------
create or replace function public.save_member_details(p_org uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); my_role text; r jsonb; u uuid; t_role text; res jsonb := '[]'::jsonb;
  d member_details; c member_contacts; nt text; nb text; nd jsonb; np text; nph text; k text; v text;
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
      nt := coalesce(d.title, ''); nb := coalesce(d.bio, ''); nd := coalesce(d.data, '{}'::jsonb); np := coalesce(c.phone, ''); nph := coalesce(d.photo, '');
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
      -- Stage 4 step 2: the photo is a file in the academy-photos bucket, in this member's own folder
      if r ? 'photo' then
        nph := btrim(coalesce(r ->> 'photo', ''));
        if nph <> '' and not public.photo_ref_ok(nph, p_org, 'members', u::text) then
          res := res || jsonb_build_object('user_id', u, 'result', 'failed', 'why', 'check the photo'); continue;
        end if;
      end if;
      if r ? 'phone' then
        np := left(btrim(coalesce(r ->> 'phone', '')), 40);
        if np <> '' and (np !~ '^[0-9+()\-. ]+$' or length(regexp_replace(np, '\D', '', 'g')) < 7) then
          res := res || jsonb_build_object('user_id', u, 'result', 'failed', 'why', 'check the phone number'); continue;
        end if;
      end if;

      ok_d := nt is distinct from coalesce(d.title, '') or nb is distinct from coalesce(d.bio, '') or nd is distinct from coalesce(d.data, '{}'::jsonb)
              or nph is distinct from coalesce(d.photo, '');
      ok_c := np is distinct from coalesce(c.phone, '');
      if not ok_d and not ok_c then
        res := res || jsonb_build_object('user_id', u, 'result', 'no_change'); continue;
      end if;

      o := '{}'::jsonb; n := '{}'::jsonb;
      if nt is distinct from coalesce(d.title, '') then o := o || jsonb_build_object('title', coalesce(d.title, '')); n := n || jsonb_build_object('title', nt); end if;
      if nb is distinct from coalesce(d.bio, '')   then o := o || jsonb_build_object('bio', coalesce(d.bio, ''));     n := n || jsonb_build_object('bio', nb); end if;
      if nd is distinct from coalesce(d.data, '{}'::jsonb) then o := o || jsonb_build_object('data', coalesce(d.data, '{}'::jsonb)); n := n || jsonb_build_object('data', nd); end if;
      if nph is distinct from coalesce(d.photo, '') then o := o || jsonb_build_object('photo', case when coalesce(d.photo, '') = '' or left(d.photo, 3) = 'sb:' then coalesce(d.photo, '') else '(old picture stored in the row)' end); n := n || jsonb_build_object('photo', nph); end if;
      if ok_c then o := o || jsonb_build_object('phone', coalesce(c.phone, '')); n := n || jsonb_build_object('phone', np); end if;

      if ok_d then
        insert into member_details (org_id, user_id, title, bio, data, photo, updated_at, updated_by)
        values (p_org, u, nt, nb, nd, nph, now(), me)
        on conflict (org_id, user_id) do update set title = excluded.title, bio = excluded.bio, data = excluded.data, photo = excluded.photo,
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
-- 5) Member photos from the old backup (legacy_import), SQL editor only.
--    Matched by login email, like 47. Fills only an empty photo.
-- ---------------------------------------------------------------------
create or replace function public.bm_copy_member_photos(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid; p jsonb; n_ph int := 0; n_copy int := 0;
begin
  if auth.uid() is not null then raise exception 'run this from the SQL Editor only' using errcode = '42501'; end if;
  select coalesce(p_org, org_id), payload into v_org, p from legacy_import
   where org_id is not null and (p_org is null or org_id = p_org) order by imported_at desc nulls last limit 1;
  if v_org is null then return jsonb_build_object('copied', 0, 'note', 'no imported backup on this project'); end if;

  create temp table if not exists _mp (user_id uuid, photo text) on commit drop;
  truncate _mp;
  insert into _mp
  select distinct on (m.user_id) m.user_id, u ->> 'photo'
    from jsonb_array_elements(coalesce(p -> 'users', '[]'::jsonb)) u
    join auth.users au on lower(au.email) = lower(btrim(coalesce(u ->> 'email', ''))) and coalesce(btrim(u ->> 'email'), '') <> ''
    join org_members m on m.org_id = v_org and m.user_id = au.id
   where jsonb_typeof(u) = 'object' and coalesce(u ->> 'photo', '') ~ '^data:image/(jpeg|png|webp);base64,'
     and length(u ->> 'photo') <= 1400000
   order by m.user_id, (u ->> 'status' = 'Active') desc;
  select count(*) into n_ph from _mp;

  insert into member_details (org_id, user_id, photo)
  select v_org, user_id, photo from _mp
  on conflict (org_id, user_id) do update set photo = excluded.photo, updated_at = now()
   where member_details.photo = '';
  get diagnostics n_copy = row_count;
  return jsonb_build_object('org_id', v_org, 'old_photos', n_ph, 'photos_copied', n_copy,
    'note', 'Open the app as the Owner (table mode): it moves these photos into the bucket.');
end $$;
revoke all on function public.bm_copy_member_photos(uuid) from public, anon, authenticated;

select 'Done: photos go to the academy-photos bucket.' as result, public.bm_copy_member_photos() as member_photos_from_backup;
