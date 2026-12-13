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
create function pg_temp.put(p_turn uuid, p_message uuid, p_body text, p_state text, p_final boolean) returns jsonb
language sql as $$
  select feed_agent_message_put(p_turn, p_message, p_body, jsonb_build_object('state', p_state), p_final, 120);
$$;
-- What the control plane writes for a turn just before it ends it (usage.ts `saveTurnUsage`).
create function pg_temp.used(
  p_turn uuid, p_model text, p_input bigint, p_cached bigint, p_output bigint, p_cost numeric,
  p_author text default 'u_42', p_agent text default 'ada', p_conversation text default 'grp_1',
  p_at timestamptz default now(), p_computer uuid default pg_temp.id(71), p_mode text default 'test',
  p_client uuid default pg_temp.id(70)
) returns void language sql as $$
  insert into client_turn_usage
    (turn_id, provider, model, client_id, mode, client_computer_id, conversation_external_id, agent_slug,
     author_external_id, model_calls, input_tokens, cached_input_tokens, output_tokens, cost_usd, completed_at)
    values (p_turn, split_part(p_model, '/', 1), split_part(p_model, '/', 2), p_client, p_mode, p_computer,
      p_conversation, p_agent, p_author, 1, p_input, p_cached, p_output, p_cost, p_at)
    on conflict (turn_id, provider, model) do nothing;
$$;
create function pg_temp.summary(
  p_group text default null, p_from timestamptz default '2026-11-01T00:00:00Z', p_to timestamptz default '2027-01-01T00:00:00Z',
  p_computer uuid default null, p_conversation text default null, p_agent text default null, p_author text default null,
  p_timezone text default 'UTC', p_limit integer default 500, p_mode text default 'test', p_client uuid default pg_temp.id(70)
) returns table (
  group_key text, turns bigint, provider text, model text, input_tokens bigint, cached_input_tokens bigint,
  output_tokens bigint, cost_usd numeric, unpriced_rows bigint, more boolean
) language sql stable as $$
  select s.group_key, s.turns, s.provider, s.model, s.input_tokens, s.cached_input_tokens, s.output_tokens, s.cost_usd,
    s.unpriced_rows, s.more
  from client_usage_summary(p_client, p_mode, p_from, p_to, p_group, p_computer, p_conversation, p_agent, p_author,
    p_timezone, p_limit) s;
$$;
create temp table ids (name text primary key, id uuid);
create function pg_temp.t(p text) returns uuid language sql stable as $$ select id from ids where name = p $$;

insert into auth.users (id) values (pg_temp.id(1));
insert into tenants (id, slug, name) values (pg_temp.id(10), 'client-usage-test', 'Client usage test');
insert into tenant_members (tenant_id, user_id, role) values (pg_temp.id(10), pg_temp.id(1), 'owner');
insert into agents (id, tenant_id, slug, name, status, owner_user_id, run_visibility, instructions) values
  (pg_temp.id(40), pg_temp.id(10), 'ada', 'Ada', 'active', pg_temp.id(1), 'public', 'Test instructions'),
  (pg_temp.id(41), pg_temp.id(10), 'ben', 'Ben', 'active', pg_temp.id(1), 'public', 'Test instructions');
insert into api_clients (id, name) values (pg_temp.id(70), 'Buddy'), (pg_temp.id(170), 'Other');
insert into api_client_computers (id, client_id, mode, tenant_id, external_id) values
  (pg_temp.id(71), pg_temp.id(70), 'test', pg_temp.id(10), 'org_1');

-- ---------------------------------------------------------------------------
-- The event that says a turn ended carries the turn's usage.

create temp table posted as select client_post_message(pg_temp.id(71), 'grp_1', 'group', 'Shinjuku', 'm_1', 'u_42', 'Tanaka',
  '@ada @ben hello', now(), null, null, pg_temp.agents('ada', 'ben'), 'ja') as r;
insert into ids select 'ada', (r->'turns'->0->>'id')::uuid from posted;
insert into ids select 'ben', (r->'turns'->1->>'id')::uuid from posted;

create temp table claimed as select agent_turns_claim(10, 30, 4, pg_temp.id(10)) as r;
select is(agent_turn_delivered(pg_temp.t('ada'), array[(select (r->0->'inputs'->0->>'id')::uuid from claimed)], 120),
  'delivered', 'the first turn is delivered');
select pg_temp.put(pg_temp.t('ada'), pg_temp.id(81), 'thinking', 'working', false);
select pg_temp.put(pg_temp.t('ada'), pg_temp.id(81), 'the answer', 'done', true);

select pg_temp.used(pg_temp.t('ada'), 'openai/gpt-6.1-sol', 2700, 2100, 130, 0.00271);
select pg_temp.used(pg_temp.t('ada'), 'anthropic/claude-haiku-5-5', 500, 0, 20, 0.00006);
-- The agent computer repeats its report until it is answered: the first one stands.
select pg_temp.used(pg_temp.t('ada'), 'openai/gpt-6.1-sol', 999999, 0, 999999, 99);
select is((select input_tokens from client_turn_usage where turn_id = pg_temp.t('ada') and model = 'gpt-6.1-sol'), 2700::bigint,
  'a second report for a turn changes nothing');

select is((agent_turn_complete(pg_temp.t('ada'), 'done', null, null))->>'status', 'done', 'the turn ends');
select is((select array_agg(type order by seq) from client_events where turn_id = pg_temp.t('ada')),
  array['turn.started', 'turn.updated', 'turn.completed'], 'its three events are queued');
select ok((select bool_and(not (payload ? 'usage')) from client_events
  where turn_id = pg_temp.t('ada') and type in ('turn.started', 'turn.updated')), 'a reply in progress says nothing of usage');
create temp table ended as select payload from client_events where turn_id = pg_temp.t('ada') and type = 'turn.completed';
select is((select jsonb_array_length(payload->'usage') from ended), 2, 'the ending event has one usage row per model');
select is((select payload->'usage'->1->>'model' from ended), 'gpt-6.1-sol', 'rows come in a fixed order');
select is((select (payload->'usage'->1->>'input_tokens')::bigint from ended), 2700::bigint, 'with the input');
select is((select (payload->'usage'->1->>'cached_input_tokens')::bigint from ended), 2100::bigint, 'the cached input');
select is((select (payload->'usage'->1->>'cost_usd')::numeric from ended), 0.00271::numeric, 'and the cost');
select is((select payload->'message'->>'body' from ended), 'the answer', 'the reply is in the event as before');
select is((select (payload->'turn'->>'id')::uuid from ended), pg_temp.t('ada'), 'and so is the turn');

-- A turn nothing was reported for: the key is there, and null.
create temp table claimed2 as select agent_turns_claim(10, 30, 4, pg_temp.id(10)) as r;
select is(agent_turn_delivered(pg_temp.t('ben'), array[(select (r->0->'inputs'->0->>'id')::uuid from claimed2)], 120),
  'delivered', 'the second turn is delivered');
select pg_temp.put(pg_temp.t('ben'), pg_temp.id(82), 'hello', 'done', true);
select is((agent_turn_complete(pg_temp.t('ben'), 'failed', 'boom', 'This run did not finish'))->>'status', 'failed', 'it fails');
select ok((select payload ? 'usage' and payload->'usage' = 'null'::jsonb from client_events
  where turn_id = pg_temp.t('ben') and type = 'turn.failed'), 'a turn that reported nothing says usage is null');

-- ---------------------------------------------------------------------------
-- GET /usage.

delete from client_turn_usage;
-- 23:30 UTC on the 20th is the 21st in Tokyo.
select pg_temp.used(pg_temp.id(901), 'openai/gpt-6.1-sol', 1000, 400, 100, 0.002, 'u_1', 'ada', 'grp_1', '2026-11-20T23:30:00Z');
select pg_temp.used(pg_temp.id(901), 'anthropic/claude-haiku-5-5', 200, 0, 10, 0.0001, 'u_1', 'ada', 'grp_1', '2026-11-20T23:30:00Z');
select pg_temp.used(pg_temp.id(902), 'openai/gpt-6.1-sol', 3000, 3000, 50, 0.001, 'u_2', 'ben', 'grp_1', '2026-11-21T10:00:00Z');
select pg_temp.used(pg_temp.id(903), 'openai/gpt-6.1-sol', 500, 0, 5, 0.0005, 'u_1', 'ada', 'dm_9', '2026-11-22T10:00:00Z');
-- A model with no price, on a second agent computer, asked by nobody we kept.
select pg_temp.used(pg_temp.id(904), 'openai/gpt-9-new', 800, 0, 8, null, null, 'ada', 'grp_1', '2026-11-22T11:00:00Z', pg_temp.id(72));
-- Not this key's: the live side, and another client.
select pg_temp.used(pg_temp.id(905), 'openai/gpt-6.1-sol', 7777, 0, 7, 7, 'u_1', 'ada', 'grp_1', '2026-11-21T10:00:00Z', pg_temp.id(71), 'live');
select pg_temp.used(pg_temp.id(906), 'openai/gpt-6.1-sol', 8888, 0, 8, 8, 'u_1', 'ada', 'grp_1', '2026-11-21T10:00:00Z', pg_temp.id(171), 'test', pg_temp.id(170));
-- Before the stretch asked for.
select pg_temp.used(pg_temp.id(907), 'openai/gpt-6.1-sol', 9999, 0, 9, 9, 'u_1', 'ada', 'grp_1', '2026-10-01T10:00:00Z');

create temp table total as select * from pg_temp.summary();
select is((select count(*) from total), 3::bigint, 'the total has one row per model');
select is((select max(turns) from total), 4::bigint, 'and counts a reply once, however many models it used');
select is((select sum(input_tokens) from total), 5500::numeric, 'the input of this key''s replies in the stretch, and no other');
select is((select sum(cached_input_tokens) from total), 3400::numeric, 'the cached input');
select is((select cost_usd from total where model = 'gpt-6.1-sol'), 0.0035::numeric, 'a model''s cost is summed');
select ok((select cost_usd is null and unpriced_rows = 1 from total where model = 'gpt-9-new'), 'a model without a price has no cost, and says so');
select is((select bool_or(more) from total), false, 'nothing was left out');

create function pg_temp.keys(
  p_group text, p_timezone text default 'UTC', p_limit integer default 500
) returns text[] language sql stable as $$
  select array_agg(k order by first) from (
    select s.group_key as k, min(ord) as first
    from pg_temp.summary(p_group => p_group, p_timezone => p_timezone, p_limit => p_limit) with ordinality
      as s(group_key, turns, provider, model, input_tokens, cached_input_tokens, output_tokens, cost_usd, unpriced_rows, more, ord)
    group by s.group_key
  ) g;
$$;
select is(pg_temp.keys('day'), array['2026-11-20', '2026-11-21', '2026-11-22'], 'days come first to last');
select is(pg_temp.keys('day', 'Asia/Tokyo'), array['2026-11-21', '2026-11-22'], 'a day starts at midnight in the zone asked for');
select is(pg_temp.keys('agent'), array['ben', 'ada'], 'every other grouping comes largest first');
select is(pg_temp.keys('author'), array['u_2', 'u_1', ''], 'a reply nobody was kept for is counted under nobody');
select is(pg_temp.keys('model'), array['openai/gpt-6.1-sol', 'openai/gpt-9-new', 'anthropic/claude-haiku-5-5'], 'by model');
select is(pg_temp.keys('computer'), array[pg_temp.id(71)::text, pg_temp.id(72)::text], 'by agent computer');
select is(pg_temp.keys('conversation'),
  array[pg_temp.id(71)::text || ':grp_1', pg_temp.id(72)::text || ':grp_1', pg_temp.id(71)::text || ':dm_9'],
  'the same conversation id on two agent computers is two conversations');
select is(pg_temp.keys('agent', 'UTC', 1), array['ben'], 'a limit keeps the largest groups');

create function pg_temp.input(
  p_from timestamptz default '2026-11-01T00:00:00Z', p_to timestamptz default '2027-01-01T00:00:00Z',
  p_computer uuid default null, p_conversation text default null, p_agent text default null, p_author text default null,
  p_mode text default 'test', p_client uuid default pg_temp.id(70)
) returns numeric language sql stable as $$
  select coalesce(sum(s.input_tokens), 0)
  from pg_temp.summary(null, p_from, p_to, p_computer, p_conversation, p_agent, p_author, 'UTC', 500, p_mode, p_client) s;
$$;
select is(pg_temp.input(p_computer => pg_temp.id(72)), 800::numeric, 'narrowed to one agent computer');
select is(pg_temp.input(p_computer => pg_temp.id(71), p_conversation => 'dm_9'), 500::numeric, 'to one conversation');
select is(pg_temp.input(p_agent => 'ben'), 3000::numeric, 'to one agent');
select is(pg_temp.input(p_author => 'u_1'), 1700::numeric, 'to one author');
select is(pg_temp.input(p_from => '2026-11-22T00:00:00Z'), 1300::numeric, 'from is included');
select is(pg_temp.input(p_to => '2026-11-21T10:00:00Z'), 1200::numeric, 'to is not');
select is(pg_temp.input(p_mode => 'live'), 7777::numeric, 'a live key sees live usage only');
select is(pg_temp.input(p_client => pg_temp.id(170)), 8888::numeric, 'another client sees its own');
select is(pg_temp.input('2028-01-01T00:00:00Z', '2028-02-01T00:00:00Z'), 0::numeric, 'an empty stretch is empty');

-- ---------------------------------------------------------------------------
-- The ledger outlives the agent computer and goes with the client.

delete from tenants where id = pg_temp.id(10);
select is((select count(*) from agent_turns where tenant_id = pg_temp.id(10)), 0::bigint, 'the turns went with the agent computer');
select is((select count(*) from client_turn_usage where client_id = pg_temp.id(70)), 7::bigint, 'the usage stayed');
delete from api_clients where id = pg_temp.id(70);
select is((select count(*) from client_turn_usage where client_id = pg_temp.id(70)), 0::bigint, 'and went with the client');
select is((select count(*) from client_turn_usage), 1::bigint, 'another client''s usage is untouched');

-- Nobody but the service role reads it.
select ok(not has_table_privilege('authenticated', 'public.client_turn_usage', 'select'), 'a signed-in member cannot read the ledger');
select ok(not has_table_privilege('anon', 'public.client_turn_usage', 'select'), 'nor can a visitor');
select ok(not has_function_privilege('authenticated',
  'public.client_usage_summary(uuid, text, timestamptz, timestamptz, text, uuid, text, text, text, text, integer)', 'execute'),
  'a signed-in member cannot run the summary');

select * from finish();
rollback;
