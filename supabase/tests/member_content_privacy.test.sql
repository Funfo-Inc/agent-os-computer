begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
insert into auth.users(id) values (pg_temp.id(1)), (pg_temp.id(2)), (pg_temp.id(3));
insert into tenants(id, slug, name) values (pg_temp.id(10), 'content-privacy-test', 'Privacy');
insert into tenant_members(tenant_id, user_id, role) values
  (pg_temp.id(10), pg_temp.id(1), 'member'), (pg_temp.id(10), pg_temp.id(2), 'admin'), (pg_temp.id(10), pg_temp.id(3), 'owner');
insert into agents(id, tenant_id, slug, name, instructions, owner_user_id, run_visibility) values
  (pg_temp.id(20), pg_temp.id(10), 'private-assistant', 'Assistant', 'Private instructions', pg_temp.id(1), 'private');
insert into chat_sessions(id, tenant_id, agent_id, user_id, title) values
  (pg_temp.id(30), pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), 'Private conversation');
insert into task_tickets(id, tenant_id, created_by, title) values
  (pg_temp.id(40), pg_temp.id(10), pg_temp.id(1), 'Private task');
insert into drive_objects(id, tenant_id, parent_id, owner_user_id, filename, kind, origin, r2_bucket, r2_key, status) values
  (pg_temp.id(50), pg_temp.id(10), null, pg_temp.id(1), 'Private parent', 'folder', 'user_upload', null, null, 'ready'),
  (pg_temp.id(51), pg_temp.id(10), pg_temp.id(50), pg_temp.id(1), 'Shared folder', 'folder', 'user_upload', null, null, 'ready'),
  (pg_temp.id(52), pg_temp.id(10), pg_temp.id(51), pg_temp.id(1), 'Personal.txt', 'file', 'user_upload', 'test', 'file', 'ready');
insert into agent_events(tenant_id, kind, raw_payload) values (pg_temp.id(10), 'test', '{"prompt":"private"}');
insert into background_agent_runs(tenant_id, owner_user_id, session_id) values (pg_temp.id(10), pg_temp.id(1), pg_temp.id(30));

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(2)::text, true);
select is((select count(*) from drive_objects where tenant_id = pg_temp.id(10)), 0::bigint, 'admin cannot read unshared files');
select is((select count(*) from agents where id = pg_temp.id(20)), 0::bigint, 'admin cannot read private agent prompts');
select is((select count(*) from chat_sessions where id = pg_temp.id(30)), 0::bigint, 'admin cannot read private chat metadata');
select is((select count(*) from task_tickets where id = pg_temp.id(40)), 0::bigint, 'admin cannot read private tasks');
select is((select count(*) from agent_events where tenant_id = pg_temp.id(10)), 0::bigint, 'admin cannot read raw event payloads');
select is((select count(*) from background_agent_runs where tenant_id = pg_temp.id(10)), 0::bigint, 'admin cannot bypass run API authorization');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(3)::text, true);
select is((select count(*) from drive_objects where tenant_id = pg_temp.id(10)), 0::bigint, 'owner cannot read unshared files');
select is((select count(*) from agents where id = pg_temp.id(20)), 0::bigint, 'owner cannot read private agent prompts');
select is((select count(*) from chat_sessions where id = pg_temp.id(30)), 0::bigint, 'owner cannot read private chat metadata');
select is((select count(*) from task_tickets where id = pg_temp.id(40)), 0::bigint, 'owner cannot read private tasks');
select is((select count(*) from agent_events where tenant_id = pg_temp.id(10)), 0::bigint, 'owner cannot read raw event payloads');
select is((select count(*) from background_agent_runs where tenant_id = pg_temp.id(10)), 0::bigint, 'owner cannot bypass run API authorization');
reset role;

insert into drive_folder_shares(object_id, user_id, shared_by) values (pg_temp.id(51), pg_temp.id(2), pg_temp.id(1));
insert into chat_session_shares(session_id, user_id, shared_by) values (pg_temp.id(30), pg_temp.id(2), pg_temp.id(1));
insert into agent_members(tenant_id, agent_id, user_id, role) values (pg_temp.id(10), pg_temp.id(20), pg_temp.id(2), 'runner');
insert into task_ticket_assignees(tenant_id, ticket_id, assignee_type, user_id) values (pg_temp.id(10), pg_temp.id(40), 'user', pg_temp.id(2));
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(2)::text, true);
select is((select count(*) from drive_objects where id in (pg_temp.id(51), pg_temp.id(52))), 2::bigint, 'explicit folder sharing grants its descendants');
select is((select count(*) from drive_objects where id = pg_temp.id(50)), 0::bigint, 'shared descendants never expose private ancestors');
select is((select count(*) from chat_sessions where id = pg_temp.id(30)), 1::bigint, 'explicitly shared chat remains readable');
select is((select count(*) from agents where id = pg_temp.id(20)), 1::bigint, 'explicit agent grant remains readable');
select is((select count(*) from task_tickets where id = pg_temp.id(40)), 1::bigint, 'assigned task remains readable');
reset role;
delete from drive_folder_shares where object_id = pg_temp.id(51);
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id(2)::text, true);
select is((select count(*) from drive_objects where id = pg_temp.id(52)), 0::bigint, 'revoking a share removes descendant access');
select set_config('request.jwt.claim.sub', pg_temp.id(1)::text, true);
select is((select count(*) from drive_objects where tenant_id = pg_temp.id(10)), 3::bigint, 'file owner retains their tree');
select is((select count(*) from task_tickets where id = pg_temp.id(40)), 1::bigint, 'task creator retains access');
reset role;
select * from finish();
rollback;
