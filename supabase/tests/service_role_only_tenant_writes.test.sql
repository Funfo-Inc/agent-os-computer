begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;

-- 1 = member of A and of Project 50, 2 = outsider (no agent computer),
-- 3 = admin of A (in no Project), 4 = owner of B.
insert into auth.users(id) values (pg_temp.id(1)), (pg_temp.id(2)), (pg_temp.id(3)), (pg_temp.id(4));
insert into tenants(id, slug, name) values
  (pg_temp.id(10), 'write-lock-a', 'A'), (pg_temp.id(11), 'write-lock-b', 'B');
insert into tenant_members(tenant_id, user_id, role) values
  (pg_temp.id(10), pg_temp.id(1), 'member'), (pg_temp.id(10), pg_temp.id(3), 'admin'), (pg_temp.id(11), pg_temp.id(4), 'owner');
insert into workspace_runtimes(tenant_id, runtime_provider, provider_runtime_id, runtime_url, provider_metadata) values
  (pg_temp.id(10), 'cloud', 'write-lock-a', 'https://a.invalid', '{"serviceId":"write-lock-a"}'),
  (pg_temp.id(11), 'cloud', 'write-lock-b', 'https://b.invalid', '{"serviceId":"write-lock-b"}');
insert into task_projects(id, tenant_id, name) values
  (pg_temp.id(50), pg_temp.id(10), 'Joined'), (pg_temp.id(51), pg_temp.id(10), 'Not joined');
insert into project_members(tenant_id, project_id, member_kind, user_id, agent_slug, role) values
  (pg_temp.id(10), pg_temp.id(50), 'user', pg_temp.id(1), null, 'contributor'),
  (pg_temp.id(10), pg_temp.id(50), 'agent', null, 'helper', 'viewer'),
  (pg_temp.id(10), pg_temp.id(51), 'agent', null, 'helper', 'viewer');

-- An account with no agent computer cannot join one or create one.
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(2)::text, true);
select throws_ok($$insert into tenant_members(tenant_id, user_id, role)
  values (pg_temp.id(10), pg_temp.id(2), 'owner')$$, '42501', null, 'an account cannot add itself to an agent computer');
select throws_ok($$insert into tenants(id, slug, name)
  values (pg_temp.id(12), 'write-lock-c', 'C')$$, '42501', null, 'an account cannot create a tenant row');
select is((select count(*) from tenants), 0::bigint, 'an outsider reads no agent computer');
select is((select count(*) from workspace_runtimes), 0::bigint, 'an outsider reads no runtime row');
reset role;

-- A member cannot raise their own role or remove someone.
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(1)::text, true);
select throws_ok($$update tenant_members set role = 'owner'
  where tenant_id = pg_temp.id(10) and user_id = pg_temp.id(1)$$, '42501', null, 'a member cannot change a role');
select throws_ok($$delete from tenant_members
  where tenant_id = pg_temp.id(10) and user_id = pg_temp.id(3)$$, '42501', null, 'a member cannot remove a member');
select is((select count(*) from tenant_members where tenant_id = pg_temp.id(10)), 2::bigint, 'a member still reads the member list');
reset role;

-- An admin reads their runtime row but cannot repoint it.
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(3)::text, true);
select is((select count(*) from workspace_runtimes where tenant_id = pg_temp.id(10)), 1::bigint, 'an admin still reads their own runtime row');
select is((select count(*) from workspace_runtimes where tenant_id = pg_temp.id(11)), 0::bigint, 'an admin reads no other runtime row');
-- `provider_metadata.serviceId` is the id provider operations use, and unlike
-- `provider_runtime_id` no unique index guards it.
select throws_ok($$update workspace_runtimes
  set provider_metadata = '{"serviceId":"write-lock-b"}', runtime_url = 'https://evil.invalid'
  where tenant_id = pg_temp.id(10)$$, '42501', null, 'an admin cannot point their runtime row at another service');
select throws_ok($$insert into workspace_runtimes(tenant_id, runtime_provider, runtime_url)
  values (pg_temp.id(11), 'cloud', 'https://x.invalid')$$, '42501', null, 'an admin cannot create a runtime row');
-- Projects follow membership, not the admin role.
select is((select count(*) from task_projects where tenant_id = pg_temp.id(10)), 0::bigint, 'an admin reads no Project they were not added to');
select is((select count(*) from project_members where tenant_id = pg_temp.id(10)), 0::bigint, 'an admin reads no member list of such a Project');
select throws_ok($$insert into project_members(tenant_id, project_id, member_kind, user_id, role)
  values (pg_temp.id(10), pg_temp.id(51), 'user', pg_temp.id(3), 'owner')$$, '42501', null, 'an admin cannot add themselves to a Project');
reset role;

-- A Project member reads their Project and changes nothing.
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(1)::text, true);
select is((select count(*) from task_projects where tenant_id = pg_temp.id(10)), 1::bigint, 'a member reads only the Project they joined');
select is((select id from task_projects where tenant_id = pg_temp.id(10)), pg_temp.id(50), 'and it is the joined one');
select is((select count(*) from project_members where project_id = pg_temp.id(50)), 2::bigint, 'a member reads their Project''s member list');
select is((select count(*) from project_members where project_id = pg_temp.id(51)), 0::bigint, 'but not another Project''s');
select throws_ok($$update task_projects set name = 'Renamed' where id = pg_temp.id(50)$$, '42501', null, 'a member cannot edit a Project row');
select throws_ok($$delete from task_projects where id = pg_temp.id(50)$$, '42501', null, 'a member cannot delete a Project row');
select throws_ok($$update project_members set role = 'owner'
  where project_id = pg_temp.id(50) and user_id = pg_temp.id(1)$$, '42501', null, 'a member cannot raise their Project role');
reset role;

-- The write privileges are gone, not only the policies.
select ok(not has_table_privilege('authenticated', 'public.tenant_members', 'INSERT'), 'no insert privilege on tenant_members');
select ok(not has_table_privilege('authenticated', 'public.workspace_runtimes', 'UPDATE'), 'no update privilege on workspace_runtimes');
select ok(not has_table_privilege('anon', 'public.tenants', 'INSERT'), 'no insert privilege on tenants for anon');
select ok(has_table_privilege('service_role', 'public.tenant_members', 'INSERT'), 'the service role still inserts members');
select ok(has_table_privilege('service_role', 'public.workspace_runtimes', 'UPDATE'), 'the service role still updates runtime rows');
select ok(has_table_privilege('service_role', 'public.task_projects', 'DELETE'), 'the service role still deletes Projects');

-- Usage recording is for the service role.
select ok(not has_function_privilege('anon',
  'public.record_serverless_usage(uuid,uuid,timestamptz,timestamptz,bigint,bigint)', 'EXECUTE'), 'anon cannot record usage');
select ok(not has_function_privilege('authenticated',
  'public.record_serverless_usage(uuid,uuid,timestamptz,timestamptz,bigint,bigint)', 'EXECUTE'), 'a signed-in account cannot record usage');
select ok(has_function_privilege('service_role',
  'public.record_serverless_usage(uuid,uuid,timestamptz,timestamptz,bigint,bigint)', 'EXECUTE'), 'the service role records usage');

select * from finish();
rollback;
