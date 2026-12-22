-- =====================================================================
-- 61_page_access.sql  (Dec 22, v261)
-- Run once in the SQL Editor of the PRODUCTION project (biomotor-production), after 2_rules.sql.
-- Safe to run twice. Changes no existing data.
--
-- What this file adds: locked sections for athletes and parents.
--   - One row per person and section: 'requested' (waiting), 'open' (the Owner approved) or 'locked'
--     (the Owner refused or locked it again). No row = locked.
--   - An athlete or parent can only ASK for a section for their own account, and only while it is not open.
--   - Only the academy OWNER can open or lock a section (not Organization Admins, not coaches).
--   - Every decision is written to the audit log.
-- The lock decides which sections are shown. It gives nobody more data: the row-level security rules still show
-- an athlete or parent only their own records in a section that is open.
-- =====================================================================
do $$ begin
  if to_regprocedure('public.my_role_in(uuid)') is null or to_regprocedure('public.bm_log(uuid,text,text,text,text,jsonb,jsonb)') is null then
    raise exception 'Run 2_rules.sql first';
  end if;
end $$;

create table if not exists public.page_access (
  org_id       uuid not null references public.organizations (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  page         text not null check (page ~ '^[a-z][a-z0-9-]{1,39}$'),
  status       text not null default 'requested' check (status in ('requested','open','locked')),
  requested_at timestamptz,
  decided_by   uuid,
  decided_at   timestamptz,
  primary key (org_id, user_id, page)
);
alter table public.page_access enable row level security;
revoke all on public.page_access from anon, authenticated;
grant select on public.page_access to authenticated;            -- no direct writes: only the two functions below

drop policy if exists pa_read on public.page_access;
create policy pa_read on public.page_access for select to authenticated
  using ((user_id = auth.uid() and org_id in (select my_orgs())) or my_role_in(org_id) = 'Owner');

-- an athlete or parent asks for one section for themselves
create or replace function public.request_page_access(p_org uuid, p_page text) returns text
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  if my_role_in(p_org) not in ('Athlete','Parent') then
    raise exception 'only an athlete or parent of this academy can ask' using errcode = '42501';
  end if;
  if (select count(*) from page_access where org_id = p_org and user_id = auth.uid()) >= 60 then
    raise exception 'too many requests' using errcode = '22023';
  end if;
  insert into page_access (org_id, user_id, page, status, requested_at)
  values (p_org, auth.uid(), p_page, 'requested', now())
  on conflict (org_id, user_id, page) do update set status = 'requested', requested_at = now()
    where page_access.status = 'locked';
  select status into st from page_access where org_id = p_org and user_id = auth.uid() and page = p_page;
  return st;
end $$;

-- the Owner opens a section for one person, or locks it (again)
create or replace function public.set_page_access(p_org uuid, p_user uuid, p_page text, p_open boolean) returns text
language plpgsql security definer set search_path = public as $$
declare was text; st text := case when p_open is true then 'open' else 'locked' end;
begin
  if my_role_in(p_org) <> 'Owner' then
    raise exception 'only the academy Owner can open or lock a section' using errcode = '42501';
  end if;
  if not exists (select 1 from org_members m where m.org_id = p_org and m.user_id = p_user and m.role in ('Athlete','Parent') and m.status = 'Active') then
    raise exception 'this person is not an active athlete or parent of the academy' using errcode = '22023';
  end if;
  select status into was from page_access where org_id = p_org and user_id = p_user and page = p_page;
  insert into page_access (org_id, user_id, page, status, decided_by, decided_at)
  values (p_org, p_user, p_page, st, auth.uid(), now())
  on conflict (org_id, user_id, page) do update set status = excluded.status, decided_by = excluded.decided_by, decided_at = excluded.decided_at;
  perform bm_log(p_org, 'permission', 'page_access', p_user::text, p_page,
                 jsonb_build_object('status', coalesce(was, 'locked')), jsonb_build_object('status', st));
  return st;
end $$;

revoke all on function public.request_page_access(uuid,text), public.set_page_access(uuid,uuid,text,boolean) from public, anon;
grant execute on function public.request_page_access(uuid,text), public.set_page_access(uuid,uuid,text,boolean) to authenticated;
