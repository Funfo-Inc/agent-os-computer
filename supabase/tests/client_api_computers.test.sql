begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;

insert into auth.users (id) values (pg_temp.id(1));
insert into tenants (id, slug, name) values (pg_temp.id(10), 'client-computers-test', 'Client computers test');
insert into api_clients (id, name, webhook_url) values (pg_temp.id(70), 'Buddy', 'https://example.invalid/hook');

-- A client may create none until staff say how many.
select is((select computer_limit from api_clients where id = pg_temp.id(70)), 0, 'a new client may create no agent computer');

-- A link staff made is ready from the start; one the API creates says where it is.
insert into api_client_computers (id, client_id, mode, tenant_id, external_id) values
  (pg_temp.id(71), pg_temp.id(70), 'test', pg_temp.id(10), 'org_linked');
select is((select status from api_client_computers where id = pg_temp.id(71)), 'ready', 'a linked computer is ready');
insert into api_client_computers (id, client_id, mode, external_id, status, created_by_api, name, owner_email) values
  (pg_temp.id(72), pg_temp.id(70), 'test', 'org_new', 'provisioning', true, 'Yakiniku Tanaka', 'admin@example.com');
select ok((select tenant_id is null from api_client_computers where id = pg_temp.id(72)), 'a computer being created has no agent computer yet');

-- The status change is stamped, so a creation that never finishes can be found.
update api_client_computers set status_changed_at = now() - interval '1 hour' where id = pg_temp.id(72);
update api_client_computers set status = 'failed', last_error = 'boom' where id = pg_temp.id(72);
select ok((select status_changed_at > now() - interval '1 minute' from api_client_computers where id = pg_temp.id(72)),
  'a status change is stamped');

-- Events about a computer: no conversation, no number, and sent by themselves.
select lives_ok($$select client_computer_event(pg_temp.id(72), 'computer.failed', '{"external_id":"org_new"}'::jsonb)$$,
  'a computer event is queued');
select throws_ok($$select client_computer_event(pg_temp.id(72), 'turn.started', '{}'::jsonb)$$,
  'P0001', 'not a computer event', 'only computer events go in this way');
select throws_ok($$insert into client_events (client_id, client_computer_id, type) values (pg_temp.id(70), pg_temp.id(72), 'turn.started')$$,
  '23514', null, 'a turn event needs its conversation');
create temp table claimed as select client_events_claim(10, 30, null) as r;
select is((select jsonb_array_length(r) from claimed), 1, 'the computer event is claimed');
select is((select r->0->>'type' from claimed), 'computer.failed', 'as what it is');
select ok((select r->0->'conversation_id' = 'null'::jsonb from claimed), 'with no conversation');
select is(jsonb_array_length(client_events_claim(10, 30, null)), 0, 'an event being sent is not claimed twice');
select is(jsonb_array_length(client_events_claim(10, 30, pg_temp.id(99))), 0, 'a claim for one conversation takes no computer events');
select lives_ok($$select client_event_settle((select (r->0->>'id')::uuid from claimed), true, null, null)$$, 'and is settled like any event');
select is((select count(*) from client_events where delivered_at is null), 0::bigint, 'nothing is left to send');

-- The agent computer is deleted from under a working link: the id stays and says so.
select lives_ok($$delete from tenants where id = pg_temp.id(10)$$, 'the agent computer can be deleted');
select is((select status from api_client_computers where id = pg_temp.id(71)), 'deleted', 'its link reads deleted');
select ok((select tenant_id is null from api_client_computers where id = pg_temp.id(71)), 'and names no agent computer');
select is((select status from api_client_computers where id = pg_temp.id(72)), 'failed', 'a failed creation is left as it was');

-- A failed creation is tried again under the same id.
insert into tenants (id, slug, name) values (pg_temp.id(11), 'client-computers-retry', 'Retry');
update api_client_computers set status = 'provisioning', last_error = null, tenant_id = pg_temp.id(11) where id = pg_temp.id(72);
update api_client_computers set status = 'ready' where id = pg_temp.id(72);
select is((select status from api_client_computers where id = pg_temp.id(72)), 'ready', 'the retry can succeed under the same id');

-- Claiming a creation: the limit, the same organization again, and a retry.
insert into api_clients (id, name) values (pg_temp.id(80), 'Limited');
create function pg_temp.claim(p_external text) returns jsonb language sql as $$
  select client_computer_claim(pg_temp.id(80), 'live', p_external, 'Name', 'ja', 'admin@example.com');
$$;
select is(pg_temp.claim('org_a')->>'outcome', 'limit', 'a client at limit 0 creates nothing');
select is((select count(*) from api_client_computers where client_id = pg_temp.id(80)), 0::bigint, 'and no row is left behind');
update api_clients set computer_limit = 1 where id = pg_temp.id(80);
create temp table first_claim as select pg_temp.claim('org_a') as r;
select is((select r->>'outcome' from first_claim), 'claimed', 'within the limit the creation is claimed');
select is((select r->'computer'->>'status' from first_claim), 'provisioning', 'as provisioning');
select is((select r->'computer'->>'created_by_api' from first_claim), 'true', 'and counted as created through the API');
select is(pg_temp.claim('org_a')->>'outcome', 'existing', 'the same organization again is the same computer');
select is(pg_temp.claim('org_b')->>'outcome', 'limit', 'a second organization is over the limit');
select is((select count(*) from api_client_computers where client_id = pg_temp.id(80)), 1::bigint, 'the refused one left no row');

-- Its agent computer's record is written with the link to it.
create temp table built as select client_computer_tenant((select (r->'computer'->>'id')::uuid from first_claim), 'limited-a1b2c3', 'Name') as tenant;
select is((select tenant_id from api_client_computers where client_id = pg_temp.id(80)), (select tenant from built), 'the row knows the agent computer it started');
select throws_ok($$select client_computer_tenant((select (r->'computer'->>'id')::uuid from first_claim), 'limited-zzzzzz', 'Name')$$,
  'P0001', 'computer is not waiting for an agent computer', 'a row that has one is not given another');
select is((select count(*) from tenants where slug = 'limited-zzzzzz'), 0::bigint, 'and the refused one was not created');
select throws_ok($$select client_computer_tenant(pg_temp.id(72), 'limited-a1b2c3', 'Name')$$, '23505', null, 'a taken address is refused as taken');

-- A failed creation whose agent computer is not gone yet blocks its retry; once it is gone, the retry is the same row.
update api_client_computers set status = 'failed', last_error = 'boom' where client_id = pg_temp.id(80);
select is(pg_temp.claim('org_a')->>'outcome', 'cleanup', 'a retry waits while the old agent computer is being removed');
select is(pg_temp.claim('org_b')->>'outcome', 'claimed', 'a failed creation no longer counts toward the limit');
delete from api_client_computers where client_id = pg_temp.id(80) and external_id = 'org_b';
delete from tenants where id = (select tenant from built);
create temp table retry as select pg_temp.claim('org_a') as r;
select is((select r->>'outcome' from retry), 'claimed', 'once it is gone the organization can be claimed again');
select is((select (r->'computer'->>'id')::uuid from retry), (select (r->'computer'->>'id')::uuid from first_claim), 'under the same id');
select ok((select r->'computer'->'last_error' = 'null'::jsonb from retry), 'with the old error cleared');
select throws_ok($$select client_computer_claim(pg_temp.id(99), 'live', 'org', 'Name', 'ja', 'a@example.com')$$,
  'P0001', 'client not found', 'an unknown client claims nothing');

-- An agent computer can be marked as running its seeded agents on Anthropic models, and on nothing we have no models for.
select lives_ok($$insert into tenants (slug, name, seed_model_provider) values ('seed-claude', 'Name', 'anthropic')$$, 'an agent computer may seed on Anthropic');
select throws_ok($$insert into tenants (slug, name, seed_model_provider) values ('seed-other', 'Name', 'gemini')$$,
  '23514', null, 'and on no provider we have no stand-in models for');
select is((select count(*) from tenants where seed_model_provider is not null), 1::bigint, 'every other agent computer is untouched');

select * from finish();
rollback;
