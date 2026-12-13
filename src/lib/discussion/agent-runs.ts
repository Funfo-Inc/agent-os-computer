import "server-only";

import { randomUUID } from "node:crypto";

import { after } from "next/server";

import {
  CONTEXT_MESSAGE_LIMIT,
  fitContextWindow,
  KICKOFF_CHAR_BUDGET,
} from "@/lib/discussion/context-window";
import { fileTokensToAgentText } from "@/lib/discussion/file-tokens";
import {
  canDispatchFromDepth,
  mentionAuthor,
  mentionDepthOf,
  peerMentionLines,
} from "@/lib/discussion/mention-chain";
import {
  advancedQueue,
  MENTION_QUEUE_KEY,
  queueMetadata,
  reviveQueue,
  sequenceRequests,
} from "@/lib/discussion/mention-queue";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n/locales";
import { translate } from "@/lib/i18n/translate";
import { ensureMastraMemoryThread } from "@/lib/mastra/open-agent-stream";
import { mentionsToPlainText } from "@/lib/projects/mentions";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import {
  fetchFinalAssistantSummary,
  fetchRunErrorText,
} from "@/lib/tasks/background-run-reconcile";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * `@agent` in a discussion surface → an agent run whose reply lands back in
 * that surface.
 *
 * This engine is the shared core of what used to be three near-identical
 * modules (project topics, ticket channels, feed channels): enqueue a
 * `background_agent_runs` row, hand the runtime a kickoff prompt carrying the
 * conversation so far, drain the run's stream in `after()`, and on terminal
 * status turn the agent's final assistant text into a message posted back to
 * the surface — so no runtime image change is needed for an agent to "speak"
 * anywhere a mention can reach it.
 *
 * Everything surface-specific — where messages live, how the anchor is named
 * in run metadata, what the kickoff prompt opens with, how the reply is
 * inserted and fanned out — is a {@link DiscussionRunSurface}. The engine owns
 * the lifecycle; a surface owns its tables and words.
 *
 * Agents answer only when mentioned, never to every message. Several agents
 * mentioned together answer one at a time, in mention order, each reading the
 * replies before its own (`mention-queue.ts`).
 */

/**
 * How many mentioned agents one message may wake. They answer one at a time,
 * so this no longer bounds load on the agent computer; it only guards against
 * `@`-spam.
 */
export const MAX_AGENTS_PER_DISCUSSION_MESSAGE = 10;

const TERMINAL_RUN_STATUSES = new Set(["succeeded", "failed", "cancelled", "timeout"]);

/** Column list every surface's context query must select. */
export const DISCUSSION_CONTEXT_COLUMNS =
  "id, body, author_id, agent_id, parent_id, created_at";

export type DiscussionMentionAgent = {
  id: string;
  slug: string;
  name: string;
};

export type DiscussionRunRequestBase = {
  admin: SupabaseAdmin;
  tenantId: string;
  /** The message that carried the mention. */
  message: { id: string; body: string; created_at: string };
  /**
   * The conversation the mention belongs to — the mention's own id when it was
   * posted at channel level, its parent when it came from a thread. Used to
   * gather context, not to place the reply.
   */
  threadRootId: string;
  /**
   * Where the answer goes: `null` posts it at channel level (a channel-level
   * mention is answered in the open, Slack-style), a thread root posts it as a
   * reply inside that thread.
   */
  replyParentId: string | null;
  agent: DiscussionMentionAgent;
  requestedByUserId: string | null;
  requestedByEmail: string | null;
  requestedByName: string | null;
  /** Locale of the person who wrote the mention — the kickoff prompt's language. */
  locale: Locale;
  /** `user:<id>` / `agent:<slug>` → display name, for rendering mention tokens. */
  names: ReadonlyMap<string, string>;
  /**
   * How many agent-authored mentions separate this run from the human's
   * message: 0 when a person typed the mention (the default), 1 when an
   * agent's reply did. Stamped on the run row and read back at reconcile time
   * to cap chains — see `mention-chain.ts`.
   */
  mentionDepth?: number;
  /**
   * True when an agent wrote the mention outside a reply chain — an agent's
   * `group_post` (depth stays 0 there, since the feed never chains). With
   * `mentionDepth`, decides `mentionAuthor`.
   */
  writtenByAgent?: boolean;
  /**
   * Other agents the mentioned agent may bring into the discussion by writing
   * `@slug` in its reply. Listed in the kickoff prompt while the run may still
   * dispatch; surfaces whose replies never chain (tickets, the feed) leave it
   * unset and their prompts say nothing.
   */
  peers?: DiscussionMentionAgent[];
  /**
   * Set by the engine, not by callers. This agent's place among the agents
   * the same message mentioned (0 answers first); later ones are told the
   * replies posted since the message.
   */
  queuePosition?: number;
  /** Names of every agent the message mentioned, in answer order, when more than one. */
  mentionOrder?: string[];
};

/**
 * Where an agent-authored reply came from, handed to a surface's `postReply`
 * so it can resolve the `@`s the agent wrote: who wrote it, whose run access
 * backs a further dispatch, the prompt language, and how deep in a mention
 * chain the reply already sits. Absent on the engine's own status notes
 * ("Couldn't start this run"), which must never wake anyone.
 */
export type DiscussionReplyOrigin = {
  runId: string;
  author: DiscussionMentionAgent;
  requestedByUserId: string | null;
  locale: Locale;
  mentionDepth: number;
};

export type DiscussionRunOutcome = {
  agentSlug: string;
  ok: boolean;
  runId?: string;
  error?: string;
};

export type DiscussionRunRow = {
  id: string;
  tenant_id: string;
  agent_id: string | null;
  status: string;
  last_error: string | null;
  metadata: Json;
  runtime_run_id: string | null;
};

/**
 * Structural slice of the Supabase query builder the engine's context loader
 * needs. A surface returns its base query (table + anchor filters, selecting
 * {@link DISCUSSION_CONTEXT_COLUMNS}); the engine applies the shared window,
 * ordering and thread filter on top.
 */
export interface DiscussionContextQuery extends PromiseLike<{ data: unknown }> {
  lt(column: "created_at", value: string): DiscussionContextQuery;
  gt(column: "created_at", value: string): DiscussionContextQuery;
  order(column: "created_at", options: { ascending: boolean }): DiscussionContextQuery;
  limit(count: number): DiscussionContextQuery;
  or(filters: string): DiscussionContextQuery;
}

export type DiscussionReplyInput<TAnchor> = {
  tenantId: string;
  anchor: TAnchor;
  parentId: string | null;
  agentId: string | null;
  body: string;
  /** Set when `body` is an agent's actual answer; see {@link DiscussionReplyOrigin}. */
  origin?: DiscussionReplyOrigin;
};

export type DiscussionRunSurface<TReq extends DiscussionRunRequestBase, TAnchor> = {
  /** `background_agent_runs.trigger_kind` for this surface's runs. */
  triggerKind: string;
  /**
   * Namespace key for this surface's payload inside run metadata. The
   * reconcile claim (`reconciled_at`) lives under it, and prior-session lookup
   * filters on it — so it must stay stable across releases.
   */
  metadataKey: string;
  /** Log prefix, e.g. `[projects] topic`. */
  logScope: string;
  /** Title for the owner-less session and its Mastra memory thread. */
  sessionTitle(req: TReq): string;
  /** Mastra memory resource shared by every agent on the anchor. */
  memoryResource(req: TReq): string;
  /** Metadata stamped on the Mastra memory thread. */
  threadMetadata(req: TReq): Record<string, string>;
  /**
   * The metadata field (under `metadataKey`) whose value identifies the
   * anchor, used to find the agent's prior session on the same anchor.
   */
  sessionKey(req: TReq): { field: string; value: string };
  /** The full namespace payload stored under `metadataKey` on the run row. */
  runMetadata(req: TReq): Record<string, Json>;
  /** Surface-specific keys merged into the runtime request context. */
  requestContextExtras(req: TReq): Record<string, string | null>;
  /** Recheck access after a queued request, before any private context is read. */
  canStart?(req: TReq): Promise<boolean>;
  /**
   * Localized lines opening the kickoff prompt (surface line + purpose).
   *
   * Deliberately synchronous: a surface names and locates the thing under
   * discussion, it does not go fetch it. The artifact surface used to inline a
   * page's body here, which is why this once allowed a promise — see
   * `pageLocation` in `src/lib/projects/artifact-agent-runs.ts` for why
   * pointing at the file beats copying it.
   */
  introLines(req: TReq): string[];
  /**
   * Localized closing instruction telling the agent how its reply is used.
   * Receives the request so a surface can word the audience correctly (e.g.
   * the feed's public vs members-only channels).
   */
  replyInstruction(locale: Locale, req: TReq): string;
  /** Base context query: table + anchor filters, standard column select. */
  contextQuery(req: TReq): DiscussionContextQuery;
  /** Anchor for the failure note posted when the enqueue itself fails. */
  anchorOf(req: TReq): TAnchor;
  /** Anchor recovered from a run row's namespace metadata at reconcile time. */
  anchorFromMetadata(meta: Record<string, Json | undefined>): TAnchor | null;
  /** Insert the agent-authored reply and fan out its notifications. */
  postReply(admin: SupabaseAdmin, input: DiscussionReplyInput<TAnchor>): Promise<void>;
};

export type DiscussionRunEngine<TReq extends DiscussionRunRequestBase> = {
  triggerKind: string;
  /**
   * Queue one run per mentioned agent and start the first; the rest answer one
   * at a time as each finishes. Never throws: a runtime that's down leaves a
   * short agent-authored note on the surface instead of failing the human's
   * message, which has already been persisted by the time we get here.
   */
  enqueueRuns(requests: TReq[]): Promise<DiscussionRunOutcome[]>;
  reconcileRunById(admin: SupabaseAdmin, runId: string): Promise<boolean>;
  /**
   * Post the agent's answer once its run finishes. Idempotent via
   * `metadata.<metadataKey>.reconciled_at`, so the several places that notice
   * a terminal run (stream drain, runtime sweeper, UI-triggered probe) can all
   * call it without duplicating the message.
   */
  reconcileRun(admin: SupabaseAdmin, run: DiscussionRunRow): Promise<boolean>;
};

export function createDiscussionRunEngine<
  TReq extends DiscussionRunRequestBase,
  TAnchor,
>(surface: DiscussionRunSurface<TReq, TAnchor>): DiscussionRunEngine<TReq> {
  /**
   * Report a run that never got off the ground: log it with the surface's own
   * identity, and leave a short agent-authored note where the mention was, so
   * the channel says something rather than waiting on a reply that isn't
   * coming.
   */
  async function reportFailedStart(request: TReq, message: string): Promise<void> {
    console.error(`${surface.logScope} agent run failed to queue`, {
      agentSlug: request.agent.slug,
      // The surface's own identity (ticket id, topic, channel, artifact
      // key) — without it a fleet-wide runtime outage logs N identical
      // lines nobody can attribute.
      anchor: surface.anchorOf(request),
      error: message,
    });
    await surface.postReply(request.admin, {
      tenantId: request.tenantId,
      anchor: surface.anchorOf(request),
      parentId: request.replyParentId,
      agentId: request.agent.id,
      body: translate(request.locale, "Couldn't start this run: {message}", {
        message: message.slice(0, 300),
      }),
    });
  }

  async function enqueueRuns(requests: TReq[]): Promise<DiscussionRunOutcome[]> {
    return startInOrder(sequenceRequests(requests.slice(0, MAX_AGENTS_PER_DISCUSSION_MESSAGE)), "after-response");
  }

  /**
   * Register the first request that can be registered and start it; everyone
   * after it rides on its row until it finishes (`mention-queue.ts`). A
   * request whose registration fails gets its note and the next one is tried.
   *
   * From a send, the start waits until after the response so the human who
   * typed the mention isn't kept waiting on a container. When a finished run
   * hands on, there is no response to protect, so the start is awaited: the
   * observer that reconciled it may be a detached task that ends when it does.
   */
  async function startInOrder(
    requests: TReq[],
    start: "after-response" | "now",
  ): Promise<DiscussionRunOutcome[]> {
    const outcomes: DiscussionRunOutcome[] = [];
    for (const [index, request] of requests.entries()) {
      const rest = requests.slice(index + 1);
      try {
        // Only the registration is awaited here — see `registerRun`.
        const registered = await registerRun(request, rest);
        outcomes.push(
          { agentSlug: request.agent.slug, ok: true, runId: registered.controlRunId },
          ...rest.map((waiting) => ({ agentSlug: waiting.agent.slug, ok: true })),
        );
        if (start === "now") await startOrHandOn(request, registered);
        else scheduleRunStart(request, registered);
        return outcomes;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await reportFailedStart(request, message);
        outcomes.push({ agentSlug: request.agent.slug, ok: false, error: message.slice(0, 300) });
      }
    }
    return outcomes;
  }

  /** Hand the runtime its work once the response is on its way. */
  function scheduleRunStart(request: TReq, registered: RegisteredRun): void {
    const start = () => startOrHandOn(request, registered);
    // `after()` needs a request context; outside one (tests, scripts) fall
    // back to a detached promise, same as `scheduleKeepRuntimeWarm`.
    try {
      after(start);
    } catch {
      void start();
    }
  }

  /**
   * Start a registered run. Failures here can no longer travel back to the
   * caller — the human's message was answered long ago — so this owns the
   * whole failure story: flip the row out of its active status (guarded, so it
   * never overwrites a status the reconciler already wrote), leave the same
   * note `startInOrder` would have, and hand the turn to the next agent, since
   * a run that never started is never reconciled.
   */
  async function startOrHandOn(request: TReq, registered: RegisteredRun): Promise<void> {
    try {
      await startRun(request, registered);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await request.admin
        .from("background_agent_runs")
        .update({
          status: "failed",
          last_error: message.slice(0, 500),
          completed_at: new Date().toISOString(),
        })
        .eq("id", registered.controlRunId)
        .in("status", ["queued", "running", "waiting_approval"]);
      // The note is this run's reply, so it takes the reconcile claim: an
      // observer that reconciles the row later must not post a second one or
      // start the next agent again.
      if (!(await claimReconcile(request.admin, registered.controlRunId, "failed"))) return;
      await reportFailedStart(request, message).catch(() => undefined);
      await handOn(request.admin, registered.controlRunId);
    }
  }

  /**
   * Take the one-time right to answer for a finished run. Several observers
   * notice a terminal run (stream drain, runtime sweeper, UI-triggered probe),
   * and a run whose start failed answers for itself; whoever claims posts the
   * reply and starts the next agent. Returns false when someone already has.
   */
  async function claimReconcile(admin: SupabaseAdmin, runId: string, status: string): Promise<boolean> {
    const { data: row } = await admin
      .from("background_agent_runs")
      .select("metadata")
      .eq("id", runId)
      .maybeSingle();
    if (!row) return false;
    const metadata = jsonRecord((row as { metadata: Json }).metadata);
    const anchorMeta = jsonRecord(metadata[surface.metadataKey]);
    if (typeof anchorMeta.reconciled_at === "string") return false;
    const { data: claimed } = await admin
      .from("background_agent_runs")
      .update({
        metadata: {
          ...metadata,
          [surface.metadataKey]: {
            ...anchorMeta,
            reconciled_at: new Date().toISOString(),
            reconciled_status: status,
          },
        } as Json,
      })
      .eq("id", runId)
      .filter(`metadata->${surface.metadataKey}->>reconciled_at`, "is", null)
      .select("id")
      .maybeSingle();
    return Boolean(claimed);
  }

  /**
   * Start the next agent queued behind a finished run, once. Only the holder of
   * the run's reconcile claim calls this, after the run's reply is posted, so
   * the next agent's kickoff prompt already contains it.
   */
  async function handOn(admin: SupabaseAdmin, runId: string): Promise<void> {
    const { data: row } = await admin
      .from("background_agent_runs")
      .select("metadata")
      .eq("id", runId)
      .maybeSingle();
    const metadata = jsonRecord((row as { metadata: Json } | null)?.metadata);
    const queue = metadata[MENTION_QUEUE_KEY];
    const next = reviveQueue<TReq>(queue, admin);
    if (next.length === 0) return;
    const { data: claimed } = await admin
      .from("background_agent_runs")
      .update({
        metadata: {
          ...metadata,
          [MENTION_QUEUE_KEY]: advancedQueue(queue, new Date().toISOString()),
        } as Json,
      })
      .eq("id", runId)
      .filter(`metadata->${MENTION_QUEUE_KEY}->>advanced_at`, "is", null)
      .select("id")
      .maybeSingle();
    if (!claimed) return;
    try {
      await startInOrder(next, "now");
    } catch (error) {
      console.error(`${surface.logScope} could not hand on to the next mentioned agent`, {
        runId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * Everything the deferred start needs, produced by the fast phase.
   */
  type RegisteredRun = {
    controlRunId: string;
    runtimeRunId: string;
    sessionId: string;
    resource: string;
  };

  /**
   * Phase one: claim the run in Supabase. Reads and writes Postgres and
   * nothing else, so it costs milliseconds.
   *
   * Split out of the start below because posting a message used to wait on the
   * whole enqueue — including two calls into the tenant's container, which on
   * a scaled-to-zero runtime means a cold start — before the sender saw their
   * own text land.
   *
   * The row goes in as `queued` BEFORE the runtime knows anything about it,
   * which is what makes the surface's typing indicator appear at once: the
   * channel's GET lists active runs from this table, and probing a run the
   * runtime hasn't been told about yet returns null, which
   * `reconcileActiveRunsAgainstRuntime` deliberately treats as "keep it" so a
   * transient probe failure can't drop a live run.
   */
  async function registerRun(request: TReq, waiting: readonly TReq[] = []): Promise<RegisteredRun> {
    const { admin, tenantId, agent } = request;

    const sessionId = await resolveSession(request);
    const resource = surface.memoryResource(request);
    const controlRunId = randomUUID();
    const runtimeRunId = randomUUID();
    const queue = queueMetadata(request, waiting);
    const metadata = {
      agent_slug: agent.slug,
      // Read back at reconcile time to decide whether THIS run's reply may
      // wake another agent (`mention-chain.ts`).
      mention_depth: request.mentionDepth ?? 0,
      [surface.metadataKey]: surface.runMetadata(request),
      // The agents after this one, started as it finishes (`handOn`).
      ...(queue ? { [MENTION_QUEUE_KEY]: queue } : {}),
    } as Json;

    const { error: insertError } = await admin.from("background_agent_runs").insert({
      id: controlRunId,
      tenant_id: tenantId,
      agent_id: agent.id,
      session_id: sessionId,
      runtime_run_id: runtimeRunId,
      trigger_kind: surface.triggerKind,
      status: "queued",
      created_by: request.requestedByUserId,
      owner_user_id: request.requestedByUserId,
      metadata,
    });
    if (insertError) throw new Error(insertError.message);

    return { controlRunId, runtimeRunId, sessionId, resource };
  }

  /**
   * Phase two: the parts that talk to the tenant's container — create the
   * agent's memory thread, then hand it the kickoff prompt. Runs after the
   * response; a throw is caught by `scheduleRunStart`, which owns the row's
   * failure status and the note on the surface.
   */
  async function startRun(request: TReq, registered: RegisteredRun): Promise<void> {
    const { admin, tenantId, agent } = request;
    const { controlRunId, runtimeRunId, sessionId, resource } = registered;

    if (surface.canStart && !(await surface.canStart(request))) {
      throw new Error({
        en: "Group access changed before this reply could start.",
        ja: "返信を開始する前にグループへのアクセス権が変更されました。",
        "zh-CN": "回复开始前，群组访问权限已更改。",
      }[request.locale]);
    }

    await ensureMastraMemoryThread({
      tenantId,
      agentSlug: agent.slug,
      threadId: sessionId,
      resourceId: resource,
      title: surface.sessionTitle(request),
      metadata: surface.threadMetadata(request),
    });

    const prompt = await buildKickoffPrompt(request);
    const requestContext = {
      tenant_id: tenantId,
      user_id: request.requestedByUserId,
      user_email: request.requestedByEmail,
      owner_user_id: request.requestedByUserId,
      session_id: sessionId,
      background_run_id: controlRunId,
      trigger_kind: surface.triggerKind,
      mention_author: mentionAuthor(request),
      ...surface.requestContextExtras(request),
    };

    const { response } = await tenantRuntimeFetch(tenantId, "/admin/background-runs", {
      method: "POST",
      body: JSON.stringify({
        runId: runtimeRunId,
        controlRunId,
        agentSlug: agent.slug,
        messages: [{ role: "user", content: prompt }],
        options: {
          memory: { thread: sessionId, resource },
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

    scheduleKeepRuntimeWarm(surface.logScope, {
      controlRunId,
      runtimeRunId,
      tenantId,
      agentId: agent.id,
      sessionId,
      userId: request.requestedByUserId,
    });
  }

  /**
   * One memory thread per (anchor, agent), so an agent keeps its footing
   * across mentions on the same anchor. The mapping lives in the prior run's
   * metadata rather than a new column: `background_agent_runs` already indexes
   * (tenant, agent, created_at).
   *
   * The session is deliberately owner-less (`user_id: null`) and carries no
   * `channel_platform`, so it never surfaces in the chat sidebar or an agent's
   * channel logs — a private project's discussion must not leak through a
   * workspace-wide thread list.
   */
  async function resolveSession(request: TReq): Promise<string> {
    const { admin, tenantId, agent } = request;
    const key = surface.sessionKey(request);
    const { data: prior } = await admin
      .from("background_agent_runs")
      .select("session_id")
      .eq("tenant_id", tenantId)
      .eq("agent_id", agent.id)
      .eq("trigger_kind", surface.triggerKind)
      .filter(`metadata->${surface.metadataKey}->>${key.field}`, "eq", key.value)
      .not("session_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const priorSessionId = (prior as { session_id?: string | null } | null)?.session_id ?? null;
    if (priorSessionId) {
      const { data: session } = await admin
        .from("chat_sessions")
        .select("id")
        .eq("id", priorSessionId)
        .maybeSingle();
      if (session) return priorSessionId;
    }

    const { data: created, error } = await admin
      .from("chat_sessions")
      .insert({
        tenant_id: tenantId,
        agent_id: agent.id,
        user_id: null,
        title: surface.sessionTitle(request),
        last_message_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (error || !created) {
      throw new Error(error?.message ?? "failed to create discussion session");
    }
    return created.id;
  }

  /**
   * The kickoff prompt. Written in the mentioning user's language and phrased
   * in product terms only — no framework or provider names reach an agent
   * (AGENTS.md naming rule).
   */
  async function buildKickoffPrompt(request: TReq): Promise<string> {
    const { locale } = request;
    const asker =
      request.requestedByName ??
      request.requestedByEmail ??
      translate(locale, "An agent computer member");
    // Attachment tokens become explicit references: the agent gets the
    // filename plus the drive_object_id its file tools can act on.
    const messageText = fileTokensToAgentText(mentionsToPlainText(request.message.body, request.names));
    // The mention itself always arrives whole; its context gets what's left,
    // up to half of it for the replies posted since (agents answering before
    // this one), the rest for the conversation before.
    const budget = KICKOFF_CHAR_BUDGET - messageText.length;
    const since = await loadRepliesSince(request, Math.floor(budget / 2));
    const history = await loadThreadContext(
      request,
      budget - since.reduce((total, line) => total + line.length, 0),
    );

    const lines = [...surface.introLines(request)];
    if (history.length > 0) {
      lines.push(
        "",
        translate(locale, "Recent messages in this thread (oldest first):"),
        ...history,
      );
    }
    lines.push("", translate(locale, "{author} wrote:", { author: asker }), messageText);
    if (since.length > 0) {
      lines.push("", translate(locale, "Replies since that message (oldest first):"), ...since);
    }
    if (request.mentionOrder && request.mentionOrder.length > 1) {
      lines.push(
        "",
        translate(
          locale,
          "This message mentioned several agents. They answer one at a time, in this order: {agents}. Build on the replies before yours instead of repeating them, and leave the agents after you their part.",
          { agents: request.mentionOrder.join(", ") },
        ),
      );
    }
    lines.push("", surface.replyInstruction(locale, request));
    // Only while the reply can still wake someone: a run at the chain cap is
    // not told about peers, so it doesn't write an `@` that turns out inert.
    const peers = request.peers ?? [];
    if (peers.length > 0 && canDispatchFromDepth(request.mentionDepth ?? 0)) {
      lines.push("", ...peerMentionLines(locale, peers));
    }
    return lines.join("\n");
  }

  /**
   * The thread (or channel) so far, rendered as `- Name: text`, oldest first,
   * fitted into `budget` characters (see `fitContextWindow`).
   */
  async function loadThreadContext(request: TReq, budget: number): Promise<string[]> {
    const { threadRootId, message } = request;
    const query = surface
      .contextQuery(request)
      .lt("created_at", message.created_at)
      .order("created_at", { ascending: false })
      .limit(CONTEXT_MESSAGE_LIMIT);
    // A threaded mention sees its own thread; a channel-level mention sees the
    // anchor's recent messages.
    const { data } =
      threadRootId === message.id
        ? await query
        : await query.or(`id.eq.${threadRootId},parent_id.eq.${threadRootId}`);
    return renderContext(request, ((data ?? []) as ContextRow[]).reverse(), budget);
  }

  /**
   * For an agent queued behind others: what was said after the mention, in the
   * same scope as {@link loadThreadContext} — the replies of the agents that
   * answered first, and anything people added meanwhile. Nothing for the first.
   */
  async function loadRepliesSince(request: TReq, budget: number): Promise<string[]> {
    const { threadRootId, message } = request;
    if (!request.queuePosition) return [];
    const query = surface
      .contextQuery(request)
      .gt("created_at", message.created_at)
      .order("created_at", { ascending: true })
      .limit(CONTEXT_MESSAGE_LIMIT);
    const { data } =
      threadRootId === message.id
        ? await query
        : await query.or(`id.eq.${threadRootId},parent_id.eq.${threadRootId}`);
    return renderContext(request, (data ?? []) as ContextRow[], budget);
  }

  type ContextRow = { body: string; author_id: string | null; agent_id: string | null };

  /** Rows, oldest first, as `- Name: text` lines fitted into `budget` characters. */
  async function renderContext(request: TReq, rows: ContextRow[], budget: number): Promise<string[]> {
    const { admin, tenantId, names, locale } = request;

    const agentNamesById = await agentNameMap(
      admin,
      tenantId,
      rows.map((row) => row.agent_id).filter((id): id is string => Boolean(id)),
    );
    const entries = rows.map((row) => ({
      speaker: row.agent_id
        ? agentNamesById.get(row.agent_id) ?? translate(locale, "Agent")
        : names.get(`user:${row.author_id ?? ""}`) ?? translate(locale, "An agent computer member"),
      // Line breaks survive, indented under the speaker's line: a pasted
      // document, table or log only reads as one with them. Attachments keep
      // their drive_object_id, so a file shared earlier can still be fetched.
      text: fileTokensToAgentText(mentionsToPlainText(row.body, names))
        .trim()
        .replace(/\r\n?/g, "\n")
        .replace(/\n/g, "\n  "),
    }));
    const fitted = fitContextWindow(entries.map((entry) => entry.text), budget);
    // The fit drops the oldest, so what survives is the tail of `entries`.
    const shown = entries.slice(entries.length - fitted.length);
    return fitted.map((text, index) => `- ${shown[index].speaker}: ${text}`);
  }

  async function reconcileRunById(admin: SupabaseAdmin, runId: string): Promise<boolean> {
    if (!runId) return false;
    const { data, error } = await admin
      .from("background_agent_runs")
      .select("id, tenant_id, agent_id, status, last_error, metadata, runtime_run_id")
      .eq("id", runId)
      .maybeSingle();
    if (error || !data) return false;
    return reconcileRun(admin, data as DiscussionRunRow);
  }

  async function reconcileRun(admin: SupabaseAdmin, run: DiscussionRunRow): Promise<boolean> {
    if (!TERMINAL_RUN_STATUSES.has(run.status)) return false;
    const metadata = jsonRecord(run.metadata);
    const anchorMeta = jsonRecord(metadata[surface.metadataKey]);
    const anchor = surface.anchorFromMetadata(anchorMeta);
    // Absent (channel-level mention) → a top-level message on the anchor.
    const replyParentId = metadataString(anchorMeta.reply_parent_id);
    if (!anchor) return false;
    if (typeof anchorMeta.reconciled_at === "string") return false;

    // Claim the reconcile before the (slow) runtime read so a concurrent
    // caller doesn't post the same reply twice.
    if (!(await claimReconcile(admin, run.id, run.status))) return false;

    const locale = normalizeLocale(metadataString(anchorMeta.locale) ?? DEFAULT_LOCALE);
    const summary =
      run.status === "succeeded"
        ? await fetchFinalAssistantSummary(run.tenant_id, run.runtime_run_id)
        : null;
    // The drain mirrors only status; the actual failure text lives in the
    // runtime event log. Without it the reply degrades to "unknown error".
    const error =
      run.status === "failed" && !run.last_error
        ? await fetchRunErrorText(run.tenant_id, run.runtime_run_id)
        : run.last_error;
    const body = replyBody({ status: run.status, summary, error, locale });

    // Only an actual answer carries an origin: a status note ("This run
    // didn't finish: …") is the engine's text, and an `@` inside an error
    // message must not wake anyone.
    const agentSlug = metadataString(metadata.agent_slug);
    const origin: DiscussionReplyOrigin | undefined =
      run.status === "succeeded" && summary?.trim() && run.agent_id && agentSlug
        ? {
            runId: run.id,
            author: {
              id: run.agent_id,
              slug: agentSlug,
              name:
                (await agentNameMap(admin, run.tenant_id, [run.agent_id])).get(run.agent_id) ??
                agentSlug,
            },
            requestedByUserId: metadataString(anchorMeta.requested_by),
            locale,
            mentionDepth: mentionDepthOf(metadata.mention_depth),
          }
        : undefined;

    try {
      await surface.postReply(admin, {
        tenantId: run.tenant_id,
        anchor,
        parentId: replyParentId,
        agentId: run.agent_id,
        body,
        origin,
      });
    } finally {
      // After the reply, so the next agent reads it. Whatever this run's
      // outcome — answered, failed, stopped — the next agent still gets its
      // turn; a reply that failed to post doesn't hold up the rest. The queue
      // is written with the row, so a row without one has nobody behind it.
      if (metadata[MENTION_QUEUE_KEY]) await handOn(admin, run.id);
    }
    return true;
  }

  return { triggerKind: surface.triggerKind, enqueueRuns, reconcileRunById, reconcileRun };
}

function replyBody(input: {
  status: string;
  summary: string | null;
  error: string | null;
  locale: Locale;
}): string {
  const summary = input.summary?.trim();
  if (input.status === "succeeded" && summary) return summary;
  if (input.status === "succeeded") {
    return translate(input.locale, "Done — no summary was produced for this run.");
  }
  if (input.status === "cancelled") return translate(input.locale, "This run was cancelled.");
  const message = (input.error ?? translate(input.locale, "unknown error")).slice(0, 400);
  return translate(input.locale, "This run didn't finish: {message}", { message });
}

async function agentNameMap(
  admin: SupabaseAdmin,
  tenantId: string,
  agentIds: string[],
): Promise<Map<string, string>> {
  const unique = Array.from(new Set(agentIds));
  if (unique.length === 0) return new Map();
  const { data } = await admin
    .from("agents")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .in("id", unique);
  return new Map(((data ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]));
}

function scheduleKeepRuntimeWarm(
  logScope: string,
  input: {
    controlRunId: string;
    runtimeRunId: string;
    tenantId: string;
    agentId: string;
    sessionId: string;
    userId: string | null;
  },
): void {
  const drain = async () => {
    try {
      // Imported lazily to break the cycle: the stream drainer calls this
      // module's reconcilers on terminal status, so a static edge in both
      // directions would leave one binding uninitialized depending on which
      // module the bundler evaluates first.
      const { keepRuntimeWarm } = await import("@/lib/tasks/keep-runtime-warm");
      await keepRuntimeWarm(input);
    } catch (error) {
      console.warn(
        `${logScope} run keepRuntimeWarm failed`,
        input.controlRunId,
        error instanceof Error ? error.message : error,
      );
    }
  };
  // `after()` needs a request context; outside one (tests, scripts) fall back
  // to a detached promise so the enqueue still succeeds.
  try {
    after(drain);
  } catch {
    void drain();
  }
}

export function jsonRecord(value: unknown): Record<string, Json | undefined> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Json | undefined>)
    : {};
}

/** A non-empty string out of a metadata field, else null. */
export function metadataString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Resolve the user's stored locale so the kickoff prompt and any status
 * message read in their language.
 */
export async function resolveMentionUserLocale(
  admin: SupabaseAdmin,
  userId: string | null,
): Promise<Locale> {
  if (!userId) return DEFAULT_LOCALE;
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    return normalizeLocale(data.user?.user_metadata?.locale ?? DEFAULT_LOCALE);
  } catch {
    return DEFAULT_LOCALE;
  }
}
