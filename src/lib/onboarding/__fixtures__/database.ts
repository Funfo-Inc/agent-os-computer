import type { MemberOnboardingRow } from "../types";

type DbRow = Record<string, unknown>;

/** In-memory PostgREST subset: atomic conditional writes and unique upserts. */
export function database(row: MemberOnboardingRow) {
  const tables: Record<string, DbRow[]> = {
    member_onboardings: [{ ...row }],
    tenant_members: [{ tenant_id: row.tenant_id, user_id: row.user_id }],
    agents: [
      {
        id: "office-id",
        tenant_id: row.tenant_id,
        slug: row.office_agent_slug,
        owner_user_id: row.user_id,
        run_visibility: "private",
        status: "active",
        cloneable: false,
      },
    ],
    agent_members: [],
    background_agent_runs: [],
    chat_sessions: [],
    drive_objects: [],
    feed_messages: [],
    feed_channels: [{ id: row.channel_id, tenant_id: row.tenant_id }],
  };
  const admin = {
    from(name: string) {
      const data = tables[name] ?? (tables[name] = []);
      const predicates: ((row: DbRow) => boolean)[] = [];
      let patch: DbRow | null = null;
      let inserts: DbRow[] | null = null;
      let conflict = "id";
      let single = false;
      const execute = () => {
        let found = data.filter((item) =>
          predicates.every((test) => test(item)),
        );
        if (inserts) {
          found = [];
          for (const item of inserts) {
            const keys = conflict.split(",");
            if (item.member_kind)
              item.member_key = item.user_id ?? item.agent_slug;
            if (data.some((old) => keys.every((key) => old[key] === item[key])))
              continue;
            const value = {
              ...(name === "feed_messages"
                ? { created_at: new Date().toISOString() }
                : {}),
              ...item,
            };
            data.push(value);
            found.push(value);
          }
        } else if (patch) found.forEach((item) => Object.assign(item, patch));
        return {
          data: single
            ? found[0]
              ? { ...found[0] }
              : null
            : found.map((item) => ({ ...item })),
          error: null,
        };
      };
      const chain = {
        select: () => chain,
        in: (key: string, values: unknown[]) => {
          predicates.push((row) => values.includes(row[key]));
          return chain;
        },
        is: (key: string, value: unknown) => {
          predicates.push((row) => (row[key] ?? null) === value);
          return chain;
        },
        eq: (key: string, value: unknown) => {
          predicates.push((row) => row[key] === value);
          return chain;
        },
        neq: (key: string, value: unknown) => {
          predicates.push((row) => row[key] !== value);
          return chain;
        },
        gt: (key: string, value: string) => {
          predicates.push(
            (row) => typeof row[key] === "string" && row[key] > value,
          );
          return chain;
        },
        or: (filter: string) => {
          const match = filter.match(/^([^.]+)\.is\.null,\1\.lt\.(.+)$/);
          if (!match) throw new Error(`Unsupported fixture filter: ${filter}`);
          const [, key, at] = match;
          predicates.push(
            (row) => row[key!] == null || String(row[key!]) < at!,
          );
          return chain;
        },
        update: (value: DbRow) => {
          patch = value;
          return chain;
        },
        upsert: (value: DbRow | DbRow[], options: { onConflict?: string }) => {
          inserts = Array.isArray(value) ? value : [value];
          conflict = options.onConflict ?? "id";
          return chain;
        },
        maybeSingle: () => {
          single = true;
          return Promise.resolve(execute());
        },
        then: (
          resolve: (value: ReturnType<typeof execute>) => unknown,
          reject?: (error: unknown) => unknown,
        ) => Promise.resolve(execute()).then(resolve, reject),
      };
      return chain;
    },
  };
  return {
    tables,
    admin,
    row: () => ({ ...tables.member_onboardings[0] }) as MemberOnboardingRow,
  };
}

export function initial(): MemberOnboardingRow {
  return {
    id: "22a9a83e-1c2d-48b7-a758-cf18d0722dc8",
    tenant_id: "tenant",
    user_id: "member",
    locale: "en",
    channel_id: "welcome",
    project_id: "budget",
    agent_manager_slug: "am",
    project_manager_slug: "pm",
    office_agent_slug: "office",
    table_id: "onboarding-event-budget",
    setup_state: "ready",
    step: "office",
    error_code: null,
    lease_token: null,
    lease_until: null,
    generation_request_id: null,
    generation_run_id: null,
    generation_state: "idle",
    generation_object_id: null,
    generation_error: null,
    generation_snapshot: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}
