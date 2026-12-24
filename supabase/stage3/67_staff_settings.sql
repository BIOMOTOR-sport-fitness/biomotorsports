-- v282 – coaches and other staff can save their coaching work again
--
-- Problem: the Coaching module (db.coach, also Live Biomechanics results), EX.PX data (db.xp), EX.PX templates (ppdTpl)
-- and edited test norms (fcNormEdits, fcNormCustom) are saved as one row each in org_settings. Only Owner and
-- Organization Admin may write org_settings (policy os_write), so when a Coach, Head Coach, Sport Scientist or Staff
-- Manager saved this work the server refused it and the app undid it ("change(s) not allowed for your role – undone").
--
-- Fix: staff (every role except Athlete, Parent and Viewer – staff_orgs()) may write these five keys only.
-- Owner / Organization Admin keep full access to every key. Reading is unchanged (os_read).
-- Safe to run more than once. Rollback: run the "rollback" block at the end.

begin;
drop policy if exists os_write on public.org_settings;
create policy os_write on public.org_settings for all to authenticated
  using (org_id in (select admin_orgs())
         or (org_id in (select staff_orgs()) and key in ('coach', 'xp', 'ppdTpl', 'fcNormEdits', 'fcNormCustom')))
  with check (org_id in (select admin_orgs())
         or (org_id in (select staff_orgs()) and key in ('coach', 'xp', 'ppdTpl', 'fcNormEdits', 'fcNormCustom')));
commit;

-- rollback (the rule as it was before v282):
-- drop policy if exists os_write on public.org_settings;
-- create policy os_write on public.org_settings for all to authenticated
--   using (org_id in (select admin_orgs())) with check (org_id in (select admin_orgs()));
