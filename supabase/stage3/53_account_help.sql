-- =====================================================================
-- 53_account_help.sql   (Stage 4 follow-up, Dec 13)
-- Run on the TEST project only, in the Supabase SQL editor, after the
-- Stage 1 files (org_members, admin_orgs, bm_log). Safe to run more than once.
--
-- Why: in Coaches & Users the app asks the server, for each account,
-- whether the email is confirmed and when the person last signed in
-- (admin_login_info), and offers "Confirm email" and "Set password".
-- On the old setup these came from supabase/account-help.sql, which uses
-- the old profiles roles. The test project (new tables) did not have
-- them, so the Owner's browser console showed
-- "rpc/admin_login_info : 404".
--
-- This file makes the same three functions, with the same names, for the
-- new tables, so the app works the same way in table mode:
--   admin_login_info(p_org)   Owner / Organization Admin: email confirmed?
--                             and last sign-in for the members of their
--                             academy (all their academies if p_org is empty).
--   admin_confirm_email(id)   Owner / Organization Admin of an academy the
--                             person belongs to. Nobody else confirms an
--                             Owner. One audit line per real change.
--   admin_set_password(id,pw) A password is for the whole login, so the
--                             caller must be Owner / Organization Admin in
--                             EVERY academy the person belongs to.
--                             Only the Owner sets their own password.
--                             Only an Owner sets an Organization Admin's.
--                             At least 8 characters. One audit line
--                             (the password itself is never written).
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.org_members') is null or to_regprocedure('public.admin_orgs()') is null
     or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null then
    raise exception 'Run the Stage 1 files first (org_members, admin_orgs, bm_log). Nothing was changed.';
  end if;
end $$;

create extension if not exists pgcrypto with schema extensions;

-- The old version took no argument. Drop it, so a call with no argument
-- finds exactly one function (the new one) and never two.
drop function if exists public.admin_login_info();

create or replace function public.admin_login_info(p_org uuid default null)
returns table (id uuid, confirmed boolean, last_sign_in timestamptz, created timestamptz)
language sql stable security definer set search_path = public, auth as $$
  select u.id, u.email_confirmed_at is not null, u.last_sign_in_at, u.created_at
  from auth.users u
  where u.id in (select m.user_id from org_members m
                 where m.org_id in (select admin_orgs())
                   and (p_org is null or m.org_id = p_org));
$$;

create or replace function public.admin_confirm_email(target uuid) returns text
language plpgsql security definer set search_path = public, auth as $$
declare v_orgs uuid[]; v_was timestamptz; o uuid;
begin
  select array_agg(distinct m.org_id) into v_orgs from org_members m
   where m.user_id = target and m.org_id in (select admin_orgs());
  if v_orgs is null then return 'not-allowed'; end if;
  if target <> auth.uid() and exists (select 1 from org_members where user_id = target and role = 'Owner') then
    return 'not-allowed';
  end if;
  select email_confirmed_at into v_was from auth.users where id = target;
  if not found then return 'no-user'; end if;
  if v_was is not null then return 'ok'; end if;          -- already confirmed: no change, no line
  update auth.users set email_confirmed_at = now(), updated_at = now() where id = target;
  foreach o in array v_orgs loop
    perform bm_log(o, 'people_change', 'auth.users', target::text, 'Email confirmed by an admin', null, null);
  end loop;
  return 'ok';
end $$;

create or replace function public.admin_set_password(target uuid, pw text) returns text
language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_orgs uuid[]; o uuid;
begin
  -- every academy the person belongs to (not removed) must be one the caller runs
  if not exists (select 1 from org_members where user_id = target and status <> 'Removed') then return 'not-allowed'; end if;
  if exists (select 1 from org_members m where m.user_id = target and m.status <> 'Removed'
              and m.org_id not in (select admin_orgs())) then
    return 'not-allowed';
  end if;
  -- nobody else sets an Owner's password
  if target <> auth.uid() and exists (select 1 from org_members where user_id = target and role = 'Owner') then
    return 'not-allowed';
  end if;
  -- only an Owner of that academy sets an Organization Admin's password
  if exists (select 1 from org_members m where m.user_id = target and m.role = 'Organization Admin'
              and m.status <> 'Removed'
              and not exists (select 1 from my_memberships() x where x.org_id = m.org_id and x.role = 'Owner')) then
    return 'not-allowed';
  end if;
  if length(coalesce(pw, '')) < 8 then return 'too-short'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf', 10)),
         email_confirmed_at = coalesce(email_confirmed_at, now()),
         updated_at = now()
   where id = target;
  if not found then return 'no-user'; end if;
  select array_agg(distinct m.org_id) into v_orgs from org_members m where m.user_id = target and m.status <> 'Removed';
  foreach o in array v_orgs loop
    perform bm_log(o, 'people_change', 'auth.users', target::text, 'Temporary password set by an admin', null, null);
  end loop;
  return 'ok';
end $$;

revoke all on function public.admin_login_info(uuid)           from public, anon;
revoke all on function public.admin_confirm_email(uuid)        from public, anon;
revoke all on function public.admin_set_password(uuid, text)   from public, anon;
grant execute on function public.admin_login_info(uuid)          to authenticated;
grant execute on function public.admin_confirm_email(uuid)       to authenticated;
grant execute on function public.admin_set_password(uuid, text)  to authenticated;

select 'Done: login help (email confirmed, last sign-in, Confirm email, Set password) works for the new tables.' as result;
