begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
create function pg_temp.agents(variadic slugs text[]) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'slug', a.slug) order by s.ord), '[]'::jsonb)
  from unnest(slugs) with ordinality as s(slug, ord) join public.agents a on a.slug = s.slug and a.tenant_id = pg_temp.id(10);
$$;
create function pg_temp.post(p_message text, p_agents jsonb, p_model text) returns jsonb language sql as $$
  select client_post_message(pg_temp.id(71), 'grp_1', 'group', 'Shinjuku', p_message, 'u_42', 'Tanaka', '@ada hello', now(),
    null, null, p_agents, 'ja', p_model);
$$;
create temp table ids (name text primary key, id uuid);
create function pg_temp.t(p text) returns uuid language sql stable as $$ select id from ids where name = p $$;

insert into auth.users (id) values (pg_temp.id(1));
insert into tenants (id, slug, name) values (pg_temp.id(10), 'client-model-test', 'Client model test');
insert into tenant_members (tenant_id, user_id, role) values (pg_temp.id(10), pg_temp.id(1), 'owner');
insert into agents (id, tenant_id, slug, name, status, owner_user_id, run_visibility, instructions) values
  (pg_temp.id(40), pg_temp.id(10), 'ada', 'Ada', 'active', pg_temp.id(1), 'public', 'Test instructions'),
  (pg_temp.id(41), pg_temp.id(10), 'ben', 'Ben', 'active', pg_temp.id(1), 'public', 'Test instructions');
insert into feed_channels (id, tenant_id, slug, name, visibility, agent_engine) values
  (pg_temp.id(20), pg_temp.id(10), 'client-model-group', 'Group', 'public', 'turns');
insert into api_clients (id, name) values (pg_temp.id(70), 'Buddy');
insert into api_client_computers (id, client_id, mode, tenant_id, external_id) values
  (pg_temp.id(71), pg_temp.id(70), 'test', pg_temp.id(10), 'org_1');

-- A message that names a model: the message keeps it, and every turn it starts says it.
create temp table first as select pg_temp.post('m_1', pg_temp.agents('ada', 'ben'), 'anthropic/claude-sonnet-5-5') as r;
insert into ids select 'ada', (r->'turns'->0->>'id')::uuid from first;
insert into ids select 'ben', (r->'turns'->1->>'id')::uuid from first;
select is((select model from client_messages where external_id = 'm_1'), 'anthropic/claude-sonnet-5-5', 'the message keeps the model it asked for');
select is((select r->'turns'->0->>'model' from first), 'anthropic/claude-sonnet-5-5', 'the first turn it starts says the model');
select is((select r->'turns'->1->>'model' from first), 'anthropic/claude-sonnet-5-5', 'and so does the second: the model is the message''s');

-- The delivery to the agent computer carries it.
create temp table claimed as select agent_turns_claim(10, 30, 4, pg_temp.id(10)) as r;
select is((select r->0->'turn'->>'model' from claimed), 'anthropic/claude-sonnet-5-5', 'the delivery says which model to answer on');
select is(agent_turn_delivered(pg_temp.t('ada'), array[(select (r->0->'inputs'->0->>'id')::uuid from claimed)], 120),
  'delivered', 'the turn is delivered');

-- A message that joins a turn already answering does not change that turn's model.
create temp table second as select pg_temp.post('m_2', pg_temp.agents('ada'), 'openai/gpt-6-luna') as r;
select is((select (r->'turns'->0->>'id')::uuid from second), pg_temp.t('ada'), 'a follow-up joins the live turn');
select is((select r->'turns'->0->>'joined' from second), 'true', 'and says so');
select is((select r->'turns'->0->>'model' from second), 'anthropic/claude-sonnet-5-5', 'the turn stays on the model of the message that started it');
select is((select model from client_messages where external_id = 'm_2'), 'openai/gpt-6-luna', 'though the follow-up keeps what it asked for');

-- Sending a message id again changes nothing, whatever model it names now.
create temp table replay as select pg_temp.post('m_1', pg_temp.agents('ada', 'ben'), 'openai/gpt-6-astra') as r;
select is((select r->>'replayed' from replay), 'true', 'a message id sent again is a replay');
select is((select model from client_messages where external_id = 'm_1'), 'anthropic/claude-sonnet-5-5', 'its model is as first received');
select is((select r->'turns'->0->>'model' from replay), 'anthropic/claude-sonnet-5-5', 'and the turns that come back say so');

-- The follow-up the run never read is carried into a turn of its own, on its own model.
select lives_ok($$select feed_agent_message_put(pg_temp.t('ada'), pg_temp.id(81), 'done', '{"state":"done"}'::jsonb, true, 120)$$,
  'the reply is written');
create temp table finished as select agent_turn_complete(pg_temp.t('ada'), 'done', null, null) as r;
insert into ids select 'carried', (r->>'carried')::uuid from finished;
select ok(pg_temp.t('carried') is not null, 'the late follow-up gets a turn of its own');
select is((private.agent_turn_json(pg_temp.t('carried')))->>'model', 'openai/gpt-6-luna', 'which runs on the model the follow-up asked for');
select is((private.agent_turn_json(pg_temp.t('ben')))->>'model', 'anthropic/claude-sonnet-5-5', 'the agent waiting behind keeps the first message''s');

-- A message that names none: each agent answers on its own.
create temp table plain as select client_post_message(pg_temp.id(71), 'grp_2', 'group', 'Ginza', 'm_9', 'u_42', 'Tanaka',
  '@ada hello', now(), null, null, pg_temp.agents('ada'), 'ja') as r;
select is((select r->'turns'->0->>'joined' from plain), 'false', 'a call without the model argument still starts a turn');
select ok((select r->'turns'->0->'model' = 'null'::jsonb from plain), 'and its model is null');
select ok((select model is null from client_messages where external_id = 'm_9'), 'nothing is kept on the message');
create temp table blank as select client_post_message(pg_temp.id(71), 'grp_3', 'group', 'Ueno', 'm_10', 'u_42', 'Tanaka',
  '@ada hello', now(), null, null, pg_temp.agents('ada'), 'ja', '') as r;
select ok((select model is null from client_messages where external_id = 'm_10'), 'an empty model is no model');

-- Every other surface says null: a group turn has no client message to read a model from.
create temp table grouped as select feed_post_message(pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), pg_temp.id(31), null,
  '@ben hello', pg_temp.agents('ben'), 'en') as r;
select ok((select r->'turns'->0 ? 'model' and r->'turns'->0->'model' = 'null'::jsonb from grouped), 'a group turn''s model is null');

select ok(not has_function_privilege('authenticated',
  'public.client_post_message(uuid, text, text, text, text, text, text, text, timestamptz, jsonb, jsonb, jsonb, text, text)', 'execute'),
  'a signed-in member cannot post as a client');

select * from finish();
rollback;
