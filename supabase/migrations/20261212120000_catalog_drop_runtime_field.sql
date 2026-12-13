-- The tool catalog's rows carried a `runtime` field: the name of the runtime
-- the tools were first written for. No code reads it. The baseline's rows no
-- longer have it; this takes it off the rows of a database made before the
-- baseline, so every database holds the same catalog.
update public.global_catalog_items
   set manifest = manifest - 'runtime'
 where manifest ? 'runtime';
