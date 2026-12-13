begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(18);
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
insert into auth.users (id) values (pg_temp.id(1)), (pg_temp.id(2)), (pg_temp.id(3));
insert into tenants (id, slug, name) values (pg_temp.id(10), 'feed-test-one', 'Test one'), (pg_temp.id(11), 'feed-test-two', 'Test two');
insert into tenant_members (tenant_id, user_id, role) values
  (pg_temp.id(10), pg_temp.id(1), 'owner'), (pg_temp.id(10), pg_temp.id(2), 'member'), (pg_temp.id(11), pg_temp.id(3), 'owner');
insert into feed_channels (id, tenant_id, slug, name, visibility) values
  (pg_temp.id(20), pg_temp.id(10), 'test-public', 'Public', 'public'),
  (pg_temp.id(21), pg_temp.id(10), 'test-private', 'Private', 'members'),
  (pg_temp.id(22), pg_temp.id(11), 'test-other', 'Other', 'public');
insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, role) values
  (pg_temp.id(10), pg_temp.id(21), 'user', pg_temp.id(1), 'manager');

insert into feed_messages (id, tenant_id, channel_id, author_id, body, created_at) values
  (pg_temp.id(30), pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), 'Root 売上_100%', '2026-09-24T01:00:00Z'),
  (pg_temp.id(31), pg_temp.id(10), pg_temp.id(20), pg_temp.id(2), 'Newest root', '2026-09-24T03:00:00Z'),
  (pg_temp.id(32), pg_temp.id(10), pg_temp.id(21), pg_temp.id(1), 'Private root', '2026-09-24T01:00:00Z');
insert into feed_messages (id, tenant_id, channel_id, author_id, parent_id, body, created_at) values
  (pg_temp.id(33), pg_temp.id(10), pg_temp.id(20), pg_temp.id(2), pg_temp.id(30), 'Reply', '2026-09-24T02:00:00Z');

select ok((select has_unread from feed_navigation_state(pg_temp.id(10), pg_temp.id(1), array[pg_temp.id(20)])), 'new roots and replies are unread');
select mark_feed_visible(pg_temp.id(10), pg_temp.id(1), pg_temp.id(20), pg_temp.id(31));
select ok((select has_unread from feed_navigation_state(pg_temp.id(10), pg_temp.id(1), array[pg_temp.id(20)])), 'reading the group does not read the thread');
select is((select count(*) from feed_thread_read_state), 0::bigint, 'group reads do not create a reply cursor');
select mark_feed_visible(pg_temp.id(10), pg_temp.id(1), pg_temp.id(20), pg_temp.id(30));
select is((select last_read_at from feed_read_state where channel_id = pg_temp.id(20) and user_id = pg_temp.id(1)), '2026-09-24T03:00:00Z'::timestamptz, 'late group acknowledgements cannot rewind the cursor');
select mark_feed_visible(pg_temp.id(10), pg_temp.id(1), pg_temp.id(20), pg_temp.id(33), pg_temp.id(30));
select ok(not (select has_unread from feed_navigation_state(pg_temp.id(10), pg_temp.id(1), array[pg_temp.id(20)])), 'reading the reply clears the remaining unread');
select throws_ok('select mark_feed_visible(pg_temp.id(10), pg_temp.id(1), pg_temp.id(21), pg_temp.id(31))', 'P0001', 'message not found', 'a different group cannot advance the read cursor');
select throws_ok('select mark_feed_visible(pg_temp.id(10), pg_temp.id(1), pg_temp.id(20), pg_temp.id(33), pg_temp.id(31))', 'P0001', 'message not found', 'a different thread cannot advance the reply cursor');
select is((select count(*) from feed_thread_inbox(pg_temp.id(10), pg_temp.id(1), array[pg_temp.id(20)])), 1::bigint, 'root author sees participating thread');
select is((select count(*) from feed_thread_inbox(pg_temp.id(10), pg_temp.id(2), array[pg_temp.id(20)])), 1::bigint, 'reply author sees participating thread');
select is((select count(*) from feed_thread_inbox(pg_temp.id(11), pg_temp.id(3), array[pg_temp.id(20)])), 0::bigint, 'thread inbox stays tenant scoped');
select is((select count(*) from feed_thread_inbox(pg_temp.id(10), pg_temp.id(1), array[pg_temp.id(20)], '2026-09-24T02:00:00Z', pg_temp.id(30))), 0::bigint, 'thread cursor does not repeat the previous result');

create temp table revision_before as select * from feed_activity;
update feed_messages set body = 'Private edited' where id = pg_temp.id(32);
select ok((select a.revision > b.revision from feed_activity a join revision_before b using(tenant_id,user_id) where a.tenant_id=pg_temp.id(10) and a.user_id=pg_temp.id(1)), 'private edits invalidate members');
select is((select a.revision from feed_activity a where a.tenant_id=pg_temp.id(10) and a.user_id=pg_temp.id(2)), (select b.revision from revision_before b where b.tenant_id=pg_temp.id(10) and b.user_id=pg_temp.id(2)), 'private edits do not invalidate nonmembers');
truncate revision_before;
insert into revision_before select * from feed_activity;
delete from feed_channel_members where channel_id=pg_temp.id(21) and user_id=pg_temp.id(1);
select ok((select a.revision > b.revision from feed_activity a join revision_before b using(tenant_id,user_id) where a.tenant_id=pg_temp.id(10) and a.user_id=pg_temp.id(1)), 'revocation invalidates the removed member');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
select is((select count(*) from feed_messages where channel_id=pg_temp.id(21)), 0::bigint, 'removed member cannot read private messages through RLS');
select is((select count(*) from feed_activity where user_id <> pg_temp.id(1)), 0::bigint, 'live events are visible only to their reader');
select ok(not has_function_privilege('authenticated', 'public.mark_feed_visible(uuid,uuid,uuid,uuid,uuid)', 'EXECUTE'), 'clients cannot call service-only read RPC');
reset role;
insert into feed_notification_preferences (channel_id,user_id,tenant_id,mode) values (pg_temp.id(20),pg_temp.id(1),pg_temp.id(10),'mute');
select is((select notification_mode from feed_navigation_state(pg_temp.id(10),pg_temp.id(1),array[pg_temp.id(20)])), 'mute', 'group notification preference is returned to navigation');
select * from finish();
rollback;
