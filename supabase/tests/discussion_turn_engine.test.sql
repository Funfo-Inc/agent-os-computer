begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(68);
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
create function pg_temp.agents(variadic slugs text[]) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'slug', a.slug) order by s.ord), '[]'::jsonb)
  from unnest(slugs) with ordinality as s(slug, ord) join public.agents a on a.slug = s.slug and a.tenant_id = pg_temp.id(10);
$$;
-- The live turn of an agent in a conversation.
create function pg_temp.live(p_key text, p_slug text) returns uuid language sql stable as $$
  select id from public.agent_turns
  where conversation_key = p_key and agent_slug = p_slug and status in ('queued', 'ready', 'delivered', 'working');
$$;

insert into auth.users (id) values (pg_temp.id(1)), (pg_temp.id(2)), (pg_temp.id(3));
insert into tenants (id, slug, name) values (pg_temp.id(10), 'discussion-turns-test', 'Discussion turns test');
insert into tenant_members (tenant_id, user_id, role) values
  (pg_temp.id(10), pg_temp.id(1), 'owner'), (pg_temp.id(10), pg_temp.id(2), 'member'), (pg_temp.id(10), pg_temp.id(3), 'member');
insert into agents (id, tenant_id, slug, name, status, owner_user_id, run_visibility, instructions) values
  (pg_temp.id(40), pg_temp.id(10), 'ada', 'Ada', 'active', pg_temp.id(1), 'private', 'Test instructions'),
  (pg_temp.id(41), pg_temp.id(10), 'ben', 'Ben', 'active', pg_temp.id(1), 'private', 'Test instructions'),
  (pg_temp.id(42), pg_temp.id(10), 'cal', 'Cal', 'active', pg_temp.id(1), 'private', 'Test instructions');
insert into task_projects (id, tenant_id, name, agent_engine) values
  (pg_temp.id(50), pg_temp.id(10), 'Turns project', 'turns'),
  (pg_temp.id(51), pg_temp.id(10), 'Legacy project', 'legacy');
insert into project_members (tenant_id, project_id, member_kind, user_id, role) values
  (pg_temp.id(10), pg_temp.id(50), 'user', pg_temp.id(2), 'contributor');
insert into project_topics (id, tenant_id, project_id, slug, name, is_default) values
  (pg_temp.id(60), pg_temp.id(10), pg_temp.id(50), 'general', 'general', true),
  (pg_temp.id(61), pg_temp.id(10), pg_temp.id(51), 'general', 'general', true);
insert into task_tickets (id, tenant_id, title, created_by, project_id, agent_engine) values
  (pg_temp.id(70), pg_temp.id(10), 'Own flag', pg_temp.id(1), null, 'turns'),
  (pg_temp.id(71), pg_temp.id(10), 'In a turns project', pg_temp.id(1), pg_temp.id(50), 'turns'),
  (pg_temp.id(72), pg_temp.id(10), 'Legacy', pg_temp.id(1), null, 'legacy'),
  (pg_temp.id(73), pg_temp.id(10), 'In a legacy project', pg_temp.id(1), pg_temp.id(51), 'turns');

-- Legacy conversations are untouched.
select ok(not private.ticket_turns_enabled(pg_temp.id(73)), 'a ticket in a project switched back to legacy stays legacy');
select ok((select agent_engine = 'turns' from task_projects where id = pg_temp.id(50)), 'the fixture project is on turns');
insert into project_comments (id, tenant_id, project_id, anchor_kind, anchor_ref, author_id, body)
  values (pg_temp.id(100), pg_temp.id(10), pg_temp.id(51), 'topic', pg_temp.id(61)::text, pg_temp.id(1), 'legacy hello');
insert into task_comments (id, tenant_id, ticket_id, author_id, body)
  values (pg_temp.id(101), pg_temp.id(10), pg_temp.id(72), pg_temp.id(1), 'legacy ticket hello');
select ok((select seq is null from project_comments where id = pg_temp.id(100)), 'legacy projects get no sequence numbers');
select ok((select seq is null from task_comments where id = pg_temp.id(101)), 'legacy tickets get no sequence numbers');
select is((select count(*) from discussion_events), 0::bigint, 'legacy conversations record no events');
select throws_ok($$select project_post_comment(pg_temp.id(10), pg_temp.id(51), 'topic', pg_temp.id(61)::text, pg_temp.id(1),
  null, null, 'hi', '[]'::jsonb, 'en')$$, 'P0001', 'project not found', 'only projects that opted in post through the turn engine');
select throws_ok($$select ticket_post_comment(pg_temp.id(10), pg_temp.id(72), pg_temp.id(1), null, null, 'hi', '[]'::jsonb, 'en')$$,
  'P0001', 'ticket not found', 'only tickets that opted in post through the turn engine');

-- A topic comment and its turns land together, one agent at a time.
create temp table posted as select project_post_comment(pg_temp.id(10), pg_temp.id(50), 'topic', pg_temp.id(60)::text,
  pg_temp.id(1), pg_temp.id(110), null, '@ada @ben hello', pg_temp.agents('ada', 'ben'), 'en') as r;
select is((select jsonb_array_length(r->'turns') from posted), 2, 'one turn per mentioned agent');
select is((select status from agent_turns where id = pg_temp.live('topic:' || pg_temp.id(60), 'ada')), 'ready', 'the first agent is ready');
select is((select status from agent_turns where id = pg_temp.live('topic:' || pg_temp.id(60), 'ben')), 'queued', 'the second waits its turn');
select is((select surface || '/' || anchor_kind from agent_turns where id = pg_temp.live('topic:' || pg_temp.id(60), 'ada')),
  'project/topic', 'the turn records its surface and anchor');
select ok((select seq is not null from project_comments where id = pg_temp.id(110)), 'comments in a turns project get a sequence number');
select is((select type from discussion_events where stream = 'project:' || pg_temp.id(50) order by seq limit 1),
  'message.created', 'the post is the project stream''s first event');
select is((select count(*) from discussion_events where stream = 'project:' || pg_temp.id(50) and type = 'turn.status'),
  2::bigint, 'each new turn is an event on the project stream');
select ok((select last_message_at is not null from project_topics where id = pg_temp.id(60)), 'the topic''s activity moves');

-- Replays.
select is((project_post_comment(pg_temp.id(10), pg_temp.id(50), 'topic', pg_temp.id(60)::text, pg_temp.id(1), pg_temp.id(110),
  null, '@ada @ben hello', pg_temp.agents('ada', 'ben'), 'en'))->>'replayed', 'true', 'a retried comment is replayed');
select is((select count(*) from agent_turns where surface = 'project'), 2::bigint, 'a replay starts no new turns');
select throws_ok($$select project_post_comment(pg_temp.id(10), pg_temp.id(50), 'topic', pg_temp.id(60)::text, pg_temp.id(1),
  pg_temp.id(110), null, 'different', '[]'::jsonb, 'en')$$, 'P0001', 'message id already used', 'a client id cannot be reused');

-- Each discussion is its own conversation; a follow-up joins the live turn.
select project_post_comment(pg_temp.id(10), pg_temp.id(50), 'page', 'notes/議事録.md', pg_temp.id(1), pg_temp.id(111), null,
  '@ada read this page', pg_temp.agents('ada'), 'en');
select is((select conversation_key from agent_turns where agent_slug = 'ada' and anchor_kind = 'page'),
  'artifact:' || pg_temp.id(50) || ':page:' || md5('notes/議事録.md'), 'a page discussion keys by a hash of its path');
select is((select count(*) from agent_turns where agent_slug = 'ada' and status = 'ready'), 2::bigint,
  'the same agent can answer in two discussions at once');
select is((project_post_comment(pg_temp.id(10), pg_temp.id(50), 'topic', pg_temp.id(60)::text, pg_temp.id(2), pg_temp.id(112),
  null, '@ada also this', pg_temp.agents('ada'), 'en'))->'turns'->0->>'joined', 'true', 'a follow-up joins the agent''s live turn');
select is((select count(*) from agent_turn_inputs where turn_id = pg_temp.live('topic:' || pg_temp.id(60), 'ada')), 2::bigint,
  'the live turn now answers both messages');
select throws_ok($$insert into agent_turns (tenant_id, surface, project_id, anchor_kind, anchor_ref, agent_id, agent_slug,
    trigger_message_id, status) values (pg_temp.id(10), 'project', pg_temp.id(50), 'topic', pg_temp.id(60)::text, pg_temp.id(40),
    'ada', pg_temp.id(110), 'ready')$$,
  '23505', null, 'one live turn per agent per conversation');

-- Delivery says where the turn happens.
create temp table claimed as select agent_turns_claim(10, 30, 10, pg_temp.id(10)) as r;
select is((select count(*) from claimed, jsonb_array_elements(r) d where d->'conversation'->>'surface' = 'project'), 2::bigint,
  'both ready project turns are claimed');
select ok((select bool_and(d->'channel' = 'null'::jsonb) from claimed, jsonb_array_elements(r) d), 'project deliveries carry no group');
select is((select d->'inputs'->0->>'anchor_kind' from claimed, jsonb_array_elements(r) d
  where d->'turn'->>'id' = pg_temp.live('topic:' || pg_temp.id(60), 'ada')::text), 'topic', 'inputs are project comments');
select is((select jsonb_array_length(d->'inputs') from claimed, jsonb_array_elements(r) d
  where d->'turn'->>'id' = pg_temp.live('topic:' || pg_temp.id(60), 'ada')::text), 2, 'a start carries every undelivered message');

-- The agent writes its card into the discussion.
select is(agent_turn_delivered(pg_temp.live('topic:' || pg_temp.id(60), 'ada'), array[pg_temp.id(110), pg_temp.id(112)], 120),
  'delivered', 'the start is delivered');
select is((feed_agent_message_put(pg_temp.live('topic:' || pg_temp.id(60), 'ada'), pg_temp.id(120), 'Work', '{"state":"working"}', false, 120))->>'ok',
  'true', 'a card frame is written');
select is((select status || '/' || anchor_kind || '/' || anchor_ref from project_comments where id = pg_temp.id(120)),
  'streaming/topic/' || pg_temp.id(60), 'the card lands in the same discussion, streaming');
select is((select card->>'requested_by' from project_comments where id = pg_temp.id(120)), pg_temp.id(1)::text,
  'the card records who asked, for Stop');
select is((feed_agent_message_put(pg_temp.live('topic:' || pg_temp.id(60), 'ada'), pg_temp.id(120), 'Done', '{"state":"done"}', true, 120))->'message'->>'status',
  'complete', 'the final frame completes the card');
create temp table ada_topic as select pg_temp.live('topic:' || pg_temp.id(60), 'ada') as id;
select is((agent_turn_complete((select id from ada_topic), 'done', null, null))->'promoted'->>0,
  pg_temp.live('topic:' || pg_temp.id(60), 'ben')::text, 'finishing promotes the next agent in line');

-- A reply that names a colleague brings it in, one level deep.
select is((agent_turn_chain((select id from ada_topic), 'Over to <@a:cal|Cal>', pg_temp.agents('cal')))->'turns'->0->>'mention_depth',
  '1', 'a reply''s mention starts a depth-1 turn');
select is((select trigger_message_id from agent_turns where agent_slug = 'cal'), pg_temp.id(120), 'the reply is what the colleague answers');
select is((select requested_by from agent_turns where agent_slug = 'cal'), pg_temp.id(1), 'on the authority of the person who asked');
select is((select body from project_comments where id = pg_temp.id(120)), 'Over to <@a:cal|Cal>', 'the reply''s mentions become tokens');
select throws_ok($$select agent_turn_chain(pg_temp.live('topic:' || pg_temp.id(60), 'ben'), null, '[]'::jsonb)$$,
  'P0001', 'turn cannot hand off', 'only a finished project reply hands off');

-- Tickets.
create temp table ticket_posted as select ticket_post_comment(pg_temp.id(10), pg_temp.id(70), pg_temp.id(1), pg_temp.id(130),
  null, '@ada look', pg_temp.agents('ada'), 'en') as r;
select is((select conversation_key from agent_turns where id = pg_temp.live('ticket:' || pg_temp.id(70), 'ada')),
  'ticket:' || pg_temp.id(70), 'a ticket is its own conversation');
select ok((select seq is not null from task_comments where id = pg_temp.id(130)), 'ticket comments get a sequence number');
select is((select count(*) from discussion_events where stream = 'ticket:' || pg_temp.id(70)), 2::bigint,
  'the ticket stream records the comment and the turn');
select is((ticket_post_comment(pg_temp.id(10), pg_temp.id(71), pg_temp.id(1), null, null, '@ben hi', pg_temp.agents('ben'),
  'en'))->'turns'->0->>'surface', 'ticket', 'a ticket in a turns project uses the turn engine');
select is(agent_turn_delivery_failed(pg_temp.live('ticket:' || pg_temp.id(70), 'ada'), 'unsupported', 15, 0,
  'Ada can''t answer here yet'), 'failed', 'a delivery that can''t succeed fails the turn');
select is((select status || '/' || body from task_comments where turn_id = (select id from agent_turns where ticket_id = pg_temp.id(70)
  and agent_slug = 'ada')), 'failed/Ada can''t answer here yet', 'the failure is a note in the ticket');
select is((select card->>'state' from task_comments where turn_id = (select id from agent_turns where ticket_id = pg_temp.id(70)
  and agent_slug = 'ada')), 'failed', 'the failure note is a failed card');
select is((agent_turn_retry((select id from agent_turns where ticket_id = pg_temp.id(70) and agent_slug = 'ada'),
  pg_temp.id(1)))->>'status', 'ready', 'Retry answers the ticket''s messages again');
select throws_ok($$select agent_turn_retry((select id from agent_turns where ticket_id = pg_temp.id(70) and status = 'failed'), null)$$,
  'P0001', 'agent is busy in this group', 'Retry waits while the agent has a live turn there');

-- Redirect race and lost runs on the project surface.
select agent_turn_delivered(pg_temp.live('artifact:' || pg_temp.id(50) || ':page:' || md5('notes/議事録.md'), 'ada'), array[pg_temp.id(111)], 120);
create temp table ada_page as select pg_temp.live('artifact:' || pg_temp.id(50) || ':page:' || md5('notes/議事録.md'), 'ada') as id;
select feed_agent_message_put((select id from ada_page), pg_temp.id(121), 'Reading', '{"state":"working"}', false, 120);
select project_post_comment(pg_temp.id(10), pg_temp.id(50), 'page', 'notes/議事録.md', pg_temp.id(2), pg_temp.id(113), null,
  '@ada and the summary', pg_temp.agents('ada'), 'en');
create temp table split_turn as select agent_turn_split((select id from ada_page), pg_temp.id(113), 120) as id;
select is((select status from agent_turns where id = (select id from ada_page)), 'done', 'a split ends the old turn');
select is((select status || '/' || conversation_key from agent_turns where id = (select id from split_turn)),
  'working/artifact:' || pg_temp.id(50) || ':page:' || md5('notes/議事録.md'), 'the late follow-up gets a working turn in the same discussion');
select is((select status from project_comments where id = pg_temp.id(121)), 'complete', 'the old turn''s card is closed');
select feed_agent_message_put((select id from split_turn), pg_temp.id(122), 'Summary', '{"state":"working"}', false, 120);
select is(agent_turn_redeliver((select id from split_turn), 2, 'lost', null), 'ready', 'a lost run is redelivered');
select is((select status || '/' || (card->>'interrupted') from project_comments where id = pg_temp.id(122)), 'failed/true',
  'its streaming card is sealed as interrupted');
select is((select count(*) from agent_turn_inputs where turn_id = (select id from split_turn) and delivered_at is null), 1::bigint,
  'the redelivery sends the follow-up again');

-- Groups keep their behavior and key.
insert into feed_channels (id, tenant_id, slug, name, visibility, agent_engine) values
  (pg_temp.id(20), pg_temp.id(10), 'turns-group', 'Turns', 'public', 'turns');
select feed_post_message(pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), pg_temp.id(140), null, '@ada hi', pg_temp.agents('ada'), 'en');
select is((select conversation_key from agent_turns where channel_id = pg_temp.id(20)), 'group:' || pg_temp.id(20),
  'a group turn keys by its group');
select is((select count(*) from feed_events where channel_id = pg_temp.id(20) and type = 'turn.status'), 1::bigint,
  'group turns still note on the group''s own log');

-- Who can see what.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000003';
select is((select count(*) from discussion_events where project_id = pg_temp.id(50)), 0::bigint, 'non-members cannot read a project''s events');
select ok(not private.can_read_discussion_topic('project:' || pg_temp.id(50)::text), 'non-members cannot join the project''s topic');
select ok(not private.can_read_discussion_topic('ticket:' || pg_temp.id(70)::text), 'people off a ticket cannot join its topic');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
select ok((select count(*) from discussion_events where project_id = pg_temp.id(50)) > 0, 'project members read its events');
select ok(private.can_read_discussion_topic('project:' || pg_temp.id(50)::text), 'project members can join its topic');
select is((select count(*) from discussion_events where ticket_id = pg_temp.id(70)), 0::bigint, 'project membership is not ticket access');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
select ok(private.can_read_discussion_topic('ticket:' || pg_temp.id(70)::text), 'the ticket''s creator can join its topic');
select ok(not private.can_read_discussion_topic('project:not-a-uuid'), 'a malformed topic is refused');
select ok(not has_function_privilege('authenticated', 'public.project_post_comment(uuid,uuid,text,text,uuid,uuid,uuid,text,jsonb,text)', 'EXECUTE'),
  'clients cannot post through the turn engine directly');
reset role;

-- Cleanup paths.
select ok(discussion_events_prune(now() + interval '1 day') > 0, 'old discussion events can be pruned');
select lives_ok($$delete from task_tickets where id = pg_temp.id(70)$$, 'a turns ticket can be deleted');
select lives_ok($$delete from task_projects where id = pg_temp.id(50)$$, 'a turns project can be deleted');
select lives_ok($$delete from tenants where id = pg_temp.id(10)$$, 'a tenant with discussion turns can be deleted');
select * from finish();
rollback;
