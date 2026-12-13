/**
 * Who used which agents, on which lane, and how many tokens it took — the
 * per-person half of the admin-only `agent_report`
 * (docs/plans/admin-agent-ops-redesign.md). The same groups also carry each
 * run's status and duration, so they are the report's only read of the runs:
 * the per-agent stats fold from them too (`foldAgentRuns` in routes/ops.ts).
 *
 * **Where the attribution comes from.** Mastra snapshots the run's
 * `requestContext` onto every span, and the DuckDB store keeps it as JSON on
 * each span event. That context already names both things the report needs:
 * `user_id` is the member the run acted for (the sender of a web turn, the
 * creator of a task, the member who mentioned the agent, the member whose
 * chat dispatched a teammate), and the markers `readRunSurface` reads
 * (`channel`, `background_run_id`, `trigger_kind`, `session_id`,
 * `assessment_mode`) tell a web chat turn from an unattended one. So the
 * breakdown covers every run still in the hot store, not only runs recorded
 * after this shipped.
 *
 * **Tokens** are summed per trace from the model-call metrics — the same join
 * the per-agent export uses — so a run's tokens include every model call
 * inside it (an inline sub-agent's too) and land on whoever the root run
 * belongs to.
 *
 * **Memory.** Same discipline as the live Traces list
 * (observability-live-list.ts): no JSON payload column is ever aggregated.
 * `requestContext` is read only on root START rows and reduced to scalars by
 * `json_extract_string` inside the scan; status comes from validity masks.
 */
import type { DuckDBConnection } from "@mastra/duckdb";

import {
  readChannelFromRequestContext,
  readRunSurface,
} from "./agent-request-context.js";

/** Token metrics Mastra records per model call — same names the usage page reads. */
const TOKEN_INPUT_METRIC = "mastra_model_total_input_tokens";
const TOKEN_OUTPUT_METRIC = "mastra_model_total_output_tokens";

/** One (agent × person × lane markers) bucket, as the SQL groups it. */
export type RunUsageGroup = {
  /** Root span entity id — our agent slug. */
  agentId: string | null;
  agentName: string | null;
  userId: string | null;
  triggerKind: string | null;
  hasBackgroundRunId: boolean;
  hasSessionId: boolean;
  channelPlatform: string | null;
  channelUserName: string | null;
  assessment: boolean;
  runs: number;
  errored: number;
  /** Started, not ended, no error. */
  running: number;
  /** Summed over the runs that ended (`durationRuns` of them). */
  durationMsTotal: number;
  durationRuns: number;
  /** Latest start, ms since epoch. */
  lastRunAt: number | null;
  inputTokens: number;
  outputTokens: number;
};

/**
 * The three lanes the report splits by. `readRunSurface`'s `assessment` (the
 * hidden `agent_assessment` test thread) folds into `background`: nobody is
 * typing on the other end of it either.
 */
export type UsageLane = "web" | "background" | "channel";

export type UsageTotals = {
  runs: number;
  errored: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
};

/** Background runs also split by what started them (task, schedule, …). */
export type BackgroundUsage = UsageTotals & { byTrigger: Record<string, UsageTotals> };

export type LaneBreakdown = {
  web?: UsageTotals;
  background?: BackgroundUsage;
  channel?: UsageTotals;
};

export type PersonAgentUsage = {
  name: string;
  slug: string | null;
  total: UsageTotals;
  lanes: LaneBreakdown;
};

export type PersonUsage = {
  /** Member id. Null for channel senders and for runs no person started. */
  userId: string | null;
  /** Channel runs: the external sender, who is not a member. */
  sender: { platform: string; name: string | null } | null;
  total: UsageTotals;
  lanes: LaneBreakdown;
  agents: PersonAgentUsage[];
};

export type UsageByPerson = {
  byLane: { web: UsageTotals; background: BackgroundUsage; channel: UsageTotals };
  byPerson: PersonUsage[];
};

/**
 * Group the window's root runs by agent, person, and lane markers, with each
 * run's tokens summed from the metrics. Runs are windowed by their START
 * event, like the Traces list.
 */
export async function loadRunUsageGroups(
  db: DuckDBConnection,
  window: { start: string; end: string },
): Promise<RunUsageGroup[]> {
  const start = toSqlTimestamp(window.start);
  const end = toSqlTimestamp(window.end);
  // Blank strings count as absent, matching `readStringFromRequestContext`.
  const ctx = (path: string) =>
    `nullif(trim(json_extract_string(requestContext, '${path}')), '')`;

  const rows = await db.query<Record<string, unknown>>(`
    WITH root_starts AS (
      SELECT traceId, spanId, timestamp AS startedAt, entityId, entityName,
        ${ctx("$.user_id")} AS userId,
        ${ctx("$.trigger_kind")} AS triggerKind,
        ${ctx("$.background_run_id")} IS NOT NULL AS hasBackgroundRunId,
        ${ctx("$.session_id")} IS NOT NULL AS hasSessionId,
        ${ctx("$.channel.platform")} AS channelPlatform,
        ${ctx("$.channel.userName")} AS channelUserName,
        coalesce(json_extract_string(requestContext, '$.assessment_mode') = 'true', false) AS assessment
      FROM span_events
      WHERE eventType = 'start' AND parentSpanId IS NULL
        AND timestamp >= TIMESTAMP '${start}' AND timestamp <= TIMESTAMP '${end}'
    ),
    root_status AS (
      SELECT traceId, spanId,
        bool_or(error IS NOT NULL) AS hasError,
        arg_max(endedAt, timestamp) FILTER (WHERE endedAt IS NOT NULL) AS endedAt
      FROM span_events
      WHERE (traceId, spanId) IN (SELECT traceId, spanId FROM root_starts)
      GROUP BY traceId, spanId
    ),
    trace_tokens AS (
      SELECT traceId,
        sum(value) FILTER (WHERE name = '${TOKEN_INPUT_METRIC}') AS inputTokens,
        sum(value) FILTER (WHERE name = '${TOKEN_OUTPUT_METRIC}') AS outputTokens
      FROM metric_events
      WHERE name IN ('${TOKEN_INPUT_METRIC}', '${TOKEN_OUTPUT_METRIC}')
        AND traceId IN (SELECT traceId FROM root_starts)
      GROUP BY traceId
    )
    SELECT r.entityId AS agentId, r.entityName AS agentName, r.userId, r.triggerKind,
      r.hasBackgroundRunId, r.hasSessionId, r.channelPlatform, r.channelUserName, r.assessment,
      count(*) AS runs,
      count(*) FILTER (WHERE s.hasError) AS errored,
      count(*) FILTER (WHERE NOT s.hasError AND s.endedAt IS NULL) AS running,
      coalesce(sum(epoch_ms(s.endedAt) - epoch_ms(r.startedAt))
        FILTER (WHERE s.endedAt >= r.startedAt), 0) AS durationMsTotal,
      count(*) FILTER (WHERE s.endedAt >= r.startedAt) AS durationRuns,
      epoch_ms(max(r.startedAt)) AS lastRunAt,
      coalesce(sum(t.inputTokens), 0) AS inputTokens,
      coalesce(sum(t.outputTokens), 0) AS outputTokens
    FROM root_starts r
    JOIN root_status s ON s.traceId = r.traceId AND s.spanId = r.spanId
    LEFT JOIN trace_tokens t ON t.traceId = r.traceId
    GROUP BY ALL
  `);

  return rows.map((row) => ({
    agentId: stringOrNull(row.agentId),
    agentName: stringOrNull(row.agentName),
    userId: stringOrNull(row.userId),
    triggerKind: stringOrNull(row.triggerKind),
    hasBackgroundRunId: row.hasBackgroundRunId === true,
    hasSessionId: row.hasSessionId === true,
    channelPlatform: stringOrNull(row.channelPlatform),
    channelUserName: stringOrNull(row.channelUserName),
    assessment: row.assessment === true,
    runs: numberOrZero(row.runs),
    errored: numberOrZero(row.errored),
    running: numberOrZero(row.running),
    durationMsTotal: numberOrZero(row.durationMsTotal),
    durationRuns: numberOrZero(row.durationRuns),
    lastRunAt: row.lastRunAt == null ? null : numberOrZero(row.lastRunAt),
    inputTokens: numberOrZero(row.inputTokens),
    outputTokens: numberOrZero(row.outputTokens),
  }));
}

/**
 * The lane a group's runs came in on — `readRunSurface` itself, fed a context
 * rebuilt from the markers the SQL kept. The ids it only checks for presence
 * (`background_run_id`, `session_id`) were reduced to booleans so they would
 * not split the groups one run apiece.
 */
export function laneOf(group: RunUsageGroup): UsageLane {
  const context = new Map<string, unknown>();
  if (group.assessment) context.set("assessment_mode", true);
  if (group.channelPlatform) {
    context.set("channel", { platform: group.channelPlatform, userName: group.channelUserName });
  }
  if (group.hasBackgroundRunId) context.set("background_run_id", "present");
  if (group.triggerKind) context.set("trigger_kind", group.triggerKind);
  if (group.hasSessionId) context.set("session_id", "present");
  if (group.userId) context.set("user_id", group.userId);
  const surface = readRunSurface(context);
  if (surface === "web") return "web";
  if (surface === "channel") return "channel";
  return "background";
}

/**
 * Readable names for the `trigger_kind` values the control plane and the
 * dispatch tool stamp. Several spellings share a label: they name one lane.
 */
const TRIGGER_LABELS: Record<string, string> = {
  task_ticket: "task",
  schedule: "scheduled task",
  scheduled: "scheduled task",
  drive_watch: "Drive watch",
  feed_channel: "group mention",
  project_artifact: "project discussion",
  project_topic: "project discussion",
  app_action: "project app action",
  agent_dispatch: "agent-to-agent dispatch",
  agent_run_dispatch: "agent-to-agent dispatch",
  dispatch: "agent-to-agent dispatch",
  member_onboarding: "member onboarding",
  call_hand_off: "phone call follow-up",
  process_follow_up: "background run finished",
};

export function backgroundTriggerLabel(group: RunUsageGroup): string {
  if (group.assessment) return "agent assessment";
  const kind = group.triggerKind;
  if (kind) return TRIGGER_LABELS[kind] ?? kind.replaceAll("_", " ");
  // No trigger marker and nobody on the other end: a system or CLI lane.
  return group.hasBackgroundRunId ? "background run" : "system";
}

type AgentRowLike = { slug: string; name?: string | null };

/**
 * Fold the SQL groups into lane totals and a per-person breakdown. Pure, so
 * the attribution rules are testable without a store.
 *
 * A person is the member id on web/background runs, the sender on channel
 * runs (senders are not members), and one shared "no person" bucket for runs
 * that carry neither.
 */
export function foldUsageByPerson(
  groups: readonly RunUsageGroup[],
  agentRows: readonly AgentRowLike[],
): UsageByPerson {
  const bySlug = new Map(agentRows.map((row) => [row.slug, row]));
  const slugsByName = new Map<string, string[]>();
  for (const row of agentRows) {
    if (!row.name) continue;
    slugsByName.set(row.name, [...(slugsByName.get(row.name) ?? []), row.slug]);
  }

  const byLane: UsageByPerson["byLane"] = {
    web: emptyTotals(),
    background: { ...emptyTotals(), byTrigger: {} },
    channel: emptyTotals(),
  };
  const people = new Map<string, PersonUsage>();
  const personAgents = new Map<string, Map<string, PersonAgentUsage>>();

  for (const group of groups) {
    const lane = laneOf(group);
    const sender =
      lane === "channel"
        ? readChannelFromRequestContext({
            platform: group.channelPlatform,
            userName: group.channelUserName,
          })
        : null;
    const userId = lane === "channel" ? null : group.userId;
    const personKey = sender
      ? `sender:${sender.platform}:${sender.userName ?? ""}`
      : userId
        ? `user:${userId}`
        : "none";

    let person = people.get(personKey);
    if (!person) {
      person = {
        userId,
        sender: sender ? { platform: sender.platform, name: sender.userName } : null,
        total: emptyTotals(),
        lanes: {},
        agents: [],
      };
      people.set(personKey, person);
      personAgents.set(personKey, new Map());
    }

    const agentKey = group.agentId ?? group.agentName ?? "(unknown)";
    const agents = personAgents.get(personKey)!;
    let agent = agents.get(agentKey);
    if (!agent) {
      const row = group.agentId ? bySlug.get(group.agentId) : undefined;
      const nameMatches = group.agentName ? (slugsByName.get(group.agentName) ?? []) : [];
      agent = {
        name: group.agentName ?? row?.name ?? group.agentId ?? "(unknown)",
        slug: row?.slug ?? (nameMatches.length === 1 ? nameMatches[0]! : null),
        total: emptyTotals(),
        lanes: {},
      };
      agents.set(agentKey, agent);
    }

    const trigger = lane === "background" ? backgroundTriggerLabel(group) : null;
    addGroup(person.total, group);
    addGroup(agent.total, group);
    addToLane(byLane, lane, trigger, group);
    addToLane(person.lanes, lane, trigger, group);
    addToLane(agent.lanes, lane, trigger, group);
  }

  const byPerson = [...people.entries()]
    .map(([key, person]) => ({
      ...person,
      agents: [...personAgents.get(key)!.values()].sort(byTokensThenRuns),
    }))
    .sort(byTokensThenRuns);
  return { byLane, byPerson };
}

function addToLane(
  lanes: LaneBreakdown,
  lane: UsageLane,
  trigger: string | null,
  group: RunUsageGroup,
): void {
  if (lane === "background") {
    const background = (lanes.background ??= { ...emptyTotals(), byTrigger: {} });
    addGroup(background, group);
    if (trigger) addGroup((background.byTrigger[trigger] ??= emptyTotals()), group);
    return;
  }
  addGroup((lanes[lane] ??= emptyTotals()), group);
}

function addGroup(target: UsageTotals, group: RunUsageGroup): void {
  target.runs += group.runs;
  target.errored += group.errored;
  target.inputTokens += group.inputTokens;
  target.outputTokens += group.outputTokens;
  target.totalTokens += group.inputTokens + group.outputTokens;
}

function emptyTotals(): UsageTotals {
  return { runs: 0, errored: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
}

function byTokensThenRuns(
  a: { total: UsageTotals },
  b: { total: UsageTotals },
): number {
  return b.total.totalTokens - a.total.totalTokens || b.total.runs - a.total.runs;
}

// --- people labels -----------------------------------------------------------

export type MemberLike = { userId: string; name: string | null; role: string | null };

export type LabeledPersonUsage = PersonUsage & {
  /** What to call this person in the answer. */
  person: string;
  role: string | null;
  /** False for someone no longer on the agent computer; null when the roster was unavailable. */
  isMember: boolean | null;
};

const PLATFORM_LABELS: Record<string, string> = {
  lark: "Lark",
  feishu: "Feishu",
  line: "LINE",
  slack: "Slack",
  teams: "Teams",
};

/**
 * Put a name on every person. `members` is the agent computer's roster (the
 * `member_list` read), or null when it could not be fetched — ids then stand
 * in for names rather than the report failing.
 */
export function labelPeople(
  people: readonly PersonUsage[],
  members: readonly MemberLike[] | null,
): LabeledPersonUsage[] {
  const byId = new Map((members ?? []).map((m) => [m.userId, m]));
  return people.map((person) => {
    if (person.sender) {
      const platform = PLATFORM_LABELS[person.sender.platform] ?? person.sender.platform;
      return {
        ...person,
        person: `${platform} sender: ${person.sender.name ?? "name unknown"}`,
        role: null,
        isMember: false,
      };
    }
    if (!person.userId) {
      return { ...person, person: "no person (automated runs)", role: null, isMember: null };
    }
    const short = person.userId.slice(0, 8);
    if (!members) {
      return { ...person, person: `user ${short}`, role: null, isMember: null };
    }
    const member = byId.get(person.userId);
    if (!member) {
      return { ...person, person: `former member (${short})`, role: null, isMember: false };
    }
    return {
      ...person,
      person: member.name ?? `member ${short}`,
      role: member.role,
      isMember: true,
    };
  });
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberOrZero(value: unknown): number {
  const n = typeof value === "bigint" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
}

function toSqlTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`invalid timestamp: ${iso}`);
  return d.toISOString().replace("T", " ").replace(/\.\d+Z$/, "");
}
