begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

-- What only the server may touch: the turn engine, presence and the client API.
--
-- These rules were once checked in the wording of the migration that made each
-- object. Those migrations are now part of the baseline, so the rules are asked
-- of the schema itself. That also covers what a wording check could not: a
-- later migration that re-creates a function, and with it the default grants.

create temp table service_only_functions(name text primary key) on commit drop;
insert into service_only_functions(name) values
  -- Groups: the turn engine.
  ('feed_post_message'), ('agent_turns_claim'), ('agent_turn_delivered'), ('agent_turn_delivery_failed'),
  ('agent_turn_heartbeat'), ('feed_agent_message_put'), ('agent_turn_complete'), ('agent_turn_split'),
  ('agent_turns_claim_expired'), ('agent_turn_extend_lease'), ('agent_turn_redeliver'), ('agent_turn_cancel'),
  ('agent_turn_retry'), ('feed_events_prune'),
  -- Discussions and tickets.
  ('project_post_comment'), ('ticket_post_comment'), ('agent_turn_chain'), ('discussion_events_prune'),
  -- Presence.
  ('member_presence_touch'), ('member_presence_snapshot'),
  -- The client API.
  ('client_post_message'), ('client_events_claim'), ('client_event_settle'), ('client_events_prune'),
  ('client_computer_event'), ('client_computer_claim'), ('client_computer_tenant');

create temp table service_only_tables(name text primary key) on commit drop;
insert into service_only_tables(name) values
  ('agent_turns'), ('agent_turn_inputs'), ('feed_channel_seqs'), ('discussion_event_seqs'), ('member_presence'),
  ('api_clients'), ('api_client_keys'), ('api_client_computers'), ('client_conversations'), ('client_messages'),
  ('client_events');

create temp view named_functions as
  select p.oid, p.proname, p.prosecdef, p.proconfig
  from pg_proc p join service_only_functions n on n.name = p.proname
  where p.pronamespace = 'public'::regnamespace;

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------
select is(
  (select string_agg(n.name, ', ' order by n.name) from service_only_functions n
    where not exists (select 1 from named_functions f where f.proname = n.name)),
  null, 'every function named here exists');
select is(
  (select string_agg(proname, ', ' order by proname) from named_functions
    where has_function_privilege('anon', oid, 'execute')
       or has_function_privilege('authenticated', oid, 'execute')
       or has_function_privilege('public', oid, 'execute')),
  null, 'no browser role may call one of them');
select is(
  (select string_agg(proname, ', ' order by proname) from named_functions
    where not has_function_privilege('service_role', oid, 'execute')),
  null, 'the server may call each of them');
select is(
  (select string_agg(proname, ', ' order by proname) from named_functions
    where not prosecdef or not coalesce('search_path=""' = any(proconfig), false)),
  null, 'each runs with its owner''s rights and an empty search path');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
select is(
  (select string_agg(n.name, ', ' order by n.name) from service_only_tables n
    where to_regclass('public.' || n.name) is null),
  null, 'every table named here exists');
select is(
  (select string_agg(n.name, ', ' order by n.name) from service_only_tables n
    join pg_class c on c.oid = to_regclass('public.' || n.name)
    where not c.relrowsecurity),
  null, 'row level security is on for each');
select is(
  (select string_agg(distinct g.table_name, ', ' order by g.table_name) from information_schema.role_table_grants g
    join service_only_tables n on n.name = g.table_name
    where g.table_schema = 'public' and g.grantee in ('anon', 'authenticated', 'PUBLIC')),
  null, 'no browser role holds any right on one of them');
select is(
  (select string_agg(p.tablename || '.' || p.policyname, ', ' order by p.tablename, p.policyname) from pg_policies p
    join service_only_tables n on n.name = p.tablename
    where p.schemaname = 'public'),
  null, 'no policy opens one of them');
select is(
  (select count(*) from pg_publication_tables where schemaname = 'public' and tablename = 'member_presence'),
  0::bigint, 'presence is not published to Realtime');

-- Events are the one thing a member reads directly, and only reads.
select is(
  (select string_agg(c.relname, ', ' order by c.relname) from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relname in ('feed_events', 'discussion_events')
      and not c.relrowsecurity),
  null, 'row level security is on for the event tables');
select is(
  (select string_agg(tablename || '.' || policyname, ', ' order by tablename, policyname) from pg_policies
    where schemaname = 'public' and tablename in ('feed_events', 'discussion_events') and cmd <> 'SELECT'),
  null, 'their policies only allow reading');

-- ---------------------------------------------------------------------------
-- The turn engine
-- ---------------------------------------------------------------------------
select ok(
  exists (select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'agent_turns_one_live_idx'
      and indexdef ~ '^CREATE UNIQUE INDEX'
      and indexdef ~ '\(conversation_key, agent_id\)'
      and indexdef ~ '''queued''' and indexdef ~ '''ready''' and indexdef ~ '''delivered''' and indexdef ~ '''working'''),
  'an agent has at most one live turn per conversation');

select is(
  (select string_agg(p.proname || ' lacks ' || s.surface, ', ' order by p.proname, s.surface)
    from pg_proc p cross join (values ('group'), ('project'), ('ticket'), ('client')) as s(surface)
    where p.pronamespace = 'private'::regnamespace
      and p.proname in ('agent_turn_message', 'agent_turn_message_exists', 'agent_turn_has_messages')
      and pg_get_functiondef(p.oid) not like '%when ''' || s.surface || '''%'),
  null, 'the functions that find a turn''s messages cover every place a turn can run');
select is(
  (select count(*) from pg_proc p
    where p.pronamespace = 'private'::regnamespace
      and p.proname in ('agent_turn_message', 'agent_turn_message_exists', 'agent_turn_has_messages')),
  3::bigint, 'and all three exist');
select is(
  (select string_agg(t.name, ', ' order by t.name)
    from pg_proc p cross join (values ('feed_messages'), ('project_comments'), ('task_comments'), ('client_messages')) as t(name)
    where p.pronamespace = 'public'::regnamespace and p.proname = 'feed_agent_message_put'
      and (pg_get_functiondef(p.oid) not like '%insert into public.' || t.name || '%'
        or pg_get_functiondef(p.oid) not like '%update public.' || t.name || '%')),
  null, 'a reply can be written and rewritten in every kind of conversation');

-- A card that is still being written does not light anyone's unread dot.
select ok(
  (select pg_get_triggerdef(oid) ~ 'AFTER INSERT' and pg_get_triggerdef(oid) ~ 'WHEN \(\(new\.status <> ''streaming''::text\)\)'
    from pg_trigger where tgrelid = 'public.feed_messages'::regclass and tgname = 'feed_messages_activity'),
  'a message counts as activity when it is posted, unless it is still streaming');
select ok(
  (select pg_get_triggerdef(oid) ~ 'AFTER UPDATE'
      and pg_get_triggerdef(oid) ~ 'WHEN \(\(NOT \(\(old\.status = ''streaming''::text\) AND \(new\.status = ''streaming''::text\)\)\)\)'
    from pg_trigger where tgrelid = 'public.feed_messages'::regclass and tgname = 'feed_messages_activity_update'),
  'and when it changes, unless it was and still is streaming');
select ok(
  exists (select 1 from pg_trigger
    where tgrelid = 'public.feed_messages'::regclass and tgname = 'feed_messages_activity_delete' and not tgisinternal),
  'and when it is deleted');

-- A group can still be switched back to the engine before turns.
select is(
  (select column_default || ' ' || is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'feed_channels' and column_name = 'agent_engine'),
  '''turns''::text NO', 'a group uses the turn engine unless it is switched back');
select is(
  (select string_agg(p.proname, ', ' order by p.proname) from pg_proc p
    where p.pronamespace = 'private'::regnamespace and p.proname in ('feed_messages_seq', 'feed_messages_event')
      and pg_get_functiondef(p.oid) !~ 'private\.feed_turns_enabled\('),
  null, 'the message triggers leave a switched-back group alone');

-- A broadcast that fails must never fail the write that caused it.
select is(
  (select string_agg(n.nspname || '.' || p.proname, ', ' order by 1) from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where p.prokind = 'f' and n.nspname in ('public', 'private')
      and pg_get_functiondef(p.oid) ~ 'realtime\.send\('
      and pg_get_functiondef(p.oid) !~* 'exception\s+when others then\s+null'),
  null, 'every function that broadcasts swallows a failed broadcast');

-- ---------------------------------------------------------------------------
-- Presence
-- ---------------------------------------------------------------------------
select ok(
  (select pg_get_functiondef(oid) ~ 'greatest\(mp\.last_seen_at, excluded\.last_seen_at\)'
    from pg_proc where pronamespace = 'public'::regnamespace and proname = 'member_presence_touch'),
  'a heartbeat never moves a member''s last-seen time backward');
select ok(
  (select pg_get_function_result(oid) = 'jsonb' and pg_get_functiondef(oid) ~ 'interval ''90 seconds'''
    from pg_proc where pronamespace = 'public'::regnamespace and proname = 'member_presence_snapshot'),
  'the snapshot is one value and decides who is online (90 seconds)');
select ok(
  exists (select 1 from pg_constraint
    where conrelid = 'public.member_presence'::regclass and contype = 'f'
      and pg_get_constraintdef(oid) = 'FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_members(tenant_id, user_id) ON DELETE CASCADE'),
  'a presence row goes when the membership goes');

-- ---------------------------------------------------------------------------
-- The client API
-- ---------------------------------------------------------------------------
select is(
  (select column_default || ' ' || is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'api_clients' and column_name = 'computer_limit'),
  '0 NO', 'a client may create no agent computer until staff raise its limit');
select ok(
  exists (select 1 from pg_constraint
    where conrelid = 'public.api_client_computers'::regclass and contype = 'f'
      and pg_get_constraintdef(oid) = 'FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE SET NULL'),
  'a client''s record of a computer outlives the agent computer');
select ok(
  (select position('for update' in lower(pg_get_functiondef(oid))) > 0
      and position('for update' in lower(pg_get_functiondef(oid))) < position('count(*)' in lower(pg_get_functiondef(oid)))
    from pg_proc where pronamespace = 'public'::regnamespace and proname = 'client_computer_claim'),
  'the limit is counted under a lock, so two requests cannot both pass it');

-- ---------------------------------------------------------------------------
-- Inbox notification kinds
-- ---------------------------------------------------------------------------
-- The check is dropped and re-created whole each time a kind is added, so a
-- kind left off the new list would make every insert of that kind fail.
select is(
  (select string_agg(k, ', ' order by k) from unnest(array[
      'drive_object_created', 'chat_session_shared', 'drive_folder_shared', 'task_mentioned', 'task_comment_created',
      'agent_shared_workspace', 'agent_introduced', 'agent_member_granted', 'agent_cloned', 'specialist_updated',
      'agent_question', 'project_comment_created', 'feed_message_created', 'model_fallback_engaged',
      'agent_run_interrupted', 'agent_config_edited', 'agent_owner_changed', 'agent_deleted', 'line_quota_alert',
      'lark_signin_ended', 'task_completed']) k
    where not exists (
      select 1 from pg_constraint c
      where c.conrelid = 'public.inbox_notifications'::regclass and c.contype = 'c'
        and pg_get_constraintdef(c.oid) like '%''' || k || '''::text%')),
  null, 'every notification kind in use is still allowed');

select * from finish();
rollback;
