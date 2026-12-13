import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { resolveChatRunForViewer } from "@/lib/chat/run-access";
import { canSteerChatRun, readRuntimeSteerAnswer, type SteerResponse } from "@/lib/chat/run-steer";
import { getSessionAccess } from "@/lib/chat/session-access";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = Promise<{ runId: string }>;

/**
 * Hand a message to the reply that is still running, instead of sending it as
 * the next turn (docs/chat-follow-up-steer.md).
 *
 * Text only: a steered message joins a turn whose files were staged when it
 * started, so a message with attachments always goes out as its own turn.
 *
 * `delivered: false` is an answer, not an error (`SteerRefusal`): the composer
 * queues the message and it goes out when the reply ends. Only a caller with
 * no business here at all gets an HTTP error.
 *
 * `delivered: true` means the agent computer queued the message for the agent
 * loop. Whether the loop read it is told by the run's own stream: a
 * `data-user-message` frame carrying `signalId`, or `data-steer-withdrawn`
 * naming it when the reply ended first.
 */
export async function POST(request: NextRequest, { params }: { params: Params }): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { runId } = await params;

  let body: { content?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!content) {
    return NextResponse.json({ error: "content is required" }, { status: 400, headers: NO_STORE });
  }

  const resolved = await resolveChatRunForViewer({
    runId,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
  });
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status, headers: NO_STORE });
  }
  const run = resolved.run;
  if (!run.session_id) {
    return NextResponse.json({ error: "run not found" }, { status: 404, headers: NO_STORE });
  }

  // The same gate a send goes through (`/api/chat`): a member who may write
  // in this thread, and a thread that takes turns from the web app at all.
  const admin = supabaseAdmin();
  const access = await getSessionAccess(admin, {
    sessionId: run.session_id,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
  });
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status, headers: NO_STORE });
  }
  if (access.access.channelPlatform || access.access.runSurface) {
    return NextResponse.json(
      { error: "this conversation takes no messages from the web app" },
      { status: 403, headers: NO_STORE },
    );
  }

  const refusal = canSteerChatRun(run, tenant.userId);
  if (refusal) return answer({ delivered: false, reason: refusal });

  // Minted here, not by the client: the id becomes the stored message's id on
  // the agent computer, and a caller must not be able to pick one that exists.
  const signalId = crypto.randomUUID();
  let result: SteerResponse;
  try {
    const { response } = await tenantRuntimeFetch(
      run.tenant_id,
      `/admin/background-runs/${encodeURIComponent(run.runtime_run_id ?? "")}/steer`,
      { method: "POST", body: JSON.stringify({ id: signalId, content }) },
    );
    result = readRuntimeSteerAnswer(
      response.status,
      await response.json().catch(() => null),
      signalId,
    );
  } catch {
    result = { delivered: false, reason: "not_running" };
  }

  if (result.delivered) {
    // A message went into the thread: same "last activity" bump a send makes.
    await admin
      .from("chat_sessions")
      .update({ last_message_at: new Date().toISOString() })
      .eq("id", run.session_id)
      .then(
        () => null,
        () => null,
      );
  }
  return answer(result);
}

function answer(result: SteerResponse): Response {
  return NextResponse.json(result, { headers: NO_STORE });
}
