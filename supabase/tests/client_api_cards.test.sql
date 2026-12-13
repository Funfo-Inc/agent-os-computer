begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
create function pg_temp.link(p_id integer, p_message integer, p_index integer, p_by text) returns uuid language sql as $$
  insert into client_card_links
    (id, client_id, client_computer_id, tenant_id, conversation_id, message_id, request_index, kind, target, agent_id,
     token_hash, opened_by, opened_by_name, expires_at)
    values (pg_temp.id(p_id), pg_temp.id(70), pg_temp.id(71), pg_temp.id(10), pg_temp.id(80), pg_temp.id(p_message), p_index,
      'connection', 'gws', pg_temp.id(40), 'hash-' || p_id, p_by, 'Tanaka', now() + interval '15 minutes')
    returning id;
$$;

insert into auth.users (id) values (pg_temp.id(1));
insert into tenants (id, slug, name) values (pg_temp.id(10), 'client-cards-test', 'Client cards test');
insert into agents (id, tenant_id, slug, name, status, owner_user_id, run_visibility, instructions) values
  (pg_temp.id(40), pg_temp.id(10), 'gina', 'Gina', 'active', pg_temp.id(1), 'public', 'Test instructions');
insert into api_clients (id, name) values (pg_temp.id(70), 'Buddy');
insert into api_client_computers (id, client_id, mode, tenant_id, external_id) values
  (pg_temp.id(71), pg_temp.id(70), 'test', pg_temp.id(10), 'org_1');
insert into client_conversations (id, tenant_id, client_computer_id, external_id, kind, last_seq) values
  (pg_temp.id(80), pg_temp.id(10), pg_temp.id(71), 'grp_1', 'group', 4);
insert into client_messages (id, tenant_id, conversation_id, agent_id, body, status, card, turn_id) values
  (pg_temp.id(90), pg_temp.id(10), pg_temp.id(80), pg_temp.id(40), 'I need your calendar.', 'complete',
   '{"state":"done","requests":[{"kind":"connection","lane":"gws","note":"to read the calendar"},{"kind":"connection","lane":"freee","note":null}]}'::jsonb,
   pg_temp.id(95));

-- Writing the reply queued its own event. Start the count from a known place.
delete from client_events;
update client_conversations set last_seq = 4 where id = pg_temp.id(80);

-- Two people open the same card: two links.
select pg_temp.link(101, 90, 0, 'u_1');
select pg_temp.link(102, 90, 0, 'u_2');
select pg_temp.link(103, 90, 1, 'u_1');

-- One sign-in at a time per agent and account.
select is(client_card_start(pg_temp.id(101)), 'started', 'the first person goes on to sign in');
select ok((select started_at is not null from client_card_links where id = pg_temp.id(101)), 'and the link says so');
select is(client_card_start(pg_temp.id(101)), 'started', 'the same link again: a person whose sign-in tab was lost');
select is(client_card_start(pg_temp.id(102)), 'busy', 'a second person waits: starting would wipe what the first one finishes');
select ok((select started_at is null from client_card_links where id = pg_temp.id(102)), 'and has started nothing');
select pg_temp.link(104, 90, 0, 'u_1');
select is(client_card_start(pg_temp.id(104)), 'started', 'the first person, starting over from a new link, does not wait for themselves');
select pg_temp.link(105, 90, 0, null);
select is(client_card_start(pg_temp.id(105)), 'busy', 'a press with nobody named waits like anybody else');
-- A different account of the same agent is its own queue.
update client_card_links set target = 'freee' where id = pg_temp.id(103);
select is(client_card_start(pg_temp.id(103)), 'started', 'another account of the same agent is not held up');
-- An abandoned sign-in stops holding the others up after fifteen minutes.
update client_card_links set started_at = now() - interval '16 minutes' where id in (pg_temp.id(101), pg_temp.id(104));
select is(client_card_start(pg_temp.id(102)), 'started', 'after fifteen minutes the next person may go on');
update client_card_links set expires_at = now() - interval '1 second' where id = pg_temp.id(105);
select is(client_card_start(pg_temp.id(105)), 'expired', 'a link that ran out starts nothing');
select throws_ok($$select client_card_start('00000000-0000-4000-8000-000000000999')$$, 'P0001', 'card link not found', 'an unknown link starts nothing');
delete from client_card_links where id in (pg_temp.id(104), pg_temp.id(105));
update client_card_links set target = 'gws', started_at = null where id = pg_temp.id(103);

-- The first to find the account connected settles the card and tells the client, once.
create temp table first as select client_card_settle(pg_temp.id(101), 'tanaka@example.com') as r;
select is((select r->>'settled' from first), 'true', 'the first link settles the card');
select is((select (r->>'seq')::bigint from first), 5::bigint, 'with the conversation''s next event number');
select is((select last_seq from client_conversations where id = pg_temp.id(80)), 5::bigint, 'which the conversation now holds');
select is((select count(*) from client_events where type = 'card.completed'), 1::bigint, 'one event is queued');
select is((select payload->'card'->>'target' from client_events where type = 'card.completed'), 'gws', 'it names the service');
select is((select payload->'card'->>'account' from client_events where type = 'card.completed'), 'tanaka@example.com', 'the account');
select is((select payload->'card'->>'opened_by' from client_events where type = 'card.completed'), 'u_1', 'who opened the link');
select is((select (payload->'card'->>'index')::integer from client_events where type = 'card.completed'), 0, 'which card of the reply');
select is((select payload->'card'->>'turn_id' from client_events where type = 'card.completed'), pg_temp.id(95)::text, 'and the turn it was under');
select is((select message_id from client_events where type = 'card.completed'), pg_temp.id(90), 'the event belongs to the reply');
select ok((select settled_at is not null and winner from client_card_links where id = pg_temp.id(101)), 'the link is marked as the one that settled it');
select ok((select told_agent_at is null from client_card_links where id = pg_temp.id(101)), 'and the agent is still to be told');
select is(client_card_start(pg_temp.id(101)), 'settled', 'a settled link starts nothing');

-- The same link again, and the other person's link: nothing more is said.
select is(client_card_settle(pg_temp.id(101), 'tanaka@example.com')->>'settled', 'false', 'the same link settles nothing twice');
select is(client_card_settle(pg_temp.id(102), 'sato@example.com')->>'settled', 'false', 'a second link of a settled card settles nothing');
select ok((select settled_at is not null and not winner from client_card_links where id = pg_temp.id(102)), 'but is closed with it, and is not the one the agent is told about');
select is((select count(*) from client_events where type = 'card.completed'), 1::bigint, 'still one event');
select is((select last_seq from client_conversations where id = pg_temp.id(80)), 5::bigint, 'and no number was used up');

-- Another card under the same reply is its own card.
select is(client_card_settle(pg_temp.id(103), null)->>'settled', 'true', 'the reply''s other card settles by itself');
select is((select count(*) from client_events where type = 'card.completed'), 2::bigint, 'with its own event');
select is((select payload->'card'->'account' from client_events where type = 'card.completed' and seq = 6), 'null'::jsonb, 'an account nobody named is null');

select throws_ok($$select client_card_settle('00000000-0000-4000-8000-000000000999', null)$$, 'P0001', 'card link not found', 'an unknown link settles nothing');
select throws_ok($$insert into client_card_links (client_id, client_computer_id, tenant_id, conversation_id, message_id, request_index, kind, target, agent_id, token_hash, expires_at)
  values ('00000000-0000-4000-8000-000000000070', '00000000-0000-4000-8000-000000000071', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000080', '00000000-0000-4000-8000-000000000090', 0, 'connection', 'gws', '00000000-0000-4000-8000-000000000040', 'hash-101', now())$$,
  '23505', null, 'a token is one link''s');

-- A reply that is pruned takes its links with it.
delete from client_messages where id = pg_temp.id(90);
select is((select count(*) from client_card_links), 0::bigint, 'links go with their reply');

select * from finish();
rollback;
