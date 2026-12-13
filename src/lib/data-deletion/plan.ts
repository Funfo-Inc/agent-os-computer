/**
 * Data deletion: what a job is, which steps each scope runs, and the rules
 * that need no I/O (docs/data-deletion.md). Kept free of server imports so
 * the rules are unit-tested as written.
 */

export const DELETION_SCOPES = ["agent", "connection", "threads", "user", "tenant"] as const;
export type DeletionScope = (typeof DELETION_SCOPES)[number];

/**
 * Everything a job must still be able to find after the rows that named it
 * are gone. Recorded when the job is created and extended by the agent
 * computer's first plan (conversations and runs it found on its own volume).
 */
export type DeletionTarget = {
  tenantId?: string;
  tenantSlug?: string;
  agentSlug?: string;
  /** `agents.id` of the agent being deleted: tells it apart from a later agent that reuses the slug. */
  agentId?: string;
  /** Conversation ids (`chat_sessions.id`, which are the memory thread ids). */
  threadIds?: string[];
  /** Runs on the agent computer (`background_agent_runs.runtime_run_id`). */
  runIds?: string[];
  userId?: string;
  /**
   * The person under their other names on the agent computer: a chat channel
   * files their conversations under `<platform>:<their id there>`.
   */
  resourceIds?: string[];
  /** A person's folder names on the agent computer (their sanitized email, their id). */
  wsUsers?: string[];
  /**
   * Set once an agent is seen to have the deleted agent's slug again. From
   * then on nothing is selected or deleted by slug, in any step: only the
   * conversations and runs recorded for the old agent.
   */
  slugInUse?: boolean;
  /** `connection` scope: the lane and the tool id prefixes whose data goes. */
  lane?: string;
  toolPrefixes?: string[];
  /**
   * `connection` scope: an ISO time. Only data older than it goes, for data a
   * provider lets us keep for a limited time (YouTube: 30 days).
   */
  before?: string;
  /** `tenant` scope: the cloud storage prefixes that must end up empty. */
  storagePrefixes?: string[];
  /** Also remove what the agent shared (file links, published files). Off for an ordinary delete. */
  includeShared?: boolean;
  /** Leave the archives alone (nothing to rewrite, or the caller handles them). */
  skipArchives?: boolean;
};

export const DELETION_STEPS = [
  "runtime",
  "runtime_secrets",
  "central_rows",
  "cloud_files",
  "archives",
  "verify",
] as const;
export type DeletionStep = (typeof DELETION_STEPS)[number];

export type StepStatus = "pending" | "done" | "skipped" | "failed";

export type StepState = {
  status: StepStatus;
  attempts: number;
  error?: string;
  /** Counts and cursors the step keeps between attempts. */
  result?: Record<string, unknown>;
  at?: string;
};

export type DeletionJob = {
  id: string;
  tenantId: string | null;
  tenantSlug: string | null;
  scope: DeletionScope;
  reason: string;
  target: DeletionTarget;
  status: "pending" | "running" | "done" | "cancelled";
  steps: Partial<Record<DeletionStep, StepState>>;
  attempts: number;
  dueAt: string;
  createdAt: string;
};

/** The steps a scope runs, in order. The last one always verifies. */
export function stepsFor(scope: DeletionScope, target: DeletionTarget): DeletionStep[] {
  const archives: DeletionStep[] = target.skipArchives ? [] : ["archives"];
  switch (scope) {
    case "agent":
      return ["runtime", "runtime_secrets", "central_rows", "cloud_files", ...archives, "verify"];
    case "connection":
      return ["runtime", "central_rows", ...archives, "verify"];
    case "threads":
    case "user":
      return ["runtime", "central_rows", ...archives, "verify"];
    case "tenant":
      // The agent computer and its database rows are already gone by the time
      // this job exists; what can linger is cloud storage.
      return ["cloud_files", "verify"];
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When the deletion is owed by. Seven days covers the strictest rule we are
 * bound by (YouTube: data obtained under a consent is deleted within 7
 * calendar days of the user revoking it in the app, asking for deletion, or
 * deleting their account). A revocation we only discover later (the person
 * removed access in their Google account) allows 30.
 */
export function deletionDueAt(reason: string, from: Date = new Date()): Date {
  const days = reason === "revoked_at_provider" ? 30 : 7;
  return new Date(from.getTime() + days * DAY_MS);
}

/** Wait before the next attempt: 5 min, 15 min, 1 h, 3 h, then every 6 h. */
export function retryDelayMs(attempts: number): number {
  const minutes = [5, 15, 60, 180];
  return (minutes[Math.max(0, attempts - 1)] ?? 360) * 60 * 1000;
}

export function isOverdue(job: Pick<DeletionJob, "status" | "dueAt">, now: Date = new Date()): boolean {
  return job.status !== "done" && job.status !== "cancelled" && new Date(job.dueAt).getTime() < now.getTime();
}

/** What the agent computer is asked to find (apps/mastra-runtime/src/data-deletion.ts). */
export type RuntimeSelector = {
  agentSlug?: string;
  threadIds?: string[];
  userIds?: string[];
  wsUsers?: string[];
  runIds?: string[];
  toolPrefixes?: string[];
  before?: string;
};

/**
 * The selector for the agent computer. `bySlug: false` drops the slug and
 * keeps only the recorded conversations and runs: an agent with the same slug
 * exists again, and "everything filed under this slug" would now be its data.
 */
export function runtimeSelector(
  scope: DeletionScope,
  target: DeletionTarget,
  options: { bySlug: boolean },
): RuntimeSelector | null {
  const selector: RuntimeSelector = {};
  if (target.threadIds?.length) selector.threadIds = target.threadIds;
  if (target.runIds?.length) selector.runIds = target.runIds;
  if (scope === "agent" || scope === "connection") {
    if (options.bySlug && target.agentSlug) selector.agentSlug = target.agentSlug;
  }
  if (scope === "connection") {
    if (!target.toolPrefixes?.length) return null;
    selector.toolPrefixes = target.toolPrefixes;
    if (target.before) selector.before = target.before;
  }
  if (scope === "user") {
    const userIds = [...new Set([target.userId, ...(target.resourceIds ?? [])].filter((id): id is string => Boolean(id)))];
    if (userIds.length > 0) selector.userIds = userIds;
    if (target.wsUsers?.length) selector.wsUsers = target.wsUsers;
  }
  const scoped =
    selector.agentSlug || selector.threadIds || selector.runIds || selector.userIds || selector.wsUsers;
  return scoped ? selector : null;
}

/**
 * The last archive day a cutoff covers: archives are one file per UTC day,
 * and a day is only old once all of it is. Null when there is no cutoff.
 */
export function archiveDayBefore(before: string | undefined): string | null {
  if (!before) return null;
  const time = Date.parse(before);
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : null;
}

/** Which mode the agent computer runs for a scope. */
export function runtimeMode(scope: DeletionScope): "purge" | "redact" {
  return scope === "connection" ? "redact" : "purge";
}

function union(a: readonly string[] | undefined, b: readonly unknown[] | undefined): string[] | undefined {
  const out = new Set(a ?? []);
  for (const item of b ?? []) if (typeof item === "string" && item) out.add(item);
  return out.size > 0 ? [...out] : undefined;
}

/**
 * Fold what the agent computer found into the target, so later steps and
 * retries still know the conversations and runs after their records are gone.
 */
export function withFoundIds(
  target: DeletionTarget,
  found: { threadIds?: unknown[]; runIds?: unknown[] },
): DeletionTarget {
  return {
    ...target,
    threadIds: union(target.threadIds, found.threadIds),
    runIds: union(target.runIds, found.runIds),
  };
}

/**
 * The per-agent secret keys of a deleted agent: `<KEY>__<SLUG>`, the suffix
 * every agent-scoped secret uses (`agentScopedRuntimeSecretKey`). The segment
 * normalization is lossy (`my-bot` and `my_bot` share `MY_BOT`), so the
 * caller must first make sure no other agent shares the segment.
 */
export function agentSecretSegment(agentSlug: string): string {
  return agentSlug
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function agentScopedSecretKeys(keys: readonly string[], agentSlug: string): string[] {
  const segment = agentSecretSegment(agentSlug);
  if (!segment) return [];
  const suffix = `__${segment}`;
  // Exactly one `__`: a website sign-in is `BROWSER_CRED__<SLUG>__<LABEL>`, and
  // a label can spell another agent's slug. Its last segment is not an owner.
  return keys.filter(
    (key) => key.length > suffix.length && key.endsWith(suffix) && key.indexOf("__") === key.length - suffix.length,
  );
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The ids that can be `chat_sessions` rows. The agent computer also finds
 * conversations that never had one (`agent-run-<uuid>`, `test:<slug>:<uuid>`,
 * channel threads), and a uuid column rejects the whole query over one of them.
 */
export function conversationRowIds(threadIds: readonly string[] | undefined): string[] {
  return (threadIds ?? []).filter((id) => UUID_RE.test(id));
}

/** Stores that still hold something after a deletion; empty means clean. */
export function remainingStores(report: {
  mode?: string;
  stores?: Record<string, { found?: number; removed?: number } | undefined>;
}): Record<string, number> {
  const left: Record<string, number> = {};
  for (const [store, count] of Object.entries(report.stores ?? {})) {
    const found = Number(count?.found ?? 0);
    const removed = Number(count?.removed ?? 0);
    const remaining = report.mode === "plan" ? found : found - removed;
    if (remaining > 0) left[store] = remaining;
  }
  return left;
}

/** Tables keyed by agent slug with no foreign key: an agent delete leaves their rows behind. */
export const AGENT_SLUG_TABLES = [
  "channel_connections",
  "line_user_links",
  "line_pairing_codes",
  "runtime_line_notifies",
  "line_followers",
  "channel_user_links",
  "channel_pairing_codes",
  "runtime_email_sends",
  "project_members",
  "feed_channel_members",
] as const;

/** Shared things an agent made. They outlive it unless the deletion asks for them too. */
export const AGENT_SHARED_TABLES = ["agent_file_links", "workspace_file_publications"] as const;
