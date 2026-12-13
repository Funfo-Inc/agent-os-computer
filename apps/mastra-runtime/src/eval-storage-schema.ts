import { createClient } from "@libsql/client";

/**
 * Before opening the runtime store, bring pre-1.61 experiment targets in line
 * with Mastra's nullable schema. LibSQLStore.init() only adds missing columns;
 * it leaves the old NOT NULL constraints behind. Caller-driven comparisons
 * must have no target: submitExperimentResult rejects targeted experiments.
 *
 * libSQL's ALTER COLUMN changes the constraint without rebuilding the table
 * or rewriting its rows, preserving experiment history, indexes and triggers.
 * https://github.com/tursodatabase/libsql/blob/main/libsql-sqlite3/doc/libsql_extensions.md
 */
export async function migrateEvalExperimentSchema(dbPath: string): Promise<number> {
  const db = createClient({ url: `file:${dbPath}` });
  try {
    const tx = await db.transaction("write");
    try {
      const { rows } = await tx.execute('PRAGMA table_info("mastra_experiments")');
      let changed = 0;
      for (const name of ["targetType", "targetId"] as const) {
        const column = rows.find((row) => row.name === name);
        // No table on a new computer; Mastra creates the current schema later.
        if (!column || !column.notnull) continue;
        if (column.type !== "TEXT" || column.pk || column.dflt_value !== null) {
          throw new Error(`Unexpected experiment column definition: ${name}`);
        }
        await tx.execute(
          `ALTER TABLE "mastra_experiments" ALTER COLUMN "${name}" TO "${name}" TEXT`,
        );
        changed++;
      }
      await tx.commit();
      return changed;
    } finally {
      // Rolls back any unfinished transaction, including a partial migration.
      tx.close();
    }
  } finally {
    db.close();
  }
}
