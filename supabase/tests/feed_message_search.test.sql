begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
insert into auth.users (id) values (pg_temp.id(1)), (pg_temp.id(2)), (pg_temp.id(3));
insert into tenants (id, slug, name) values (pg_temp.id(10), 'search-one', 'Search one'), (pg_temp.id(11), 'search-two', 'Search two');
insert into tenant_members (tenant_id, user_id, role) values
  (pg_temp.id(10), pg_temp.id(1), 'owner'), (pg_temp.id(10), pg_temp.id(2), 'member'), (pg_temp.id(11), pg_temp.id(3), 'owner');
insert into feed_channels (id, tenant_id, slug, name, visibility, archived_at) values
  (pg_temp.id(20), pg_temp.id(10), 'search-public', 'Public', 'public', null),
  (pg_temp.id(21), pg_temp.id(10), 'search-private', 'Private', 'members', null),
  (pg_temp.id(22), pg_temp.id(11), 'search-other', 'Other', 'public', null),
  (pg_temp.id(23), pg_temp.id(10), 'search-archived', 'Archived', 'public', now());
insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, role) values
  (pg_temp.id(10), pg_temp.id(21), 'user', pg_temp.id(1), 'manager');
insert into agents (id, tenant_id, slug, name, instructions) values (pg_temp.id(90), pg_temp.id(10), 'search-agent', 'Search agent', 'Test agent');
insert into feed_messages (id, tenant_id, channel_id, author_id, body, created_at) values
  (pg_temp.id(30), pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), '入金 確認', '2026-09-20T01:00:00Z'),
  (pg_temp.id(31), pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), '入金確認が完了しました', '2026-09-20T02:00:00Z'),
  (pg_temp.id(32), pg_temp.id(10), pg_temp.id(20), pg_temp.id(2), '入金の状況を確認しました', '2026-09-20T03:00:00Z'),
  (pg_temp.id(33), pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), '入金のみ', '2026-09-20T04:00:00Z'),
  (pg_temp.id(34), pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), 'ｶﾞｲﾄﾞ ＡＢＣ １２３', '2026-09-20T05:00:00Z'),
  (pg_temp.id(35), pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), '売上_100% (予定) a-b OR', '2026-09-20T06:00:00Z'),
  (pg_temp.id(36), pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), '別の予定 売上X1000', '2026-09-20T07:00:00Z'),
  (pg_temp.id(37), pg_temp.id(10), pg_temp.id(20), pg_temp.id(2), '確認と入金', '2026-09-20T03:00:00Z'),
  (pg_temp.id(38), pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), 'ガイド ABC 123', '2026-09-20T04:00:00Z'),
  (pg_temp.id(40), pg_temp.id(10), pg_temp.id(21), pg_temp.id(1), '入金確認', '2026-09-20T09:00:00Z'),
  (pg_temp.id(41), pg_temp.id(11), pg_temp.id(22), pg_temp.id(3), '入金確認', '2026-09-20T09:00:00Z'),
  (pg_temp.id(42), pg_temp.id(10), pg_temp.id(23), pg_temp.id(1), '入金確認', '2026-09-20T09:00:00Z');
insert into feed_messages (id, tenant_id, channel_id, author_id, parent_id, body) values
  (pg_temp.id(43), pg_temp.id(10), pg_temp.id(20), pg_temp.id(2), pg_temp.id(33), '返信の検索');
insert into feed_messages (id, tenant_id, channel_id, author_id, agent_id, body) values
  (pg_temp.id(44), pg_temp.id(10), pg_temp.id(20), pg_temp.id(1), pg_temp.id(90), '報告');

create function pg_temp.search_ids(q text, u integer default 1, channels uuid[] default array[pg_temp.id(20)], tenant integer default 10)
returns uuid[] language sql as $$
  select coalesce(array_agg(id order by match_rank desc, created_at desc, id desc), '{}'::uuid[])
  from search_feed_messages(pg_temp.id(tenant), pg_temp.id(u), channels, q);
$$;

select is(pg_temp.search_ids('入金　確認'), array[pg_temp.id(30),pg_temp.id(31),pg_temp.id(37),pg_temp.id(32)], 'Japanese terms use AND, with phrases first and deterministic recency ties');
select is(pg_temp.search_ids('ガイド abc 123'), array[pg_temp.id(34),pg_temp.id(38)], 'half-width kana and full-width Latin letters/numbers normalize');
select is(pg_temp.search_ids('ｶﾞｲﾄﾞ ＡＢＣ １２３'), array[pg_temp.id(34),pg_temp.id(38)], 'normalization is symmetric for query and body');
select is(pg_temp.search_ids('返信'), array[pg_temp.id(43)], 'thread replies are searchable');
select ok(pg_temp.id(33) = any(pg_temp.search_ids('金')), 'one-character Japanese keywords match inside words');
select is(pg_temp.search_ids('売上_100%'), array[pg_temp.id(35)], 'SQL wildcard characters remain literal');
select is(pg_temp.search_ids('(予定'), array[pg_temp.id(35)], 'unbalanced parentheses remain literal and do not throw');
select is(pg_temp.search_ids('a-b OR'), array[pg_temp.id(35)], 'minus and OR are literal keywords, not query operators');
select is(pg_temp.search_ids('入金"'), '{}'::uuid[], 'unbalanced quotes are safe and literal');
select is(pg_temp.search_ids('　 '), '{}'::uuid[], 'blank queries never return all messages');
select is(pg_temp.search_ids(repeat('入',201)), '{}'::uuid[], 'overlong queries are bounded');
select is(pg_temp.search_ids('入金確認', 1, array[pg_temp.id(21)]), array[pg_temp.id(40)], 'members can search their private group');
select is(pg_temp.search_ids('入金確認', 2, array[pg_temp.id(21)]), '{}'::uuid[], 'nonmembers cannot search private groups even with their ids');
select is(pg_temp.search_ids('入金確認', 3), '{}'::uuid[], 'non-tenant members cannot search public groups');
select is(pg_temp.search_ids('入金確認', 1, array[pg_temp.id(22)]), '{}'::uuid[], 'cross-tenant group ids cannot leak results');
select is(pg_temp.search_ids('入金確認', 1, array[pg_temp.id(23)]), '{}'::uuid[], 'archived groups stay excluded');
select is(pg_temp.search_ids('入金確認', 1, '{}'::uuid[]), '{}'::uuid[], 'an empty group scope cannot broaden the search');
select is((select array_agg(id order by id) from search_feed_messages(pg_temp.id(10),pg_temp.id(1),array[pg_temp.id(20)],'入金 確認','user',pg_temp.id(2))), array[pg_temp.id(32),pg_temp.id(37)], 'author filters work with Japanese keyword search');
select is((select count(*) from search_feed_messages(pg_temp.id(10),pg_temp.id(1),array[pg_temp.id(20)],'報告','user',pg_temp.id(1))), 0::bigint, 'human author filter excludes agent messages sent on their behalf');
select is((select id from search_feed_messages(pg_temp.id(10),pg_temp.id(1),array[pg_temp.id(20)],'報告','agent',pg_temp.id(90))), pg_temp.id(44), 'agent author filter returns its messages');

create temp table first_page as select * from search_feed_messages(pg_temp.id(10),pg_temp.id(1),array[pg_temp.id(20)],'入金 確認',p_limit=>2);
select is((select count(*) from first_page), 2::bigint, 'page size is respected');
select is((select array_agg(id order by match_rank desc,created_at desc,id desc) from search_feed_messages(pg_temp.id(10),pg_temp.id(1),array[pg_temp.id(20)],'入金 確認',p_before_rank=>2,p_before=>'2026-09-20T02:00:00Z',p_before_id=>pg_temp.id(31))), array[pg_temp.id(37),pg_temp.id(32)], 'rank cursor returns newer lower-ranked matches without skipping them');
select is((select array_agg(id) from search_feed_messages(pg_temp.id(10),pg_temp.id(1),array[pg_temp.id(20)],'入金 確認',p_before_rank=>1,p_before=>'2026-09-20T03:00:00Z',p_before_id=>pg_temp.id(37))), array[pg_temp.id(32)], 'id tie-break prevents duplicates at the same timestamp');
select is((select count(*) from search_feed_messages(pg_temp.id(10),pg_temp.id(1),array[pg_temp.id(20)],'入金',p_before_rank=>1)), 0::bigint, 'partial cursors are rejected');

-- The same matches and ordering must survive either scan strategy.
set local enable_seqscan = off;
select is(pg_temp.search_ids('入金　確認'), array[pg_temp.id(30),pg_temp.id(31),pg_temp.id(37),pg_temp.id(32)], 'indexed Japanese search has the same ranking');
select is(pg_temp.search_ids('ガイド abc 123'), array[pg_temp.id(34),pg_temp.id(38)], 'indexed normalization has the same matches');
reset enable_seqscan;

delete from feed_channel_members where channel_id=pg_temp.id(21) and user_id=pg_temp.id(1);
select is(pg_temp.search_ids('入金確認', 1, array[pg_temp.id(21)]), '{}'::uuid[], 'revoking membership removes search access');
select ok(not has_function_privilege('authenticated', 'public.search_feed_messages(uuid,uuid,uuid[],text,text,uuid,integer,timestamptz,uuid,integer)', 'EXECUTE'), 'authenticated clients cannot impersonate the service RPC caller');
select ok(not has_function_privilege('anon', 'public.search_feed_messages(uuid,uuid,uuid[],text,text,uuid,integer,timestamptz,uuid,integer)', 'EXECUTE'), 'anonymous clients cannot use the search RPC');
select ok(has_function_privilege('service_role', 'public.search_feed_messages(uuid,uuid,uuid[],text,text,uuid,integer,timestamptz,uuid,integer)', 'EXECUTE'), 'the server can use the search RPC');
select ok(not has_schema_privilege('authenticated', 'feed_search', 'USAGE'), 'raw engine commands are not available to clients');
select ok(not has_schema_privilege('anon', 'feed_search', 'USAGE'), 'anonymous clients cannot invoke raw engine commands');
set local role service_role;
select is((select count(*) from search_feed_messages('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001',array['00000000-0000-4000-8000-000000000020'::uuid],'ガイド')), 2::bigint, 'search executes with the actual service role');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
set local enable_seqscan = off;
select is((select count(*) from feed_messages where channel_id='00000000-0000-4000-8000-000000000021' and body ilike '%入金%'), 0::bigint, 'direct indexed queries still obey private-group RLS');
reset role;
select * from finish();
rollback;
