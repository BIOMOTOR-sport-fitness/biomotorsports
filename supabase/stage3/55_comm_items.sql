-- =====================================================================
-- 55_comm_items.sql   (Stage 4 step 3, part 2, Dec 13)
-- Run on the TEST project only, in the Supabase SQL editor,
-- after 51_messages.sql. Safe to run more than once.
--
-- Before this file, in table mode the staff's message templates, drafts,
-- scheduled messages, the Sent list and the email / WhatsApp delivery
-- queue stayed on one device. On the live site they sit inside the old
-- org_data record (and so in the backup), but the new tables did not
-- have them, so after go-live the app would not show them.
--
-- This file:
--   1. keeps them on the server, in one table (comm_items), with these rules:
--        templates      every coach / staff member of the academy sees and
--                       uses them; anyone of the staff may add or change
--                       one; only whoever made it, the Owner or an
--                       Organization Admin deletes one
--        drafts         only the person who wrote the draft
--        scheduled      the person who scheduled it, plus Owner / Org Admin
--        sent, delivery the person who sent it, plus Owner / Org Admin
--      Athletes, parents and Viewers see none of these. Nobody sees
--      another academy's items.
--   2. sends a scheduled in-app message at its time on the server, as the
--      person who scheduled it and with the same rules as a message sent
--      by hand (51). If pg_cron is on, this happens every minute even
--      when nobody has the app open; otherwise the sender's own app sends
--      it the next time it is open.
--   3. copies the old messages from the backup (legacy_import), SQL
--      editor only: conversations, announcements, templates, drafts,
--      scheduled, Sent and the delivery queue. See part 5.
-- =====================================================================
do $$
begin
  if to_regclass('public.org_data') is not null then
    raise exception 'This project still has the old org_data table, so it looks like the LIVE project. Nothing was changed.';
  end if;
  if to_regprocedure('public.msg_direct(uuid,uuid,text)') is null then
    raise exception 'Run 51_messages.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) The table
-- ---------------------------------------------------------------------
create table if not exists public.comm_items (
  org_id     uuid not null references public.organizations(id) on delete cascade,
  kind       text not null check (kind in ('template','draft','scheduled','sent','delivery')),
  item_id    text not null check (length(item_id) between 1 and 80),
  owner      uuid references auth.users(id) on delete set null,
  data       jsonb not null default '{}'::jsonb,
  status     text not null default '' check (status in ('','waiting','held','failed')),
  due_at     timestamptz,
  note       text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, kind, item_id)
);
create index if not exists comm_items_due on public.comm_items (due_at) where kind = 'scheduled' and status = 'waiting';
alter table public.comm_items enable row level security;
revoke all on public.comm_items from public, anon, authenticated;
grant select on public.comm_items to authenticated;

-- old conversations and announcements copied from the backup keep their old id, so a second copy adds nothing
alter table public.msg_threads add column if not exists legacy_id text;
alter table public.msg_announcements add column if not exists legacy_id text;
create unique index if not exists msg_threads_legacy on public.msg_threads (org_id, legacy_id) where legacy_id is not null;
create unique index if not exists msg_ann_legacy on public.msg_announcements (org_id, legacy_id) where legacy_id is not null;

-- coach / staff of the academy (not an athlete, parent or Viewer)
create or replace function public.comm_staff(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role_in(p_org), '') not in ('', 'Athlete', 'Parent', 'Viewer')
$$;

create or replace function public.comm_can_see(p_org uuid, p_kind text, p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select comm_staff(p_org) and (p_kind = 'template' or p_owner = auth.uid()
                                or (p_kind <> 'draft' and p_org in (select admin_orgs())))
$$;

drop policy if exists comm_items_read on public.comm_items;
create policy comm_items_read on public.comm_items for select to authenticated using (comm_can_see(org_id, kind, owner));

-- ---------------------------------------------------------------------
-- 2) Changes, only through these functions
-- ---------------------------------------------------------------------
create or replace function public.comm_save(p_org uuid, p_kind text, p_id text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); r comm_items; v_status text := ''; v_due timestamptz; v_note text := '';
begin
  if me is null or not comm_staff(p_org) then
    raise exception 'only coaches and staff keep templates, drafts and scheduled messages' using errcode = '42501';
  end if;
  if p_kind not in ('template','draft','scheduled','sent','delivery') then raise exception 'unknown kind' using errcode = '22023'; end if;
  if p_id is null or length(p_id) not between 1 and 80 then raise exception 'bad id' using errcode = '22023'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'bad data' using errcode = '22023'; end if;
  if octet_length(p_data::text) > 60000 then raise exception 'this item is too large (60 KB at most)' using errcode = '22023'; end if;
  select * into r from comm_items where org_id = p_org and kind = p_kind and item_id = p_id for update;
  if found then
    if p_kind = 'template' then null;                                        -- any staff member may change a template
    elsif p_kind = 'delivery' and (r.owner = me or p_org in (select admin_orgs())) then null;   -- marking a delivery as sent
    elsif r.owner is distinct from me then
      raise exception 'this item belongs to someone else' using errcode = '42501';
    end if;
  end if;
  if p_kind = 'scheduled' then
    begin v_due := (p_data ->> 'at')::timestamptz; exception when others then v_due := null; end;
    if v_due is null then raise exception 'a scheduled message needs a time' using errcode = '22023'; end if;
    -- the app sends the recipients it resolved ("srv"); without them the message waits for a person to check it
    if jsonb_typeof(p_data -> 'srv') = 'object' then v_status := 'waiting';
    else v_status := 'held'; v_note := 'Copied from an older version: open it, check the recipients and schedule it again'; end if;
  end if;
  if found then
    update comm_items set data = p_data, status = v_status, due_at = v_due, note = v_note, updated_at = now()
     where org_id = p_org and kind = p_kind and item_id = p_id;
  else
    insert into comm_items (org_id, kind, item_id, owner, data, status, due_at, note)
    values (p_org, p_kind, p_id, me, p_data, v_status, v_due, v_note);
  end if;
  return jsonb_build_object('ok', true, 'status', v_status);
end $$;

create or replace function public.comm_delete(p_org uuid, p_kind text, p_id text) returns boolean
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_owner uuid;
begin
  if me is null or not comm_staff(p_org) then raise exception 'only coaches and staff' using errcode = '42501'; end if;
  select owner into v_owner from comm_items where org_id = p_org and kind = p_kind and item_id = p_id for update;
  if not found then return false; end if;
  if v_owner is distinct from me and (p_kind = 'draft' or p_org not in (select admin_orgs())) then
    raise exception 'only whoever made it, the Owner or an Organization Admin can delete this' using errcode = '42501';
  end if;
  delete from comm_items where org_id = p_org and kind = p_kind and item_id = p_id;
  return true;
end $$;

-- everything this login may see, in one call
create or replace function public.comm_list(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null or not comm_staff(p_org) then return jsonb_build_object('staff', false); end if;
  return jsonb_build_object('staff', true, 'me', me,
    'auto_send', exists (select 1 from pg_extension where extname = 'pg_cron'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('kind', c.kind, 'id', c.item_id, 'data', c.data, 'status', c.status,
        'note', c.note, 'mine', c.owner = me,
        'by', coalesce((select nullif(btrim(display_name), '') from org_members where org_id = c.org_id and user_id = c.owner), ''))
        order by c.created_at)
      from comm_items c where c.org_id = p_org and comm_can_see(c.org_id, c.kind, c.owner)), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 3) Scheduled messages go out on the server
-- ---------------------------------------------------------------------
-- The app stores what it resolved when the message was scheduled, in data.srv:
--   kind: direct | group | announcement, subject, body, title,
--   direct: [{u: login} or {a: athlete card}, body],  users / athletes (group),
--   audiences (announcement), delivery: [the email / WhatsApp rows to queue], to_label
-- Each send runs as the person who scheduled it, through the same checked functions as a message sent by hand.
create or replace function public.msg_send_item(p_org uuid, p_kind text, p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r comm_items; s jsonb; k text; x jsonb; n int := 0; errs text[] := '{}'; v_sub text; v_claims text; v_body text; v_role text; dl jsonb; i int := 0;
begin
  select * into r from comm_items where org_id = p_org and kind = p_kind and item_id = p_id and status = 'waiting' for update skip locked;
  if not found then return jsonb_build_object('sent', 0, 'skipped', true); end if;
  s := r.data -> 'srv'; k := coalesce(s ->> 'kind', '');
  v_role := msg_role_of(p_org, r.owner);
  if r.owner is null or v_role in ('', 'Athlete', 'Parent', 'Viewer') then
    update comm_items set status = 'failed', note = 'Not sent: the person who scheduled it is no longer active staff of the academy', updated_at = now()
     where org_id = p_org and kind = p_kind and item_id = p_id;
    return jsonb_build_object('sent', 0, 'failed', true);
  end if;
  -- act as the person who scheduled it (the checked functions read auth.uid())
  v_sub := current_setting('request.jwt.claim.sub', true); v_claims := current_setting('request.jwt.claims', true);
  perform set_config('request.jwt.claim.sub', r.owner::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', r.owner::text, 'role', 'authenticated')::text, true);
  begin
    if k = 'announcement' then
      for x in select * from jsonb_array_elements(coalesce(s -> 'audiences', '[]')) loop
        begin perform msg_announce(p_org, x #>> '{}', coalesce(s ->> 'subject', ''), coalesce(s ->> 'body', '')); n := n + 1;
        exception when others then errs := errs || sqlerrm; end;
      end loop;
    elsif k = 'group' then
      begin
        perform msg_group(p_org, coalesce(s ->> 'title', 'Group'),
          coalesce((select array_agg(v::uuid) from jsonb_array_elements_text(coalesce(s -> 'users', '[]')) v), '{}'),
          coalesce(s ->> 'body', ''),
          coalesce((select array_agg(v::uuid) from jsonb_array_elements_text(coalesce(s -> 'athletes', '[]')) v), '{}'));
        n := jsonb_array_length(coalesce(s -> 'users', '[]')) + jsonb_array_length(coalesce(s -> 'athletes', '[]'));
      exception when others then errs := errs || sqlerrm; end;
    else
      for x in select * from jsonb_array_elements(coalesce(s -> 'direct', '[]')) loop
        v_body := coalesce(x ->> 'body', s ->> 'body', '');
        begin
          if x ? 'u' then perform msg_direct(p_org, (x ->> 'u')::uuid, v_body);
          else perform msg_direct_athlete(p_org, (x ->> 'a')::uuid, v_body); end if;
          n := n + 1;
        exception when others then errs := errs || (coalesce(nullif(x ->> 'name', '') || ': ', '') || sqlerrm); end;
      end loop;
    end if;
  exception when others then errs := errs || sqlerrm;
  end;
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);

  if n = 0 and jsonb_array_length(coalesce(s -> 'delivery', '[]')) = 0 then
    update comm_items set status = 'failed', note = left('Not sent: ' || coalesce(array_to_string(errs, '; '), 'no recipient'), 500), updated_at = now()
     where org_id = p_org and kind = p_kind and item_id = p_id;
    return jsonb_build_object('sent', 0, 'failed', true, 'errors', to_jsonb(errs));
  end if;
  -- sent: it leaves Scheduled and goes to Sent (and the email / WhatsApp rows to Delivery), all for the same person
  delete from comm_items where org_id = p_org and kind = p_kind and item_id = p_id;
  insert into comm_items (org_id, kind, item_id, owner, data, note)
  values (p_org, 'sent', 'se_' || left(md5(p_id || clock_timestamp()::text), 16), r.owner,
          jsonb_build_object('kind', k, 'toLabel', coalesce(s ->> 'to_label', ''), 'subject', coalesce(r.data ->> 'subject', ''),
                             'body', coalesce(s ->> 'body', ''), 'date', now(), 'count', n,
                             'note', coalesce(array_to_string(errs, '; '), '')), '')
  on conflict do nothing;
  for dl in select * from jsonb_array_elements(coalesce(s -> 'delivery', '[]')) loop
    i := i + 1;
    insert into comm_items (org_id, kind, item_id, owner, data)
    values (p_org, 'delivery', 'dl_' || left(md5(p_id || i::text || clock_timestamp()::text), 16), r.owner,
            dl || jsonb_build_object('date', now()))
    on conflict do nothing;
  end loop;
  return jsonb_build_object('sent', n, 'errors', to_jsonb(errs));
end $$;

-- send what is due. From the app: only my own (p_id: send this one now, even before its time).
-- From pg_cron (no login): everything that is due, in every academy.
create or replace function public.msg_send_due(p_org uuid default null, p_id text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); r record; n int := 0;
begin
  for r in select org_id, kind, item_id from comm_items
            where kind = 'scheduled' and status = 'waiting'
              and (p_org is null or org_id = p_org)
              and (case when p_id is not null then item_id = p_id else due_at <= now() end)
              and (me is null or owner = me)
            order by due_at limit 200 loop
    if me is not null and not comm_staff(r.org_id) then continue; end if;
    perform msg_send_item(r.org_id, r.kind, r.item_id); n := n + 1;
  end loop;
  return jsonb_build_object('handled', n);
end $$;

-- every minute on the server, when pg_cron can be turned on (Supabase: Database > Extensions > pg_cron)
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron could not be turned on here (%). Scheduled messages then go out when the sender opens the app. To send them on time, turn on pg_cron in Database > Extensions and run this file again.', sqlerrm;
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$ select cron.unschedule(jobid) from cron.job where jobname = 'bm-send-scheduled' $q$;
    execute $q$ select cron.schedule('bm-send-scheduled', '* * * * *', 'select public.msg_send_due()') $q$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 4) Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.comm_staff(uuid), public.comm_can_see(uuid, text, uuid), public.comm_save(uuid, text, text, jsonb),
  public.comm_delete(uuid, text, text), public.comm_list(uuid), public.msg_send_item(uuid, text, text), public.msg_send_due(uuid, text) from public, anon;
revoke all on function public.msg_send_item(uuid, text, text) from authenticated;
grant execute on function public.comm_staff(uuid), public.comm_can_see(uuid, text, uuid), public.comm_save(uuid, text, text, jsonb),
  public.comm_delete(uuid, text, text), public.comm_list(uuid), public.msg_send_due(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 5) Copy the old messages from the backup (legacy_import), SQL editor only.
--    People are matched by login email (staff) and by athlete card (athletes).
--    In the old app the academy had one shared message box, so a message
--    "from me" there is copied as sent by the Owner.
--    A conversation is copied as a normal conversation only if it follows
--    today's rules (51): every person has a login in the academy, no
--    private chat between athletes / parents, and every athlete under 18
--    has a linked parent (who is added to it). Any other old conversation
--    is copied for the Owner / Organization Admin only: it shows in the
--    Review tab, read-only, named after its people (or "Unknown (old)"),
--    with each message's old sender name.
--    Old scheduled messages are copied as "held": they are not sent until
--    someone opens them, checks the recipients and schedules them again.
--    Run it again: nothing is copied twice.
-- ---------------------------------------------------------------------
-- The title of an old conversation kept for review: the names of the people in it
-- (old members and old senders, from the backup, else their academy name), or "Unknown (old)".
create or replace function public.bm_old_title(p_org uuid, t jsonb, kn jsonb, km jsonb) returns text
language plpgsql stable security definer set search_path = public as $$
declare k text; nm text; names text[] := '{}'; seen text[] := '{}'; known int := 0;
begin
  for k in select v from jsonb_array_elements_text(coalesce(t -> 'members', '[]')) v
           union all select coalesce(e ->> 'from', 'me') from jsonb_array_elements(coalesce(t -> 'messages', '[]')) e loop
    continue when k is null or k = 'me' or k = any(seen);
    seen := seen || k;
    nm := nullif(btrim(coalesce(kn ->> k, '')), '');
    if nm is null and km ? k then
      select nullif(btrim(display_name), '') into nm from org_members where org_id = p_org and user_id = (km ->> k)::uuid;
    end if;
    if nm is not null then known := known + 1; end if;
    names := names || coalesce(nm, 'Unknown');
  end loop;
  if known = 0 then return 'Unknown (old)'; end if;
  return left(case when coalesce(btrim(t ->> 'name'), '') <> '' then btrim(t ->> 'name') || ': ' || array_to_string(names, ', ')
                   else array_to_string(names, ' & ') end, 110) || ' (old)';
end $$;
revoke all on function public.bm_old_title(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.bm_copy_old_messages(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid; p jsonb; c jsonb; v_owner uuid; t jsonb; m jsonb; a jsonb; it jsonb;
        km jsonb := '{}'::jsonb; kn jsonb := '{}'::jsonb; keys text[]; k text; u uuid; mem uuid[]; ok boolean; why text;
        th uuid; v_first timestamptz; v_last timestamptz; aud text[]; x text; nm text; v_kind text; v_list text;
        n_conv int := 0; n_rev int := 0; n_fix int := 0; n_ann int := 0; n_items int := 0; n_skip int := 0; i int;
begin
  if auth.uid() is not null then raise exception 'run this from the SQL Editor only' using errcode = '42501'; end if;
  select coalesce(p_org, org_id), payload into v_org, p from legacy_import
   where org_id is not null and (p_org is null or org_id = p_org) order by imported_at desc nulls last limit 1;
  if v_org is null then return jsonb_build_object('copied', 0, 'note', 'no imported backup on this project'); end if;
  c := coalesce(p -> 'comms', '{}'::jsonb);
  select user_id into v_owner from org_members where org_id = v_org and role = 'Owner' and status = 'Active' order by joined_at nulls last, user_id limit 1;
  if v_owner is null then return jsonb_build_object('copied', 0, 'note', 'the academy has no active Owner'); end if;

  -- old keys -> logins: u:<old user id> by email, a:<old athlete id> by the athlete card's own login
  for it in select * from jsonb_array_elements(coalesce(p -> 'users', '[]')) loop
    continue when jsonb_typeof(it) <> 'object';
    kn := kn || jsonb_build_object('u:' || (it ->> 'id'), coalesce(it ->> 'name', it ->> 'email', ''));
    select m2.user_id into u from auth.users au join org_members m2 on m2.user_id = au.id and m2.org_id = v_org and m2.status = 'Active'
     where lower(au.email) = lower(btrim(coalesce(it ->> 'email', ''))) and coalesce(btrim(it ->> 'email'), '') <> '' limit 1;
    if u is not null then km := km || jsonb_build_object('u:' || (it ->> 'id'), u); end if;
  end loop;
  for it in select * from jsonb_array_elements(coalesce(p -> 'athletes', '[]')) loop
    continue when jsonb_typeof(it) <> 'object';
    kn := kn || jsonb_build_object('a:' || (it ->> 'id'), coalesce(it ->> 'name', ''));
    select msg_athlete_login(v_org, at.id) into u from athletes at where at.org_id = v_org and at.legacy_id = it ->> 'id';
    if u is not null then km := km || jsonb_build_object('a:' || (it ->> 'id'), u); end if;
  end loop;

  -- athletes the backup does not list by name: their card's name
  kn := coalesce((select jsonb_object_agg('a:' || legacy_id, name) from athletes where org_id = v_org and legacy_id is not null and coalesce(btrim(name), '') <> ''), '{}'::jsonb) || kn;

  -- conversations
  for t in select * from jsonb_array_elements(coalesce(c -> 'threads', '[]')) loop
    continue when jsonb_typeof(t) <> 'object' or coalesce(t ->> 'id', '') = ''
               or not exists (select 1 from jsonb_array_elements(coalesce(t -> 'messages', '[]')) e where coalesce(btrim(e ->> 'body'), '') <> '');
    select id into th from msg_threads where org_id = v_org and legacy_id = t ->> 'id';
    if th is not null then
      -- copied before: a conversation kept for review gets the names of its people (run 55 again to fix the old titles)
      if not exists (select 1 from msg_members where thread_id = th) then
        update msg_threads set title = bm_old_title(v_org, t, kn, km) where id = th and title is distinct from bm_old_title(v_org, t, kn, km);
        if found then n_fix := n_fix + 1; end if;
      end if;
      n_skip := n_skip + 1; continue;
    end if;
    select array_agg(v) into keys from jsonb_array_elements_text(coalesce(t -> 'members', '[]')) v;
    mem := array[v_owner]; ok := true;
    foreach k in array coalesce(keys, '{}') loop
      if km ? k then mem := mem || (km ->> k)::uuid; else ok := false; end if;
    end loop;
    select array_agg(distinct z) into mem from unnest(mem) z;
    if array_length(mem, 1) < 2 then ok := false; end if;
    -- every sender must be known
    for m in select * from jsonb_array_elements(coalesce(t -> 'messages', '[]')) loop
      if coalesce(m ->> 'from', 'me') <> 'me' and not (km ? (m ->> 'from')) then ok := false; end if;
    end loop;
    -- today's rules, as if the Owner started it now (51)
    if ok then
      foreach u in array mem loop
        continue when u = v_owner;
        why := msg_pair_block(v_org, v_owner, 'Owner', u);
        if why <> '' then ok := false; end if;
      end loop;
    end if;
    select min((mm ->> 'date')::timestamptz), max((mm ->> 'date')::timestamptz) into v_first, v_last
      from jsonb_array_elements(coalesce(t -> 'messages', '[]')) mm where (mm ->> 'date') ~ '^\d{4}-\d{2}-\d{2}';
    v_kind := case when t ->> 'type' = 'group' or coalesce(array_length(keys, 1), 0) > 1 then 'group' else 'direct' end;
    insert into msg_threads (org_id, kind, title, created_by, created_at, last_at, legacy_id)
    values (v_org, v_kind,
            left(case when ok then coalesce(t ->> 'name', '') else bm_old_title(v_org, t, kn, km) end, 120),
            v_owner, coalesce(v_first, now()), coalesce(v_last, v_first, now()), t ->> 'id')
    returning id into th;
    if ok then
      insert into msg_members (thread_id, org_id, user_id, archived, last_read_at)
      select th, v_org, z, z = v_owner and coalesce((t ->> 'archived')::boolean, false), now() from unnest(mem) z;
    end if;
    for m in select * from jsonb_array_elements(coalesce(t -> 'messages', '[]')) loop
      continue when coalesce(btrim(m ->> 'body'), '') = '';
      k := coalesce(m ->> 'from', 'me');
      u := case when k = 'me' then v_owner when km ? k then (km ->> k)::uuid else null end;
      nm := case when k = 'me' then 'Academy' else coalesce(nullif(kn ->> k, ''), 'Unknown') end;
      insert into msg_messages (thread_id, org_id, sender, body, created_at)
      values (th, v_org, case when ok then u end,
              left(case when ok then m ->> 'body' else nm || ': ' || (m ->> 'body') end, 5000),
              case when (m ->> 'date') ~ '^\d{4}-\d{2}-\d{2}' then (m ->> 'date')::timestamptz else coalesce(v_first, now()) end);
    end loop;
    if ok then
      perform msg_add_guardians(th);
      update msg_members set last_read_at = now() where thread_id = th;
      n_conv := n_conv + 1;
    else n_rev := n_rev + 1; end if;
  end loop;

  -- announcements (the old app also had an older list, "messages", with To = Everyone / Coaches / Athletes / Parents)
  for a in select * from jsonb_array_elements(coalesce(c -> 'announcements', '[]')) union all
           select jsonb_build_object('id', x2 ->> 'id', 'subject', x2 ->> 'subject', 'body', x2 ->> 'body', 'date', x2 ->> 'date',
                    'to', case x2 ->> 'audience' when 'Coaches' then '["all:staff"]'::jsonb when 'Athletes' then '["all:athletes"]'::jsonb
                                                   when 'Parents' then '["all:athletes"]'::jsonb else '["all"]'::jsonb end
                          || case when coalesce(x2 ->> 'team', '') <> '' then jsonb_build_array('team:' || (x2 ->> 'team')) else '[]'::jsonb end)
             from jsonb_array_elements(coalesce(p -> 'messages', '[]')) x2
            where not exists (select 1 from jsonb_array_elements(coalesce(c -> 'announcements', '[]')) y where y ->> 'id' = x2 ->> 'id') loop
    continue when jsonb_typeof(a) <> 'object' or coalesce(a ->> 'id', '') = '' or coalesce(btrim(a ->> 'body'), '') = '';
    aud := '{}';
    for x in select v from jsonb_array_elements_text(coalesce(a -> 'to', '["all"]')) v loop
      if x = 'all' then aud := aud || 'all'::text;
      elsif x = 'all:athletes' then aud := aud || 'athletes'::text;
      elsif x = 'all:staff' then aud := aud || 'staff'::text;
      elsif x like 'team:%' then
        select 'team:' || tm.id into nm from teams tm where tm.org_id = v_org and tm.legacy_id = substr(x, 6);
        aud := aud || coalesce(nm, 'staff');
      else aud := aud || 'staff'::text;    -- an old announcement to single people: staff only
      end if;
    end loop;
    if 'all' = any(aud) then aud := array['all']; end if;
    i := 0;
    foreach x in array (select array_agg(distinct z) from unnest(case when cardinality(aud) = 0 then array['all'] else aud end) z) loop
      i := i + 1;
      insert into msg_announcements (org_id, audience, subject, body, created_by, created_at, legacy_id)
      values (v_org, x, left(coalesce(a ->> 'subject', ''), 200), left(a ->> 'body', 5000), v_owner,
              case when (a ->> 'date') ~ '^\d{4}-\d{2}-\d{2}' then (a ->> 'date')::timestamptz else now() end,
              (a ->> 'id') || '#' || x)
      on conflict do nothing;
      if found then n_ann := n_ann + 1; end if;
    end loop;
  end loop;

  -- templates, drafts, scheduled (held), Sent and the delivery queue: kept as the Owner's
  foreach v_list in array array['templates','drafts','scheduled','sent','delivery'] loop
    for it in select * from jsonb_array_elements(coalesce(c -> v_list, '[]')) loop
      continue when jsonb_typeof(it) <> 'object' or coalesce(it ->> 'id', '') = '' or length(it ->> 'id') > 80;
      insert into comm_items (org_id, kind, item_id, owner, data, status, due_at, note)
      values (v_org, case v_list when 'templates' then 'template' when 'drafts' then 'draft' when 'scheduled' then 'scheduled' else v_list end,
              it ->> 'id', v_owner, it - 'srv',
              case when v_list = 'scheduled' then 'held' else '' end,
              case when v_list = 'scheduled' and (it ->> 'at') ~ '^\d{4}-\d{2}-\d{2}' then (it ->> 'at')::timestamptz end,
              case when v_list = 'scheduled' then 'Copied from the old app: open it, check the recipients and schedule it again' else '' end)
      on conflict do nothing;
      if found then n_items := n_items + 1; end if;
    end loop;
  end loop;

  return jsonb_build_object('org_id', v_org, 'conversations', n_conv, 'kept_for_review', n_rev, 'announcements', n_ann,
                            'templates_drafts_scheduled_sent_delivery', n_items, 'already_copied', n_skip, 'review_names_fixed', n_fix);
end $$;
revoke all on function public.bm_copy_old_messages(uuid) from public, anon, authenticated;

select 'Done: templates, drafts, scheduled, Sent and Delivery are kept by the server.' as result,
       public.bm_copy_old_messages() as copied_from_backup;
