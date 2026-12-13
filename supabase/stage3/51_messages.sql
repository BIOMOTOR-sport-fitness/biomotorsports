-- =====================================================================
-- 51_messages.sql   (Stage 4, step 3)
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 47_member_details.sql (49 may be run before or after).
-- Safe to run more than once.
--
-- Messages move from one device into the academy's tables, so a coach's
-- message reaches the athlete's own login, and the rules below are kept
-- by the server, whatever the app does.
--
-- The rules (Shubham, Dec 13):
--   1. Athletes and parents may message only the coaches and staff of
--      their own academy (Owner included). No athlete-to-athlete or
--      parent-to-parent private chat. Only staff start group chats and
--      announcements (not a Viewer).
--   2. No private chat between an adult and a minor: every conversation
--      that has an athlete under 18 in it is also shown to that athlete's
--      parents / guardians (linked logins). They see the whole history.
--      An athlete with no date of birth is treated as under 18.
--      If an under-18 athlete has no linked parent, the conversation is
--      refused with a clear note ("link a parent first").
--   3. The Owner and Organization Admin can list every conversation of the
--      academy (who and when, not the text). Opening one to read it writes
--      one audit line each time (action "message_view").
--   4. Athletes and parents see only their own conversations and the
--      announcements meant for them. They never see other athletes'
--      or parents' member rows (already the rule since Stage 1).
-- The app cannot write these tables directly: every change goes through
-- the functions below, which check the rules.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regclass('public.member_details') is null then
    raise exception 'Run 47_member_details.sql first. Nothing was changed.';
  end if;
  if to_regprocedure('public.athlete_is_adult(uuid)') is null or to_regclass('public.athlete_links') is null then
    raise exception 'Run the Stage 1 and Dec 12 files first (athlete_links, athlete_is_adult). Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Tables
-- ---------------------------------------------------------------------
create table if not exists public.msg_threads (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations(id) on delete cascade,
  kind       text not null check (kind in ('direct','group')),
  title      text not null default '' check (length(title) <= 120),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_at    timestamptz not null default now()
);
create index if not exists msg_threads_org on public.msg_threads (org_id, last_at desc);

create table if not exists public.msg_members (
  thread_id    uuid not null references public.msg_threads(id) on delete cascade,
  org_id       uuid not null references public.organizations(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  reason       text not null default 'member' check (reason in ('member','guardian')),
  for_athlete  uuid,                                   -- guardian: the under-18 athlete
  last_read_at timestamptz not null default 'epoch',
  archived     boolean not null default false,
  added_at     timestamptz not null default now(),
  primary key (thread_id, user_id)
);
create index if not exists msg_members_user on public.msg_members (user_id);

create table if not exists public.msg_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references public.msg_threads(id) on delete cascade,
  org_id     uuid not null references public.organizations(id) on delete cascade,
  sender     uuid references auth.users(id) on delete set null,
  body       text not null check (length(btrim(body)) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index if not exists msg_messages_thread on public.msg_messages (thread_id, created_at);

create table if not exists public.msg_announcements (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations(id) on delete cascade,
  audience   text not null check (audience in ('all','athletes','staff')
                                  or audience ~ '^team:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  subject    text not null default '' check (length(subject) <= 200),
  body       text not null check (length(btrim(body)) between 1 and 5000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists msg_ann_org on public.msg_announcements (org_id, created_at desc);

alter table public.msg_threads       enable row level security;
alter table public.msg_members       enable row level security;
alter table public.msg_messages      enable row level security;
alter table public.msg_announcements enable row level security;
revoke all on public.msg_threads, public.msg_members, public.msg_messages, public.msg_announcements from public, anon, authenticated;
grant select on public.msg_threads, public.msg_members, public.msg_messages, public.msg_announcements to authenticated;

-- the audit log learns one more action: "message_view" (Owner / Org Admin opened a conversation)
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in
  ('open','close','view','insert','update','delete','archive','restore','purge','permission','submit','approve','reject','ranking',
   'share','unshare','people_add','people_change','people_remove','inactive','activate','message_view'));

-- ---------------------------------------------------------------------
-- 2) Helpers
-- ---------------------------------------------------------------------
-- the conversations I am in (as a member or as a parent / guardian)
create or replace function public.msg_my_threads() returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.thread_id from msg_members m where m.user_id = auth.uid() and m.org_id in (select my_orgs())
$$;

-- an Active member's role in an academy ('' if none)
create or replace function public.msg_role_of(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select role from org_members where org_id = p_org and user_id = p_user and status = 'Active'), '')
$$;

-- the under-18 athletes this login is (its "self" links)
create or replace function public.msg_minors_of(p_org uuid, p_user uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.athlete_id from athlete_links l join athletes a on a.id = l.athlete_id and a.deleted_at is null
   where l.org_id = p_org and l.user_id = p_user and l.relation = 'self' and l.status = 'Active'
     and not athlete_is_adult(l.athlete_id)
$$;

-- the parents / guardians (Active logins) of an athlete
create or replace function public.msg_guardians_of(p_org uuid, p_athlete uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.user_id from athlete_links l join org_members m on m.org_id = l.org_id and m.user_id = l.user_id and m.status = 'Active'
   where l.org_id = p_org and l.athlete_id = p_athlete and l.relation in ('parent','guardian') and l.status = 'Active'
$$;

-- '' when p_user may be in a conversation, else why not (an under-18 athlete with no parent linked)
create or replace function public.msg_minor_block(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select 'an athlete under 18 (' || coalesce(nullif(btrim(m.display_name), ''), 'no name') ||
                          ') has no parent linked: link a parent first, so the parent can see the conversation'
                     from msg_minors_of(p_org, p_user) a, org_members m
                    where m.org_id = p_org and m.user_id = p_user
                      and not exists (select 1 from msg_guardians_of(p_org, a)) limit 1), '')
$$;

-- '' when "me" (with my_role) may start a conversation with p_to, else why not
create or replace function public.msg_pair_block(p_org uuid, p_me uuid, p_my_role text, p_to uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare t_role text := msg_role_of(p_org, p_to);
begin
  if p_to is null or t_role = '' then return 'this person is not an active member of the academy'; end if;
  if p_to = p_me then return 'you cannot message yourself'; end if;
  if p_my_role in ('Athlete','Parent') and t_role in ('Athlete','Parent') then
    return 'athletes and parents can message only the coaches and staff of the academy';
  end if;
  return coalesce(nullif(msg_minor_block(p_org, p_to), ''), msg_minor_block(p_org, p_me));
end $$;

-- the login of an athlete card (its "self" link). A coach cannot see the athletes' member rows, so a message to an
-- athlete is sent by the athlete card; the server finds the login.
create or replace function public.msg_athlete_login(p_org uuid, p_athlete uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select l.user_id from athlete_links l join org_members m on m.org_id = l.org_id and m.user_id = l.user_id and m.status = 'Active'
   where l.org_id = p_org and l.athlete_id = p_athlete and l.relation = 'self' and l.status = 'Active'
   order by l.user_id limit 1
$$;

-- add the parents / guardians of every under-18 athlete in a conversation (and take out a parent whose link was removed)
create or replace function public.msg_add_guardians(p_thread uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid; r record;
begin
  select org_id into v_org from msg_threads where id = p_thread;
  -- a parent whose link was removed stops seeing new messages of this conversation
  delete from msg_members x where x.thread_id = p_thread and x.reason = 'guardian'
     and x.user_id not in (select msg_guardians_of(v_org, x.for_athlete));
  for r in select distinct a as ath, g as uid
             from msg_members m, msg_minors_of(v_org, m.user_id) a, msg_guardians_of(v_org, a) g
            where m.thread_id = p_thread and m.reason = 'member' loop
    insert into msg_members (thread_id, org_id, user_id, reason, for_athlete)
    values (p_thread, v_org, r.uid, 'guardian', r.ath)
    on conflict (thread_id, user_id) do nothing;
  end loop;
end $$;

-- may I see this announcement?
create or replace function public.msg_ann_ok(p_org uuid, p_audience text, p_by uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare r text;
begin
  if p_org not in (select my_orgs()) then return false; end if;
  if p_by = auth.uid() then return true; end if;
  r := my_role_in(p_org);
  if r not in ('Athlete','Parent') then return true; end if;     -- staff see every announcement of the academy
  if p_audience in ('all','athletes') then return true; end if;
  if p_audience like 'team:%' then
    return exists (select 1 from team_members tm where tm.org_id = p_org and tm.team_id::text = substr(p_audience, 6)
                                                   and tm.athlete_id in (select linked_athletes()));
  end if;
  return false;
end $$;

drop policy if exists msg_threads_read on public.msg_threads;
drop policy if exists msg_members_read on public.msg_members;
drop policy if exists msg_messages_read on public.msg_messages;
drop policy if exists msg_ann_read on public.msg_announcements;
create policy msg_threads_read  on public.msg_threads  for select to authenticated using (id in (select msg_my_threads()));
create policy msg_members_read  on public.msg_members  for select to authenticated using (thread_id in (select msg_my_threads()));
create policy msg_messages_read on public.msg_messages for select to authenticated using (thread_id in (select msg_my_threads()));
create policy msg_ann_read      on public.msg_announcements for select to authenticated using (msg_ann_ok(org_id, audience, created_by));

-- ---------------------------------------------------------------------
-- 3) Sending (the only way in)
-- ---------------------------------------------------------------------
create or replace function public.msg_check_body(p_body text) returns text
language plpgsql immutable as $$
begin
  if length(btrim(coalesce(p_body, ''))) = 0 then raise exception 'write a message first' using errcode = '22023'; end if;
  if length(p_body) > 5000 then raise exception 'a message is 5000 characters at most' using errcode = '22023'; end if;
  return btrim(p_body);
end $$;

-- a message in a conversation I am in
create or replace function public.msg_post(p_thread uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_org uuid; b text := msg_check_body(p_body); why text; mid uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  select org_id into v_org from msg_threads where id = p_thread;
  if v_org is null or not exists (select 1 from msg_members where thread_id = p_thread and user_id = me)
     or my_role_in(v_org) = '' then
    raise exception 'you are not in this conversation' using errcode = '42501';
  end if;
  -- no private chat with an under-18 athlete: every athlete in it needs a linked parent
  select msg_minor_block(v_org, m.user_id) into why from msg_members m
   where m.thread_id = p_thread and m.reason = 'member' and msg_minor_block(v_org, m.user_id) <> '' limit 1;
  if coalesce(why, '') <> '' then raise exception '%', why using errcode = '42501'; end if;
  perform msg_add_guardians(p_thread);
  insert into msg_messages (thread_id, org_id, sender, body) values (p_thread, v_org, me, b) returning id into mid;
  update msg_threads set last_at = now() where id = p_thread;
  update msg_members set archived = false where thread_id = p_thread;
  update msg_members set last_read_at = now() where thread_id = p_thread and user_id = me;
  return jsonb_build_object('thread_id', p_thread, 'message_id', mid);
end $$;

-- a direct message: the same conversation between the same two people is reused
create or replace function public.msg_direct(p_org uuid, p_to uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); my text := my_role_in(p_org); why text; t uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if my = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  perform msg_check_body(p_body);
  why := msg_pair_block(p_org, me, my, p_to);
  if why <> '' then raise exception '%', why using errcode = '42501'; end if;
  select th.id into t from msg_threads th
   where th.org_id = p_org and th.kind = 'direct'
     and exists (select 1 from msg_members a where a.thread_id = th.id and a.user_id = me and a.reason = 'member')
     and exists (select 1 from msg_members b where b.thread_id = th.id and b.user_id = p_to and b.reason = 'member')
     and (select count(*) from msg_members c where c.thread_id = th.id and c.reason = 'member') = 2
   order by th.created_at limit 1;
  if t is null then
    insert into msg_threads (org_id, kind, created_by) values (p_org, 'direct', me) returning id into t;
    insert into msg_members (thread_id, org_id, user_id) values (t, p_org, me), (t, p_org, p_to);
  end if;
  return msg_post(t, p_body);
end $$;

-- a direct message to an athlete card (staff only): goes to that athlete's own login
create or replace function public.msg_direct_athlete(p_org uuid, p_athlete uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare my text := my_role_in(p_org); u uuid;
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if my = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  if my in ('Athlete','Parent') then raise exception 'athletes and parents can message only the coaches and staff of the academy' using errcode = '42501'; end if;
  if p_athlete is null or p_athlete not in (select visible_athletes()) then raise exception 'this athlete is not one of yours' using errcode = '42501'; end if;
  u := msg_athlete_login(p_org, p_athlete);
  if u is null then raise exception 'this athlete has no login yet: send an invite first' using errcode = '22023'; end if;
  return msg_direct(p_org, u, p_body);
end $$;

-- a group chat: started by staff only (not a Viewer). p_members: logins; p_athletes: athlete cards (their logins are found here)
drop function if exists public.msg_group(uuid, text, uuid[], text);
create or replace function public.msg_group(p_org uuid, p_title text, p_members uuid[], p_body text, p_athletes uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); my text := my_role_in(p_org); u uuid; a uuid; why text; t uuid; n int;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if my = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  if my in ('Athlete','Parent','Viewer') then raise exception 'only coaches and staff can start a group chat' using errcode = '42501'; end if;
  perform msg_check_body(p_body);
  foreach a in array coalesce(p_athletes, '{}') loop
    if a not in (select visible_athletes()) then raise exception 'one of the athletes is not one of yours' using errcode = '42501'; end if;
    u := msg_athlete_login(p_org, a);
    if u is null then raise exception 'the athlete % has no login yet: send an invite first',
      coalesce((select nullif(btrim(name), '') from athletes where id = a), '') using errcode = '22023'; end if;
    p_members := coalesce(p_members, '{}') || u;
  end loop;
  if length(coalesce(p_title, '')) > 120 then raise exception 'a group name is 120 characters at most' using errcode = '22023'; end if;
  select count(distinct x) into n from unnest(coalesce(p_members, '{}')) x where x <> me;
  if n = 0 then raise exception 'choose at least one person' using errcode = '22023'; end if;
  if n > 200 then raise exception 'a group has 200 people at most' using errcode = '22023'; end if;
  for u in select distinct x from unnest(p_members) x where x <> me loop
    why := msg_pair_block(p_org, me, my, u);
    if why <> '' then raise exception '%', why using errcode = '42501'; end if;
  end loop;
  insert into msg_threads (org_id, kind, title, created_by) values (p_org, 'group', coalesce(nullif(btrim(p_title), ''), 'Group'), me) returning id into t;
  insert into msg_members (thread_id, org_id, user_id)
  select t, p_org, x from (select me x union select distinct y from unnest(p_members) y) z;
  return msg_post(t, p_body);
end $$;

-- an announcement: staff only (not a Viewer)
create or replace function public.msg_announce(p_org uuid, p_audience text, p_subject text, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); my text := my_role_in(p_org); b text; aid uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if my = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  if my in ('Athlete','Parent','Viewer') then raise exception 'only coaches and staff can send announcements' using errcode = '42501'; end if;
  b := msg_check_body(p_body);
  if p_audience like 'team:%' and not exists (select 1 from teams where org_id = p_org and id::text = substr(p_audience, 6)) then
    raise exception 'this team is not in the academy' using errcode = '22023';
  end if;
  insert into msg_announcements (org_id, audience, subject, body, created_by)
  values (p_org, coalesce(p_audience, 'all'), left(btrim(coalesce(p_subject, '')), 200), b, me) returning id into aid;
  return jsonb_build_object('id', aid);
end $$;

-- delete an announcement: whoever sent it, or Owner / Organization Admin
create or replace function public.msg_announce_delete(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_by uuid;
begin
  select org_id, created_by into v_org, v_by from msg_announcements where id = p_id;
  if v_org is null then return false; end if;
  if v_by is distinct from auth.uid() and v_org not in (select admin_orgs()) then
    raise exception 'only the sender, the Owner or an Organization Admin can delete an announcement' using errcode = '42501';
  end if;
  delete from msg_announcements where id = p_id;
  return true;
end $$;

-- read / archive marks (for me only)
create or replace function public.msg_read(p_thread uuid) returns void
language sql security definer set search_path = public as $$
  update msg_members set last_read_at = now() where thread_id = p_thread and user_id = auth.uid()
$$;
create or replace function public.msg_archive(p_thread uuid, p_on boolean) returns void
language sql security definer set search_path = public as $$
  update msg_members set archived = coalesce(p_on, true) where thread_id = p_thread and user_id = auth.uid()
$$;

-- ---------------------------------------------------------------------
-- 4) Reading: everything I may see, in one call
-- ---------------------------------------------------------------------
create or replace function public.msg_inbox(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); my text := my_role_in(p_org);
begin
  if me is null or my = '' then raise exception 'you are not a member of this academy' using errcode = '42501'; end if;
  return jsonb_build_object(
    'role', my,
    'threads', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'kind', t.kind, 'title', t.title, 'last_at', t.last_at, 'created_by', t.created_by,
        'archived', mm.archived, 'last_read_at', mm.last_read_at, 'reason', mm.reason,
        'members', (select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'reason', x.reason,
                        'name', coalesce(nullif(btrim(om.display_name), ''), 'Member'), 'role', coalesce(om.role, ''))
                        order by x.reason, om.display_name)
                      from msg_members x left join org_members om on om.org_id = x.org_id and om.user_id = x.user_id
                     where x.thread_id = t.id),
        'messages', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'sender', z.sender, 'body', z.body, 'at', z.created_at) order by z.created_at)
                      from (select * from msg_messages w where w.thread_id = t.id order by w.created_at desc limit 300) z), '[]'::jsonb))
        order by t.last_at desc)
      from msg_members mm join msg_threads t on t.id = mm.thread_id
     where mm.user_id = me and mm.org_id = p_org), '[]'::jsonb),
    'announcements', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'audience', a.audience, 'subject', a.subject, 'body', a.body,
        'by', a.created_by, 'at', a.created_at,
        'by_name', coalesce((select nullif(btrim(display_name), '') from org_members where org_id = a.org_id and user_id = a.created_by), '')) order by a.created_at desc)
      from (select * from msg_announcements where org_id = p_org order by created_at desc limit 300) a
     where msg_ann_ok(a.org_id, a.audience, a.created_by)), '[]'::jsonb));
end $$;

-- a short fingerprint, so the app asks for the inbox only when something changed
create or replace function public.msg_version(p_org uuid) returns text
language sql stable security definer set search_path = public as $$
  select md5(concat_ws('|',
    (select count(*) || ':' || coalesce(md5(string_agg(t.id::text || t.last_at::text || mm.archived::text || mm.last_read_at::text, ',' order by t.id)), '')
       from msg_members mm join msg_threads t on t.id = mm.thread_id where mm.user_id = auth.uid() and mm.org_id = p_org),
    (select count(*) || ':' || coalesce(max(created_at)::text, '') from msg_announcements a
      where a.org_id = p_org and msg_ann_ok(a.org_id, a.audience, a.created_by))))
$$;

-- the app asks this to know that 51 is on the project
create or replace function public.msgs_ready() returns boolean language sql stable as $$ select true $$;

-- ---------------------------------------------------------------------
-- 5) Owner / Organization Admin: list every conversation, open one with an audit line
-- ---------------------------------------------------------------------
create or replace function public.msg_admin_threads(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_org not in (select admin_orgs()) then
    raise exception 'only the Owner or an Organization Admin can see all conversations' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'title', t.title, 'last_at', t.last_at,
      'messages', (select count(*) from msg_messages w where w.thread_id = t.id),
      'members', (select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'reason', x.reason,
                     'name', coalesce(nullif(btrim(om.display_name), ''), 'Member'), 'role', coalesce(om.role, '')) order by x.reason, om.display_name)
                    from msg_members x left join org_members om on om.org_id = x.org_id and om.user_id = x.user_id where x.thread_id = t.id))
      order by t.last_at desc)
    from msg_threads t where t.org_id = p_org), '[]'::jsonb);
end $$;

create or replace function public.msg_admin_read(p_org uuid, p_thread uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid; n int;
begin
  if p_org not in (select admin_orgs()) then
    raise exception 'only the Owner or an Organization Admin can open other conversations' using errcode = '42501';
  end if;
  select org_id into v_org from msg_threads where id = p_thread;
  if v_org is distinct from p_org then raise exception 'this conversation is not in the academy' using errcode = '22023'; end if;
  select count(*) into n from msg_messages where thread_id = p_thread;
  -- every opening of someone else's conversation is one audit line
  if not exists (select 1 from msg_members where thread_id = p_thread and user_id = auth.uid()) then
    perform bm_log(p_org, 'message_view', 'msg_threads', p_thread::text, 'Owner / Organization Admin opened a conversation to read it', null,
      jsonb_build_object('members', (select jsonb_agg(coalesce(nullif(btrim(om.display_name), ''), x.user_id::text) order by om.display_name)
                                       from msg_members x left join org_members om on om.org_id = x.org_id and om.user_id = x.user_id
                                      where x.thread_id = p_thread), 'messages', n));
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'sender', w.sender, 'body', w.body, 'at', w.created_at,
      'name', coalesce((select nullif(btrim(display_name), '') from org_members where org_id = w.org_id and user_id = w.sender), 'Member')) order by w.created_at)
    from msg_messages w where w.thread_id = p_thread), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 6) Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.msg_my_threads(), public.msg_role_of(uuid, uuid), public.msg_minors_of(uuid, uuid),
  public.msg_guardians_of(uuid, uuid), public.msg_minor_block(uuid, uuid), public.msg_pair_block(uuid, uuid, text, uuid),
  public.msg_add_guardians(uuid), public.msg_ann_ok(uuid, text, uuid), public.msg_check_body(text),
  public.msg_athlete_login(uuid, uuid), public.msg_direct_athlete(uuid, uuid, text),
  public.msg_post(uuid, text), public.msg_direct(uuid, uuid, text), public.msg_group(uuid, text, uuid[], text, uuid[]),
  public.msg_announce(uuid, text, text, text), public.msg_announce_delete(uuid), public.msg_read(uuid), public.msg_archive(uuid, boolean),
  public.msg_inbox(uuid), public.msg_version(uuid), public.msgs_ready(), public.msg_admin_threads(uuid), public.msg_admin_read(uuid, uuid)
  from public, anon;
-- used inside the row rules: callable, they only answer about the caller
grant execute on function public.msg_my_threads(), public.msg_ann_ok(uuid, text, uuid) to authenticated;
-- internal helpers: not callable from the app
revoke all on function public.msg_role_of(uuid, uuid), public.msg_minors_of(uuid, uuid), public.msg_guardians_of(uuid, uuid), public.msg_athlete_login(uuid, uuid),
  public.msg_minor_block(uuid, uuid), public.msg_pair_block(uuid, uuid, text, uuid), public.msg_add_guardians(uuid) from authenticated;
grant execute on function public.msg_check_body(text), public.msg_post(uuid, text), public.msg_direct(uuid, uuid, text),
  public.msg_direct_athlete(uuid, uuid, text), public.msg_group(uuid, text, uuid[], text, uuid[]), public.msg_announce(uuid, text, text, text), public.msg_announce_delete(uuid),
  public.msg_read(uuid), public.msg_archive(uuid, boolean), public.msg_inbox(uuid), public.msg_version(uuid), public.msgs_ready(),
  public.msg_admin_threads(uuid), public.msg_admin_read(uuid, uuid) to authenticated;

select 'Done: messages are kept by the server for this academy.' as result;
