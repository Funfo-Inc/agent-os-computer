# Migrations from before the baseline

`supabase/migrations/20261212110000_baseline.sql` is the whole schema as of
2026-12-12 in one file. It replaced the migrations written up to that day,
and keeps the number of the last of them, so a database that ran them all
counts the baseline as applied.

The files that were replaced belong in this folder. They are run for one
case only: a database that ran some of them and not the last, which is an
install older than the baseline. `local/vm/migrate.mjs` gives it the ones it
is missing, and the last of those records the baseline's number. Nothing else
reads this folder, and the Supabase CLI does not look here.

The open-source repository has this file and none of the migrations: no
database made from it is older than the baseline.

Do not change a file here, and do not add one. A change to the schema is a
new file in `supabase/migrations/`, numbered after the baseline.
