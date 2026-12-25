-- UNDO of 79_coach_locks.sql: the server refuses these settings from coaches again, as before.
-- Every saved setting and every team stays. Lost: who had which lock open, and the requests (the audit log keeps them).
begin;
drop policy if exists team_lock_ins on public.teams;
drop policy if exists team_lock_upd on public.teams;
drop policy if exists tm_lock_ins on public.team_members;
drop policy if exists tm_lock_del on public.team_members;
drop trigger if exists sa_member_changed on public.org_members;
drop function if exists public.sa_member_changed(), public.sa_my_teams(), public.save_coach_setting(uuid,text,jsonb), public.sa_board_ok(jsonb,jsonb),
  public.setting_access_state(uuid), public.set_setting_access(uuid,uuid,text,boolean,text,timestamptz), public.cancel_setting_request(uuid,text),
  public.request_setting_access(uuid,text,text), public.sa_orgs(text), public.sa_needs(text,text);
drop table if exists public.setting_access;
alter table public.teams alter column created_by drop default;
alter table public.teams drop column if exists created_by;
commit;
