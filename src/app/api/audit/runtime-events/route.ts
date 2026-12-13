import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const SEVERITIES = new Set(["info", "warning", "error", "critical"]);

type RuntimeAuditEvent = {
  tenantId?: unknown;
  agentSlug?: unknown;
  agentId?: unknown;
  kind?: unknown;
  title?: unknown;
  detail?: unknown;
  severity?: unknown;
  channel?: unknown;
  status?: unknown;
  traceId?: unknown;
  runId?: unknown;
  toolCallId?: unknown;
  approvalId?: unknown;
  externalMessageId?: unknown;
  occurredAt?: unknown;
  rawPayload?: unknown;
};

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as RuntimeAuditEvent | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  const kind = stringValue(body.kind);
  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!kind) {
    return NextResponse.json({ error: "kind is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const agentId = await resolveAgentId({
    tenantId,
    agentId: stringValue(body.agentId),
    agentSlug: stringValue(body.agentSlug),
  });
  const severity = normalizeSeverity(body.severity);
  const occurredAt = parseDate(body.occurredAt)?.toISOString();

  const insert = await admin.from("agent_events").insert({
    tenant_id: tenantId,
    agent_id: agentId,
    kind,
    title: stringValue(body.title),
    detail: stringValue(body.detail),
    severity,
    occurred_at: occurredAt,
    channel: stringValue(body.channel),
    status: stringValue(body.status),
    trace_id: stringValue(body.traceId),
    run_id: stringValue(body.runId),
    tool_call_id: stringValue(body.toolCallId),
    approval_id: stringValue(body.approvalId),
    external_message_id: stringValue(body.externalMessageId),
    raw_payload: sanitizeRawPayload(body.rawPayload),
  });

  if (insert.error) {
    return NextResponse.json(
      { error: insert.error.message },
      { status: 500, headers: NO_STORE },
    );
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

async function resolveAgentId(input: {
  tenantId: string;
  agentId: string | null;
  agentSlug: string | null;
}): Promise<string | null> {
  if (input.agentId) return input.agentId;
  if (!input.agentSlug) return null;
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("id")
    .eq("tenant_id", input.tenantId)
    .eq("slug", input.agentSlug)
    .maybeSingle();
  return data?.id ?? null;
}

function normalizeSeverity(value: unknown): "info" | "warning" | "error" | "critical" {
  const text = stringValue(value);
  return text && SEVERITIES.has(text) ? (text as "info" | "warning" | "error" | "critical") : "info";
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function sanitizeRawPayload(value: unknown): Json | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  try {
    return JSON.parse(JSON.stringify(value)) as Json;
  } catch {
    return null;
  }
}

