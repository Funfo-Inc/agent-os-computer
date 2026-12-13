import "server-only";

import { randomUUID } from "node:crypto";

import { after } from "next/server";

import { getSessionAccess } from "@/lib/chat/session-access";
import { normalizeLocale } from "@/lib/i18n/locales";
import { codingCliRequestContextFromEntries } from "@/lib/models/coding-cli-options";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import type { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import {
  PROCESS_FOLLOW_UP_DEPTH_KEY,
  PROCESS_FOLLOW_UP_TRIGGER_KIND,
  processFollowUpPrompt,
  type FinishedProcess,
} from "./process-follow-up-prompt";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * "Tell me when it finishes": the turn an agent gets when a background command
 * it asked to be woken for has exited
 * (apps/mastra-runtime/src/process-follow-ups.ts).
 *
 * It is an ordinary background run of the same agent in the SAME conversation,
 * started by the agent computer instead of by a person pressing send. So it
 * gets everything a chat turn has with no new machinery: it queues behind a
 * turn still running in that conversation, an open tab shows it live, Stop and
 * Steer work, and the conversation shows an unread dot when it is done.
 *
 * It runs as the person the agent was answering when it started the command,
 * and only if that person can still send in that conversation.
 */

/** Per conversation, per hour: a loop of follow-ups that start more commands stops here. */
export const PROCESS_FOLLOW_UPS_PER_HOUR = 12;
/** A follow-up turn may start a watched command of its own, this deep. */
export const PROCESS_FOLLOW_UP_MAX_DEPTH = 3;

export type ProcessFollowUpInput = {
  tenantId: string;
  agentSlug: string;
  sessionId: string;
  actingUserId: string;
  /** One follow-up per finished process, however often the agent computer retries. */
  followUpKey: string;
  depth: number;
  note: string | null;
  process: FinishedProcess;
  /**
   * The coding CLI choice of the message that started the process (model,
   * effort, the API key switch), as the agent computer sends it back: the
   * follow-up turn is still that message's work. Checked again here.
   */
  codingCli?: unknown;
};

export type ProcessFollowUpResult =
  | { ok: true; runId: string; duplicate: boolean }
  | { ok: false; status: number; error: string };

/**
 * Drop the opening message from follow-up runs of this conversation that have
 * ended. The run row carries it only so an open chat can show what the turn
 * is about before the transcript has it (`kickoff_prompt`); it quotes a
 * command's output, which belongs on the agent computer with the transcript
 * and not in the database (docs/storage-boundary.md).
 */
export async function forgetEndedFollowUpPrompts(admin: SupabaseAdmin, sessionId: string): Promise<void> {
  const { data } = await admin
    .from("background_agent_runs")
    .select("id, metadata")
    .eq("session_id", sessionId)
    .eq("trigger_kind", PROCESS_FOLLOW_UP_TRIGGER_KIND)
    .not("status", "in", "(queued,running,waiting_approval)")
    .not("metadata->>kickoff_prompt", "is", null)
    .limit(50);
  for (const row of (data ?? []) as Array<{ id: string; metadata: Json }>) {
    if (!row.metadata || typeof row.metadata !== "object" || Array.isArray(row.metadata)) continue;
    const rest = { ...(row.metadata as Record<string, Json | undefined>) };
    delete rest.kickoff_prompt;
    await admin.from("background_agent_runs").update({ metadata: rest as Json }).eq("id", row.id);
  }
}

async function userEmailAndLocale(admin: SupabaseAdmin, userId: string) {
  const { data } = await admin.auth.admin.getUserById(userId);
  return {
    email: data?.user?.email ?? null,
    locale: normalizeLocale(data?.user?.user_metadata?.locale),
  };
}

export async function startProcessFollowUpRun(
  admin: SupabaseAdmin,
  input: ProcessFollowUpInput,
): Promise<ProcessFollowUpResult> {
  const { tenantId, sessionId, actingUserId } = input;
  if (input.depth >= PROCESS_FOLLOW_UP_MAX_DEPTH) {
    return { ok: false, status: 409, error: "too many follow-ups in a row" };
  }

  // The same rule as sending a message in this conversation.
  const access = await getSessionAccess(admin, { sessionId, tenantId, userId: actingUserId });
  if (!access.ok) return { ok: false, status: access.status, error: access.error };
  if (access.access.agentSlug !== input.agentSlug) {
    return { ok: false, status: 409, error: "this conversation belongs to another agent" };
  }
  // A chat-app thread has no Agent OS owner to run a turn for.
  if (access.access.channelPlatform || !access.access.ownerUserId) {
    return { ok: false, status: 409, error: "follow-up turns are for Agent OS chats only" };
  }
  const ownerUserId = access.access.ownerUserId;

  const { data: existing } = await admin
    .from("background_agent_runs")
    .select("id")
    .eq("session_id", sessionId)
    .eq("trigger_kind", PROCESS_FOLLOW_UP_TRIGGER_KIND)
    .filter("metadata->process_follow_up->>key", "eq", input.followUpKey)
    // One that never reached the agent computer does not count: the retry runs.
    .neq("status", "failed")
    .limit(1);
  const duplicate = (existing ?? [])[0] as { id: string } | undefined;
  if (duplicate) return { ok: true, runId: duplicate.id, duplicate: true };

  // Earlier follow-ups here that have ended since (if their own cleanup missed).
  await forgetEndedFollowUpPrompts(admin, sessionId).catch(() => undefined);

  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from("background_agent_runs")
    .select("id", { count: "exact", head: true })
    .eq("session_id", sessionId)
    .eq("trigger_kind", PROCESS_FOLLOW_UP_TRIGGER_KIND)
    .gte("created_at", since);
  if ((count ?? 0) >= PROCESS_FOLLOW_UPS_PER_HOUR) {
    return { ok: false, status: 409, error: "too many follow-ups in this conversation this hour" };
  }

  const [acting, owner] = await Promise.all([
    userEmailAndLocale(admin, actingUserId),
    ownerUserId === actingUserId ? null : userEmailAndLocale(admin, ownerUserId),
  ]);
  // The conversation's folder on the agent computer is its owner's; the
  // caller is who the agent was answering. Both exactly as a chat turn sets
  // them (src/app/api/chat/route.ts), so the follow-up turn lands in the same
  // sandbox the command was started in.
  const ownerEmail = owner ? (owner.email ?? acting.email) : acting.email;

  const controlRunId = randomUUID();
  const runtimeRunId = randomUUID();
  const prompt = processFollowUpPrompt({ locale: acting.locale, process: input.process, note: input.note });
  const now = new Date().toISOString();
  const { error: insertError } = await admin.from("background_agent_runs").insert({
    id: controlRunId,
    tenant_id: tenantId,
    agent_id: access.access.agentId,
    session_id: sessionId,
    runtime_run_id: runtimeRunId,
    trigger_kind: PROCESS_FOLLOW_UP_TRIGGER_KIND,
    status: "queued",
    created_by: actingUserId,
    owner_user_id: ownerUserId,
    metadata: {
      agent_slug: input.agentSlug,
      // Shown as the turn's opening message until the transcript has it.
      kickoff_prompt: prompt,
      process_follow_up: {
        key: input.followUpKey,
        pid: input.process.pid,
        exit_code: input.process.exitCode,
        depth: input.depth,
      },
    } satisfies Json,
  });
  if (insertError) return { ok: false, status: 500, error: insertError.message };
  await admin.from("chat_sessions").update({ last_message_at: now }).eq("id", sessionId);

  const requestContext = {
    tenant_id: tenantId,
    user_id: actingUserId,
    ...(ownerEmail ? { user_email: ownerEmail, owner_email: ownerEmail } : {}),
    ...(acting.email ? { caller_email: acting.email } : {}),
    owner_user_id: ownerUserId,
    session_id: sessionId,
    locale: acting.locale,
    // A turn nobody typed: tools that only a person's own turn may use (making
    // or changing tasks) stay off, since the output it reads may come from
    // code somebody else wrote.
    trigger_kind: PROCESS_FOLLOW_UP_TRIGGER_KIND,
    [PROCESS_FOLLOW_UP_DEPTH_KEY]: input.depth + 1,
    ...codingCliRequestContextFromEntries(input.codingCli),
  };
  let failure: string | null = null;
  try {
    const { response } = await tenantRuntimeFetch(tenantId, "/admin/background-runs", {
      method: "POST",
      body: JSON.stringify({
        runId: runtimeRunId,
        controlRunId,
        agentSlug: input.agentSlug,
        messages: [{ role: "user", content: prompt }],
        options: {
          memory: { thread: sessionId, resource: access.access.memoryResourceId },
          requestContext,
          runtimeContext: requestContext,
        },
      }),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      failure = `runtime returned ${response.status}: ${body.slice(0, 300)}`;
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  if (failure) {
    await admin
      .from("background_agent_runs")
      .update({ status: "failed", last_error: failure.slice(0, 500), completed_at: new Date().toISOString() })
      .eq("id", controlRunId);
    // 502: the agent computer tries again.
    return { ok: false, status: 502, error: failure };
  }

  const keepWarm = async () => {
    try {
      const { keepRuntimeWarm } = await import("@/lib/tasks/keep-runtime-warm");
      await keepRuntimeWarm({
        controlRunId,
        runtimeRunId,
        tenantId,
        agentId: access.access.agentId,
        sessionId,
        userId: ownerUserId,
      });
    } catch (error) {
      console.warn("[process-follow-up] keepRuntimeWarm failed", controlRunId, error);
    }
    // It resolves when the run has ended: the transcript has the message now.
    await forgetEndedFollowUpPrompts(admin, sessionId).catch(() => undefined);
  };
  try {
    after(keepWarm);
  } catch {
    void keepWarm();
  }
  return { ok: true, runId: controlRunId, duplicate: false };
}
