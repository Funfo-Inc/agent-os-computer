begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

-- The API layer (PostgREST) joins two tables without being told which foreign
-- key to use as long as exactly one route links them. It also adds a route of
-- its own: a table holding two foreign keys whose columns all sit in its
-- primary key is read as a junction, a many-to-many link between the two
-- tables those keys point at. When the two already had a route, every join
-- between them that names no key now has two and fails with PGRST201.
--
-- That took every /api/w/<slug>/* route down on 2026-12-03:
-- specialist_setup_projects, keyed (tenant_id, user_id, agent_id) with a key to
-- tenants and a key to tenant_members, became a second route between those
-- two, and the agent computer lookup (tenant_members joined to tenants) failed
-- on every request. Tests, typecheck and `supabase db lint` cannot see this:
-- the schema is valid.
--
-- A failure here names the table and its two keys. Fix it in the migration:
--   - drop the key that is already implied (a key to tenant_members cascades
--     from tenants by itself: see member_presence), or
--   - keep one key's column out of the primary key (see
--     workspace_file_publications, which has both keys and a key of its own).
--
-- The query follows PostgREST's rule: both keys are many-to-one (a key whose
-- columns are exactly a primary or unique key is one-to-one and makes no
-- junction), and the columns of both sit inside the junction's primary key.
select is(
  (
    with fk as (
      select c.oid, c.conname, c.conrelid as src, c.confrelid as dst, c.conkey,
        exists (
          select 1 from pg_constraint u
          where u.conrelid = c.conrelid and u.contype in ('p', 'u')
            and u.conkey <@ c.conkey and u.conkey @> c.conkey
        ) as one_to_one
      from pg_constraint c
      where c.contype = 'f'
        and c.connamespace = 'public'::regnamespace
        and (select relnamespace from pg_class where oid = c.confrelid) = 'public'::regnamespace
    ),
    junction as (
      select a.src as via, a.dst as one, b.dst as other, a.conname as key_one, b.conname as key_other
      from fk a
      join fk b on b.src = a.src and b.oid > a.oid and b.dst <> a.dst
      join pg_constraint pk on pk.conrelid = a.src and pk.contype = 'p'
      where not a.one_to_one and not b.one_to_one
        and a.conkey <@ pk.conkey and b.conkey <@ pk.conkey
    )
    select string_agg(
      format('%s is a second route between %s and %s (keys %s, %s)',
        j.via::regclass, j.one::regclass, j.other::regclass, j.key_one, j.key_other),
      '; ' order by j.via::regclass::text, j.key_one, j.key_other)
    from junction j
    where exists (
        -- the two tables are linked directly, in either direction
        select 1 from fk d
        where (d.src = j.one and d.dst = j.other) or (d.src = j.other and d.dst = j.one))
      or exists (
        -- or another junction already links them
        select 1 from junction k
        where k.via <> j.via
          and least(k.one, k.other) = least(j.one, j.other)
          and greatest(k.one, k.other) = greatest(j.one, j.other))
  ),
  null,
  'no table reads to the API as a second route between two tables that are already linked');

select * from finish();
rollback;
