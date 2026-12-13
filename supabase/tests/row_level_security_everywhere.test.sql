begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

-- Agent OS Cloud's database turns row level security on for every new table by
-- itself, so a migration that forgets to is safe there and open everywhere
-- else: the Mac app, a local stack, any database built from these files. The
-- browser's roles hold SELECT on tables in `public`, so a table without row
-- level security is readable with the public key.
select is(
  (select string_agg(c.relname, ', ' order by c.relname) from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity),
  null, 'every table in public has row level security on');

-- The stored sign-ins: closed to the browser's roles, with no policy that opens them.
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000001');
insert into tenants(id, slug, name) values ('00000000-0000-4000-8000-000000000010', 'rls-test', 'RLS test');
insert into tenant_members(tenant_id, user_id, role)
  values ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000001', 'admin');
insert into tenant_llm_oauth_creds(tenant_id, provider, status, account_email)
  values ('00000000-0000-4000-8000-000000000010', 'codex', 'active', 'someone@example.com');

select is(
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'tenant_llm_oauth_creds'),
  0::bigint, 'no policy opens the stored sign-ins');

set local role anon;
select is((select count(*) from tenant_llm_oauth_creds), 0::bigint, 'a signed-out browser reads no stored sign-in');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
select is((select count(*) from tenant_llm_oauth_creds), 0::bigint,
  'a signed-in member reads none either, not even an admin of the agent computer');
reset role;

set local role service_role;
select is((select count(*) from tenant_llm_oauth_creds), 1::bigint, 'the server reads them');
reset role;

select * from finish();
rollback;
