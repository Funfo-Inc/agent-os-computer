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
create function pg_temp.post(p_message text, p_body text, p_agents jsonb, p_recent jsonb default null) returns jsonb
language sql as $$
  select client_post_message(pg_temp.id(71), 'grp_1', 'group', 'Shinjuku', p_message, 'u_42', 'Tanaka', p_body, now(),
    p_recent, null, p_agents, 'ja');
$$;
create function pg_temp.put(p_turn uuid, p_message uuid, p_body text, p_state text, p_final boolean) returns jsonb
language sql as $$
  select feed_agent_message_put(p_turn, p_message, p_body, jsonb_build_object('state', p_state), p_final, 120);
$$;
create temp table ids (name text primary key, id uuid);
create function pg_temp.t(p text) returns uuid language sql stable as $$ select id from ids where name = p $$;

insert into auth.users (id) values (pg_temp.id(1));
insert into tenants (id, slug, name) values (pg_temp.id(10), 'client-api-test', 'Client API test');
insert into tenant_members (tenant_id, user_id, role) values (pg_temp.id(10), pg_temp.id(1), 'owner');
insert into agents (id, tenant_id, slug, name, status, owner_user_id, run_visibility, instructions) values
  (pg_temp.id(40), pg_temp.id(10), 'ada', 'Ada', 'active', pg_temp.id(1), 'public', 'Test instructions'),
  (pg_temp.id(41), pg_temp.id(10), 'ben', 'Ben', 'active', pg_temp.id(1), 'public', 'Test instructions');
insert into feed_channels (id, tenant_id, slug, name, visibility, agent_engine) values
  (pg_temp.id(20), pg_temp.id(10), 'client-api-group', 'Group', 'public', 'turns');
insert into api_clients (id, name) values (pg_temp.id(70), 'Buddy');
insert into api_client_computers (id, client_id, mode, tenant_id, external_id) values
  (pg_temp.id(71), pg_temp.id(70), 'test', pg_temp.id(10), 'org_1');

-- A group turn still gets its key and its messages, and tells no client anything.
create temp table grouped as select feed_post_message(pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), pg_temp.id(31), null,
  '@ada hello', pg_temp.agents('ada'), 'en') as r;
insert into ids select 'group', id from agent_turns where surface = 'group';
select is((select conversation_key from agent_turns where id = pg_temp.t('group')), 'group:' || pg_temp.id(20)::text,
  'a group turn keeps its conversation key');
select is(jsonb_array_length(agent_turns_claim(10, 30, 4, pg_temp.id(10))), 1, 'the group turn is claimed');
select is(agent_turn_delivered(pg_temp.t('group'), array[pg_temp.id(31)], 120), 'delivered', 'the group turn is delivered');
select is((pg_temp.put(pg_temp.t('group'), pg_temp.id(33), 'hi', 'done', true))->>'ok', 'true', 'a group reply is written');
select is((select body from feed_messages where id = pg_temp.id(33)), 'hi', 'the group reply lands in the group');
select is((agent_turn_complete(pg_temp.t('group'), 'done', null, null))->>'status', 'done', 'the group turn ends');
select is((select count(*) from client_events), 0::bigint, 'a group turn queues nothing for a client');

-- A client's post: the conversation appears, and mentioned agents answer one at a time.
create temp table first as select pg_temp.post('m_1', '@ada @ben hello', pg_temp.agents('ada', 'ben'),
  '[{"id":"m_0","text":"earlier","author":{"id":"u_17","name":"Sato"}}]'::jsonb) as r;
insert into ids select 'conversation', (r->>'conversation_id')::uuid from first;
insert into ids select 'ada', id from agent_turns where surface = 'client' and agent_id = pg_temp.id(40);
insert into ids select 'ben', id from agent_turns where surface = 'client' and agent_id = pg_temp.id(41);
select is((select r->>'replayed' from first), 'false', 'a new message is not a replay');
select is((select jsonb_array_length(r->'turns') from first), 2, 'one turn per mentioned agent');
select is((select status from agent_turns where id = pg_temp.t('ada')), 'ready', 'the first agent is ready');
select is((select status from agent_turns where id = pg_temp.t('ben')), 'queued', 'the second agent waits its turn');
select is((select conversation_key from agent_turns where id = pg_temp.t('ada')), 'client:' || pg_temp.t('conversation')::text,
  'a client turn is keyed by its conversation');
select is((select requested_by from agent_turns where id = pg_temp.t('ada')), null::uuid, 'no member asked for a client turn');
select ok((select r->'message' ? 'recent' from first) is false, 'the answer does not echo the context back');
select is((select title from client_conversations where id = pg_temp.t('conversation')), 'Shinjuku', 'the conversation is created on first sight');

-- The same message id again starts nothing, whatever it says now.
select is((pg_temp.post('m_1', 'different text', pg_temp.agents('ada', 'ben')))->>'replayed', 'true', 'the same id is a replay');
select is((select count(*) from agent_turns where surface = 'client'), 2::bigint, 'a replay starts no turn');
select is((select body from client_messages where external_id = 'm_1'), '@ada @ben hello', 'a replay does not rewrite the message');

-- Delivery carries the client's own sender and context.
create temp table claimed as select agent_turns_claim(10, 30, 4, pg_temp.id(10)) as r;
select is((select jsonb_array_length(r) from claimed), 1, 'only the ready turn is delivered');
select is((select r->0->'conversation'->>'surface' from claimed), 'client', 'the delivery names the surface');
select is((select r->0->'inputs'->0->>'author_external_id' from claimed), 'u_42', 'the delivery names the client''s user');
select is((select r->0->'inputs'->0->'recent'->0->>'text' from claimed), 'earlier', 'the delivery carries the context');
insert into ids select 'input', (r->0->'inputs'->0->>'id')::uuid from claimed;
select is(agent_turn_delivered(pg_temp.t('ada'), array[pg_temp.t('input')], 120), 'delivered', 'the turn is delivered');
select is((select count(*) from client_events), 0::bigint, 'nothing is queued before the reply starts');

-- The reply: its first card starts the turn for the client, later frames fold into the latest.
select is((pg_temp.put(pg_temp.t('ada'), pg_temp.id(81), '', 'working', false))->>'ok', 'true', 'the first card is written');
select is((select string_agg(seq || ':' || type, ',' order by seq) from client_events), '1:turn.started', 'the first card is turn.started');
select is((pg_temp.put(pg_temp.t('ada'), pg_temp.id(81), 'one', 'working', false))->>'ok', 'true', 'a frame is written');
select is((pg_temp.put(pg_temp.t('ada'), pg_temp.id(81), 'one two', 'working', false))->>'ok', 'true', 'another frame is written');
select is((select string_agg(seq || ':' || type, ',' order by seq) from client_events), '1:turn.started,3:turn.updated',
  'waiting updates fold into the latest one');
select ok((select count(distinct id) = 2 from client_events), 'the two events have their own ids');
select is((select payload->'message'->>'body' from client_events where seq = 3), 'one two', 'the folded event carries the latest text');

-- Sending: nothing without an address, then in order, one at a time.
select is(jsonb_array_length(client_events_claim(10, 30, null)), 0, 'a client with no address is sent nothing');
update api_clients set webhook_url = 'https://example.invalid/hook' where id = pg_temp.id(70);
create temp table sending as select client_events_claim(10, 30, null) as r;
select is((select r->0->>'type' from sending), 'turn.started', 'the lowest number goes first');
select is(jsonb_array_length(client_events_claim(10, 30, null)), 0, 'the next waits for the one in flight');
select lives_ok($$select client_event_settle((select (r->0->>'id')::uuid from sending), true, null, null)$$, 'an accepted event is settled');
create temp table sending2 as select client_events_claim(10, 30, pg_temp.t('conversation')) as r;
select is((select (r->0->>'seq')::bigint from sending2), 3::bigint, 'then the next one');
select is((pg_temp.put(pg_temp.t('ada'), pg_temp.id(81), 'one two three', 'working', false))->>'ok', 'true', 'a frame lands mid-send');
select is((select string_agg(seq::text, ',' order by seq) from client_events), '1,3,4', 'an event being sent is not rewritten');
select is((select payload->'message'->>'body' from client_events where seq = 3), 'one two', 'it keeps what is being sent');
select lives_ok($$select client_event_settle((select (r->0->>'id')::uuid from sending2), false, 'HTTP 500', 3600)$$, 'a refused event is settled');
select is(jsonb_array_length(client_events_claim(10, 30, null)), 0, 'later events wait behind a retry');
select is((select attempts from client_events where seq = 3), 1, 'the failed try is counted');
update client_events set next_attempt_at = now() where seq = 3;
create temp table sending3 as select client_events_claim(10, 30, null) as r;
select lives_ok($$select client_event_settle((select (r->0->>'id')::uuid from sending3), false, 'HTTP 500', null)$$, 'giving up is settled');
select ok((select gave_up_at is not null from client_events where seq = 3), 'an event given up on is marked');
select is((select (r->0->>'seq')::bigint from (select client_events_claim(10, 30, null) as r) c), 4::bigint, 'giving up lets the next one through');

-- A second mention while the agent answers joins its turn.
create temp table second as select pg_temp.post('m_2', '@ada and last week?', pg_temp.agents('ada')) as r;
select is((select (r->'turns'->0->>'id')::uuid from second), pg_temp.t('ada'), 'a follow-up joins the live turn');
select is((select r->'turns'->0->>'joined' from second), 'true', 'and says so');

-- The reply finishes: the client is told, the late follow-up gets its own turn, and Ben is next.
select is((pg_temp.put(pg_temp.t('ada'), pg_temp.id(81), 'done', 'done', true))->>'ok', 'true', 'the last frame is written');
create temp table finished as select agent_turn_complete(pg_temp.t('ada'), 'done', null, null) as r;
insert into ids select 'carried', (r->>'carried')::uuid from finished;
select is((select r->>'status' from finished), 'done', 'the turn ends');
select ok(pg_temp.t('carried') is not null, 'the follow-up nobody read is carried into a new turn');
select is((select status from agent_turns where id = pg_temp.t('ben')), 'ready', 'the next agent is ready');
select is((select type from client_events order by seq desc limit 1), 'turn.completed', 'the ending is an event');
select is((select (payload->'message'->>'id')::uuid from client_events order by seq desc limit 1), pg_temp.id(81), 'with the reply it ended on');
select is((pg_temp.put(pg_temp.t('ada'), pg_temp.id(81), 'late', 'working', false))->>'ok', 'false', 'an ended turn takes no more writes');

-- A turn stopped before it wrote anything ends with no reply.
select is((agent_turn_cancel(pg_temp.t('ben')))->>'status', 'cancelled', 'a waiting turn can be stopped');
select is((select type from client_events order by seq desc limit 1), 'turn.cancelled', 'stopping is an event');
select ok((select payload->'message' = 'null'::jsonb from client_events order by seq desc limit 1), 'with no reply to show');

-- A turn that fails before it posts leaves one event, with the sentence for the reader.
create temp table before_failure as select count(*) as n from client_events;
select is(agent_turn_delivery_failed(pg_temp.t('carried'), 'agent computer answered 410', 15, 0, 'Ada could not be reached.'),
  'failed', 'a turn that cannot be delivered fails');
select is((select count(*) from client_events), (select n + 1 from before_failure), 'the failure is announced once');
select is((select type from client_events order by seq desc limit 1), 'turn.failed', 'as turn.failed');
select is((select payload->'message'->'card'->>'error' from client_events order by seq desc limit 1), 'Ada could not be reached.',
  'with the sentence for the reader');

-- A lost run: its card is sealed as interrupted, and the next run's first card is not a second start.
create temp table third as select pg_temp.post('m_3', '@ben again', pg_temp.agents('ben')) as r;
insert into ids select 'ben2', (r->'turns'->0->>'id')::uuid from third;
create temp table claimed3 as select agent_turns_claim(10, 30, 4, pg_temp.id(10)) as r;
insert into ids select 'input3', (r->0->'inputs'->0->>'id')::uuid from claimed3;
select is(agent_turn_delivered(pg_temp.t('ben2'), array[pg_temp.t('input3')], 120), 'delivered', 'the third turn is delivered');
select is((pg_temp.put(pg_temp.t('ben2'), pg_temp.id(82), 'half', 'working', false))->>'ok', 'true', 'it starts to answer');
select is(agent_turn_redeliver(pg_temp.t('ben2'), 2, 'lost', 'lost'), 'ready', 'a lost run is started over');
select is((select card->>'interrupted' from client_messages where id = pg_temp.id(82)), 'true', 'its card is sealed as interrupted');
select is(jsonb_array_length(agent_turns_claim(10, 30, 4, pg_temp.id(10))), 1, 'it is claimed again');
select is(agent_turn_delivered(pg_temp.t('ben2'), array[pg_temp.t('input3')], 120), 'delivered', 'and delivered again');
select is((pg_temp.put(pg_temp.t('ben2'), pg_temp.id(83), '', 'working', false))->>'ok', 'true', 'the new run writes a new card');
select is((select string_agg(type, ',' order by seq) from client_events where turn_id = pg_temp.t('ben2')),
  'turn.started,turn.updated,turn.updated', 'a turn starts once for the client');

-- A waiting update that is rewritten is a new event: a new id, and whoever held the old one settles nothing.
create temp table held as select id from client_events where message_id = pg_temp.id(83) and type = 'turn.updated';
update client_events set claimed_until = now() - interval '1 second' where id = (select id from held);
select is((pg_temp.put(pg_temp.t('ben2'), pg_temp.id(83), 'more', 'working', false))->>'ok', 'true', 'a frame lands after a claim ran out');
select is((select count(*) from client_events where id = (select id from held)), 0::bigint, 'the rewritten event has a new id');
select is((select count(*) from client_events where message_id = pg_temp.id(83) and type = 'turn.updated'), 1::bigint,
  'and is still one event');
select lives_ok($$select client_event_settle((select id from held), true, null, null)$$, 'a sender that held it too long may still report');
select ok((select delivered_at is null from client_events where message_id = pg_temp.id(83) and type = 'turn.updated'),
  'but what replaced it stays to be sent');

-- A reply written already finished (its earlier frames were lost) still starts the turn for the client.
create temp table fourth as select pg_temp.post('m_4', '@ada quick one', pg_temp.agents('ada')) as r;
insert into ids select 'ada4', (r->'turns'->0->>'id')::uuid from fourth;
create temp table claimed4 as select agent_turns_claim(10, 30, 4, pg_temp.id(10)) as r;
select is(agent_turn_delivered(pg_temp.t('ada4'), array[(select (r->0->'inputs'->0->>'id')::uuid from claimed4)], 120),
  'delivered', 'the fourth turn is delivered');
select is((pg_temp.put(pg_temp.t('ada4'), pg_temp.id(84), 'quick answer', 'done', true))->>'ok', 'true', 'its only write is final');
select is((select type from client_events where message_id = pg_temp.id(84)), 'turn.started', 'a first reply is turn.started whatever its state');
select is((agent_turn_complete(pg_temp.t('ada4'), 'done', null, null))->>'status', 'done', 'the fourth turn ends');

-- A later post can rename the conversation; the same title writes nothing.
create temp table renamed as select client_post_message(pg_temp.id(71), 'grp_1', 'group', 'Shinjuku East', 'm_5', 'u_42', 'Tanaka',
  '@ada renamed', now(), null, null, pg_temp.agents('ada'), 'ja') as r;
select is((select title from client_conversations where id = pg_temp.t('conversation')), 'Shinjuku East', 'a new title is kept');
select is((agent_turn_cancel((select (r->'turns'->0->>'id')::uuid from renamed)))->>'status', 'cancelled', 'the fifth turn is stopped');

-- Pruning keeps what a live turn still needs.
select ok(client_events_prune(now() + interval '1 day') > 0, 'old events and messages are pruned');
select is((select count(*) from client_events), 0::bigint, 'no event is left');
select is((select count(*) from client_messages), 3::bigint, 'the live turn keeps its message and its cards');

-- Deleting the agent computer removes everything of the client's on it.
select lives_ok($$delete from tenants where id = pg_temp.id(10)$$, 'an agent computer with client conversations can be deleted');
select is((select count(*) from client_conversations)
  + (select count(*) from client_messages) + (select count(*) from agent_turns where surface = 'client'), 0::bigint,
  'no conversation of the client''s is left on it');
select is((select status from api_client_computers where id = pg_temp.id(71)), 'deleted',
  'the client''s id for it stays, and says the agent computer is gone');
select is((select count(*) from api_clients where id = pg_temp.id(70)), 1::bigint, 'the client itself stays');

select * from finish();
rollback;
