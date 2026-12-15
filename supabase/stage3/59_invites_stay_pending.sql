-- =====================================================================
-- 59_invites_stay_pending.sql  (Dec 15, v203)
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 2_rules.sql.
-- Safe to run twice. Changes no existing data.
--
-- The problem (found Dec 15):
--   An invite was marked "Accepted" from the Owner's device before the invited athlete had joined.
--   accept_invite only takes Pending invites, so the athlete never got a member row and was stuck
--   on "Waiting for approval", and the Owner's Accounts list did not show them.
--
-- What this file changes:
--   1) An invite can become "Accepted" only when a login with that email is already a member of
--      that academy. Any other attempt (from any device or tool) keeps the invite as it was
--      (a new invite stays Pending). accept_invite is not affected: it adds the member first.
--   2) New function join_my_invites(): when a person signs in, the app asks the server to add them
--      to every academy that invited their (confirmed) email, even if the invite link was opened
--      on another device. It also repairs people who are already stuck: an "Accepted" invite for
--      their email while they have no member row in that academy. The usual audit lines are written as the person (member added, link added).
--      A person the academy removed (member row "Removed") is NOT added back by an Accepted invite.
--
-- To list people who are stuck right now (read only):
--   select i.email, i.role, i.status, u.id as login
--     from public.invites i join auth.users u on lower(u.email) = lower(i.email)
--    where i.status = 'Accepted'
--      and not exists (select 1 from public.org_members m where m.org_id = i.org_id and m.user_id = u.id);
-- They are joined the next time they sign in (after the app update v203).
-- =====================================================================

do $$ begin
  if to_regclass('public.invites') is null or to_regclass('public.org_members') is null then
    raise exception 'Run 1_tables.sql and 2_rules.sql first: invites / org_members are missing';
  end if;
end $$;

-- 1) invites stay Pending until the person has joined ---------------------------------
create or replace function public.bm_invite_keep_pending() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'Accepted'
     and (tg_op = 'INSERT' or old.status is distinct from 'Accepted')
     and not exists (select 1 from public.org_members m join auth.users u on u.id = m.user_id
                      where m.org_id = new.org_id and lower(u.email) = lower(new.email)) then
    new.status := case when tg_op = 'INSERT' then 'Pending' else old.status end;
  end if;
  return new;
end $$;
revoke all on function public.bm_invite_keep_pending() from public, anon, authenticated;

drop trigger if exists invites_keep_pending on public.invites;
create trigger invites_keep_pending before insert or update of status on public.invites
  for each row execute function public.bm_invite_keep_pending();

-- 2) join every academy that invited my confirmed email ---------------------------------
create or replace function public.join_my_invites() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare em text; inv public.invites; n int := 0; v_m public.org_members;
begin
  if auth.uid() is null then return jsonb_build_object('joined', 0, 'why', 'not signed in'); end if;
  select lower(email) into em from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if em is null or em = '' then return jsonb_build_object('joined', 0, 'why', 'email not confirmed'); end if;

  for inv in
    select i.* from public.invites i
     where lower(i.email) = em
       and ((i.status = 'Pending' and i.expires_on >= (now() at time zone 'Asia/Kolkata')::date)
            or (i.status = 'Accepted'
                and not exists (select 1 from public.org_members m where m.org_id = i.org_id and m.user_id = auth.uid())))
     order by i.created_at
  loop
    select * into v_m from public.org_members where org_id = inv.org_id and user_id = auth.uid();
    if v_m.user_id is not null and (inv.status = 'Accepted' or v_m.status not in ('Pending','Removed')) then
      -- already an active member: an open invite for them is simply closed
      if inv.status = 'Pending' then update public.invites set status = 'Accepted' where id = inv.id; end if;
      continue;
    end if;
    insert into public.org_members (org_id, user_id, role, status, invited_by)
    values (inv.org_id, auth.uid(), inv.role, 'Active', inv.created_by)
    on conflict (org_id, user_id) do update set status = 'Active', role = excluded.role
     where public.org_members.status in ('Pending','Removed');
    if inv.athlete_id is not null and inv.role in ('Athlete','Parent') then
      insert into public.athlete_links (org_id, user_id, athlete_id, relation)
      values (inv.org_id, auth.uid(), inv.athlete_id, case when inv.role = 'Athlete' then 'self' else 'parent' end)
      on conflict do nothing;
    end if;
    if inv.athlete_id is not null and inv.coach_id is not null then
      insert into public.coach_assignments (org_id, coach_id, athlete_id, notes)
      values (inv.org_id, inv.coach_id, inv.athlete_id, 'From invite') on conflict do nothing;
    end if;
    if inv.status = 'Pending' then update public.invites set status = 'Accepted' where id = inv.id; end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('joined', n);
end $$;
revoke all on function public.join_my_invites() from public, anon;
grant execute on function public.join_my_invites() to authenticated;
