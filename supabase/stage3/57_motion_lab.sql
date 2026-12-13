-- =====================================================================
-- 57_motion_lab.sql   (Stage 4 step 4, Dec 13)
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 55_comm_items.sql. Safe to run more than once.
--
-- 3D Motion Lab: online (NVIDIA / cloud CPU) use, paid from one wallet per
-- academy. Before this file, in table mode the deposits and the usage
-- stayed on one device, the balance was worked out in the browser, and a
-- coach could not save a server switch-on at all.
--
-- Rules (Shubham, Dec 13):
--   1. Only the BIOMOTOR Owner verifies or rejects a deposit. The academy
--      Owner and Organization Admin see the balance and the history.
--   2. One balance (wallet) per academy. The academy Owner or an
--      Organization Admin sends a deposit (paid by UPI, with its UPI
--      reference); the coaches and staff use that balance. The academy
--      Owner may set a monthly limit for each coach / staff member
--      (0 = no online use; no limit set = only the wallet counts).
--   3. When the balance reaches 0, a session that is running finishes
--      (the balance may go a little below 0), but no new session starts.
--      The app warns about a low balance before a session starts.
--
-- How the money stays safe:
--   - every deposit, charge and correction is one line in motion_ledger;
--     a line can never be changed or deleted (a correction is a new line);
--   - the balance is the sum of the lines, worked out on the server;
--   - amounts are whole paise (no rounding errors);
--   - start and stop times come from the server clock; the price, markup
--     and fee are saved on the session when it starts;
--   - prices are set by the BIOMOTOR Owner only; the app's own numbers are
--     never used for a charge;
--   - one UPI reference can be sent only once;
--   - every request, verify, reject, correction, limit and price change
--     writes one audit line (who, when, how much);
--   - no academy sees another academy's wallet; the app has no card or
--     bank details: the money moves in the UPI app, this only records it.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.comm_items') is null then
    raise exception 'Run 55_comm_items.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Tables
-- ---------------------------------------------------------------------
-- prices: one row per academy, plus the default row (org_id = all zeros)
create table if not exists public.motion_prices (
  org_id          uuid primary key,
  gpu_rate        bigint not null default 0 check (gpu_rate >= 0),          -- paise per hour
  cpu_rate        bigint not null default 0 check (cpu_rate >= 0),          -- paise per hour
  markup_pct      numeric(6,2) not null default 0 check (markup_pct between 0 and 500),
  fee             bigint not null default 0 check (fee >= 0),               -- paise per online processing
  storage_per_gb  bigint not null default 0 check (storage_per_gb >= 0),    -- paise per GB stored online
  gst_pct         numeric(5,2) not null default 0 check (gst_pct between 0 and 50),
  max_hours       numeric(5,2) not null default 2 check (max_hours between 0.5 and 24),
  low_balance     bigint not null default 50000 check (low_balance >= 0),   -- paise: warn below this
  service_on      boolean not null default true,
  updated_by      uuid,
  updated_at      timestamptz not null default now()
);
insert into public.motion_prices (org_id) values ('00000000-0000-0000-0000-000000000000') on conflict do nothing;

create table if not exists public.motion_deposits (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations(id) on delete cascade,
  amount        bigint not null check (amount > 0),                         -- paise
  upi_ref       text not null check (length(upi_ref) between 1 and 40),
  status        text not null default 'pending' check (status in ('pending','verified','rejected')),
  requested_by  uuid,
  requested_at  timestamptz not null default now(),
  decided_by    uuid,
  decided_at    timestamptz,
  note          text not null default '',
  legacy_id     text
);
create index if not exists motion_deposits_org on public.motion_deposits (org_id, requested_at desc);
create index if not exists motion_deposits_pending on public.motion_deposits (requested_at) where status = 'pending';
-- one UPI reference only once (copied old deposits are kept as they were)
create unique index if not exists motion_deposits_ref on public.motion_deposits (upi_ref) where status <> 'rejected' and legacy_id is null;
create unique index if not exists motion_deposits_legacy on public.motion_deposits (org_id, legacy_id) where legacy_id is not null;

create table if not exists public.motion_ledger (
  id          bigint generated always as identity primary key,
  org_id      uuid not null references public.organizations(id) on delete cascade,
  at          timestamptz not null default now(),
  kind        text not null check (kind in ('deposit','adjust','session','processing_gpu','processing_cpu','storage')),
  amount      bigint not null,                                              -- paise: + money in, - money used
  user_id     uuid,                                                         -- who used it / who asked for the deposit
  ref         text,
  note        text not null default '',
  detail      jsonb not null default '{}'::jsonb,
  created_by  uuid,
  check ((kind = 'deposit' and amount > 0) or (kind = 'adjust' and amount <> 0) or (kind not in ('deposit','adjust') and amount <= 0))
);
create index if not exists motion_ledger_org on public.motion_ledger (org_id, at desc);
create index if not exists motion_ledger_user on public.motion_ledger (org_id, user_id, at);
create unique index if not exists motion_ledger_once on public.motion_ledger (org_id, kind, ref) where ref is not null;

create table if not exists public.motion_sessions (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations(id) on delete cascade,
  mode         text not null check (mode in ('gpu','cpu')),
  user_id      uuid not null,
  started_at   timestamptz not null default now(),
  planned_end  timestamptz,
  ended_at     timestamptz,
  stop_reason  text not null default '',
  rate         bigint not null default 0,                                   -- paise per hour, saved at start
  markup_pct   numeric(6,2) not null default 0,
  free         boolean not null default false,                              -- BIOMOTOR Owner: no charge
  charged      bigint not null default 0                                    -- paise, set when it ends
);
create unique index if not exists motion_sessions_open on public.motion_sessions (org_id, mode) where ended_at is null;
create index if not exists motion_sessions_due on public.motion_sessions (planned_end) where ended_at is null;
create index if not exists motion_sessions_org on public.motion_sessions (org_id, started_at desc);

create table if not exists public.motion_limits (
  org_id   uuid not null references public.organizations(id) on delete cascade,
  user_id  uuid not null,
  monthly  bigint not null check (monthly between 0 and 10000000),          -- paise per month
  set_by   uuid,
  set_at   timestamptz not null default now(),
  primary key (org_id, user_id)
);

-- the ledger is written once: no change, no delete (a correction is a new line)
create or replace function public.motion_ledger_lock() returns trigger
language plpgsql as $$
begin
  raise exception 'The Motion Lab ledger cannot be changed or deleted. Add a correction line instead.' using errcode = '42501';
end $$;
drop trigger if exists motion_ledger_lock on public.motion_ledger;
create trigger motion_ledger_lock before update or delete on public.motion_ledger for each row execute function public.motion_ledger_lock();

-- a deposit keeps its amount and reference; only a waiting one is decided, once; never deleted
create or replace function public.motion_deposit_lock() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'A Motion Lab deposit cannot be deleted.' using errcode = '42501'; end if;
  if new.amount <> old.amount or new.upi_ref <> old.upi_ref or new.org_id <> old.org_id or old.status <> 'pending'
     or new.requested_by is distinct from old.requested_by or new.requested_at <> old.requested_at then
    raise exception 'A Motion Lab deposit cannot be changed after it is decided.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists motion_deposit_lock on public.motion_deposits;
create trigger motion_deposit_lock before update or delete on public.motion_deposits for each row execute function public.motion_deposit_lock();

-- a session is closed once, never deleted
create or replace function public.motion_session_lock() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'A Motion Lab session cannot be deleted.' using errcode = '42501'; end if;
  if old.ended_at is not null or new.started_at <> old.started_at or new.rate <> old.rate or new.markup_pct <> old.markup_pct
     or new.user_id <> old.user_id or new.org_id <> old.org_id or new.free <> old.free then
    raise exception 'A Motion Lab session cannot be changed after it ended.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists motion_session_lock on public.motion_sessions;
create trigger motion_session_lock before update or delete on public.motion_sessions for each row execute function public.motion_session_lock();

-- the audit log learns the Motion Lab actions
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in
  ('open','close','view','insert','update','delete','archive','restore','purge','permission','submit','approve','reject','ranking',
   'share','unshare','people_add','people_change','people_remove','inactive','activate','message_view',
   'motion_deposit','motion_verify','motion_reject','motion_adjust','motion_limit','motion_prices','motion_view'));

-- ---------------------------------------------------------------------
-- 2) Row rules: read only (every change goes through the functions below)
--    Owner / Organization Admin: the academy's wallet, deposits, sessions, limits
--    everyone else on the staff: their own lines and sessions only
-- ---------------------------------------------------------------------
alter table public.motion_prices   enable row level security;
alter table public.motion_deposits enable row level security;
alter table public.motion_ledger   enable row level security;
alter table public.motion_sessions enable row level security;
alter table public.motion_limits   enable row level security;
revoke all on public.motion_prices, public.motion_deposits, public.motion_ledger, public.motion_sessions, public.motion_limits from public, anon, authenticated;
grant select on public.motion_prices, public.motion_deposits, public.motion_ledger, public.motion_sessions, public.motion_limits to authenticated;

drop policy if exists mp_read on public.motion_prices;
create policy mp_read on public.motion_prices for select to authenticated
  using (org_id in (select staff_orgs()) or org_id = '00000000-0000-0000-0000-000000000000'::uuid);
drop policy if exists md_read on public.motion_deposits;
create policy md_read on public.motion_deposits for select to authenticated using (org_id in (select admin_orgs()));
drop policy if exists ml_read on public.motion_ledger;
create policy ml_read on public.motion_ledger for select to authenticated
  using (org_id in (select admin_orgs()) or (user_id = auth.uid() and org_id in (select staff_orgs())));
drop policy if exists ms_read on public.motion_sessions;
create policy ms_read on public.motion_sessions for select to authenticated
  using (org_id in (select admin_orgs()) or (user_id = auth.uid() and org_id in (select staff_orgs())));
drop policy if exists mlim_read on public.motion_limits;
create policy mlim_read on public.motion_limits for select to authenticated
  using (org_id in (select admin_orgs()) or (user_id = auth.uid() and org_id in (select staff_orgs())));

-- ---------------------------------------------------------------------
-- 3) Helpers (inside only)
-- ---------------------------------------------------------------------
-- the prices for an academy: its own row, else the default row
create or replace function public.mc_prices(p_org uuid) returns public.motion_prices
language sql stable security definer set search_path = public as $$
  select * from motion_prices where org_id in (p_org, '00000000-0000-0000-0000-000000000000'::uuid)
   order by (org_id = p_org) desc limit 1
$$;

create or replace function public.mc_balance(p_org uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0)::bigint from motion_ledger where org_id = p_org
$$;

-- first moment of this month, India time
create or replace function public.mc_month_start() returns timestamptz
language sql stable as $$
  select (date_trunc('month', now() at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata'
$$;

-- what a person used this month (paise, positive), finished sessions and processing / storage
create or replace function public.mc_spent_month(p_org uuid, p_user uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(-sum(amount), 0)::bigint from motion_ledger
   where org_id = p_org and user_id = p_user and kind in ('session','processing_gpu','processing_cpu','storage') and at >= mc_month_start()
$$;

create or replace function public.mc_name(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(btrim(display_name), '') from org_members where org_id = p_org and user_id = p_user),
                  (select nullif(btrim(name), '') from profiles where id = p_user), 'Member')
$$;

-- the charge of a session that ran from a to b (paise)
create or replace function public.mc_session_cost(a timestamptz, b timestamptz, p_rate bigint, p_markup numeric) returns bigint
language sql immutable as $$
  select round(greatest(extract(epoch from (b - a)), 0) / 3600.0 * p_rate * (1 + p_markup / 100.0))::bigint
$$;

-- close one session: end = the planned end if it has passed, else now; one charge line
create or replace function public.mc_close(p_id uuid, p_why text) returns bigint
language plpgsql security definer set search_path = public as $$
declare s motion_sessions; v_end timestamptz; v_cost bigint;
begin
  select * into s from motion_sessions where id = p_id and ended_at is null for update;
  if not found then return 0; end if;
  v_end := least(now(), coalesce(s.planned_end, now()));
  v_cost := case when s.free then 0 else mc_session_cost(s.started_at, v_end, s.rate, s.markup_pct) end;
  update motion_sessions set ended_at = v_end, stop_reason = left(coalesce(p_why, ''), 60), charged = v_cost where id = p_id;
  if v_cost > 0 then
    insert into motion_ledger (org_id, at, kind, amount, user_id, ref, note, detail, created_by)
    values (s.org_id, v_end, 'session', -v_cost, s.user_id, s.id::text, s.mode || ' server on',
            jsonb_build_object('mode', s.mode, 'start', s.started_at, 'end', v_end, 'rate', s.rate, 'markup_pct', s.markup_pct, 'stop', p_why),
            auth.uid())
    on conflict do nothing;
  end if;
  return v_cost;
end $$;

-- close every session whose time is up (pg_cron, every minute; also each time the app reads its state)
create or replace function public.mc_close_due(p_org uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from motion_sessions where ended_at is null and planned_end is not null and planned_end <= now()
             and (p_org is null or org_id = p_org) limit 500 loop
    perform mc_close(r.id, 'auto-off'); n := n + 1;
  end loop;
  return n;
end $$;

-- can this person start an online session now? '' = yes, else why not
create or replace function public.mc_block(p_org uuid, p_user uuid, p_role text, p_po boolean) returns text
language plpgsql stable security definer set search_path = public as $$
declare pr motion_prices; lim bigint;
begin
  if p_role in ('', 'Athlete', 'Parent', 'Viewer') then return 'Online processing is for the academy''s coaches and staff'; end if;
  pr := mc_prices(p_org);
  if not pr.service_on then return 'Online processing is paused by BIOMOTOR. Use Offline (this device), it is free.'; end if;
  if p_po then return ''; end if;
  if mc_balance(p_org) <= 0 then return 'The academy''s Motion Lab balance is used up. The academy Owner or an Organization Admin can add a deposit.'; end if;
  select monthly into lim from motion_limits where org_id = p_org and user_id = p_user;
  if lim is not null and lim = 0 then return 'The academy Owner has not allowed online processing for you'; end if;
  if lim is not null and mc_spent_month(p_org, p_user) >= lim then return 'Your monthly limit is reached. Ask the academy Owner to raise it.'; end if;
  return '';
end $$;

-- ---------------------------------------------------------------------
-- 4) What the app calls
-- ---------------------------------------------------------------------
-- everything the Motion Lab pages need, for the person who asks
create or replace function public.mc_state(p_org uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text := my_role_in(p_org); v_po boolean := is_platform_owner(); v_admin boolean; v_staff boolean;
        pr motion_prices; bal bigint; why text; lim bigint; out jsonb;
begin
  v_admin := v_role in ('Owner', 'Organization Admin');
  v_staff := v_role not in ('', 'Athlete', 'Parent', 'Viewer');
  if not v_staff then return jsonb_build_object('ok', false, 'why', 'Online processing is for the academy''s coaches and staff'); end if;
  perform mc_close_due(p_org);
  pr := mc_prices(p_org); bal := mc_balance(p_org);
  why := mc_block(p_org, auth.uid(), v_role, v_po);
  select monthly into lim from motion_limits where org_id = p_org and user_id = auth.uid();
  out := jsonb_build_object('ok', true, 'role', v_role, 'po', v_po, 'admin', v_admin, 'now', now(),
    'prices', jsonb_build_object('gpu_rate', pr.gpu_rate, 'cpu_rate', pr.cpu_rate, 'markup_pct', pr.markup_pct, 'fee', pr.fee,
                                 'storage_per_gb', pr.storage_per_gb, 'gst_pct', pr.gst_pct, 'max_hours', pr.max_hours,
                                 'low_balance', pr.low_balance, 'service_on', pr.service_on, 'own_row', pr.org_id = p_org),
    'can_start', why = '', 'why', why, 'low', bal < pr.low_balance,
    -- may use a server that is already running for the academy (the running session finishes even at a balance below 0)
    'can_use', why = '' or (pr.service_on and lim is distinct from 0
                 and exists (select 1 from motion_sessions s where s.org_id = p_org and s.ended_at is null and not s.free)),
    'balance', case when v_admin or v_po then bal end,
    'me', jsonb_build_object('spent_month', mc_spent_month(p_org, auth.uid()), 'limit', lim,
            'lines', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'kind', kind, 'amount', amount, 'note', note, 'detail', detail) order by at desc)
                                 from (select * from motion_ledger where org_id = p_org and user_id = auth.uid() and kind not in ('deposit','adjust') order by at desc limit 50) x), '[]'::jsonb)),
    'open', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'mode', s.mode, 'user_id', s.user_id, 'name', mc_name(p_org, s.user_id),
                        'started_at', s.started_at, 'planned_end', s.planned_end, 'rate', s.rate, 'markup_pct', s.markup_pct, 'free', s.free,
                        'mine', s.user_id = auth.uid()))
                      from motion_sessions s where s.org_id = p_org and s.ended_at is null), '[]'::jsonb));
  if v_admin then
    out := out || jsonb_build_object(
      'deposits', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'upi_ref', upi_ref, 'status', status,
                     'requested_by', mc_name(p_org, requested_by), 'requested_at', requested_at, 'decided_at', decided_at, 'note', note,
                     'copied', legacy_id is not null) order by requested_at desc)
                   from (select * from motion_deposits where org_id = p_org order by requested_at desc limit 100) d), '[]'::jsonb),
      'ledger', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'kind', kind, 'amount', amount, 'note', note,
                     'name', case when user_id is null then coalesce(detail ->> 'name', '') else mc_name(p_org, user_id) end, 'detail', detail) order by at desc, id desc)
                   from (select * from motion_ledger where org_id = p_org order by at desc, id desc limit 300) l), '[]'::jsonb),
      'members', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', mc_name(p_org, m.user_id), 'role', m.role,
                     'limit', (select monthly from motion_limits x where x.org_id = p_org and x.user_id = m.user_id),
                     'spent_month', mc_spent_month(p_org, m.user_id)) order by m.role <> 'Owner', m.display_name)
                   from org_members m where m.org_id = p_org and m.status = 'Active' and m.role not in ('Athlete','Parent','Viewer')), '[]'::jsonb));
  end if;
  return out;
end $$;

-- switch a server on (one session per academy and server at a time)
create or replace function public.mc_start(p_org uuid, p_mode text, p_hours numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text := my_role_in(p_org); v_po boolean := is_platform_owner(); pr motion_prices; why text; h numeric; v_id uuid; v_end timestamptz;
begin
  if p_mode not in ('gpu','cpu') then raise exception 'Unknown server' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('mc:' || p_org::text));
  perform mc_close_due(p_org);
  why := mc_block(p_org, auth.uid(), v_role, v_po);
  if why <> '' then raise exception '%', why using errcode = '42501'; end if;
  if exists (select 1 from motion_sessions where org_id = p_org and mode = p_mode and ended_at is null) then
    raise exception 'This server is already switched on for the academy' using errcode = '23505';
  end if;
  pr := mc_prices(p_org);
  h := coalesce(p_hours, 0);
  if not v_po then
    if h <= 0 or h > pr.max_hours then h := pr.max_hours; end if;
  elsif h < 0 or h > 24 then h := 24;
  end if;
  v_end := case when h > 0 then now() + make_interval(secs => round(h * 3600)::int) end;
  insert into motion_sessions (org_id, mode, user_id, planned_end, rate, markup_pct, free)
  values (p_org, p_mode, auth.uid(), v_end, case p_mode when 'gpu' then pr.gpu_rate else pr.cpu_rate end, pr.markup_pct, v_po)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'planned_end', v_end, 'low', mc_balance(p_org) < pr.low_balance);
end $$;

-- switch it off: the person who switched it on, the Owner / an Organization Admin, or the BIOMOTOR Owner
create or replace function public.mc_stop(p_org uuid, p_mode text, p_why text default 'manual') returns jsonb
language plpgsql security definer set search_path = public as $$
declare s motion_sessions; v_cost bigint;
begin
  perform pg_advisory_xact_lock(hashtext('mc:' || p_org::text));
  select * into s from motion_sessions where org_id = p_org and mode = p_mode and ended_at is null;
  if not found then return jsonb_build_object('ok', true, 'charged', 0, 'none', true); end if;
  if s.user_id <> auth.uid() and p_org not in (select admin_orgs()) and not is_platform_owner() then
    raise exception 'Only the person who switched it on, the Owner or an Organization Admin can switch it off' using errcode = '42501';
  end if;
  v_cost := mc_close(s.id, coalesce(nullif(btrim(p_why), ''), 'manual'));
  return jsonb_build_object('ok', true, 'charged', v_cost);
end $$;

-- one online processing or one stored video: the server works out the price.
-- Free for the BIOMOTOR Owner, and while the academy pays for that server's running time (an open session
-- started by its own staff). When the BIOMOTOR Owner switched it on (no charge), each processing is charged.
create or replace function public.mc_usage(p_org uuid, p_kind text, p_qty numeric, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text := my_role_in(p_org); pr motion_prices; v_cost bigint; v_ref text := left(btrim(coalesce(p_ref, '')), 80);
begin
  if v_role in ('', 'Athlete', 'Parent', 'Viewer') then raise exception 'Online processing is for the academy''s coaches and staff' using errcode = '42501'; end if;
  if p_kind not in ('processing_gpu','processing_cpu','storage') then raise exception 'Unknown kind' using errcode = '22023'; end if;
  if v_ref = '' then raise exception 'A reference is needed' using errcode = '22023'; end if;
  if p_qty is null or p_qty < 0 or (p_kind = 'storage' and p_qty > 50000) or (p_kind <> 'storage' and p_qty > 21600) then
    raise exception 'The amount used is out of range' using errcode = '22023';
  end if;
  if is_platform_owner() then return jsonb_build_object('ok', true, 'charged', 0, 'free', true); end if;
  pr := mc_prices(p_org);
  if p_kind = 'storage' then
    v_cost := round(p_qty / 1024.0 * pr.storage_per_gb)::bigint;
  elsif exists (select 1 from motion_sessions where org_id = p_org and mode = substr(p_kind, 12) and ended_at is null and not free) then
    return jsonb_build_object('ok', true, 'charged', 0, 'session', true);
  else
    v_cost := round(p_qty / 3600.0 * (case p_kind when 'processing_gpu' then pr.gpu_rate else pr.cpu_rate end) * (1 + pr.markup_pct / 100.0) + pr.fee)::bigint;
  end if;
  if v_cost <= 0 then return jsonb_build_object('ok', true, 'charged', 0); end if;
  insert into motion_ledger (org_id, kind, amount, user_id, ref, note, detail, created_by)
  values (p_org, p_kind, -v_cost, auth.uid(), v_ref,
          case when p_kind = 'storage' then 'Online storage' else 'Online ' || substr(p_kind, 12) || ' processing' end,
          jsonb_build_object('qty', p_qty, 'unit', case when p_kind = 'storage' then 'MB' else 'seconds' end), auth.uid())
  on conflict do nothing;
  return jsonb_build_object('ok', true, 'charged', case when found then v_cost else 0 end);
end $$;

-- the academy Owner or an Organization Admin sends a deposit paid by UPI
create or replace function public.mc_deposit_request(p_org uuid, p_paise bigint, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '[^A-Za-z0-9]', '', 'g')); v_id uuid;
begin
  if my_role_in(p_org) not in ('Owner', 'Organization Admin') then
    raise exception 'Only the academy Owner or an Organization Admin can send a deposit' using errcode = '42501';
  end if;
  if p_paise is null or p_paise < 100 or p_paise > 10000000 then raise exception 'The amount must be between Rs 1 and Rs 1,00,000' using errcode = '22023'; end if;
  if length(v_ref) < 6 or length(v_ref) > 30 then raise exception 'Enter the UPI reference (UTR) from your payment app' using errcode = '22023'; end if;
  if exists (select 1 from motion_deposits where upi_ref = v_ref and status <> 'rejected') then
    raise exception 'This UPI reference was already sent' using errcode = '23505';
  end if;
  begin
    insert into motion_deposits (org_id, amount, upi_ref, requested_by) values (p_org, p_paise, v_ref, auth.uid()) returning id into v_id;
  exception when unique_violation then
    raise exception 'This UPI reference was already sent' using errcode = '23505';
  end;
  perform bm_log(p_org, 'motion_deposit', 'motion_deposits', v_id::text, 'Motion Lab deposit sent for checking', null,
                 jsonb_build_object('amount_paise', p_paise, 'upi_ref', v_ref));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- the BIOMOTOR Owner: every academy's deposits waiting for a check (one audit line per academy shown)
create or replace function public.mc_pending_all() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if not is_platform_owner() then raise exception 'Only the BIOMOTOR Owner checks deposits' using errcode = '42501'; end if;
  for r in select org_id, count(*) n from motion_deposits where status = 'pending' group by org_id loop
    perform bm_log(r.org_id, 'motion_view', 'motion_deposits', null, 'BIOMOTOR Owner listed the Motion Lab deposits waiting for a check', null,
                   jsonb_build_object('waiting', r.n));
  end loop;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'org_id', d.org_id, 'academy', coalesce(o.name, ''), 'amount', d.amount,
                     'upi_ref', d.upi_ref, 'requested_by', mc_name(d.org_id, d.requested_by), 'requested_at', d.requested_at,
                     'balance', mc_balance(d.org_id)) order by d.requested_at)
                   from motion_deposits d left join organizations o on o.id = d.org_id where d.status = 'pending'), '[]'::jsonb);
end $$;

-- the BIOMOTOR Owner verifies (money in the wallet) or rejects a deposit
create or replace function public.mc_deposit_decide(p_id uuid, p_ok boolean, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare d motion_deposits;
begin
  if not is_platform_owner() then raise exception 'Only the BIOMOTOR Owner verifies or rejects a deposit' using errcode = '42501'; end if;
  select * into d from motion_deposits where id = p_id for update;
  if not found then raise exception 'Deposit not found' using errcode = '22023'; end if;
  if d.status <> 'pending' then raise exception 'This deposit was already %', d.status using errcode = '23505'; end if;
  update motion_deposits set status = case when p_ok then 'verified' else 'rejected' end, decided_by = auth.uid(), decided_at = now(),
         note = left(coalesce(p_note, ''), 300) where id = p_id;
  if p_ok then
    insert into motion_ledger (org_id, kind, amount, user_id, ref, note, detail, created_by)
    values (d.org_id, 'deposit', d.amount, d.requested_by, d.id::text, 'Deposit verified', jsonb_build_object('upi_ref', d.upi_ref), auth.uid());
  end if;
  perform bm_log(d.org_id, case when p_ok then 'motion_verify' else 'motion_reject' end, 'motion_deposits', d.id::text,
                 left(coalesce(nullif(btrim(p_note), ''), case when p_ok then 'Deposit verified' else 'Deposit rejected' end), 300),
                 jsonb_build_object('status', 'pending'), jsonb_build_object('status', case when p_ok then 'verified' else 'rejected' end,
                 'amount_paise', d.amount, 'upi_ref', d.upi_ref));
  return jsonb_build_object('ok', true, 'balance', mc_balance(d.org_id));
end $$;

-- the BIOMOTOR Owner: a correction line (+ or -), with a reason
create or replace function public.mc_adjust(p_org uuid, p_paise bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_owner() then raise exception 'Only the BIOMOTOR Owner can correct a balance' using errcode = '42501'; end if;
  if p_paise is null or p_paise = 0 or abs(p_paise) > 10000000 then raise exception 'The correction must be between Rs 0.01 and Rs 1,00,000' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Write the reason for the correction' using errcode = '22023'; end if;
  if not exists (select 1 from organizations where id = p_org) then raise exception 'Academy not found' using errcode = '22023'; end if;
  insert into motion_ledger (org_id, kind, amount, note, created_by) values (p_org, 'adjust', p_paise, left(btrim(p_note), 300), auth.uid());
  perform bm_log(p_org, 'motion_adjust', 'motion_ledger', null, left(btrim(p_note), 300), null, jsonb_build_object('amount_paise', p_paise));
  return jsonb_build_object('ok', true, 'balance', mc_balance(p_org));
end $$;

-- the academy Owner: a monthly limit for one coach / staff member (null = no limit, 0 = no online use)
create or replace function public.mc_set_limit(p_org uuid, p_user uuid, p_paise bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old bigint;
begin
  if my_role_in(p_org) <> 'Owner' then raise exception 'Only the academy Owner sets the monthly limits' using errcode = '42501'; end if;
  if not exists (select 1 from org_members where org_id = p_org and user_id = p_user and status = 'Active' and role not in ('Athlete','Parent','Viewer')) then
    raise exception 'This person is not on the academy''s staff' using errcode = '22023';
  end if;
  if p_paise is not null and (p_paise < 0 or p_paise > 10000000) then raise exception 'The limit must be between Rs 0 and Rs 1,00,000' using errcode = '22023'; end if;
  select monthly into v_old from motion_limits where org_id = p_org and user_id = p_user;
  if p_paise is null then delete from motion_limits where org_id = p_org and user_id = p_user;
  else
    insert into motion_limits (org_id, user_id, monthly, set_by, set_at) values (p_org, p_user, p_paise, auth.uid(), now())
    on conflict (org_id, user_id) do update set monthly = excluded.monthly, set_by = excluded.set_by, set_at = now();
  end if;
  if v_old is distinct from p_paise then
    perform bm_log(p_org, 'motion_limit', 'motion_limits', p_user::text, 'Motion Lab monthly limit set', jsonb_build_object('monthly_paise', v_old),
                   jsonb_build_object('monthly_paise', p_paise, 'member', mc_name(p_org, p_user)));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- the BIOMOTOR Owner: prices for one academy (p_org) or for every academy without its own row (p_org null)
create or replace function public.mc_set_prices(p_org uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid := coalesce(p_org, '00000000-0000-0000-0000-000000000000'::uuid); o motion_prices; n motion_prices;
begin
  if not is_platform_owner() then raise exception 'Only the BIOMOTOR Owner sets the Motion Lab prices' using errcode = '42501'; end if;
  if p_org is not null and not exists (select 1 from organizations where id = p_org) then raise exception 'Academy not found' using errcode = '22023'; end if;
  o := mc_prices(v_org);
  insert into motion_prices (org_id) values (v_org) on conflict do nothing;
  if p_org is not null and o.org_id <> v_org then   -- a new row for the academy starts from the default prices
    update motion_prices set gpu_rate = o.gpu_rate, cpu_rate = o.cpu_rate, markup_pct = o.markup_pct, fee = o.fee, storage_per_gb = o.storage_per_gb,
           gst_pct = o.gst_pct, max_hours = o.max_hours, low_balance = o.low_balance, service_on = o.service_on where org_id = v_org;
  end if;
  update motion_prices set
    gpu_rate       = coalesce((p ->> 'gpu_rate')::bigint, gpu_rate),
    cpu_rate       = coalesce((p ->> 'cpu_rate')::bigint, cpu_rate),
    markup_pct     = coalesce((p ->> 'markup_pct')::numeric, markup_pct),
    fee            = coalesce((p ->> 'fee')::bigint, fee),
    storage_per_gb = coalesce((p ->> 'storage_per_gb')::bigint, storage_per_gb),
    gst_pct        = coalesce((p ->> 'gst_pct')::numeric, gst_pct),
    max_hours      = coalesce((p ->> 'max_hours')::numeric, max_hours),
    low_balance    = coalesce((p ->> 'low_balance')::bigint, low_balance),
    service_on     = coalesce((p ->> 'service_on')::boolean, service_on),
    updated_by = auth.uid(), updated_at = now()
   where org_id = v_org returning * into n;
  if (to_jsonb(o) - 'updated_by' - 'updated_at' - 'org_id') is distinct from (to_jsonb(n) - 'updated_by' - 'updated_at' - 'org_id') or o.org_id <> v_org then
  perform bm_log(p_org, 'motion_prices', 'motion_prices', v_org::text, case when p_org is null then 'Default Motion Lab prices changed' else 'Academy Motion Lab prices changed' end,
                 to_jsonb(o) - 'updated_by' - 'updated_at', to_jsonb(n) - 'updated_by' - 'updated_at');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- the server closes sessions whose time is up every minute (when pg_cron is available)
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron is not available here: sessions are closed when the app next reads the Motion Lab state.';
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$ select cron.unschedule(jobid) from cron.job where jobname = 'bm-motion-close' $q$;
    execute $q$ select cron.schedule('bm-motion-close', '* * * * *', 'select public.mc_close_due()') $q$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5) Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.mc_prices(uuid), public.mc_balance(uuid), public.mc_spent_month(uuid, uuid), public.mc_name(uuid, uuid),
  public.mc_close(uuid, text), public.mc_close_due(uuid), public.mc_block(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.mc_state(uuid), public.mc_start(uuid, text, numeric), public.mc_stop(uuid, text, text), public.mc_usage(uuid, text, numeric, text),
  public.mc_deposit_request(uuid, bigint, text), public.mc_pending_all(), public.mc_deposit_decide(uuid, boolean, text), public.mc_adjust(uuid, bigint, text),
  public.mc_set_limit(uuid, uuid, bigint), public.mc_set_prices(uuid, jsonb) from public, anon;
grant execute on function public.mc_state(uuid), public.mc_start(uuid, text, numeric), public.mc_stop(uuid, text, text), public.mc_usage(uuid, text, numeric, text),
  public.mc_deposit_request(uuid, bigint, text), public.mc_pending_all(), public.mc_deposit_decide(uuid, boolean, text), public.mc_adjust(uuid, bigint, text),
  public.mc_set_limit(uuid, uuid, bigint), public.mc_set_prices(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 6) Copy the old Motion Lab data from the backup (legacy_import), SQL editor only.
--    In the old app each coach had their own deposits; now the academy has
--    one wallet, so every old verified deposit goes into it and every old
--    charge comes out of it. Old waiting deposits wait for the BIOMOTOR
--    Owner's check. The old prices become the academy's prices (if it has
--    none yet). Run it again: nothing is copied twice.
-- ---------------------------------------------------------------------
create or replace function public.bm_copy_old_motion(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid; p jsonb; c jsonb; a jsonb; d jsonb; s jsonb; u jsonb; it jsonb; k text; v_owner uuid; who uuid; v_id uuid; v_ref text;
        km jsonb := '{}'::jsonb; kn jsonb := '{}'::jsonb; v_key text; v_at timestamptz; v_old text;
        n_dep int := 0; n_ses int := 0; n_use int := 0; n_pr int := 0; v_amt bigint; h numeric; v_kind text; i int;
begin
  if auth.uid() is not null then raise exception 'run this from the SQL Editor only' using errcode = '42501'; end if;
  select coalesce(p_org, org_id), payload into v_org, p from legacy_import
   where org_id is not null and (p_org is null or org_id = p_org) order by imported_at desc nulls last limit 1;
  if v_org is null then return jsonb_build_object('copied', 0, 'note', 'no imported backup on this project'); end if;
  c := p -> 'motionCompute';
  select user_id into v_owner from org_members where org_id = v_org and role = 'Owner' and status = 'Active' order by joined_at nulls last, user_id limit 1;

  -- old person keys (user id, email or name, as the old app used) -> logins, by email
  for it in select * from jsonb_array_elements(coalesce(p -> 'users', '[]')) loop
    continue when jsonb_typeof(it) <> 'object';
    who := null;
    select m.user_id into who from auth.users au join org_members m on m.user_id = au.id and m.org_id = v_org
     where lower(au.email) = lower(btrim(coalesce(it ->> 'email', ''))) and coalesce(btrim(it ->> 'email'), '') <> '' limit 1;
    foreach k in array array[it ->> 'id', it ->> 'email', it ->> 'name'] loop
      continue when coalesce(btrim(k), '') = '';
      kn := kn || jsonb_build_object(k, coalesce(nullif(it ->> 'name', ''), it ->> 'email', ''));
      if who is not null then km := km || jsonb_build_object(k, who); end if;
    end loop;
  end loop;

  -- old prices (rupees) -> the academy's prices (paise), only if the backup has them and the academy has no row yet
  if jsonb_typeof(c) = 'object' and not exists (select 1 from motion_prices where org_id = v_org) then
    insert into motion_prices (org_id, gpu_rate, cpu_rate, markup_pct, fee, storage_per_gb, gst_pct, max_hours, service_on)
    values (v_org,
            greatest(round(coalesce((c #>> '{gpu,rate}')::numeric, 0) * 100), 0)::bigint,
            greatest(round(coalesce((c #>> '{cpu,rate}')::numeric, 0) * 100), 0)::bigint,
            least(greatest(coalesce((c ->> 'markup')::numeric, 0), 0), 500),
            greatest(round(coalesce((c ->> 'fee')::numeric, 0) * 100), 0)::bigint,
            greatest(round(coalesce((c #>> '{acc,storageRate}')::numeric, 0) * 100), 0)::bigint,
            least(greatest(coalesce((c ->> 'gst')::numeric, 0), 0), 50),
            least(greatest(coalesce(nullif((c #>> '{acc,maxHours}')::numeric, 0), 2), 0.5), 24),
            coalesce((c #>> '{service,on}')::boolean, true));
    n_pr := 1;
  end if;

  -- old deposits (per person) -> the academy's deposits; verified ones into the wallet
  for v_key, a in select key, value from jsonb_each(case when jsonb_typeof(p -> 'motionAccess') = 'object' then p -> 'motionAccess' else '{}'::jsonb end) loop
    continue when jsonb_typeof(a) <> 'object' or jsonb_typeof(a -> 'deposits') <> 'array';
    who := case when km ? v_key then (km ->> v_key)::uuid end;
    i := 0;
    for d in select * from jsonb_array_elements(a -> 'deposits') loop
      i := i + 1;
      continue when jsonb_typeof(d) <> 'object' or coalesce((d ->> 'amount') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$', false) is not true or (d ->> 'amount')::numeric <= 0;
      v_old := coalesce(nullif(d ->> 'id', ''), v_key || '#' || i);
      continue when exists (select 1 from motion_deposits where org_id = v_org and legacy_id = v_old);
      v_amt := round((d ->> 'amount')::numeric * 100)::bigint;
      continue when v_amt > 10000000;
      v_ref := coalesce(nullif(left(upper(regexp_replace(coalesce(d ->> 'ref', ''), '[^A-Za-z0-9]', '', 'g')), 40), ''), 'OLD');
      v_at := case when (d ->> 'at') ~ '^\d{10,13}$' then to_timestamp((d ->> 'at')::bigint / 1000.0) else now() end;
      insert into motion_deposits (org_id, amount, upi_ref, status, requested_by, requested_at, decided_at, note, legacy_id)
      values (v_org, v_amt, v_ref, case when d ->> 'status' in ('verified','rejected') then d ->> 'status' else 'pending' end,
              coalesce(who, v_owner), v_at,
              case when d ->> 'status' in ('verified','rejected') then
                case when (d ->> 'verifiedAt') ~ '^\d{10,13}$' then to_timestamp((d ->> 'verifiedAt')::bigint / 1000.0) else v_at end end,
              left('Copied from the old app (' || coalesce(nullif(a ->> 'name', ''), kn ->> v_key, 'Unknown') || ')', 300),
              v_old)
      returning id into v_id;
      if d ->> 'status' = 'verified' then
        insert into motion_ledger (org_id, at, kind, amount, user_id, ref, note, detail)
        select v_org, coalesce(decided_at, requested_at), 'deposit', v_amt, who, v_id::text, 'Deposit (copied from the old app)',
               jsonb_build_object('upi_ref', v_ref, 'name', coalesce(nullif(a ->> 'name', ''), kn ->> v_key, ''), 'copied', true)
          from motion_deposits where id = v_id;
      end if;
      n_dep := n_dep + 1;
    end loop;
  end loop;

  -- old server sessions switched on by a coach (not by the owner): their charge
  if jsonb_typeof(c) = 'object' and jsonb_typeof(c -> 'sessions') = 'array' then
    for s in select * from jsonb_array_elements(c -> 'sessions') loop
      continue when jsonb_typeof(s) <> 'object' or coalesce((s ->> 'byOwner')::boolean, false)
                 or (s ->> 'start') !~ '^\d{10,13}$' or (s ->> 'end') !~ '^\d{10,13}$';
      h := greatest(((s ->> 'end')::numeric - (s ->> 'start')::numeric) / 3600000.0, 0);
      v_amt := round(h * coalesce((s ->> 'rate')::numeric, 0) * 100 * (1 + coalesce((c ->> 'markup')::numeric, 0) / 100.0))::bigint;
      continue when v_amt <= 0;
      v_key := coalesce(s ->> 'byUid', '');
      who := case when km ? v_key then (km ->> v_key)::uuid end;
      insert into motion_ledger (org_id, at, kind, amount, user_id, ref, note, detail)
      values (v_org, to_timestamp((s ->> 'end')::bigint / 1000.0), 'session', -v_amt, who, 'old:' || coalesce(nullif(s ->> 'id', ''), md5(s::text)),
              case when s ->> 'mode' = 'cpu' then 'cpu' else 'gpu' end || ' server on (copied from the old app)',
              jsonb_build_object('copied', true, 'name', coalesce(nullif(s ->> 'by', ''), kn ->> v_key, ''), 'hours', round(h, 3)))
      on conflict do nothing;
      if found then n_ses := n_ses + 1; end if;
    end loop;
  end if;

  -- old online processing and storage charges
  for u in select * from jsonb_array_elements(case when jsonb_typeof(p -> 'motionUsage') = 'array' then p -> 'motionUsage' else '[]'::jsonb end) loop
    continue when jsonb_typeof(u) <> 'object' or coalesce((u ->> 'amount') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$', false) is not true or (u ->> 'amount')::numeric <= 0;
    v_kind := case u ->> 'mode' when 'storage' then 'storage' when 'cpu' then 'processing_cpu' else 'processing_gpu' end;
    v_key := coalesce(u ->> 'uid', '');
    who := case when km ? v_key then (km ->> v_key)::uuid when km ? coalesce(u ->> 'email', '') then (km ->> (u ->> 'email'))::uuid end;
    insert into motion_ledger (org_id, at, kind, amount, user_id, ref, note, detail)
    values (v_org,
            case when (u ->> 'ts') ~ '^\d{10,13}$' then to_timestamp((u ->> 'ts')::bigint / 1000.0)
                 when (u ->> 'ts') ~ '^\d{4}-\d{2}-\d{2}' then ((u ->> 'ts')::timestamp at time zone 'Asia/Kolkata')
                 else now() end,
            v_kind, -round((u ->> 'amount')::numeric * 100)::bigint, who, 'old:' || coalesce(nullif(u ->> 'id', ''), md5(u::text)),
            case when v_kind = 'storage' then 'Online storage (copied from the old app)' else 'Online processing (copied from the old app)' end,
            jsonb_build_object('copied', true, 'name', coalesce(nullif(u ->> 'uname', ''), kn ->> v_key, '')))
    on conflict do nothing;
    if found then n_use := n_use + 1; end if;
  end loop;

  return jsonb_build_object('org_id', v_org, 'prices', n_pr, 'deposits', n_dep, 'sessions', n_ses, 'processing_and_storage', n_use,
                            'balance_rupees', round(mc_balance(v_org) / 100.0, 2));
end $$;
revoke all on function public.bm_copy_old_motion(uuid) from public, anon, authenticated;

select 'Done: the Motion Lab wallet, deposits and charges are kept by the server.' as result,
       public.bm_copy_old_motion() as copied_from_backup;
