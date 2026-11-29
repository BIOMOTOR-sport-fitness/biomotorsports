-- =====================================================================
--  BIOMOTOR – athlete / parent / coach access fix (run ONCE in Supabase → SQL Editor → Run)
--  Every signed-in account with status Active can load the platform data again,
--  in the website AND in the Android / Windows / Mac apps. Safe to run again.
-- =====================================================================

-- 1) "Is this an active member?"  (also accepts 'active', ' Active ' etc.)
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select lower(trim(status)) = 'active' from profiles where id = auth.uid()), false)
$$;
grant execute on function public.is_member() to authenticated;

-- 2) Read rule for the platform data
alter table public.org_data enable row level security;
drop policy if exists data_read on public.org_data;
create policy data_read on public.org_data for select to authenticated using (public.is_member());
grant select on public.org_data to authenticated;

-- 3) Second safe door: the app calls this when the normal read comes back empty
create or replace function public.get_org_data() returns public.shubham
language sql stable security definer set search_path = public as $$
  select d.data from public.org_data d where d.id = 'main' and public.is_member()
$$;
revoke all on function public.get_org_data() from public, anon;
grant execute on function public.get_org_data() to authenticated;

-- 4) Report: read rules on the platform data + accounts that are not Active
select 'rule' as what, policyname || ' (' || permissive || ', ' || cmd || ')' as name, coalesce(qual, '') as detail
from pg_policies where tablename = 'org_data'
union all
select 'account', coalesce(email, id::text), role || ' · ' || coalesce(status, '—')
from public.profiles where lower(trim(coalesce(status, ''))) <> 'active';
