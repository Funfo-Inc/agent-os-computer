begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(10);
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
 select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
insert into auth.users(id) values (pg_temp.id(1)),(pg_temp.id(2)),(pg_temp.id(3));
insert into tenants(id,slug,name) values (pg_temp.id(10),'chat-test','Chat test'),(pg_temp.id(11),'other-chat-test','Other');
insert into tenant_members(tenant_id,user_id,role) values (pg_temp.id(10),pg_temp.id(1),'owner'),(pg_temp.id(10),pg_temp.id(2),'member'),(pg_temp.id(11),pg_temp.id(3),'owner');
insert into task_projects(id,tenant_id,name) values (pg_temp.id(50),pg_temp.id(10),'Member project'),(pg_temp.id(51),pg_temp.id(10),'Private project'),(pg_temp.id(52),pg_temp.id(11),'Other tenant');
insert into project_members(tenant_id,project_id,member_kind,user_id,role) values
 (pg_temp.id(10),pg_temp.id(50),'user',pg_temp.id(2),'contributor'),
 (pg_temp.id(10),pg_temp.id(51),'user',pg_temp.id(1),'owner'),
 (pg_temp.id(11),pg_temp.id(52),'user',pg_temp.id(3),'owner');
insert into project_comments(tenant_id,project_id,anchor_kind,anchor_ref,author_id,body) values
 (pg_temp.id(10),pg_temp.id(50),'page','notes/Plan.md',pg_temp.id(2),'first'),
 (pg_temp.id(10),pg_temp.id(50),'page','notes/Plan.md',pg_temp.id(2),'second'),
 (pg_temp.id(10),pg_temp.id(50),'table','budget',pg_temp.id(2),'Budget notes'),
 (pg_temp.id(10),pg_temp.id(51),'page','secret.md',pg_temp.id(1),'Private'),
 (pg_temp.id(11),pg_temp.id(52),'page','other.md',pg_temp.id(3),'Other');
select is((select count(*) from list_project_chats(pg_temp.id(10),pg_temp.id(2))),2::bigint,'one chat per anchor, never one per agent or message');
select is((select count(*) from list_project_chats(pg_temp.id(10),pg_temp.id(1))),1::bigint,'computer owner sees only joined projects');
select is((select count(*) from list_project_chats(pg_temp.id(10),pg_temp.id(3))),0::bigint,'cross-tenant membership reveals nothing');
select is((select count(*) from list_project_chats(pg_temp.id(10),pg_temp.id(2),pg_temp.id(51))),0::bigint,'direct project filter cannot bypass membership');
select is((select count(*) from list_project_chats(pg_temp.id(10),pg_temp.id(2),p_search => 'budget')),1::bigint,'search includes unloaded chats');
select is((select count(*) from list_project_chats(pg_temp.id(10),pg_temp.id(2),p_limit => 1,p_offset => 1)),1::bigint,'stable pagination');
select ok(not has_function_privilege('authenticated','public.list_project_chats(uuid,uuid,uuid,integer,integer,text)','EXECUTE'),'member cannot impersonate another RPC caller');
select ok(not has_table_privilege('authenticated','public.tiktok_post_forms','SELECT'),'form drafts are inaccessible through direct member SQL');
delete from project_members where project_id=pg_temp.id(50) and user_id=pg_temp.id(2);
select is((select count(*) from list_project_chats(pg_temp.id(10),pg_temp.id(2))),0::bigint,'membership revocation removes all chats immediately');
select ok(has_table_privilege('service_role','public.tiktok_post_forms','UPDATE'),'service can atomically claim a form');
select * from finish();
rollback;
