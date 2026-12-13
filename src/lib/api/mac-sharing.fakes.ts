import { createRequire } from "node:module";

/**
 * Test stand-ins for free sharing and Macs used from other devices: the tables (both the cloud's and the
 * Mac's own `mac_cloud_link`), the accounts and the file store, in memory.
 * Shared by mac-sharing.test.ts and mac-remote.test.ts (the cloud) and
 * cloud-sharing.test.ts (the Mac).
 */

const require = createRequire(import.meta.url);
export function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

export type Row = Record<string, unknown>;
export const tables: Record<string, Row[]> = {};
export const objects = new Map<string, number>();
export const removed: string[] = [];
export const users = new Map<string, { id: string; email: string }>();
/** "table.column" names that don't exist yet, as before a migration is applied. */
export const missingColumns = new Set<string>();
let nextId = 1;

function query(table: string) {
  const rows = (tables[table] ??= []);
  const filters: ((row: Row) => boolean)[] = [];
  let operation: "read" | "insert" | "update" | "delete" | "upsert" = "read";
  let values: Row = {};
  let conflict: string[] = [];
  let countOnly = false;
  let missing: string | null = null;
  const run = () => {
    if (missing) return { data: null, count: null, error: { code: missing } };
    const matches = rows.filter(row => filters.every(filter => filter(row)));
    if (operation === "insert") {
      const unique = table === "account_file_shares" ? ["owner_user_id", "mac_id", "source"]
        : table === "mac_link_requests" ? ["user_code"] : table === "mac_cloud_link" ? ["id"]
        : table === "mac_remote_tunnels" ? ["user_id", "mac_id"] : [];
      if (unique.length && rows.some(row => unique.every(key => row[key] === values[key]))) return { data: null, error: { code: "23505" } };
      const row = { id: String(nextId++), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), codes_sent: 0,
        approved_user_id: null, taken_down_at: null, last_used_at: null, ...values };
      rows.push(row);
      return { data: { ...row }, error: null };
    }
    if (operation === "upsert") {
      const existing = rows.find(row => conflict.every(key => row[key] === values[key]));
      if (existing) Object.assign(existing, values); else rows.push({ id: String(nextId++), ...values });
      return { data: null, error: null };
    }
    if (operation === "update") matches.forEach(row => Object.assign(row, values));
    if (operation === "delete") tables[table] = rows.filter(row => !matches.includes(row));
    if (countOnly) return { data: null, count: matches.length, error: null };
    return { data: matches.map(row => ({ ...row })), error: null };
  };
  const builder = {
    select: (_columns?: string, options?: { count?: string; head?: boolean }) => { if (options?.head) countOnly = true; return builder; },
    insert: (value: Row) => {
      operation = "insert"; values = value;
      if (Object.keys(value).some(key => missingColumns.has(`${table}.${key}`))) missing = "PGRST204";
      return builder;
    },
    update: (value: Row) => { operation = "update"; values = value; return builder; },
    upsert: (value: Row, options: { onConflict: string }) => { operation = "upsert"; values = value; conflict = options.onConflict.split(","); return builder; },
    delete: () => { operation = "delete"; return builder; },
    eq: (key: string, value: unknown) => {
      if (missingColumns.has(`${table}.${key}`)) missing = "42703";
      const [column, property] = key.split("->>");
      filters.push(row => (property ? (row[column] as Row | null)?.[property] : row[column]) === value);
      return builder;
    },
    is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return builder; },
    not: (key: string, _op: string, value: unknown) => { filters.push(row => (row[key] ?? null) !== value); return builder; },
    gt: (key: string, value: string) => { filters.push(row => String(row[key]) > value); return builder; },
    lt: (key: string, value: string) => { filters.push(row => String(row[key]) < value); return builder; },
    limit: (_count: number) => builder,
    maybeSingle: async () => { const result = run(); return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data }; },
    single: async () => { const result = run(); return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data }; },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
  };
  return builder;
}

export const admin = {
  from: (table: string) => query(table),
  auth: { admin: {
    createUser: async ({ email }: { email: string }) => {
      if ([...users.values()].some(user => user.email === email)) return { data: { user: null }, error: { code: "email_exists", message: "already registered" } };
      const user = { id: `00000000-0000-4000-8000-${String(users.size + 1).padStart(12, "0")}`, email };
      users.set(user.id, user);
      return { data: { user }, error: null };
    },
    getUserById: async (id: string) => ({ data: { user: users.get(id) ?? null }, error: null }),
  } },
};

/** Empties everything between tests. */
export function resetFakes(): void {
  for (const key of Object.keys(tables)) delete tables[key];
  objects.clear(); removed.length = 0; users.clear(); missingColumns.clear();
}
