// Bring the database up to this version of the app: apply every file in
// supabase/migrations that has not been applied yet, in order.
//
// The local edition's VM has no Supabase CLI, so the web app's image does this
// itself as it starts. Each file runs in one transaction and is recorded in
// `supabase_migrations.schema_migrations`, the table the CLI keeps, so a
// database started either way can be continued the other way.
//
// The first file in supabase/migrations is the baseline: the whole schema as
// of the day the migrations before it were folded into one. It keeps the
// number of the last of them, so a database that ran them all counts it as
// applied and skips it. A database that ran only some of them cannot run the
// baseline (its tables exist already), so it is first brought there with the
// migrations it is missing, from supabase/migrations-before-baseline. The last
// of those records the baseline's number.
import fs from "node:fs";
import path from "node:path";

import pg from "pg";

const directory = path.resolve(process.env.MIGRATIONS_DIR ?? "supabase/migrations");
const directoryBeforeBaseline = path.resolve(
  process.env.MIGRATIONS_BEFORE_BASELINE_DIR ?? "supabase/migrations-before-baseline",
);
const address = process.env.MIGRATE_DATABASE_URL;
if (!address) {
  console.error("migrate: MIGRATE_DATABASE_URL is not set");
  process.exit(1);
}

function migrationsIn(folder) {
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .filter((file) => /^\d+_.+\.sql$/.test(file))
    .sort()
    .map((file) => {
      const [, version, name] = file.match(/^(\d+)_(.+)\.sql$/);
      return { file, version, name, path: path.join(folder, file) };
    });
}

async function connect() {
  // The database may still be starting.
  for (let attempt = 1; ; attempt += 1) {
    const client = new pg.Client({ connectionString: address });
    try {
      await client.connect();
      return client;
    } catch (error) {
      await client.end().catch(() => undefined);
      if (attempt >= 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

const client = await connect();
try {
  await client.query(`
    create schema if not exists supabase_migrations;
    create table if not exists supabase_migrations.schema_migrations (
      version text not null primary key,
      statements text[],
      name text
    );
  `);
  const applied = new Set(
    (await client.query("select version from supabase_migrations.schema_migrations")).rows.map((row) => row.version),
  );
  const files = migrationsIn(directory);
  const baseline = files[0]?.version;

  let queue = files;
  if (baseline && applied.size > 0 && !applied.has(baseline)) {
    const missing = migrationsIn(directoryBeforeBaseline).filter((migration) => !applied.has(migration.version));
    if (!missing.some((migration) => migration.version === baseline)) {
      console.error(
        `migrate: this database is from before ${files[0].file} and this build does not carry the migrations before it. ` +
          "Update with a build that does, then with this one.",
      );
      process.exit(1);
    }
    queue = [...missing, ...files];
  }

  let count = 0;
  for (const migration of queue) {
    if (applied.has(migration.version)) continue;
    const sql = fs.readFileSync(migration.path, "utf8");
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query(
        "insert into supabase_migrations.schema_migrations (version, name, statements) values ($1, $2, $3)",
        [migration.version, migration.name, [sql]],
      );
      await client.query("commit");
      applied.add(migration.version);
      count += 1;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      console.error(`migrate: ${migration.file} failed: ${error.message}`);
      process.exit(1);
    }
  }
  console.log(`migrate: ${count} applied, ${queue.length - count} already in place`);
} finally {
  await client.end();
}
