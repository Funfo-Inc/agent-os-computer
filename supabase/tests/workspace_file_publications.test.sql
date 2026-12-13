begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
insert into auth.users(id) values (pg_temp.id(1)), (pg_temp.id(2));
insert into tenants(id, slug, name) values (pg_temp.id(10), 'file-sharing-test', 'File sharing');
insert into tenant_members(tenant_id, user_id, role) values
  (pg_temp.id(10), pg_temp.id(1), 'member'), (pg_temp.id(10), pg_temp.id(2), 'owner');
insert into workspace_file_publications(tenant_id, owner_user_id, agent_slug, path, public_id, filename, mime_type, size_bytes, r2_key)
values (pg_temp.id(10), pg_temp.id(1), 'agent', 'users/me/report.html', repeat('a',32), 'report.html', 'text/html', 100, 'public-files/test/one');

set local role anon;
select throws_ok('select * from workspace_file_publications', '42501', 'permission denied for table workspace_file_publications', 'anonymous clients cannot enumerate source paths or capabilities');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(2)::text, true);
select throws_ok('select * from workspace_file_publications', '42501', 'permission denied for table workspace_file_publications', 'even the tenant owner cannot bypass the publication API');
select throws_ok('delete from workspace_file_publications', '42501', 'permission denied for table workspace_file_publications', 'authenticated clients cannot revoke through direct table access');
reset role;
set local role service_role;
select is((select count(*) from workspace_file_publications where public_id = repeat('a',32)), 1::bigint, 'server can resolve the explicit capability');
reset role;

select throws_ok($$insert into workspace_file_publications(tenant_id, owner_user_id, agent_slug, path, public_id, filename, mime_type, size_bytes, r2_key)
values (pg_temp.id(10), pg_temp.id(1), 'agent', 'users/me/report.html', repeat('b',32), 'report.html', 'text/html', 100, 'public-files/test/two')$$, '23505', null, 'a source has only one live share per owner');
select throws_ok($$update workspace_file_publications set size_bytes = 26214401$$, '23514', null, 'file size limit is enforced in the database too');
select throws_ok($$update workspace_file_publications set public_id = 'guessable'$$, '23514', null, 'short capability tokens are rejected');
select throws_ok($$update workspace_file_publications set path = 'users/me/' || repeat('月', 700) || '.html'$$, '23514', null, 'Unicode path bytes are bounded before indexing');

delete from tenant_members where tenant_id = pg_temp.id(10) and user_id = pg_temp.id(1);
select is((select count(*) from workspace_file_publications where public_id = repeat('a',32)), 0::bigint, 'removing a publisher from the tenant revokes their links');
select * from finish();
rollback;
