-- =====================================================================
--  BIOMOTOR – data protection (audit fix, Dec 2026)
--  Run ONCE in Supabase → SQL Editor → New query → paste → Run. Safe to run again.
--
--  1) Automatic version history of the platform data
--     The previous copy is kept in org_data_history (one copy per 10 minutes of
--     work, and always before athletes are removed; up to 100 copies / 45 days,
--     newest 20 always kept). If a wrong save, a bug or a careless delete wipes data, the
--     owner can bring back any earlier version with one SQL line (see the end).
--  2) Video storage (bucket "motion-lab") only for ACTIVE members
--     Before: any signed-in account – also a brand-new sign-up still waiting for
--     approval – could read and delete every clip. Now: only Active members can
--     read/upload; only staff (or the person who uploaded the clip) can delete.
-- =====================================================================

-- 1) Version history -------------------------------------------------
create table if not exists public.org_data_history (
  hid         bigint generated always as identity primary key,
  id          text not null,
  data        jsonb not null,
  updated_at  timestamptz,
  updated_by  uuid,
  saved_at    timestamptz not null default now(),
  replaced_by uuid
);
create index if not exists org_data_history_time on public.org_data_history (id, saved_at desc);
alter table public.org_data_history enable row level security;

-- only the owner and organisation admins can look at old versions
drop policy if exists hist_read on public.org_data_history;
create policy hist_read on public.org_data_history for select to authenticated using (public.is_admin());
revoke insert, update, delete on public.org_data_history from anon, authenticated;
grant select on public.org_data_history to authenticated;

create or replace function public.keep_org_history() returns trigger
language plpgsql security definer set search_path = public as $$
declare lost boolean := coalesce(jsonb_array_length(case when jsonb_typeof(new.data::jsonb->'athletes') = 'array' then new.data::jsonb->'athletes' end), 0)
                      < coalesce(jsonb_array_length(case when jsonb_typeof(old.data::jsonb->'athletes') = 'array' then old.data::jsonb->'athletes' end), 0);
begin
  -- keep the copy that is about to be replaced: at most one copy every 10 minutes (saves happen every few seconds),
  -- but ALWAYS when athletes are being removed
  if lost or not exists (select 1 from org_data_history where id = old.id and saved_at > now() - interval '10 minutes') then
    insert into org_data_history (id, data, updated_at, updated_by, replaced_by)
    values (old.id, old.data::jsonb, old.updated_at, old.updated_by, auth.uid());
  end if;
  -- tidy up (keeps the database small): always keep the newest 20; beyond that keep up to 100 copies from the last 45 days
  delete from org_data_history h
   where h.id = old.id
     and h.hid not in (select hid from org_data_history where id = old.id order by saved_at desc limit 20)
     and (h.hid not in (select hid from org_data_history where id = old.id order by saved_at desc limit 100)
          or h.saved_at < now() - interval '45 days');
  return new;
end $$;

drop trigger if exists keep_org_history on public.org_data;
create trigger keep_org_history before update on public.org_data
  for each row when (old.data is distinct from new.data)
  execute function public.keep_org_history();

-- owner only: put an earlier version back (the current one goes into history first, so this can be undone too)
create or replace function public.restore_org_data(version_hid bigint) returns text
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_owner() then return 'not-allowed'; end if;
  select data into v from org_data_history where hid = version_hid and id = 'main';
  if v is null then return 'not-found'; end if;
  update org_data set data = v::public.shubham, updated_at = now(), updated_by = auth.uid() where id = 'main';
  return 'ok';
end $$;
revoke all on function public.restore_org_data(bigint) from public, anon;
grant execute on function public.restore_org_data(bigint) to authenticated;

-- 2) Video storage: Active members only ---------------------------------
drop policy if exists "motion-lab: signed-in users upload" on storage.objects;
drop policy if exists "motion-lab: signed-in users read"   on storage.objects;
drop policy if exists "motion-lab: signed-in users delete" on storage.objects;
drop policy if exists "motion-lab: members upload" on storage.objects;
drop policy if exists "motion-lab: members read"   on storage.objects;
drop policy if exists "motion-lab: staff delete"   on storage.objects;

create policy "motion-lab: members upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'motion-lab' and public.is_member());
create policy "motion-lab: members read" on storage.objects for select to authenticated
  using (bucket_id = 'motion-lab' and public.is_member());
create policy "motion-lab: staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'motion-lab' and public.is_member() and (public.is_editor() or owner = auth.uid()));

-- =====================================================================
--  HOW TO RESTORE (owner, in SQL Editor):
--    1. See the versions:
--         select hid, saved_at, updated_by, jsonb_array_length(data->'athletes') as athletes
--           from org_data_history where id = 'main' order by saved_at desc limit 30;
--    2. Restore one (signed in as owner from the app is not needed here – in the SQL Editor run):
--         update org_data set data = (select data from org_data_history where hid = <HID>)::public.shubham,
--                updated_at = now() where id = 'main';
--    Every device picks the restored data up automatically.
-- =====================================================================
