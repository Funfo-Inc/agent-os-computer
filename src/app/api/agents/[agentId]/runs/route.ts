import { NextResponse, type NextRequest } from "next/server";

import {
  ACTIVE_RUN_STATUSES,
  type ActiveRunRow,
  reconcileActiveRunsAgainstRuntime,
} from "@/lib/api/background-runs-reconcile";
import { canRunAgentById } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";
import { FOREGROUND_TRIGGER_KINDS } from "@/lib/tasks/foreground-trigger-kinds";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Chat turns are hidden (FOREGROUND_TRIGGER_KINDS says why): everything else
// (`task_ticket`, `app_action`, `project_topic`, `project_artifact`,
// `task_mention`, `feed_channel`, and any surface added later) is a background
// run and shows up here without a code change.

/**
 * One page of the log. A daily ticket produces a run a day, so an agent that
 * has been working for a year has hundreds — the page walks backwards through
 * them with `?before=<created_at>` rather than capping what's reachable.
 */
const RUN_LIMIT = 100;

type RunRow = {
  id: string;
  tenant_id: string;
  session_id: string | null;
  task_ticket_id: string | null;
  runtime_run_id: string | null;
  trigger_kind: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
  last_error: string | null;
  metadata: unknown;
};

type AgentRunView = {
  id: string;
  triggerKind: string;
  /**
   * For `task_ticket` runs, what actually fired it — `schedule`,
   * `drive_watch` or `manual`. The outer trigger kind only says "a ticket
   * ran"; this is the difference between a cron tick and someone pressing
   * Run, which is the first thing anyone reading a run log wants to know.
   */
  taskTriggerKind: string | null;
  /**
   * For `project_artifact` runs, which artifact's discussion the mention was
   * in — `page`, `table` or `app`. One trigger kind covers all three
   * (src/lib/projects/artifact-anchors.ts), so without this every comment run
   * reads as a generic "asset" no matter what was actually commented on.
   */
  artifactAnchorKind: string | null;
  status: string;
  sessionId: string | null;
  taskTicketId: string | null;
  title: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  lastError: string | null;
};

/**
 * Resolve the agent's DB id from the `:agentId` route param, which the
 * agent-detail UI passes as the agent slug. Same shape as the sibling
 * channel-threads route: widen to the id column only when the value parses
 * as a UUID, since `id.eq.<non-uuid>` errors in PostgREST.
 */
async function resolveAgentId(
  tenantId: string,
  value: string,
): Promise<string | null> {
  const admin = supabaseAdmin();
  const filter = agentRefFilter(value);
  const { data } = await admin
    .from("agents")
    .select("id")
    .eq("tenant_id", tenantId)
    .or(filter)
    .maybeSingle<{ id: string }>();
  return data?.id ?? null;
}

/** `metadata.<group>.<field>`, defensively — metadata is free-form. */
function metadataField(
  metadata: unknown,
  group: string,
  field: string,
): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  const scoped = (metadata as Record<string, unknown>)[group];
  if (!scoped || typeof scoped !== "object") return null;
  const value = (scoped as Record<string, unknown>)[field];
  return typeof value === "string" && value ? value : null;
}

/**
 * GET → every background run this agent has done, newest first: task tickets,
 * project discussions, app actions, feed and asset mentions — each row backed
 * by the chat session the run executed in, which is where its transcript
 * lives. Channel conversations (Lark and friends) are NOT here: those turns
 * run entirely inside the agent computer and never open a control-plane run
 * row, so the Background runs tab loads them from the sibling
 * `channel-threads` route and merges the two lists client-side.
 *
 * Rows carry a cached `status` that the 5-minute sweeper owns, so the ones
 * still claiming to be active are reconciled against the agent computer
 * first — otherwise a finished run reads as "running" for minutes.
 *
 * Query: `?before=<ISO created_at>` returns the page of runs older than that
 * timestamp. Response: `{ runs, hasMore }`.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ agentId: string }> },
): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { agentId } = await params;
  const resolvedAgentId = await resolveAgentId(tenant.tenantId, agentId);
  if (!resolvedAgentId) {
    return NextResponse.json(
      { error: "agent not found" },
      { status: 404, headers: NO_STORE },
    );
  }

  // Run access gates this history, as it does the sibling `channel-threads`
  // list: each row names a run's title, its session and its last error, and
  // opens its transcript. A private agent's runs were listed here for any
  // member of the agent computer. Same rule as running the agent: its owner,
  // an `agent_members` grantee, `public`, or the admins tier.
  if (!(await canRunAgentById(tenant.tenantId, resolvedAgentId, tenant.userId, tenant.role))) {
    return NextResponse.json(
      { error: "you don't have access to this agent" },
      { status: 403, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  let query = admin
    .from("background_agent_runs")
    .select(
      "id, tenant_id, session_id, task_ticket_id, runtime_run_id, trigger_kind, status, created_at, updated_at, started_at, completed_at, last_error, metadata",
    )
    .eq("tenant_id", tenant.tenantId)
    .eq("agent_id", resolvedAgentId)
    .not("trigger_kind", "in", `(${FOREGROUND_TRIGGER_KINDS.join(",")})`);

  // Ignore an unparseable cursor rather than 400: the worst case is the
  // caller gets the first page back, which is what a fresh load wants anyway.
  const before = req.nextUrl.searchParams.get("before");
  if (before && !Number.isNaN(Date.parse(before))) {
    query = query.lt("created_at", before);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(RUN_LIMIT);

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  const rows = (data ?? []) as RunRow[];
  const fresh = await refreshActiveStatuses(rows);
  const titles = await loadRunTitles(tenant.tenantId, rows);

  const runs: AgentRunView[] = rows.map((row) => {
    const patched = fresh.get(row.id);
    return {
      id: row.id,
      triggerKind: row.trigger_kind ?? "unknown",
      taskTriggerKind: metadataField(row.metadata, "task_ticket", "trigger_kind"),
      artifactAnchorKind: metadataField(row.metadata, "project_artifact", "anchor_kind"),
      status: patched?.status ?? row.status,
      sessionId: row.session_id,
      taskTicketId: row.task_ticket_id,
      title: titles.get(row.id) ?? null,
      createdAt: row.created_at,
      startedAt: row.started_at,
      completedAt: patched?.completed_at ?? row.completed_at,
      lastError: patched?.last_error ?? row.last_error,
    };
  });

  return NextResponse.json(
    { runs, hasMore: rows.length === RUN_LIMIT },
    { headers: NO_STORE },
  );
}

/**
 * Reconcile the rows still claiming to be active and read their settled
 * status back. {@link reconcileActiveRunsAgainstRuntime} patches Supabase but
 * returns only the rows that are *still* active, so the ones that just
 * flipped terminal are re-read here — that's the whole point of the probe.
 */
async function refreshActiveStatuses(
  rows: RunRow[],
): Promise<Map<string, { status: string; completed_at: string | null; last_error: string | null }>> {
  const active = rows.filter((row) =>
    (ACTIVE_RUN_STATUSES as readonly string[]).includes(row.status),
  );
  if (active.length === 0) return new Map();

  await reconcileActiveRunsAgainstRuntime(active as ActiveRunRow[]);

  const { data } = await supabaseAdmin()
    .from("background_agent_runs")
    .select("id, status, completed_at, last_error")
    .in(
      "id",
      active.map((row) => row.id),
    );
  return new Map(
    ((data ?? []) as {
      id: string;
      status: string;
      completed_at: string | null;
      last_error: string | null;
    }[]).map((row) => [row.id, row]),
  );
}

/**
 * A readable name per run. The ticket title is the one a person recognises,
 * so it wins; the session title (which task runs stamp as
 * "<ticket> — <date>", and discussion surfaces stamp with their own anchor)
 * is the fallback that covers every other trigger kind — and covers ticket
 * runs whose ticket has since been deleted, which nulls `task_ticket_id`.
 */
async function loadRunTitles(
  tenantId: string,
  rows: RunRow[],
): Promise<Map<string, string>> {
  const sessionIds = [...new Set(rows.map((r) => r.session_id).filter(Boolean))] as string[];
  const ticketIds = [...new Set(rows.map((r) => r.task_ticket_id).filter(Boolean))] as string[];
  const admin = supabaseAdmin();

  const [sessions, tickets] = await Promise.all([
    sessionIds.length
      ? admin
          .from("chat_sessions")
          .select("id, title")
          .eq("tenant_id", tenantId)
          .in("id", sessionIds)
      : Promise.resolve({ data: [] }),
    ticketIds.length
      ? admin
          .from("task_tickets")
          .select("id, title")
          .eq("tenant_id", tenantId)
          .in("id", ticketIds)
      : Promise.resolve({ data: [] }),
  ]);

  const sessionTitle = new Map(
    ((sessions.data ?? []) as { id: string; title: string | null }[]).map((s) => [
      s.id,
      s.title,
    ]),
  );
  const ticketTitle = new Map(
    ((tickets.data ?? []) as { id: string; title: string | null }[]).map((t) => [
      t.id,
      t.title,
    ]),
  );

  const out = new Map<string, string>();
  for (const row of rows) {
    const title =
      (row.task_ticket_id ? ticketTitle.get(row.task_ticket_id) : null)?.trim() ||
      (row.session_id ? sessionTitle.get(row.session_id) : null)?.trim() ||
      "";
    if (title) out.set(row.id, title);
  }
  return out;
}
