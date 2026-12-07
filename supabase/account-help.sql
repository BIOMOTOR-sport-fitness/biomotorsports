-- BIOMOTOR – login help for the owner (run ONCE in Supabase → SQL Editor → New query → paste → Run)
-- Gives the owner (and Organization Admins) three tools in Coaches & Users → Accounts:
--   • see whether each account has confirmed its email and when it last signed in
--   • confirm an email for someone who never received / opened the confirmation mail
--   • set a temporary password for someone who cannot reset it themselves
-- Safe to run again. Only signed-in Active admins can use these functions.

create extension if not exists pgcrypto with schema extensions;

create or replace function public.admin_login_info()
returns table (id uuid, confirmed boolean, last_sign_in timestamptz, created timestamptz)
language sql stable security definer set search_path = public, auth as $$
  select u.id, u.email_confirmed_at is not null, u.last_sign_in_at, u.created_at
  from auth.users u
  where public.is_admin();
$$;

create or replace function public.admin_confirm_email(target uuid) returns text
language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then return 'not-allowed'; end if;
  update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = target;
  if not found then return 'no-user'; end if;
  return 'ok';
end $$;

create or replace function public.admin_set_password(target uuid, pw text) returns text
language plpgsql security definer set search_path = public, auth, extensions as $$
declare t_owner boolean; t_role text;
begin
  if not public.is_admin() then return 'not-allowed'; end if;
  select owner, role into t_owner, t_role from public.profiles where id = target;
  if coalesce(t_owner, false) and target <> auth.uid() then return 'not-allowed'; end if;        -- nobody else sets the owner password
  if t_role = 'Organization Admin' and not public.is_owner() then return 'not-allowed'; end if;   -- only the owner sets an admin password
  if length(coalesce(pw, '')) < 8 then return 'too-short'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf', 10)),
         email_confirmed_at = coalesce(email_confirmed_at, now()),
         updated_at = now()
   where id = target;
  if not found then return 'no-user'; end if;
  return 'ok';
end $$;

revoke all on function public.admin_login_info()              from public, anon;
revoke all on function public.admin_confirm_email(uuid)       from public, anon;
revoke all on function public.admin_set_password(uuid, text)  from public, anon;
grant execute on function public.admin_login_info()             to authenticated;
grant execute on function public.admin_confirm_email(uuid)      to authenticated;
grant execute on function public.admin_set_password(uuid, text) to authenticated;
