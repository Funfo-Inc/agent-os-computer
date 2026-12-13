begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(88);
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
create function pg_temp.agents(variadic slugs text[]) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'slug', a.slug) order by s.ord), '[]'::jsonb)
  from unnest(slugs) with ordinality as s(slug, ord) join public.agents a on a.slug = s.slug and a.tenant_id = pg_temp.id(10);
$$;
create temp table ids (name text primary key, id uuid);
create function pg_temp.t(p text) returns uuid language sql stable as $$ select id from ids where name = p $$;

insert into auth.users (id) values (pg_temp.id(1)), (pg_temp.id(2)), (pg_temp.id(3));
insert into tenants (id, slug, name) values (pg_temp.id(10), 'turns-test', 'Turns test');
insert into tenant_members (tenant_id, user_id, role) values
  (pg_temp.id(10), pg_temp.id(1), 'owner'), (pg_temp.id(10), pg_temp.id(2), 'member'), (pg_temp.id(10), pg_temp.id(3), 'member');
insert into agents (id, tenant_id, slug, name, status, owner_user_id, run_visibility, instructions) values
  (pg_temp.id(40), pg_temp.id(10), 'ada', 'Ada', 'active', pg_temp.id(1), 'private', 'Test instructions'),
  (pg_temp.id(41), pg_temp.id(10), 'ben', 'Ben', 'active', pg_temp.id(1), 'private', 'Test instructions');
insert into feed_channels (id, tenant_id, slug, name, visibility, agent_engine) values
  (pg_temp.id(20), pg_temp.id(10), 'turns-group', 'Turns', 'members', 'turns'),
  (pg_temp.id(21), pg_temp.id(10), 'legacy-group', 'Legacy', 'public', 'legacy');
insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, role) values
  (pg_temp.id(10), pg_temp.id(20), 'user', pg_temp.id(1), 'manager'),
  (pg_temp.id(10), pg_temp.id(20), 'user', pg_temp.id(2), 'member');

-- Legacy groups are untouched.
insert into feed_messages (id, tenant_id, channel_id, author_id, body)
  values (pg_temp.id(30), pg_temp.id(10), pg_temp.id(21), pg_temp.id(1), 'legacy hello');
select ok((select seq is null from feed_messages where id = pg_temp.id(30)), 'legacy groups get no sequence numbers');
select is((select count(*) from feed_events where channel_id = pg_temp.id(21)), 0::bigint, 'legacy groups record no events');
select throws_ok($$select feed_post_message(pg_temp.id(10), pg_temp.id(21), pg_temp.id(1), null, null, 'hi', '[]'::jsonb, 'en')$$,
  'P0001', 'group not found', 'the turn engine only posts into groups that opted in');

-- A post and its turns land together; mentioned agents answer one at a time.
create temp table posted as select feed_post_message(pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), pg_temp.id(31), null,
  '@ada @ben hello', pg_temp.agents('ada', 'ben'), 'en') as r;
insert into ids select 'ada1', id from agent_turns where agent_id = pg_temp.id(40);
insert into ids select 'ben1', id from agent_turns where agent_id = pg_temp.id(41);
select is((select jsonb_array_length(r->'turns') from posted), 2, 'one turn per mentioned agent');
select is((select status from agent_turns where id = pg_temp.t('ada1')), 'ready', 'the first agent is ready');
select is((select status from agent_turns where id = pg_temp.t('ben1')), 'queued', 'the second agent waits its turn');
select is((select after_turn_id from agent_turns where id = pg_temp.t('ben1')), pg_temp.t('ada1'), 'the second agent waits for the first');
select ok((select seq is not null from feed_messages where id = pg_temp.id(31)), 'messages in a turns group get a sequence number');
select is((select type from feed_events where channel_id = pg_temp.id(20) order by seq limit 1), 'message.created', 'the post is the first event');
select is((select count(*) from feed_events where channel_id = pg_temp.id(20) and type = 'turn.status'), 2::bigint, 'each new turn is an event');

-- A retried post is a replay, not a second message.
select is((feed_post_message(pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), pg_temp.id(31), null,
  '@ada @ben hello', pg_temp.agents('ada', 'ben'), 'en'))->>'replayed', 'true', 'a retried post is replayed');
select is((select count(*) from agent_turns), 2::bigint, 'a replay starts no new turns');
select throws_ok($$select feed_post_message(pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), pg_temp.id(31), null, 'different', '[]'::jsonb, 'en')$$,
  'P0001', 'message id already used', 'a message id cannot be reused for different text');

-- Claiming: starts are admitted per tenant, and a claim is exclusive.
select is(jsonb_array_length(agent_turns_claim(10, 30, 0, pg_temp.id(10))), 0, 'starts wait while the tenant is at capacity');
create temp table claimed as select agent_turns_claim(10, 30, 4, pg_temp.id(10)) as r;
select is((select jsonb_array_length(r) from claimed), 1, 'only the ready turn is claimed');
select is((select r->0->'turn'->>'agent_slug' from claimed), 'ada', 'the first agent is claimed');
select is((select r->0->'inputs'->0->>'id' from claimed), pg_temp.id(31)::text, 'a start carries the message that started it');
select is(jsonb_array_length(agent_turns_claim(10, 30, 4, pg_temp.id(10))), 0, 'a claimed turn is not claimed twice');
select is(agent_turn_delivered(pg_temp.t('ada1'), array[pg_temp.id(31)], 120), 'delivered', 'delivery leases the turn');
select ok((select lease_until > now() and attempts = 1 and claimed_until is null from agent_turns where id = pg_temp.t('ada1')),
  'a delivered turn holds a lease');

-- The live card: frames stream into one message without bumping unread state.
create temp table activity_pre_card as select * from feed_activity where tenant_id = pg_temp.id(10);
select is((feed_agent_message_put(pg_temp.t('ada1'), pg_temp.id(50), 'Thinking', '{"steps":["Searching"]}'::jsonb, false, 120))->>'ok',
  'true', 'the agent posts its card');
select is((select coalesce(sum(revision), 0) from feed_activity where tenant_id = pg_temp.id(10)),
  (select coalesce(sum(revision), 0) from activity_pre_card), 'a card''s first post does not light the unread dot');
select is((select card->>'requested_by' from feed_messages where id = pg_temp.id(50)), pg_temp.id(1)::text,
  'the stored card carries who asked, for Stop');
select is((select status from feed_messages where id = pg_temp.id(50)), 'streaming', 'the card is streaming');
select is((select status from agent_turns where id = pg_temp.t('ada1')), 'working', 'the first frame marks the turn working');
select ok((select parent_id is null from feed_messages where id = pg_temp.id(50)), 'a group-level mention is answered at the top level');
create temp table activity_before as select * from feed_activity where tenant_id = pg_temp.id(10);
select lives_ok($$select feed_agent_message_put(pg_temp.t('ada1'), pg_temp.id(50), 'Thinking more', '{"steps":["Searching","Reading"]}'::jsonb, false, 120)$$,
  'the agent rewrites its card');
select is((select sum(revision) from feed_activity where tenant_id = pg_temp.id(10)), (select sum(revision) from activity_before),
  'card frames do not bump unread activity');
select is((select type from feed_events where message_id = pg_temp.id(50) order by seq desc limit 1), 'message.updated', 'each frame is an event');
select is((select seq from feed_messages where id = pg_temp.id(50)), (select max(seq) from feed_events where message_id = pg_temp.id(50)),
  'a message carries the sequence number of its latest change');
select is(agent_turn_heartbeat(pg_temp.t('ada1'), 120), 'working', 'a heartbeat keeps a working turn alive');

-- A follow-up mention redirects the running turn instead of queuing another.
create temp table followed as select feed_post_message(pg_temp.id(10), pg_temp.id(20), pg_temp.id(2), pg_temp.id(32), null,
  '@ada actually use Q3', pg_temp.agents('ada'), 'en') as r;
select is((select (r->'turns'->0->>'joined')::boolean from followed), true, 'a follow-up joins the running turn');
select is((select count(*) from agent_turns where agent_id = pg_temp.id(40)), 1::bigint, 'a follow-up starts no second turn');
create temp table steer as select agent_turns_claim(10, 30, 4, pg_temp.id(10)) as r;
select is((select jsonb_array_length(r->0->'inputs') from steer), 1, 'only the undelivered follow-up is sent');
select is((select r->0->'inputs'->0->>'id' from steer), pg_temp.id(32)::text, 'the follow-up goes to the running turn');
select is(agent_turn_delivered(pg_temp.t('ada1'), array[pg_temp.id(32)], 120), 'working', 'a redirect leaves the turn working');

-- Completing hands on to the next agent and carries late follow-ups forward.
select lives_ok($$select feed_post_message(pg_temp.id(10), pg_temp.id(20), pg_temp.id(2), pg_temp.id(33), null,
  '@ada and one more', pg_temp.agents('ada'), 'en')$$, 'a late follow-up joins too');
create temp table done as select agent_turn_complete(pg_temp.t('ada1'), 'done', null, null) as r;
insert into ids select 'ada2', (r->>'carried')::uuid from done;
select is((select status from agent_turns where id = pg_temp.t('ada1')), 'done', 'the turn is done');
select is((select status from feed_messages where id = pg_temp.id(50)), 'complete', 'its card stops streaming');
select is((select status from agent_turns where id = pg_temp.t('ben1')), 'ready', 'the next agent in line is ready');
select ok(pg_temp.t('ada2') is not null, 'a follow-up too late for the run gets its own turn');
select is((select status from agent_turns where id = pg_temp.t('ada2')), 'ready', 'the carried turn is ready');
select is((select message_id from agent_turn_inputs where turn_id = pg_temp.t('ada2')), pg_temp.id(33), 'the carried turn answers the late follow-up');
select is((feed_agent_message_put(pg_temp.t('ada1'), pg_temp.id(51), 'late', null, true, 120))->>'ok', 'false',
  'an ended turn takes no more cards');
select is((agent_turn_complete(pg_temp.t('ada1'), 'failed', 'boom', null))->>'changed', 'false', 'ending an ended turn changes nothing');

-- A follow-up that found the thread idle started a new run: split it off.
select lives_ok($$select agent_turns_claim(10, 30, 4, pg_temp.id(10))$$, 'the next starts are claimed');
select is(agent_turn_delivered(pg_temp.t('ada2'), array[pg_temp.id(33)], 120), 'delivered', 'the carried turn is delivered');
select lives_ok($$select feed_post_message(pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), pg_temp.id(34), null,
  '@ada wait', pg_temp.agents('ada'), 'en')$$, 'a follow-up joins the carried turn');
insert into ids select 'ada3', agent_turn_split(pg_temp.t('ada2'), pg_temp.id(34), 120);
select is((select status from agent_turns where id = pg_temp.t('ada2')), 'done', 'a split ends the old turn');
select is((select status from agent_turns where id = pg_temp.t('ada3')), 'working', 'the woken run has a working turn');
select is((select turn_id from agent_turn_inputs where message_id = pg_temp.id(34)), pg_temp.t('ada3'), 'the follow-up moved to the new turn');
select throws_ok($$insert into agent_turns (tenant_id, channel_id, agent_id, agent_slug, trigger_message_id, status)
  values (pg_temp.id(10), pg_temp.id(20), pg_temp.id(40), 'ada', pg_temp.id(34), 'ready')$$,
  '23505', null, 'an agent has at most one live turn per group');

-- A silent agent computer: the lease runs out and the turn starts over.
select is(agent_turn_delivered(pg_temp.t('ben1'), array[pg_temp.id(31)], 120), 'delivered', 'the second agent is delivered');
select lives_ok($$select feed_agent_message_put(pg_temp.t('ben1'), pg_temp.id(52), 'half', null, false, 120)$$, 'the second agent starts a card');
update agent_turns set lease_until = now() - interval '1 minute' where id = pg_temp.t('ben1');
create temp table expired as select agent_turns_claim_expired(10, 30) as r;
select is((select jsonb_array_length(r) from expired), 1, 'an expired lease is claimed for a probe');
select is((select r->0->>'id' from expired), pg_temp.t('ben1')::text, 'only the quiet turn is probed');
select is(agent_turn_redeliver(pg_temp.t('ben1'), 3, 'lost', 'Ben could not finish'), 'ready', 'a lost run is delivered again');
select is((select status from feed_messages where id = pg_temp.id(52)), 'failed', 'the lost run''s card is sealed');
select ok((select (card->>'interrupted')::boolean from feed_messages where id = pg_temp.id(52)), 'the sealed card says it was interrupted');
select ok((select bool_and(delivered_at is null) from agent_turn_inputs where turn_id = pg_temp.t('ben1')), 'its messages are delivered again');
update agent_turns set status = 'working', redeliveries = 3, claimed_until = null where id = pg_temp.t('ben1');
select is(agent_turn_redeliver(pg_temp.t('ben1'), 3, 'lost', 'Ben could not finish'), 'failed', 'a turn lost too often fails');

-- An unreachable agent computer: back off, then fail with a visible note.
select lives_ok($$select feed_post_message(pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), pg_temp.id(35), null,
  '@ben again', pg_temp.agents('ben'), 'en')$$, 'mention the second agent again');
insert into ids select 'ben2', id from agent_turns where agent_id = pg_temp.id(41) and status = 'ready';
select is(agent_turn_delivery_failed(pg_temp.t('ben2'), 'unreachable', 15, 2, 'Ben could not be reached'), 'ready', 'a failed delivery backs off');
select ok((select next_attempt_at > now() from agent_turns where id = pg_temp.t('ben2')), 'the retry waits');
select is(agent_turn_delivery_failed(pg_temp.t('ben2'), 'unreachable', 15, 2, 'Ben could not be reached'), 'failed',
  'delivery gives up after the last attempt');
select is((select status from feed_messages where turn_id = pg_temp.t('ben2')), 'failed', 'a failed turn leaves a visible note');
select is((select body from feed_messages where turn_id = pg_temp.t('ben2')), 'Ben could not be reached', 'the note says what happened');
select is((agent_turn_cancel(pg_temp.t('ada3')))->>'status', 'cancelled', 'Stop ends a working turn');
select is((agent_turn_retry(pg_temp.t('ada3'), '00000000-0000-4000-8000-000000000001'))->>'status', 'ready',
  'Retry answers a stopped turn''s messages with a new turn');
select ok((select count(*) from agent_turn_inputs i join agent_turns t on t.id = i.turn_id
  where t.status = 'ready' and t.channel_id = pg_temp.id(20) and i.delivered_at is null) > 0,
  'the retried turn carries the same messages, undelivered');
select throws_ok($$select agent_turn_retry(pg_temp.t('ada3'), '00000000-0000-4000-8000-000000000001')$$,
  'agent is busy in this group', 'a second Retry waits while the agent has a live turn in the group');
select throws_ok($$select agent_turn_retry((select id from agent_turns where status = 'ready' and channel_id = pg_temp.id(20) limit 1), null)$$,
  'turn is not retryable', 'only an ended turn can be retried');

-- A run writing for a turn the platform still has as ready (the delivery's answer was lost) has it.
select is(agent_turn_heartbeat((select id from agent_turns where agent_id = pg_temp.id(40) and status = 'ready'), 120), 'working',
  'a heartbeat adopts a ready turn the agent computer is already running');
select ok(not exists (select 1 from agent_turn_inputs i join agent_turns t on t.id = i.turn_id
  where t.agent_id = pg_temp.id(40) and t.status = 'working' and i.delivered_at is null), 'its messages count as delivered');

-- An agent's own post that mentions another agent starts turns, on the authority of the person behind it.
insert into feed_messages (id, tenant_id, channel_id, agent_id, body)
  values (pg_temp.id(60), pg_temp.id(10), pg_temp.id(20), pg_temp.id(40), '@ben please follow up');
create temp table agent_post as select feed_message_turns(pg_temp.id(60), pg_temp.agents('ben'), pg_temp.id(1), 'en') as r;
select is((select jsonb_array_length(r) from agent_post), 1, 'the mentioned agent gets a turn');
select is((select (r->0->>'requested_by')::uuid from agent_post), pg_temp.id(1), 'the turn rides the person behind the post');
select ok((select exists (select 1 from agent_turn_inputs where message_id = pg_temp.id(60))), 'the post is the turn''s input');
select throws_ok($$select feed_message_turns(pg_temp.id(30), pg_temp.agents('ben'), pg_temp.id(1), 'en')$$,
  'message not found', 'a legacy group''s message starts no turns');

-- Who can see what.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000003';
select is((select count(*) from feed_events where channel_id = pg_temp.id(20)), 0::bigint, 'non-members cannot read a members-only group''s events');
select ok(not private.can_read_feed_group_topic('group:' || pg_temp.id(20)::text), 'non-members cannot join the group''s live topic');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
select ok((select count(*) from feed_events where channel_id = pg_temp.id(20)) > 0, 'members read the group''s events');
select ok(private.can_read_feed_group_topic('group:' || pg_temp.id(20)::text), 'members can join the group''s live topic');
select ok(not private.can_read_feed_group_topic('group:not-a-uuid'), 'a malformed topic is refused');
select ok(not has_function_privilege('authenticated', 'public.feed_post_message(uuid,uuid,uuid,uuid,uuid,text,jsonb,text)', 'EXECUTE'),
  'clients cannot post through the turn engine directly');
select ok(not has_table_privilege('authenticated', 'public.agent_turns', 'SELECT'), 'clients cannot read turns');
reset role;

-- Cleanup paths.
select ok(feed_events_prune(now() + interval '1 day') > 0, 'old events can be pruned');
select lives_ok($$delete from feed_channels where id = pg_temp.id(20)$$, 'a turns group can be deleted');
select lives_ok($$delete from tenants where id = pg_temp.id(10)$$, 'a tenant with turns can be deleted');
select * from finish();
rollback;
