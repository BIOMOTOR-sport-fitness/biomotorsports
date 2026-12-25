-- =====================================================================
-- 69_signup_waiting.sql  (Dec 25, v284)
-- Production project, after 59_invites_stay_pending.sql. Safe to run twice.
--
-- The problem (found Dec 25):
--   A person who created an account WITHOUT an invite got a login and a profile row, but no
--   org_members row. They saw "Waiting for approval", while the Owner got no notification and
--   could not see them in Coaches & Users > Accounts, so nobody could approve them.
--
-- What this file changes:
--   1) bm_add_waiting(user): puts a login that belongs to no academy on the waiting list
--      (org_members, status Pending) of the first BIOMOTOR academy, with the role they asked for.
--      Only the ordinary sign-up roles are accepted; anything else (also "Owner") becomes Viewer.
--      Pending gives no access: every rule reads only Active memberships.
--      A login with an open invite is left alone (the invite adds it).
--   2) handle_new_user() calls it for every new login. A failure there never blocks the sign-up.
--   3) People who are already stuck are put on the waiting list once. Only the Owner approves.
-- =====================================================================
create or replace function public.bm_add_waiting(p_user uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_role text; v_email text; n int;
begin
  select lower(u.email), u.raw_user_meta_data ->> 'role' into v_email, v_role from auth.users u where u.id = p_user;
  if not found then return false; end if;
  if exists (select 1 from public.org_members m where m.user_id = p_user) then return false; end if;
  if exists (select 1 from public.invites i where lower(i.email) = v_email and i.status = 'Pending'
              and i.expires_on >= (now() at time zone 'Asia/Kolkata')::date) then return false; end if;
  select o.id into v_org from public.organizations o where o.status in ('Trial','Active') order by o.created_at, o.id limit 1;
  if v_org is null then return false; end if;
  if v_role is null or v_role not in ('Coach','Athlete','Parent','Staff Manager','Sport Scientist','Trainer','Physio','Doctor','Nutritionist','Sport Psychologist') then
    v_role := 'Viewer';
  end if;
  insert into public.org_members (org_id, user_id, role, status) values (v_org, p_user, v_role, 'Pending')
  on conflict (org_id, user_id) do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.bm_add_waiting(uuid) from public, anon, authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, name, email, phone)
  values (new.id,
          coalesce(nullif(new.raw_user_meta_data->>'name',''), new.raw_user_meta_data->>'full_name', ''),
          lower(coalesce(new.email, '')),
          coalesce(new.raw_user_meta_data->>'phone', ''))
  on conflict (id) do nothing;
  begin
    perform public.bm_add_waiting(new.id);
  exception when others then
    raise warning 'waiting list: %', sqlerrm;   -- the sign-up itself must always work
  end;
  return new;
end $$;

select public.bm_add_waiting(u.id)
  from auth.users u
 where not exists (select 1 from public.org_members m where m.user_id = u.id);
