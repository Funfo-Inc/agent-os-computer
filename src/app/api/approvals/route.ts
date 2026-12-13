import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const PAGE_SIZE_DEFAULT = 50;
const PAGE_SIZE_MAX = 100;
const APPROVAL_STATUSES = ["pending", "approved", "denied"] as const;
type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
type ApprovalInboxStatus = ApprovalStatus | "all";

type ApprovalRow = {
  id: string;
  tenant_id: string;
  agent_id: string | null;
  session_id: string | null;
  run_id: string | null;
  tool_call_id: string | null;
  kind: string;
  status: string;
  risk: string | null;
  resource: string | null;
  diff_preview: string | null;
  requester: string | null;
  requested_at: string;
  decided_at: string | null;
  expires_at: string | null;
  agents?: { id?: string; slug?: string | null; name?: string | null } | null;
};

/**
 * The caller's own approval history.
 *
 * An approval row carries the tool call it was about, arguments included, so
 * it is as private as the conversation it happened in. This list used to
 * return every row of the agent computer to any member, private agents' and
 * other people's chats included. It now returns only approvals from
 * conversations the caller owns, the same line the row-level policy on
 * `pending_approvals` draws. (Approvals are no longer created since agent
 * computer 0.276.0; this is history.)
 */
export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const status = parseStatus(request.nextUrl.searchParams.get("status"));
  const page = parseNonNegativeInteger(request.nextUrl.searchParams.get("page"), 0);
  const perPage = clamp(
    parsePositiveInteger(request.nextUrl.searchParams.get("perPage"), PAGE_SIZE_DEFAULT),
    1,
    PAGE_SIZE_MAX,
  );
  const from = page * perPage;
  const to = from + perPage - 1;

  let query = supabaseAdmin()
    .from("pending_approvals")
    .select(
      [
        "id",
        "tenant_id",
        "agent_id",
        "session_id",
        "run_id",
        "tool_call_id",
        "kind",
        "status",
        "risk",
        "resource",
        "diff_preview",
        "requester",
        "requested_at",
        "decided_at",
        "expires_at",
        "agents(id, slug, name)",
        // Inner join: only approvals in a conversation the caller owns.
        "chat_sessions!inner(user_id)",
      ].join(", "),
      { count: "exact" },
    )
    .eq("tenant_id", tenant.tenantId)
    .eq("chat_sessions.user_id", tenant.userId)
    .in("status", APPROVAL_STATUSES);

  if (status !== "all") {
    query = query.eq("status", status);
  }

  const [{ data, error, count }, counts] = await Promise.all([
    query
      .order("requested_at", { ascending: false })
      .range(from, to),
    loadApprovalCounts(tenant.tenantId, tenant.userId),
  ]);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  const rows = dedupeApprovalRows((data ?? []) as unknown as ApprovalRow[]);

  const approvals = rows.map((row) => {
    const preview = parsePreview(row.diff_preview);
    const agent = row.agents ?? null;
    // `pending_approvals.session_id` is FK with `ON DELETE SET NULL`, so a
    // deleted thread leaves this null on the row. We used to "infer" a
    // nearest-by-time session for that agent here, but that turned out to
    // land users on a completely unrelated thread when they tapped "Open
    // chat". A null sessionId is better — the inbox card already disables
    // the button and renders "Thread unavailable".
    const sessionId = row.session_id;
    return {
      id: row.id,
      tenantId: row.tenant_id,
      agentId: row.agent_id,
      agentSlug: agent?.slug ?? null,
      agentName: agent?.name ?? agent?.slug ?? "Agent",
      sessionId,
      runId: row.run_id ?? stringField(preview.runId),
      toolCallId: row.tool_call_id ?? stringField(preview.toolCallId),
      kind: row.kind,
      status: row.status,
      risk: row.risk,
      toolName: row.resource ?? stringField(preview.toolName) ?? "tool",
      args: preview.args ?? preview.payload ?? preview,
      requester: row.requester,
      requestedAt: row.requested_at,
      decidedAt: row.decided_at,
      expiresAt: row.expires_at,
    };
  });

  const total = count ?? rows.length;
  return NextResponse.json(
    {
      approvals,
      status,
      page,
      perPage,
      total,
      hasMore: from + approvals.length < total,
      counts,
    },
    { headers: NO_STORE },
  );
}

function parseStatus(value: string | null): ApprovalInboxStatus {
  if (value === "approved" || value === "denied" || value === "pending") {
    return value;
  }
  return "all";
}

function parsePositiveInteger(value: string | null, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInteger(value: string | null, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

async function loadApprovalCounts(
  tenantId: string,
  userId: string,
): Promise<Record<ApprovalInboxStatus, number>> {
  const entries = await Promise.all(
    APPROVAL_STATUSES.map(async (status) => {
      const { count } = await supabaseAdmin()
        .from("pending_approvals")
        .select("id, chat_sessions!inner(user_id)", { count: "exact", head: true })
        .eq("tenant_id", tenantId)
        .eq("chat_sessions.user_id", userId)
        .eq("status", status);
      return [status, count ?? 0] as const;
    }),
  );
  const counts = Object.fromEntries(entries) as Record<ApprovalStatus, number>;
  return {
    pending: counts.pending ?? 0,
    approved: counts.approved ?? 0,
    denied: counts.denied ?? 0,
    all: (counts.pending ?? 0) + (counts.approved ?? 0) + (counts.denied ?? 0),
  };
}

function dedupeApprovalRows(rows: ApprovalRow[]): ApprovalRow[] {
  const byKey = new Map<string, ApprovalRow>();
  for (const row of rows) {
    const key = approvalDedupeKey(row);
    const previous = byKey.get(key);
    if (!previous || shouldPreferApproval(row, previous)) {
      byKey.set(key, row);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime(),
  );
}

function approvalDedupeKey(row: ApprovalRow): string {
  const toolCallId = row.tool_call_id ?? stringField(parsePreview(row.diff_preview).toolCallId);
  if (row.session_id && toolCallId) return `${row.session_id}:${toolCallId}`;
  return row.id;
}

function shouldPreferApproval(candidate: ApprovalRow, current: ApprovalRow): boolean {
  const rankDelta = approvalStatusRank(candidate.status) - approvalStatusRank(current.status);
  if (rankDelta !== 0) return rankDelta > 0;
  return new Date(candidate.requested_at).getTime() >= new Date(current.requested_at).getTime();
}

function approvalStatusRank(status: string): number {
  if (status === "approved" || status === "denied") return 3;
  if (status === "expired") return 2;
  return 1;
}

function parsePreview(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function stringField(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
