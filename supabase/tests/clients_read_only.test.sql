begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;

-- 1 = member, 2 = admin, 3 = another member; all of one agent computer.
insert into auth.users(id) values (pg_temp.id(1)), (pg_temp.id(2)), (pg_temp.id(3));
insert into tenants(id, slug, name) values (pg_temp.id(10), 'read-only-test', 'Read only');
insert into tenant_members(tenant_id, user_id, role) values
  (pg_temp.id(10), pg_temp.id(1), 'member'), (pg_temp.id(10), pg_temp.id(2), 'admin'), (pg_temp.id(10), pg_temp.id(3), 'member');
insert into workspace_runtimes(tenant_id, runtime_provider, runtime_url) values (pg_temp.id(10), 'cloud', 'https://x.invalid');
insert into agents(id, tenant_id, slug, name, instructions, owner_user_id, run_visibility) values
  (pg_temp.id(20), pg_temp.id(10), 'shared-with-one', 'Shared', 'instructions', pg_temp.id(3), 'private');
insert into agent_members(tenant_id, agent_id, user_id, role) values
  (pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), 'runner'), (pg_temp.id(10), pg_temp.id(20), pg_temp.id(2), 'editor');
insert into usage_rollups(tenant_id, agent_id, window_start, window_end, tokens_in, tokens_out) values
  (pg_temp.id(10), pg_temp.id(20), now() - interval '1 hour', now(), 10, 20);

-- ---------------------------------------------------------------------------
-- The catalog: no client write privilege, no permissive write policy.
-- ---------------------------------------------------------------------------
select is(
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'authenticated')
      and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')),
  0::bigint, 'no signed-in or signed-out client holds a write privilege on any table');
select is(
  (select string_agg(tablename || '.' || policyname, ', ' order by tablename, policyname) from pg_policies
    where schemaname = 'public' and cmd <> 'SELECT' and permissive = 'PERMISSIVE'),
  null, 'no policy grants a write; the only non-SELECT policies left are restrictive');
select is(
  (select string_agg(policyname, ', ' order by policyname) from pg_policies
    where schemaname = 'public' and tablename in (
      'channel_connections', 'channel_user_links', 'line_followers', 'line_user_links',
      'runtime_email_sends', 'runtime_line_notifies', 'runtime_tool_installs', 'tenant_catalog_installs',
      'tenant_snapshots', 'usage_rollups', 'workspace_skills', 'runtime_images', 'tenant_invitations')),
  null, 'the tenant-wide reads nothing used are gone');

-- ---------------------------------------------------------------------------
-- Behaviour: a member cannot write around the control plane.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(1)::text, true);
select throws_ok($$insert into feed_channels(tenant_id) values (pg_temp.id(10))$$, '42501', null, 'cannot create a group directly');
select throws_ok($$insert into feed_messages(tenant_id, author_id, body) values (pg_temp.id(10), pg_temp.id(1), 'hi')$$,
  '42501', null, 'cannot post a message directly');
select throws_ok($$update feed_messages set body = 'edited' where author_id = pg_temp.id(1)$$, '42501', null, 'cannot edit a message directly');
select throws_ok($$insert into task_tickets(tenant_id, created_by, title) values (pg_temp.id(10), pg_temp.id(1), 't')$$,
  '42501', null, 'cannot create a task directly');
select throws_ok($$delete from task_tickets where created_by = pg_temp.id(1)$$, '42501', null, 'cannot delete a task directly');
select throws_ok($$insert into task_comments(tenant_id, author_id, body) values (pg_temp.id(10), pg_temp.id(1), 'c')$$,
  '42501', null, 'cannot comment on a task directly');
select throws_ok($$insert into project_comments(tenant_id, author_id, body) values (pg_temp.id(10), pg_temp.id(1), 'c')$$,
  '42501', null, 'cannot comment in a Project directly');
select throws_ok($$update inbox_notifications set user_id = user_id where user_id = pg_temp.id(1)$$, '42501', null,
  'cannot rewrite inbox notifications directly');
select throws_ok($$delete from org_chart_layouts where user_id = pg_temp.id(1)$$, '42501', null, 'cannot delete a saved layout directly');
select throws_ok($$delete from agent_members where user_id = pg_temp.id(1)$$, '42501', null, 'cannot change agent access directly');

-- What a person's own token still reads.
select is((select count(*) from tenants), 1::bigint, 'reads their own agent computer');
select is((select count(*) from tenant_members where tenant_id = pg_temp.id(10)), 3::bigint, 'reads its member list');
select is((select count(*) from workspace_runtimes), 1::bigint, 'reads its runtime row');
-- The read the app's bootstrap makes: the agent computer with its runtime row.
select is(
  (select count(*) from tenants t left join workspace_runtimes r on r.tenant_id = t.id
    join tenant_members m on m.tenant_id = t.id and m.user_id = pg_temp.id(1)),
  1::bigint, 'the joined read the app makes still answers');
-- Their own access grant, and through it the agent that was shared with them.
select is((select count(*) from agent_members), 1::bigint, 'reads their own agent grant and nobody else''s');
select is((select user_id from agent_members), pg_temp.id(1), 'and it is theirs');
select is((select count(*) from agents where id = pg_temp.id(20)), 1::bigint, 'an agent shared with them is still visible');
-- Tenant-wide reads that are gone.
select is((select count(*) from usage_rollups), 0::bigint, 'does not read usage rows directly');
reset role;

-- An admin cannot invite, or read invitation tokens, around the control plane.
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(2)::text, true);
select throws_ok($$insert into tenant_invitations(tenant_id, email, role) values (pg_temp.id(10), 'x@example.com', 'admin')$$,
  '42501', null, 'an admin cannot insert an invitation directly');
select is((select count(*) from tenant_invitations), 0::bigint, 'an admin does not read invitations (and their tokens) directly');
select is((select count(*) from agent_members), 1::bigint, 'an admin reads their own agent grant only');
reset role;

-- A table made later starts without client write privileges too.
create table public.zz_read_only_probe (id integer primary key);
select ok(not has_table_privilege('authenticated', 'public.zz_read_only_probe', 'INSERT'), 'a new table grants no insert to signed-in clients');
select ok(not has_table_privilege('anon', 'public.zz_read_only_probe', 'UPDATE'), 'nor an update to signed-out ones');
select ok(has_table_privilege('service_role', 'public.zz_read_only_probe', 'INSERT'), 'the service role still writes it');

-- The service role is untouched.
select ok(has_table_privilege('service_role', 'public.feed_messages', 'INSERT'), 'the service role still posts messages');
select ok(has_table_privilege('service_role', 'public.task_tickets', 'DELETE'), 'the service role still deletes tasks');
select ok(has_table_privilege('service_role', 'public.tenant_invitations', 'INSERT'), 'the service role still invites');

select * from finish();
rollback;
