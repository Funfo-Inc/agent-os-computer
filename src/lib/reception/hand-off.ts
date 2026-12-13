import "server-only";

import { randomUUID } from "node:crypto";

import { after } from "next/server";

import type { Locale } from "@/lib/i18n/locales";
import { ensureMastraMemoryThread } from "@/lib/mastra/open-agent-stream";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import type { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import { RECEPTION_COPY, type ReceptionHandOffInput } from "./copy";
import { CALL_HAND_OFF_TRIGGER_KIND, CALL_ORIGIN_CONTEXT_KEY, callHandOffPrompt } from "./hand-off-prompt";
import type { ReceptionAgent } from "./project";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export { CALL_HAND_OFF_TRIGGER_KIND, CALL_ORIGIN_CONTEXT_KEY };

/**
 * Per agent, per hour. Anyone can dial the number, and every hand-off is a
 * full agent run — past this the follow-up is still posted for the team, just
 * not started on its own.
 */
export const CALL_HAND_OFFS_PER_HOUR = 20;

/** Was this conversation opened by a phone call's hand-off? */
export async function isCallHandOffSession(admin: SupabaseAdmin, sessionId: string): Promise<boolean> {
  const { data } = await admin
    .from("background_agent_runs")
    .select("id")
    .eq("session_id", sessionId)
    .eq("trigger_kind", CALL_HAND_OFF_TRIGGER_KIND)
    .limit(1);
  return (data ?? []).length > 0;
}

export async function recentCallHandOffCount(
  admin: SupabaseAdmin,
  tenantId: string,
  agentId: string,
): Promise<number> {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from("background_agent_runs")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("agent_id", agentId)
    .eq("trigger_kind", CALL_HAND_OFF_TRIGGER_KIND)
    .gte("created_at", since);
  return count ?? 0;
}

/**
 * Start one hand-off as a background run of the agent, in a new conversation
 * of the agent's owner — so it sits in their sidebar, and its approval cards
 * reach them. Throws when the runtime refused the run.
 */
export async function startCallHandOffRun(
  admin: SupabaseAdmin,
  input: {
    tenantId: string;
    agent: ReceptionAgent;
    ownerUserId: string;
    ownerEmail: string | null;
    locale: Locale;
    request: ReceptionHandOffInput;
    callerNumber: string | null;
    callSid: string | null;
    transcript: string;
  },
): Promise<string> {
  const { tenantId, agent, ownerUserId } = input;
  const title = RECEPTION_COPY[input.locale].handOffSessionTitle(input.request.task.slice(0, 60));
  const { data: session, error: sessionError } = await admin
    .from("chat_sessions")
    .insert({
      tenant_id: tenantId,
      agent_id: agent.id,
      user_id: ownerUserId,
      title,
      last_message_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (sessionError || !session) throw new Error(sessionError?.message ?? "failed to create the follow-up session");
  const sessionId = (session as { id: string }).id;
  // The owner's own resource, like any chat of theirs: the conversation then
  // opens from their sidebar, and they can carry on in it.
  await ensureMastraMemoryThread({
    tenantId,
    agentSlug: agent.slug,
    threadId: sessionId,
    resourceId: ownerUserId,
    title,
    metadata: { source: "call-hand-off", ...(input.callSid ? { call_sid: input.callSid } : {}) },
  });

  const controlRunId = randomUUID();
  const runtimeRunId = randomUUID();
  const { error: insertError } = await admin.from("background_agent_runs").insert({
    id: controlRunId,
    tenant_id: tenantId,
    agent_id: agent.id,
    session_id: sessionId,
    runtime_run_id: runtimeRunId,
    trigger_kind: CALL_HAND_OFF_TRIGGER_KIND,
    status: "queued",
    created_by: ownerUserId,
    owner_user_id: ownerUserId,
    metadata: {
      agent_slug: agent.slug,
      call_hand_off: {
        call_sid: input.callSid,
        caller_number: input.callerNumber,
        task: input.request.task,
        urgency: input.request.urgency,
      },
    } satisfies Json,
  });
  if (insertError) throw new Error(insertError.message);

  const requestContext = {
    tenant_id: tenantId,
    user_id: ownerUserId,
    ...(input.ownerEmail ? { user_email: input.ownerEmail } : {}),
    owner_user_id: ownerUserId,
    session_id: sessionId,
    background_run_id: controlRunId,
    trigger_kind: CALL_HAND_OFF_TRIGGER_KIND,
    locale: input.locale,
    [CALL_ORIGIN_CONTEXT_KEY]: "phone",
  };
  const { response } = await tenantRuntimeFetch(tenantId, "/admin/background-runs", {
    method: "POST",
    body: JSON.stringify({
      runId: runtimeRunId,
      controlRunId,
      agentSlug: agent.slug,
      messages: [{ role: "user", content: callHandOffPrompt(input) }],
      options: {
        memory: { thread: sessionId, resource: ownerUserId },
        requestContext,
        runtimeContext: requestContext,
      },
    }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    await admin
      .from("background_agent_runs")
      .update({
        status: "failed",
        last_error: `runtime returned ${response.status}: ${body.slice(0, 500)}`,
        completed_at: new Date().toISOString(),
      })
      .eq("id", controlRunId);
    throw new Error(`runtime returned ${response.status}: ${body.slice(0, 300)}`);
  }

  const keepWarm = async () => {
    try {
      const { keepRuntimeWarm } = await import("@/lib/tasks/keep-runtime-warm");
      await keepRuntimeWarm({
        controlRunId,
        runtimeRunId,
        tenantId,
        agentId: agent.id,
        sessionId,
        userId: ownerUserId,
      });
    } catch (error) {
      console.warn("[reception] hand-off keepRuntimeWarm failed", controlRunId, error);
    }
  };
  try {
    after(keepWarm);
  } catch {
    void keepWarm();
  }
  return controlRunId;
}
