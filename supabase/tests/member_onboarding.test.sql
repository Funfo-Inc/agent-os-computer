begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
insert into auth.users (id) values (pg_temp.id(1)), (pg_temp.id(2)), (pg_temp.id(3));
insert into tenants (id, slug, name) values (pg_temp.id(10), 'onboarding-policy-test', 'Policy test');
insert into tenant_members (tenant_id, user_id, role) values
  (pg_temp.id(10), pg_temp.id(1), 'member'), (pg_temp.id(10), pg_temp.id(2), 'admin'), (pg_temp.id(10), pg_temp.id(3), 'member');
insert into agents (id, tenant_id, slug, name, status, owner_user_id, run_visibility, instructions) values
  (pg_temp.id(30), pg_temp.id(10), 'ordinary', 'Private assistant', 'active', pg_temp.id(1), 'private', 'Test instructions'),
  (pg_temp.id(31), pg_temp.id(10), 'am', 'Agent Manager', 'active', pg_temp.id(1), 'private', 'Test instructions'),
  (pg_temp.id(32), pg_temp.id(10), 'pm', 'Project Manager', 'active', pg_temp.id(1), 'private', 'Test instructions'),
  (pg_temp.id(33), pg_temp.id(10), 'outsider', 'Other assistant', 'active', pg_temp.id(2), 'private', 'Test instructions');
insert into feed_channels (id, tenant_id, slug, name, visibility) values
  (pg_temp.id(20), pg_temp.id(10), 'ordinary-private', 'Private', 'members'),
  (pg_temp.id(21), pg_temp.id(10), 'ordinary-public', 'Public', 'public');
insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, role) values
  (pg_temp.id(10), pg_temp.id(20), 'user', pg_temp.id(1), 'manager');
select lives_ok($$insert into feed_channel_members (tenant_id, channel_id, member_kind, agent_slug, role)
  values (pg_temp.id(10), pg_temp.id(20), 'agent', 'ordinary', 'member')$$, 'an owner may add a private agent to a group they are in');
select lives_ok($$insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, role)
  values (pg_temp.id(10), pg_temp.id(20), 'user', pg_temp.id(2), 'member')$$, 'with the owner in the group, a person with no grant of their own may join');
-- Without its owner in the group, a private agent still needs every person to hold a grant.
insert into feed_channels (id, tenant_id, slug, name, visibility) values (pg_temp.id(23), pg_temp.id(10), 'ownerless-private', 'Ownerless', 'members');
insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, role) values
  (pg_temp.id(10), pg_temp.id(23), 'user', pg_temp.id(3), 'manager');
select throws_ok($$insert into feed_channel_members (tenant_id, channel_id, member_kind, agent_slug, role)
  values (pg_temp.id(10), pg_temp.id(23), 'agent', 'ordinary', 'member')$$, 'P0001',
  'Share private agents with every group member before changing the group audience', 'a private agent stays out of a group without its owner or a grant');
insert into agent_members (tenant_id, agent_id, user_id, role) values (pg_temp.id(10), pg_temp.id(30), pg_temp.id(3), 'editor');
select lives_ok($$insert into feed_channel_members (tenant_id, channel_id, member_kind, agent_slug, role)
  values (pg_temp.id(10), pg_temp.id(23), 'agent', 'ordinary', 'member')$$, 'an existing editor grant for every person lets it join without its owner');
select throws_ok($$insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, role)
  values (pg_temp.id(10), pg_temp.id(23), 'user', pg_temp.id(2), 'member')$$, 'P0001',
  'Share private agents with every group member before changing the group audience', 'an unshared person cannot be added while the owner is not in the group');
select lives_ok($$delete from feed_channel_members where channel_id = pg_temp.id(20) and user_id = pg_temp.id(1)$$,
  'the owner may leave the group');
select is((select count(*) from feed_channel_members where channel_id = pg_temp.id(20) and agent_slug = 'ordinary'), 1::bigint,
  'the owner leaving retains the explicit roster choice; point-of-use authorization makes it inert');
select throws_ok($$insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, role)
  values (pg_temp.id(10), pg_temp.id(20), 'user', pg_temp.id(3), 'member')$$, 'P0001',
  'Share private agents with every group member before changing the group audience', 'once the owner has left, the group cannot grow around their agent');
insert into agent_members (tenant_id, agent_id, user_id, role) values (pg_temp.id(10), pg_temp.id(30), pg_temp.id(2), 'runner');
select lives_ok($$insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, role)
  values (pg_temp.id(10), pg_temp.id(23), 'user', pg_temp.id(2), 'member')$$, 'an existing runner grant permits the second person');
select throws_ok($$insert into feed_channel_members (tenant_id, channel_id, member_kind, agent_slug, role)
  values (pg_temp.id(10), pg_temp.id(21), 'agent', 'ordinary', 'member')$$, 'P0001',
  'Share private agents with every group member before changing the group audience', 'private agents never join public groups');
select lives_ok($$delete from agent_members where agent_id = pg_temp.id(30) and user_id = pg_temp.id(2)$$,
  'group membership never prevents an owner revoking a grant');
select is((select count(*) from feed_channel_members where channel_id = pg_temp.id(23) and agent_slug = 'ordinary'), 1::bigint,
  'revocation retains the explicit roster choice; point-of-use authorization makes it inert');
select throws_ok($$update feed_channels set visibility = 'public' where id = pg_temp.id(20)$$, 'P0001',
  'Group visibility is fixed when the group is created', 'members-only history cannot become public');

select is((select count(*) from member_onboardings where tenant_id = pg_temp.id(10)), 3::bigint, 'membership creation durably records a pending onboarding intent');
update member_onboardings set id = pg_temp.id(40), channel_id = pg_temp.id(22), project_id = pg_temp.id(50), agent_manager_slug = 'am', project_manager_slug = 'pm'
  where tenant_id = pg_temp.id(10) and user_id = pg_temp.id(1);
select throws_ok($$update member_onboardings set agent_manager_slug = 'outsider' where tenant_id = pg_temp.id(10) and user_id = pg_temp.id(3)$$, 'P0001',
  'Personal onboarding requires private agents owned exclusively by this member', 'a guessed manager slug never grants another member access');
insert into feed_channels (id, tenant_id, slug, name, visibility, created_by, onboarding_owner_user_id)
  values (pg_temp.id(22), pg_temp.id(10), 'welcome-private', 'Welcome', 'members', pg_temp.id(1), pg_temp.id(1));
insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, agent_slug, role) values
  (pg_temp.id(10), pg_temp.id(22), 'user', pg_temp.id(1), null, 'manager'),
  (pg_temp.id(10), pg_temp.id(22), 'agent', null, 'am', 'member'),
  (pg_temp.id(10), pg_temp.id(22), 'agent', null, 'pm', 'member');
select throws_ok($$insert into feed_channel_members (tenant_id, channel_id, member_kind, user_id, role)
  values (pg_temp.id(10), pg_temp.id(22), 'user', pg_temp.id(2), 'member')$$, 'P0001',
  'The personal onboarding group has a fixed membership', 'onboarding group cannot add another human');
select throws_ok($$delete from feed_channel_members where channel_id = pg_temp.id(22) and agent_slug = 'am'$$, 'P0001',
  'The personal onboarding group has a fixed membership', 'onboarding managers cannot leave the protected group');
select throws_ok($$update feed_channels set onboarding_owner_user_id = null where id = pg_temp.id(22)$$, 'P0001',
  'The personal onboarding group audience cannot change', 'the onboarding marker cannot be removed');
select throws_ok($$insert into agent_members (tenant_id, agent_id, user_id, role)
  values (pg_temp.id(10), pg_temp.id(31), pg_temp.id(2), 'runner')$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared', 'bound manager cannot be shared');
select throws_ok($$update agents set run_visibility = 'public' where id = pg_temp.id(31)$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'bound manager cannot become public');
select throws_ok($$update agents set owner_user_id = pg_temp.id(2) where id = pg_temp.id(31)$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'bound manager cannot change owner');
select throws_ok($$update agents set cloneable = true where id = pg_temp.id(31)$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'bound manager cannot enable cloning');

-- The agent-list read mirrors runtime configuration in one bulk upsert. Its
-- INSERT candidate omits the private ownership columns, while DO UPDATE only
-- changes runtime configuration. Both trigger phases must enforce the right row.
select lives_ok($$insert into agents (tenant_id, slug, name, description, model, instructions, tool_names, mcp_client_ids, skill_names, subagent_slugs, "skillsFormat", status)
  values
    (pg_temp.id(10), 'am', 'Updated Agent Manager', 'Mirrored description', 'test-model', 'Updated instructions', array['group_read'], '{}'::text[], '{}'::text[], '{}'::text[], 'xml', 'active'),
    (pg_temp.id(10), 'pm', 'Updated Project Manager', 'Mirrored description', 'test-model', 'Updated instructions', array['group_read'], '{}'::text[], '{}'::text[], '{}'::text[], 'xml', 'active')
  on conflict (tenant_id, slug) do update set
    name = excluded.name, description = excluded.description, model = excluded.model,
    instructions = excluded.instructions, tool_names = excluded.tool_names,
    mcp_client_ids = excluded.mcp_client_ids, skill_names = excluded.skill_names,
    subagent_slugs = excluded.subagent_slugs, "skillsFormat" = excluded."skillsFormat", status = excluded.status$$,
  'bulk runtime mirror can update both bound managers without specifying privacy columns');
select is((select name from agents where id = pg_temp.id(31)), 'Updated Agent Manager', 'runtime mirror updates the existing manager configuration');
select is((select count(*) from agents where tenant_id = pg_temp.id(10) and slug in ('am', 'pm')), 2::bigint, 'runtime mirror preserves manager row identities');
select is((select count(*) from agents where id in (pg_temp.id(31), pg_temp.id(32)) and owner_user_id = pg_temp.id(1) and run_visibility = 'private' and not coalesce(cloneable, false)),
  2::bigint, 'runtime mirror preserves both managers private ownership and cloning settings');
select throws_ok($$insert into agents (tenant_id, slug, name, instructions, run_visibility)
  values (pg_temp.id(10), 'am', 'Public manager', 'Test', 'public')
  on conflict (tenant_id, slug) do update set run_visibility = excluded.run_visibility$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'upsert cannot make a bound manager public');
select throws_ok($$insert into agents (tenant_id, slug, name, instructions, owner_user_id)
  values (pg_temp.id(10), 'am', 'Transferred manager', 'Test', pg_temp.id(2))
  on conflict (tenant_id, slug) do update set owner_user_id = excluded.owner_user_id$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'upsert cannot transfer a bound manager');
select throws_ok($$insert into agents (tenant_id, slug, name, instructions, cloneable)
  values (pg_temp.id(10), 'am', 'Cloneable manager', 'Test', true)
  on conflict (tenant_id, slug) do update set cloneable = excluded.cloneable$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'upsert cannot enable cloning of a bound manager');
select throws_ok($$insert into agents (tenant_id, slug, name, instructions)
  values (pg_temp.id(10), 'am', 'Moved manager', 'Test')
  on conflict (tenant_id, slug) do update set slug = 'moved-am'$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'upsert cannot move a bound manager to another slug');
select throws_ok($$insert into agents (tenant_id, slug, name, instructions)
  values (pg_temp.id(10), 'am', 'Default ownership manager', 'Test')
  on conflict (tenant_id, slug) do update set owner_user_id = excluded.owner_user_id, run_visibility = excluded.run_visibility$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'upsert cannot apply default public unowned values to a bound manager');
select is((select name from agents where id = pg_temp.id(31)), 'Updated Agent Manager', 'rejected upserts leave existing manager configuration intact');

insert into task_projects (id, tenant_id, name, created_by) values (pg_temp.id(50), pg_temp.id(10), 'Personal budget', pg_temp.id(1));
insert into project_members (tenant_id, project_id, member_kind, user_id, agent_slug, role) values
  (pg_temp.id(10), pg_temp.id(50), 'user', pg_temp.id(1), null, 'owner'),
  (pg_temp.id(10), pg_temp.id(50), 'agent', null, 'am', 'viewer'),
  (pg_temp.id(10), pg_temp.id(50), 'agent', null, 'pm', 'contributor');
select throws_ok($$insert into project_members (tenant_id, project_id, member_kind, user_id, role)
  values (pg_temp.id(10), pg_temp.id(50), 'user', pg_temp.id(2), 'viewer')$$, 'P0001',
  'The personal onboarding project has a fixed audience', 'onboarding project cannot add another human');
select throws_ok($$update project_members set role = 'owner' where project_id = pg_temp.id(50) and agent_slug = 'pm'$$, 'P0001',
  'The personal onboarding project has a fixed audience', 'the project manager cannot acquire owner rights');

insert into drive_objects (id, tenant_id, owner_user_id, filename, origin, visibility, status, onboarding_id, onboarding_agent_slugs, r2_bucket, r2_key)
  values (pg_temp.id(60), pg_temp.id(10), pg_temp.id(1), 'budget.xlsx', 'agent_generated', 'user', 'ready', pg_temp.id(40), array['am', 'pm'], 'test-bucket', 'test/budget.xlsx');
select throws_ok($$update drive_objects set onboarding_id = null where id = pg_temp.id(60)$$, 'P0001',
  'Personal onboarding files cannot be reassigned or shared', 'protected file cannot lose its privacy marker');
select throws_ok($$update drive_objects set visibility = 'tenant' where id = pg_temp.id(60)$$, 'P0001',
  'Personal onboarding files must remain private to their owner and bound agents', 'protected file cannot become tenant-visible');
insert into feed_messages (tenant_id, channel_id, agent_id, body, onboarding_key) values
  (pg_temp.id(10), pg_temp.id(22), pg_temp.id(31), 'Welcome', 'welcome') on conflict(channel_id, onboarding_key) do nothing;
insert into feed_messages (tenant_id, channel_id, agent_id, body, onboarding_key) values
  (pg_temp.id(10), pg_temp.id(22), pg_temp.id(31), 'Welcome again', 'welcome') on conflict(channel_id, onboarding_key) do nothing;
select is((select count(*) from feed_messages where channel_id = pg_temp.id(22)), 1::bigint, 'welcome message has a durable retry key');

select throws_ok($$select replace_agent_member_grants(pg_temp.id(10), pg_temp.id(30), '[{"user_id":"00000000-0000-4000-8000-000000000099","role":"runner"}]')$$,
  'P0001', 'Every grantee must be an agent computer member with a valid access role', 'grant replacement rejects an outsider atomically');
select is((select count(*) from agent_members where agent_id = pg_temp.id(30) and user_id = pg_temp.id(3)), 1::bigint,
  'failed replacement preserves existing grants');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
select is((select count(*) from member_onboardings where user_id = pg_temp.id(1)), 0::bigint, 'tenant admin cannot read someone else onboarding record');
select is((select count(*) from feed_channels where id = pg_temp.id(22)), 0::bigint, 'tenant admin cannot read personal group');
select is((select count(*) from feed_messages where channel_id = pg_temp.id(22)), 0::bigint, 'tenant admin cannot read personal messages');
select is((select count(*) from task_projects where id = pg_temp.id(50)), 0::bigint, 'tenant admin cannot read personal project');
select is((select count(*) from drive_objects where id = pg_temp.id(60)), 0::bigint, 'tenant admin cannot read personal file');
select ok(not has_function_privilege('authenticated', 'public.replace_agent_member_grants(uuid,uuid,jsonb)', 'EXECUTE'), 'grant replacement is service-only');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
select is((select count(*) from member_onboardings), 1::bigint, 'member can read own onboarding state');
select is((select count(*) from feed_messages where channel_id = pg_temp.id(22)), 1::bigint, 'member can read own group messages');
select is((select count(*) from task_projects where id = pg_temp.id(50)), 1::bigint, 'member can read own project');
select is((select count(*) from drive_objects where id = pg_temp.id(60)), 1::bigint, 'member can read own file');
reset role;
insert into auth.users (id, raw_user_meta_data, is_anonymous) values
  (pg_temp.id(4), '{"embed":{"visitor":true}}', false),
  (pg_temp.id(5), '{}', true),
  (pg_temp.id(6), '{"locale":"zh-CN"}', false),
  (pg_temp.id(7), '{"locale":"unsupported"}', false);
insert into tenant_members (tenant_id, user_id) values
  (pg_temp.id(10), pg_temp.id(4)), (pg_temp.id(10), pg_temp.id(5)),
  (pg_temp.id(10), pg_temp.id(6)), (pg_temp.id(10), pg_temp.id(7));
select is((select count(*) from member_onboardings where user_id = pg_temp.id(4)), 0::bigint, 'embed identity does not record a product onboarding intent');
select is((select count(*) from member_onboardings where user_id = pg_temp.id(5)), 0::bigint, 'anonymous identity does not record a product onboarding intent');
select is((select locale from member_onboardings where user_id = pg_temp.id(6)), 'zh-CN', 'durable intent preserves the joining member locale');
select is((select locale from member_onboardings where user_id = pg_temp.id(7)), 'ja', 'unknown member locale falls back to the product default');
select is((select setup_state from member_onboardings where user_id = pg_temp.id(6)), 'pending', 'join transaction records intent without creating resources');
delete from agents where id = pg_temp.id(32);
select lives_ok($$update member_onboardings set setup_state = 'error', error_code = 'manager_unavailable', lease_token = null, lease_until = null
  where id = pg_temp.id(40)$$, 'a missing manager does not prevent recording an error or releasing the lease');
select throws_ok($$insert into agents (tenant_id, slug, name, status, instructions, run_visibility)
  values (pg_temp.id(10), 'pm', 'Impostor', 'active', 'Test', 'public')$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'a deleted manager slug cannot be recreated as a public agent');
select throws_ok($$insert into agents (tenant_id, slug, name, instructions, owner_user_id, run_visibility)
  values (pg_temp.id(10), 'pm', 'Private impostor', 'Test', pg_temp.id(2), 'private')
  on conflict (tenant_id, slug) do update set name = excluded.name$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'upsert cannot recreate a deleted manager for another owner');
select throws_ok($$insert into agents (tenant_id, slug, name, instructions, owner_user_id, run_visibility, cloneable)
  values (pg_temp.id(10), 'pm', 'Cloneable replacement', 'Test', pg_temp.id(1), 'private', true)
  on conflict (tenant_id, slug) do update set name = excluded.name$$, 'P0001',
  'This agent has personal onboarding history and cannot be shared or transferred', 'upsert cannot recreate a deleted manager as cloneable');
select is((select count(*) from agents where tenant_id = pg_temp.id(10) and slug = 'pm'), 0::bigint, 'rejected recreation leaves the deleted manager absent');
select * from finish();
rollback;
