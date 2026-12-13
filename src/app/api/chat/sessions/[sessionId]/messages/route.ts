import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  parseAttachmentToolReferences,
  stripAttachmentToolReferences,
} from "@/lib/chat/attachment-display";
import {
  matchRunsToUserMessages,
  runDurationMs,
  runQueryWindow,
  senderAvatarUrl,
  senderDisplayName,
  type RunAttributionRow,
  type RunTimingRow,
} from "@/lib/chat/sender-attribution";
import { driveObjectIdFromUrl } from "@/lib/chat/drive-object-id-from-url";
import { getSessionAccess } from "@/lib/chat/session-access";
import type { RunFoldSnapshot } from "@/lib/chat/run-fold";
import { buildRunSnapshot } from "@/lib/chat/run-snapshot-server";
import { matchActiveRunAnchor } from "@/lib/chat/transcript-compose";
import { loadRunAnchorTimes } from "@/lib/chat/run-anchor-times";
import { pendingRunUserMessage } from "@/lib/chat/pending-run-message";
import {
  collectMessageCollections,
  dataUrlFromSource,
  extractParts,
  isRecord,
  mimeTypeFromDataUrl,
  parseJsonValue,
  stringField,
} from "@/lib/chat/stored-message-parts";
import { toolCallFromPart, type StoredToolCall } from "@/lib/chat/stored-tool-call";
import { browserFileUrl } from "@/lib/r2/browser-file-url";
import { presignGet } from "@/lib/r2/client";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Longest the transcript waits for the in-flight turn's fold. The memory read
 * it runs beside is usually slower, so this rarely costs anything; when the
 * log is slow, the transcript goes without it and the attach catches up.
 */
const RUN_SNAPSHOT_DEADLINE_MS = 2_500;

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type StoredMessage = {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  status: "complete" | "interrupted" | "streaming" | "error";
  created_at: string;
  sender_user_id?: string | null;
  sender_label?: string | null;
  sender_avatar_url?: string | null;
  sender_is_owner?: boolean | null;
  /** How long the run answering this user message took, once it succeeded. */
  run_duration_ms?: number | null;
  /**
   * A user message that joined a run already going instead of starting one
   * (a "signal" row: a message steered into a running reply; in a channel
   * thread, every turn). It has no run of its own to be matched to, and in a
   * chat it sits inside the turn it joined.
   */
  steered?: true;
  attachments?: StoredAttachment[];
  tool_call?: StoredToolCall;
  approval?: StoredApproval;
};

/**
 * Cap on the chat runs fetched to attribute one page of user messages. The
 * query is already bounded to the page's time window, so this only guards
 * against a pathological burst; PostgREST caps a request at 1000 rows anyway.
 */
const RUN_ATTRIBUTION_LIMIT = 1000;

type StoredAttachment = {
  driveObjectId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number | null;
  downloadUrl?: string;
};

type StoredApproval = {
  approvalId?: string;
  runId?: string;
  toolCallId: string;
  name: string;
  input?: unknown;
  decision?: "approve" | "reject";
};

type ApprovalLookupRow = {
  id: string;
  status: "pending" | "approved" | "denied" | "expired";
  run_id: string | null;
  tool_call_id: string | null;
  resource: string | null;
  diff_preview: string | null;
};

/**
 * Without `?limit=` the route keeps its historical one-shot behavior (latest
 * 200 messages) so the main chat client is untouched. With `?limit=N` the
 * caller gets windowed pages instead: page 0 is the newest N messages, page 1
 * the N before those, each window in chronological order (Mastra recalls
 * newest-first and reverses the page). The agent Logs tab uses this to render
 * long channel transcripts incrementally.
 */
const ONESHOT_PER_PAGE = 200;
const MAX_PER_PAGE = 200;
const MAX_PAGE = 10_000;

function parseBoundedInt(
  value: string | null,
  { min, max }: { min: number; max: number },
): number | null {
  if (!value) return null;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < min) return null;
  return Math.min(n, max);
}

export async function GET(
  request: Request,
  ctx: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await ctx.params;
  if (!sessionId || !UUID_RE.test(sessionId)) {
    return NextResponse.json(
      { error: "invalid sessionId" },
      { status: 400, headers: NO_STORE },
    );
  }

  const url = new URL(request.url);
  const limit = parseBoundedInt(url.searchParams.get("limit"), {
    min: 1,
    max: MAX_PER_PAGE,
  });
  const page = limit
    ? (parseBoundedInt(url.searchParams.get("page"), { min: 0, max: MAX_PAGE }) ?? 0)
    : 0;
  const windowed = limit !== null;
  const perPage = limit ?? ONESHOT_PER_PAGE;
  // Replace inline base64 `data:` attachments with lazy per-part fetch URLs.
  // Opt-in (the Logs tab): the main chat also runs inside the bearer-token
  // embed iframe, where a plain <img src="/api/…"> can't attach the
  // Authorization header the lazy route needs.
  const lazyAttachments = url.searchParams.get("lazyAttachments") === "1";
  // A page load with no live stream of its own asks for the in-flight turn
  // too, so its first paint shows the reply so far (see `activeRun.snapshot`).
  const wantsRunSnapshot = url.searchParams.get("runSnapshot") === "1";
  // `history=1` lets the agent's owner read a chat its "Share chat history"
  // switch covers, as a read-only `reader`. The agent page's Run history and
  // the chat page both send it; the response's `role` is what tells the chat
  // page to show such a chat without a composer, since every send into it
  // would be refused. It changes nothing for any other thread.
  const historyView = url.searchParams.get("history") === "1";

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();

  // Resolve access via the shared helper: returns owner or viewer for
  // tenant members who either own the session or have a row in
  // chat_session_shares. Routes always address Mastra with the
  // *owner's* resourceId — the runtime keeps one memory thread per
  // `(threadId, ownerId)` regardless of which member is calling.
  const accessResult = await getSessionAccess(admin, {
    sessionId,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    tenantRole: tenant.role,
    allowOwnerHistory: historyView,
  });
  if (!accessResult.ok) {
    return NextResponse.json(
      { error: accessResult.error },
      { status: accessResult.status, headers: NO_STORE },
    );
  }
  const access = accessResult.access;
  const agentSlug = access.agentSlug;
  // An off-page personal thread is initially a URL placeholder. Send the
  // authorized title and ownership with its first transcript, even if empty.
  const personalSession = url.searchParams.has("sessionInfo") && access.ownerUserId &&
    !access.channelPlatform && !access.runSurface && access.role !== "reader"
    ? { title: access.title, isOwner: access.role === "owner" }
    : undefined;

  // These only need the session id, so they run while the runtime round-trip
  // (the long pole of this route) is in flight instead of after it.
  const approvalsPromise = loadSessionApprovals(sessionId);
  const activeRunPromise = loadActiveRun(tenant.tenantId, sessionId);
  // Mastra writes a turn to memory only when it ends, so mid-reply the
  // transcript stops at the user's message — and a page load used to show
  // just that until a second round of requests (find the run, fetch its
  // snapshot) caught up. Fold the run's log here instead, alongside the
  // memory read, and hand the rows back with the transcript. Read-only (no
  // approval ingest — the attach's own snapshot does that) and bounded, so a
  // slow log never holds up the history: past the deadline the client just
  // catches up the old way.
  const runSnapshotPromise: Promise<RunFoldSnapshot | null> =
    wantsRunSnapshot && page === 0
      ? activeRunPromise.then((run) =>
          run?.runtimeRunId
            ? withDeadline(
                buildRunSnapshot({
                  tenantId: tenant.tenantId,
                  runId: run.id,
                  runtimeRunId: run.runtimeRunId,
                  sessionId,
                  signal: request.signal,
                }).then((built) => (built.ok ? built.snapshot : null)),
                RUN_SNAPSHOT_DEADLINE_MS,
              ).catch(() => null)
            : null,
        )
      : Promise.resolve(null);

  // resourceId scopes the recall to the resource Mastra wrote the thread
  // under (not the calling user): the owner's user id for web threads —
  // identical to the caller for owner-only threads, and the creator for
  // shared-with-me threads — or the channel resource (e.g. `lark:<open_id>`)
  // for channel-mirror threads.
  const { response: upstream } = await tenantRuntimeFetch(
    tenant.tenantId,
    `/api/memory/threads/${encodeURIComponent(sessionId)}/messages?agentId=${encodeURIComponent(agentSlug)}&resourceId=${encodeURIComponent(access.memoryResourceId)}&perPage=${perPage}&page=${page}`,
  );
  if (!upstream.ok) {
    // Runtime is scaled to zero and this passive read did not wake it. Render an
    // empty transcript rather than a load error — RuntimeSleepGate shows the wake
    // dialog, and the thread hydrates once the user wakes the runtime.
    if (upstream.headers.get("X-Runtime-Asleep") === "1") {
      return NextResponse.json(
        { messages: [], personalSession, ...(windowed ? { hasMore: false, page } : {}) },
        { headers: NO_STORE },
      );
    }
    if (upstream.status === 404) {
      const healed = await ensureRuntimeMemoryThread({
        tenantId: tenant.tenantId,
        agentSlug,
        threadId: sessionId,
        resourceId: access.memoryResourceId,
        title: access.title ?? "New chat",
      });
      if (healed.ok) {
        return NextResponse.json(
          { messages: [], personalSession, ...(windowed ? { hasMore: false, page } : {}) },
          { headers: NO_STORE },
        );
      }
      return NextResponse.json(
        {
          error: "runtime memory thread not found",
          detail: healed.error,
        },
        { status: 502, headers: NO_STORE },
      );
    }
    const text = await upstream.text().catch(() => "");
    return NextResponse.json(
      {
        error: `runtime returned ${upstream.status}`,
        body: text.slice(0, 500),
      },
      { status: 502, headers: NO_STORE },
    );
  }

  let body: unknown;
  try {
    body = await upstream.json();
  } catch {
    return NextResponse.json(
      { error: "runtime returned non-JSON" },
      { status: 502, headers: NO_STORE },
    );
  }

  let approvals = await approvalsPromise;
  // A reader only reads: re-filing a lost approval would put another
  // person's pending tool call in the agent owner's name.
  if (access.role !== "reader") {
    approvals = await repairMissingApprovals({
      tenantId: tenant.tenantId,
      agentId: access.agentId,
      sessionId,
      userId: tenant.userId,
      body,
      approvals,
    });
  }

  // Channel-mirror threads have no Agent OS owner; the empty sentinel never
  // matches a run's `created_by`, so their user messages stay unattributed
  // (they're from external platform users anyway).
  const attributed = await attachUserMessageSenders({
    tenantId: tenant.tenantId,
    sessionId,
    ownerUserId: access.ownerUserId ?? "",
    messages: normalizeMessages(body, approvals, {
      lazyAttachmentBase: lazyAttachments
        ? `/api/chat/sessions/${encodeURIComponent(sessionId)}/attachments`
        : null,
    }),
  });
  const attachmentAudience: AttachmentAudience = {
    sessionId,
    ownerUserId: access.ownerUserId,
    viewerUserId: tenant.userId,
    agentId: access.agentId,
  };
  const messages = await hydrateStoredAttachments(
    tenant.tenantId,
    attributed,
    attachmentAudience,
  );

  const activeRun = await activeRunPromise;
  const runSnapshot = activeRun ? await runSnapshotPromise : null;
  // Which user message the active run is answering. The client uses it to drop
  // the turn's partially-committed copy before painting the fold's complete
  // one — never to position the live turn, which always renders last (see
  // composeHydratedTranscript). Null is a normal answer: the run row is
  // inserted before Mastra commits its user message, so a run that has just
  // started legitimately has no anchor yet.
  let activeTurnAnchorId = activeRun?.triggerKind === "chat"
    ? matchActiveRunAnchor(
        messages
          // A steered message started no run: left in, it claims the run after
          // the one it joined and becomes that run's anchor, and the client
          // then hides the finished answer to it as if it were in flight.
          .filter((message) => message.role === "user" && !message.steered)
          .map((message) => ({ id: message.id, created_at: message.created_at })),
        await loadRunAnchorTimes(admin, tenant.tenantId, sessionId),
        activeRun.id,
      )
    : null;

  // Memory can lag for the whole turn. Other participants have no optimistic
  // user bubble, so read the submitted content from the durable run until its
  // real user row exists. Keep transcripts in the execution plane.
  if (
    activeRun?.runtimeRunId && activeRun.triggerKind === "chat" &&
    !activeTurnAnchorId && page === 0
  ) {
    try {
      const { response } = await tenantRuntimeFetch(
        tenant.tenantId,
        `/admin/background-runs/${encodeURIComponent(activeRun.runtimeRunId)}`,
        { signal: request.signal },
      );
      const payload: unknown = response.ok ? await response.json() : null;
      const runtimeRun = isRecord(payload) && isRecord(payload.run) ? payload.run : null;
      const pending = pendingRunUserMessage({
        id: activeRun.id,
        createdAt: activeRun.createdAt,
        messages: runtimeRun?.messages,
      });
      if (pending) {
        const normalized = normalizeMessages(
          { messages: [pending] }, new Map(), { lazyAttachmentBase: null },
        );
        const senderId = activeRun.createdBy ?? access.ownerUserId;
        const isOwner = senderId === access.ownerUserId;
        const profile = senderId && !isOwner
          ? (await loadSenderProfiles([senderId])).get(senderId)
          : null;
        const pendingMessages = await hydrateStoredAttachments(tenant.tenantId, normalized, attachmentAudience);
        for (const message of pendingMessages) {
          messages.push({
            ...message,
            sender_user_id: senderId,
            sender_is_owner: isOwner,
            sender_label: profile?.label ?? null,
            sender_avatar_url: profile?.avatarUrl ?? null,
          });
          activeTurnAnchorId = message.id;
        }
      }
    } catch {
      // The run may not have reached the computer yet. History is still valid;
      // the attach refresh or next activity change will retry the pending row.
    }
  }

  // Whether older windows exist beyond this page: trust the store's
  // pagination metadata when present, otherwise infer from a full page.
  const rawCount = collectMessageCollections(body)[0]?.length ?? 0;
  const hasMore =
    isRecord(body) && typeof body.hasMore === "boolean"
      ? body.hasMore
      : rawCount >= perPage;

  // Mastra flushes a turn's user + assistant rows to memory when the run ends
  // (or suspends), not as it goes — so a ticket run shows an agent working
  // with no visible sign of what it was asked, for the whole run. Hand the
  // stored kickoff text to the client until memory carries it, matched on the
  // exact body the dispatcher generated so the real row supersedes it cleanly.
  const kickoff =
    activeRun?.kickoffPrompt &&
    !messages.some(
      (message) =>
        message.role === "user" &&
        message.content.trim() === activeRun.kickoffPrompt!.trim(),
    )
      ? activeRun.kickoffPrompt
      : null;

  return NextResponse.json(
    {
      messages,
      // The caller's role on this thread: `reader` = read-only under "Share
      // chat history" (session-access.ts).
      role: access.role,
      personalSession,
      activeRun: activeRun
        ? {
            id: activeRun.id,
            userMessageId: activeTurnAnchorId,
            createdAt: activeRun.createdAt,
            ...(kickoff ? { kickoff } : {}),
            ...(runSnapshot ? { snapshot: runSnapshot } : {}),
          }
        : null,
      ...(windowed ? { hasMore, page } : {}),
    },
    { headers: NO_STORE },
  );
}

/**
 * Whether this session has a run still in flight. The client uses this to
 * hand ownership of the trailing (in-flight) assistant turn to the live
 * reconnect stream: hydration is authoritative for COMPLETED turns, the
 * stream for the ACTIVE one. Without this the reconnect replays the run's
 * full event log from seq 0 ON TOP OF the partial transcript Mastra has
 * already committed to memory — double-rendering it as one giant blob.
 */
async function loadActiveRun(
  tenantId: string,
  sessionId: string,
): Promise<{
  id: string;
  kickoffPrompt: string | null;
  runtimeRunId: string | null;
  triggerKind: string;
  createdAt: string;
  createdBy: string | null;
} | null> {
  const { data } = await supabaseAdmin()
    .from("background_agent_runs")
    .select("id, metadata, runtime_run_id, trigger_kind, created_at, created_by")
    .eq("tenant_id", tenantId)
    .eq("session_id", sessionId)
    .in("status", ["queued", "running", "waiting_approval"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const metadata = isRecord(data.metadata) ? data.metadata : {};
  const kickoff = metadata.kickoff_prompt;
  return {
    id: data.id as string,
    kickoffPrompt: typeof kickoff === "string" && kickoff.trim() ? kickoff : null,
    runtimeRunId: data.runtime_run_id,
    triggerKind: data.trigger_kind,
    createdAt: data.created_at,
    createdBy: data.created_by,
  };
}

async function ensureRuntimeMemoryThread(input: {
  tenantId: string;
  agentSlug: string;
  threadId: string;
  resourceId: string;
  title: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { response } = await tenantRuntimeFetch(
    input.tenantId,
    `/api/memory/threads?agentId=${encodeURIComponent(input.agentSlug)}`,
    {
      method: "POST",
      body: JSON.stringify({
        threadId: input.threadId,
        resourceId: input.resourceId,
        title: input.title,
        metadata: {
          source: "chat-session-heal",
        },
      }),
    },
  );
  if (response.ok || response.status === 409) return { ok: true };
  const text = await response.text().catch(() => "");
  return {
    ok: false,
    error: `runtime returned ${response.status}: ${text.slice(0, 500)}`,
  };
}

type AttachmentContext = {
  /**
   * When set, inline base64 `data:` attachment parts are rewritten to lazy
   * fetch URLs under this base (`<base>/<messageId>/<partIndex>`) instead of
   * shipping megabytes of base64 through the transcript JSON. The part index
   * refers to the message's `extractParts` array — the lazy route re-derives
   * the same array to locate the bytes.
   */
  lazyAttachmentBase: string | null;
};

// Mastra returns `{ messages, uiMessages }`. We prefer `uiMessages` (already
// shaped for clients) but fall back to the raw memory rows. Each message
// gets flattened to a `{ id, role, content, status, created_at }` row that
// matches what the chat detail component expects.
//
// We render in **Mastra storage order**. The runtime's single-writer policy
// (see `persistMessagesForRun`) guarantees exactly one user + one assistant
// row per turn, with parts in the order they were emitted. The hydration
// layer's only job is to expand those parts into UI rows and collapse the
// rare brief-window duplicates by toolCallId — never to re-sort.
function normalizeMessages(
  body: unknown,
  approvals: Map<string, ApprovalLookupRow>,
  ctx: AttachmentContext,
): StoredMessage[] {
  const candidates = collectMessageCollections(body);
  for (const candidate of candidates) {
    const out: StoredMessage[] = [];
    for (const raw of candidate) {
      out.push(...mapMessages(raw, approvals, ctx));
    }
    if (out.length > 0) {
      return dedupeHydratedMessages(out);
    }
  }
  return [];
}

/**
 * Label each user message with who sent it. Memory rows carry no sender, so
 * this is a join against the chat runs the control plane inserted for the
 * session (`created_by` = whoever pressed send), paired by time — see
 * `matchRunsToUserMessages` for why the pairing preserves order rather than
 * picking the nearest timestamp. The same pairing tells how long each turn
 * took, which the transcript shows on its folded activity.
 *
 * Only the runs around this page are candidates. The transcript serves its
 * newest messages, so "the session's first N runs" would miss them on any
 * thread longer than N sends and leave the tail to guesswork; a message with
 * no run in reach stays unattributed instead.
 */
async function attachUserMessageSenders(input: {
  tenantId: string;
  sessionId: string;
  ownerUserId: string;
  messages: StoredMessage[];
}): Promise<StoredMessage[]> {
  // Only messages that started a run have one to be matched to. A steered
  // message would otherwise claim the next run's sender and duration, and
  // push every later pairing one off.
  const userMessages = input.messages.filter(
    (message) => message.role === "user" && !message.steered,
  );
  if (userMessages.length === 0) return input.messages;

  const window = runQueryWindow(userMessages);
  if (!window) return input.messages;

  const { data, error } = await supabaseAdmin()
    .from("background_agent_runs")
    .select("id, created_at, created_by, status, completed_at")
    .eq("tenant_id", input.tenantId)
    .eq("session_id", input.sessionId)
    .eq("trigger_kind", "chat")
    .gte("created_at", window.from)
    .lte("created_at", window.to)
    .order("created_at", { ascending: true })
    .limit(RUN_ATTRIBUTION_LIMIT);

  if (error || !data || data.length === 0) return input.messages;

  const runs = (data as Array<RunAttributionRow & RunTimingRow>).filter((run) =>
    run.created_by ? UUID_RE.test(run.created_by) : true,
  );
  const matchedRuns = matchRunsToUserMessages(userMessages, runs);

  const senderIds = Array.from(
    new Set(
      matchedRuns.flatMap((run) => {
        if (!run) return [];
        const senderUserId = run.created_by ?? input.ownerUserId;
        return senderUserId === input.ownerUserId ? [] : [senderUserId];
      }),
    ),
  );
  const senderProfiles = await loadSenderProfiles(senderIds);
  let userIndex = 0;
  // Whoever started the turn a steered message joined also wrote it: only the
  // person who started a reply may steer it (`canSteerChatRun`).
  let turnSender: Pick<
    StoredMessage,
    "sender_user_id" | "sender_is_owner" | "sender_label" | "sender_avatar_url"
  > | null = null;

  return input.messages.map((message) => {
    if (message.role !== "user") return message;
    if (message.steered) return turnSender ? { ...message, ...turnSender } : message;
    const run = matchedRuns[userIndex++];
    if (!run) {
      turnSender = null;
      return message;
    }
    const senderUserId = run.created_by ?? input.ownerUserId;
    const senderIsOwner = senderUserId === input.ownerUserId;
    const profile = senderIsOwner ? null : (senderProfiles.get(senderUserId) ?? null);
    turnSender = {
      sender_user_id: senderUserId,
      sender_is_owner: senderIsOwner,
      sender_label: profile?.label ?? null,
      sender_avatar_url: profile?.avatarUrl ?? null,
    };
    return { ...message, ...turnSender, run_duration_ms: runDurationMs(run) };
  });
}

type SenderProfile = { label: string | null; avatarUrl: string | null };

async function loadSenderProfiles(userIds: string[]): Promise<Map<string, SenderProfile>> {
  const out = new Map<string, SenderProfile>();
  await Promise.all(
    userIds.map(async (userId) => {
      const { data, error } = await supabaseAdmin().auth.admin.getUserById(userId);
      if (error || !data?.user) return;
      out.set(userId, {
        label: senderDisplayName(data.user),
        avatarUrl: senderAvatarUrl(data.user),
      });
    }),
  );
  return out;
}

/**
 * Collapse same-`toolCallId` rows (defense-in-depth against the brief race
 * window where Mastra's auto-persist wrote a parallel snapshot before
 * `persistMessagesForRun` cleaned it up). Keep the **first** occurrence by
 * storage order, but promote its status to whichever copy is most advanced.
 * Also merge adjacent user rows (attachment chip + prose case) and heal
 * stale `running` tool rows whose turn already moved on.
 */
function dedupeHydratedMessages(messages: StoredMessage[]): StoredMessage[] {
  const seenToolCallIdx = new Map<string, number>();
  const out: StoredMessage[] = [];
  for (const message of messages) {
    const toolCallId = message.tool_call?.toolCallId;
    if (!toolCallId) {
      out.push(message);
      continue;
    }
    const existingIdx = seenToolCallIdx.get(toolCallId);
    if (existingIdx === undefined) {
      seenToolCallIdx.set(toolCallId, out.length);
      out.push(message);
      continue;
    }
    const previous = out[existingIdx];
    const nextTool = message.tool_call!;
    const prevTool = previous.tool_call!;
    if (shouldReplaceStoredToolCall(prevTool, nextTool)) {
      out[existingIdx] = { ...previous, tool_call: nextTool };
    }
  }
  return healStaleHydratedToolCalls(mergeAdjacentUserMessages(out));
}

/**
 * Mastra + pre-save can surface two user rows for one send (e.g. attachment
 * metadata on the deterministic id row and prose on a hook-written row).
 * Merge them so the chip and text render as one turn.
 */
function mergeAdjacentUserMessages(messages: StoredMessage[]): StoredMessage[] {
  const out: StoredMessage[] = [];
  for (const message of messages) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.role === "user" &&
      message.role === "user" &&
      // A steered message is a message of its own, however soon it followed:
      // merged away, its id is gone and the composer would send it again.
      !prev.steered &&
      !message.steered &&
      Math.abs(Date.parse(prev.created_at) - Date.parse(message.created_at)) < 15_000
    ) {
      const mergedContent = [prev.content, message.content]
        .map((c) => c.trim())
        .filter((c) => c.length > 0)
        .join("\n");
      out[out.length - 1] = {
        ...prev,
        content: mergedContent || prev.content || message.content,
        attachments: mergeAttachments(prev.attachments ?? [], message.attachments ?? []),
      };
      continue;
    }
    out.push(message);
  }
  return out;
}

/** See `healStaleRunningToolCalls` in message-transforms (client display). */
function healStaleHydratedToolCalls(messages: StoredMessage[]): StoredMessage[] {
  // Tool calls gated by an approval row stay "running" intentionally — the
  // tool can't progress until the user (or the auto-resolver) acts on the
  // approval. Healing them into "ok" makes `approvalDecisionFromLinkedTool`
  // infer "approve" from the linked tool's status, which falsely marks the
  // pending card as 承認処理済み. Skip those toolCallIds entirely.
  const approvalGatedToolCallIds = new Set<string>();
  for (const message of messages) {
    const toolCallId = message.approval?.toolCallId;
    if (toolCallId) approvalGatedToolCallIds.add(toolCallId);
  }
  return messages.map((message, index) => {
    const tool = message.tool_call;
    if (!tool || tool.status !== "running") return message;
    if (approvalGatedToolCallIds.has(tool.toolCallId)) return message;
    const after = messages.slice(index + 1);
    if (after.some((m) => m.status === "streaming")) return message;
    const turnProgressed = after.some((m) => {
      if (
        m.role === "assistant" &&
        m.content.trim().length > 0 &&
        m.status !== "streaming"
      ) {
        return true;
      }
      const later = m.tool_call;
      return later?.status === "ok" || later?.status === "err";
    });
    if (!turnProgressed) return message;
    return {
      ...message,
      tool_call: {
        ...tool,
        status: "ok",
        output: tool.output ?? null,
      },
    };
  });
}

function toolCallStatusRank(status: StoredToolCall["status"]): number {
  if (status === "ok" || status === "err") return 2;
  return 1;
}

function shouldReplaceStoredToolCall(
  previous: StoredToolCall,
  next: StoredToolCall,
): boolean {
  if (next.status === "err" && previous.status !== "err") return true;
  return toolCallStatusRank(next.status) > toolCallStatusRank(previous.status);
}

function mapMessages(
  raw: unknown,
  approvals: Map<string, ApprovalLookupRow>,
  ctx: AttachmentContext,
): StoredMessage[] {
  if (!raw || typeof raw !== "object") return [];
  const m = raw as Record<string, unknown>;
  const id =
    stringField(m.id) ??
    stringField(m.messageId) ??
    stringField(m.message_id);
  // A person's words that reached the agent as a signal rather than as the
  // message a run started with: a channel turn (Lark DM/@mention), or a
  // message steered into a reply that was still running. Stored as role
  // "signal", typed "user" by core 1.72 and later and "user-message" before
  // it. Rendered as a user bubble; other signal types (status, control) stay
  // dropped.
  const role =
    m.role === "signal"
      ? m.type === "user" || m.type === "user-message"
        ? ("user" as const)
        : null
      : normalizeRole(m.role ?? m.type ?? m.authorRole);
  if (!id || !role) return [];
  const content = extractContent(m);
  const createdAt = extractCreatedAt(m);
  const base: StoredMessage = {
    id,
    role,
    content,
    status: "complete",
    created_at: createdAt,
    ...(m.role === "signal" ? { steered: true as const } : {}),
  };

  const parts = extractParts(m);
  if (role === "user") {
    const attachments = mergeAttachments(
      attachmentsFromParts(
        parts,
        ctx.lazyAttachmentBase
          ? `${ctx.lazyAttachmentBase}/${encodeURIComponent(id)}`
          : null,
      ),
      attachmentsFromGeneratedContent(content),
    );
    return [
      {
        ...base,
        content: stripGeneratedAttachmentContent(content),
        attachments: attachments.length > 0 ? attachments : undefined,
      },
    ];
  }

  if (role !== "assistant") return [base];

  const pendingApprovals = extractPendingApprovals(m);
  const partRows: StoredMessage[] = [];

  for (const [index, part] of parts.entries()) {
    // All parts within a turn share the parent's `created_at`. Order is
    // derived from array position (storage order), never from timestamps.
    const text = textFromPart(part);
    if (text) {
      partRows.push({
        id: `${id}:text:${index}`,
        role: "assistant",
        content: text,
        status: "complete",
        created_at: createdAt,
      });
      continue;
    }

    const tool = toolCallFromPart(part);
    if (!tool) continue;

    const pendingApproval = pendingApprovals.get(tool.toolCallId);
    const storedApproval = approvals.get(tool.toolCallId);
    if (storedApproval) {
      const approval = approvalFromTool({
        tool,
        pendingApproval,
        storedApproval,
      });
      partRows.push({
        id: `${id}:approval:${tool.toolCallId}`,
        role: "assistant",
        content: "",
        status: "complete",
        created_at: createdAt,
        approval,
      });
    }

    partRows.push({
      id: `${id}:tool:${tool.toolCallId}`,
      role: "assistant",
      content: "",
      status: "complete",
      created_at: createdAt,
      tool_call: tool,
    });
  }

  if (partRows.length > 0) return partRows;

  // Mastra persists `data-om-status` / `data-workspace-metadata` / `step-start`
  // placeholders mid-turn as it buffers observations and walks between steps.
  // Those rows have empty content and no tool-invocation parts yet. We must
  // not turn them into a fake "interrupted" bubble in the middle of a live
  // transcript — that's what the user reported as a phantom error message
  // showing up between successful tool calls.
  //
  // Only emit an interrupted bubble when there's an actual error part in
  // the snapshot (e.g. provider 400 from an expired presigned URL). For
  // everything else with empty content, drop the row entirely; the next
  // snapshot from Mastra will carry the real content once the step
  // finishes.
  const errorBody = errorBodyFromParts(parts);
  if (errorBody) {
    return [{ ...base, status: "interrupted", content: errorBody }];
  }
  if (base.content.trim().length === 0) {
    return [];
  }
  return [base];
}

function errorBodyFromParts(parts: Record<string, unknown>[]): string | null {
  for (const part of parts) {
    const type = stringField(part.type);
    if (!type) continue;
    if (type === "error" || type.endsWith("-error")) {
      const data = isRecord(part.data) ? part.data : null;
      const message =
        stringField(part.message) ??
        stringField(part.errorText) ??
        (data ? stringField(data.message) ?? stringField(data.error) : null);
      if (message) return message;
      return "Run ended before the agent produced a response.";
    }
  }
  return null;
}

function normalizeRole(value: unknown): StoredMessage["role"] | null {
  if (typeof value !== "string") return null;
  if (value === "user" || value === "assistant" || value === "system" || value === "tool") {
    return value;
  }
  if (value === "human") return "user";
  if (value === "agent" || value === "ai" || value === "model") return "assistant";
  return null;
}

function extractContent(m: Record<string, unknown>): string {
  // Mastra v2 DB shape: `content` is an object `{ format: 2, parts, content }`
  // where `content.content` is the flat assembled text and `content.parts` is
  // the typed segment list (text, tool, reasoning, om-status, …). We prefer
  // `parts` so we can filter to text-only and skip control chunks.
  const content = m.content;
  const parsedContent = parseJsonValue(content);
  if (parsedContent !== content && parsedContent !== null) {
    return extractContent({ ...m, content: parsedContent });
  }
  if (content && typeof content === "object" && !Array.isArray(content)) {
    const inner = content as Record<string, unknown>;
    // Mastra's format-2 content keeps user-visible prose in `content` and
    // tags model-only attachment refs in separate `parts`.
    if (typeof inner.content === "string" && inner.content.trim().length > 0) {
      return inner.content;
    }
    const parts = inner.parts;
    if (Array.isArray(parts)) {
      const text = collectTextParts(parts);
      if (text) return text;
    }
    if (typeof inner.content === "string") return inner.content;
  }
  // UIMessage shape: parts[] at the top level of the message.
  const topParts = m.parts;
  if (Array.isArray(topParts)) {
    const text = collectTextParts(topParts);
    if (text) return text;
  }
  // Fallbacks: content is a plain string, or an array of typed segments
  // (`{ type: "text", text }`). Used by the AI SDK's content chunks.
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((seg) => {
        if (typeof seg === "string") return seg;
        if (seg && typeof seg === "object") {
          const s = seg as Record<string, unknown>;
          if (typeof s.text === "string") return s.text;
        }
        return "";
      })
      .join("");
  }
  return (
    stringField(m.text) ??
    stringField(m.message) ??
    stringField(m.contentText) ??
    stringField(m.content_text) ??
    ""
  );
}

function collectTextParts(parts: unknown[]): string {
  const chunks: string[] = [];
  for (const part of parts) {
    if (!part || typeof part !== "object") continue;
    const record = part as Record<string, unknown>;
    const meta = isRecord(record.metadata) ? record.metadata : null;
    if (meta?.funfoModelAttachmentRef === true) continue;
    const text = textFromPart(record);
    if (text && text.trim().length > 0) chunks.push(text);
  }
  return chunks.join("\n\n");
}

function textFromPart(part: Record<string, unknown>): string | null {
  const type = stringField(part.type);
  if (
    (type === "text" ||
      type === "output_text" ||
      type === "text-delta" ||
      type === "step-start") &&
    typeof part.text === "string"
  ) {
    return part.text;
  }
  if (type === "text" && typeof part.content === "string") return part.content;
  if (
    (type === "text-delta" || type === "output_text_delta") &&
    typeof part.delta === "string"
  ) {
    return part.delta;
  }
  return null;
}

// Generated attachment blocks (built by `composeUpstreamContent`) are appended
// AFTER the user's prose, each opening with an "Attached file: NAME (MIME)"
// header in one of three shapes: an inlined ```-fenced text file, a
// `drive_object_id:` reference, or a `Download URL (valid for ~1h):` reference.
// A fenced text file can contain its own ``` fences (markdown, code, logs), so
// matching the closing fence non-greedily truncates mid-file and leaks the rest
// into the bubble. Since every generated block lives at the tail, cut from the
// first generated header to end-of-string. Chips are still derived upstream from
// `attachmentsFromParts` + `attachmentsFromGeneratedContent`, which read the
// pre-strip content, so removing the text here doesn't drop any attachment.
const GENERATED_ATTACHMENT_HEADER =
  /\n*Attached file: [^\n]+ \([^)]*\)\n(?:\n```|drive_object_id:|Download URL \(valid for ~1h\):)/;

function stripGeneratedAttachmentContent(content: string): string {
  const match = content.match(GENERATED_ATTACHMENT_HEADER);
  const prose = match?.index !== undefined ? content.slice(0, match.index) : content;
  return stripAttachmentToolReferences(prose).trimEnd();
}

function attachmentsFromGeneratedContent(content: string): StoredAttachment[] {
  const out: StoredAttachment[] = [];
  for (const ref of parseAttachmentToolReferences(content)) {
    out.push({
      driveObjectId: ref.driveObjectId,
      filename: ref.filename,
      mimeType: ref.mimeType,
      sizeBytes: ref.sizeBytes,
    });
  }
  const inlineRe = /Attached file: ([^\n]+) \(([^,\n)]+)(?:, ([0-9]+) bytes)?\)\n\n```/g;
  for (const match of content.matchAll(inlineRe)) {
    out.push({
      driveObjectId: "",
      filename: match[1] ?? "file",
      mimeType: match[2] ?? "application/octet-stream",
      sizeBytes: match[3] ? Number.parseInt(match[3], 10) : null,
    });
  }

  const urlRe =
    /Attached file: ([^\n]+) \(([^,\n)]+)(?:, ([0-9]+) bytes)?\)\nDownload URL \(valid for ~1h\): (https?:\/\/\S+)/g;
  for (const match of content.matchAll(urlRe)) {
    const downloadUrl = match[4];
    out.push({
      driveObjectId: downloadUrl ? driveObjectIdFromUrl(downloadUrl) ?? "" : "",
      filename: match[1] ?? "file",
      mimeType: match[2] ?? "application/octet-stream",
      sizeBytes: match[3] ? Number.parseInt(match[3], 10) : null,
      downloadUrl,
    });
  }
  return out;
}

function mergeAttachments(
  primary: StoredAttachment[],
  secondary: StoredAttachment[],
): StoredAttachment[] {
  const out = [...primary];
  const seen = new Set(
    primary.map((attachment) =>
      attachment.driveObjectId || `${attachment.filename}:${attachment.mimeType}`,
    ),
  );
  for (const attachment of secondary) {
    const key = attachment.driveObjectId || `${attachment.filename}:${attachment.mimeType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(attachment);
  }
  return out;
}

function attachmentsFromParts(
  parts: Record<string, unknown>[],
  lazyRefBase: string | null,
): StoredAttachment[] {
  const out: StoredAttachment[] = [];
  const seen = new Set<string>();
  for (const [partIndex, part] of parts.entries()) {
    const type = stringField(part.type);
    if (type === "text") {
      const meta = isRecord(part.metadata) ? part.metadata : null;
      if (meta?.funfoModelAttachmentRef === true) {
        for (const ref of parseAttachmentToolReferences(
          typeof part.text === "string" ? part.text : "",
        )) {
          if (seen.has(ref.driveObjectId)) continue;
          seen.add(ref.driveObjectId);
          out.push({
            driveObjectId: ref.driveObjectId,
            filename: ref.filename,
            mimeType: ref.mimeType,
            sizeBytes: ref.sizeBytes,
          });
        }
      }
      continue;
    }
    if (type !== "image" && type !== "file") continue;

    const source =
      type === "image"
        ? part.image
        : part.data ?? part.file ?? part.url;

    // Inline `data:` URLs: channel-hydrated images/PDFs are stored as base64
    // data URLs (the bytes were inlined into the prompt so the model could
    // see them — see lark-attachments.ts), with no Drive object behind them.
    // With a lazy base, point at the per-part attachment route instead of
    // inlining the base64 into the transcript JSON; otherwise pass the data
    // URL straight through. Skip deriving a filename from the base64 leaf.
    const dataUrl = dataUrlFromSource(source);
    if (dataUrl) {
      out.push({
        driveObjectId: "",
        filename:
          stringField(part.filename) ?? (type === "image" ? "image" : "file"),
        mimeType:
          stringField(part.mediaType) ??
          stringField(part.mimeType) ??
          mimeTypeFromDataUrl(dataUrl) ??
          (type === "image" ? "image/*" : "application/octet-stream"),
        sizeBytes: null,
        downloadUrl: lazyRefBase ? `${lazyRefBase}/${partIndex}` : dataUrl,
      });
      continue;
    }

    const url = urlFromStoredSource(source);
    if (!url) continue;

    const mimeType =
      stringField(part.mediaType) ??
      stringField(part.mimeType) ??
      (type === "image" ? "image/*" : "application/octet-stream");
    const driveObjectId = driveObjectIdFromUrl(url) ?? "";
    if (driveObjectId && seen.has(driveObjectId)) continue;
    if (driveObjectId) seen.add(driveObjectId);
    out.push({
      driveObjectId,
      filename:
        stringField(part.filename) ??
        filenameFromUrl(url) ??
        (type === "image" ? "image" : "file"),
      mimeType,
      sizeBytes: null,
      downloadUrl: url,
    });
  }
  return out;
}

function urlFromStoredSource(value: unknown): string | null {
  if (typeof value === "string" && /^https?:\/\//.test(value)) return value;
  if (value instanceof URL) return value.toString();
  if (isRecord(value)) {
    const href = stringField(value.href) ?? stringField(value.url);
    if (href && /^https?:\/\//.test(href)) return href;
  }
  return null;
}

function filenameFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const disposition = parsed.searchParams.get("response-content-disposition");
    const match = disposition?.match(/filename="?([^";]+)"?/i);
    if (match?.[1]) return decodeURIComponent(match[1]);
    const leaf = parsed.pathname.split("/").filter(Boolean).pop();
    return leaf ? decodeURIComponent(leaf) : null;
  } catch {
    return null;
  }
}

/**
 * Whose files a transcript may hand out links for.
 *
 * A message's text is where the references come from (`drive_object_id:` and
 * `Attached file:` lines), and a person types their own messages. Signing
 * whatever was named made the transcript a way to download any file in the
 * agent computer: by id, or with no id at all, by its filename. A link is now
 * signed only for a file that belongs to this conversation.
 */
type AttachmentAudience = {
  sessionId: string;
  /** The conversation's owner; null for a channel or run conversation. */
  ownerUserId: string | null;
  viewerUserId: string;
  /** The conversation's agent (its files count in a channel or run conversation). */
  agentId: string;
};

function belongsToConversation(
  row: DriveObjectRow,
  audience: AttachmentAudience,
  sessionAttachmentIds: ReadonlySet<string>,
): boolean {
  if (sessionAttachmentIds.has(row.id)) return true;
  if (row.owner_user_id && (row.owner_user_id === audience.ownerUserId || row.owner_user_id === audience.viewerUserId)) {
    return true;
  }
  // A channel or run conversation has no person as its owner: its files are
  // the ones its agent received or made. In a person's own conversation the
  // two rules above already cover every file, and the agent's other files
  // belong to other people's conversations with it.
  return audience.ownerUserId === null && Boolean(row.owner_agent_id) && row.owner_agent_id === audience.agentId;
}

async function hydrateStoredAttachments(
  tenantId: string,
  messages: StoredMessage[],
  audience: AttachmentAudience,
): Promise<StoredMessage[]> {
  const unresolved = messages.flatMap((message) =>
    (message.attachments ?? []).filter(
      (attachment) =>
        !UUID_RE.test(attachment.driveObjectId) &&
        !attachment.downloadUrl &&
        attachment.filename.trim().length > 0,
    ),
  );
  const ids = Array.from(
    new Set(
      messages.flatMap((message) =>
        (message.attachments ?? [])
          .map((attachment) => attachment.driveObjectId)
          .filter((id) => UUID_RE.test(id)),
      ),
    ),
  );
  if (ids.length === 0 && unresolved.length === 0) return messages;

  const signed = new Map<string, StoredAttachment>();

  if (ids.length > 0) {
    const [{ data, error }, { data: session }] = await Promise.all([
      supabaseAdmin()
        .from("drive_objects")
        .select("id, filename, mime_type, size_bytes, kind, status, r2_key, trashed_at, owner_user_id, owner_agent_id")
        .eq("tenant_id", tenantId)
        .in("id", ids),
      supabaseAdmin()
        .from("chat_sessions")
        .select("attachment_ids")
        .eq("tenant_id", tenantId)
        .eq("id", audience.sessionId)
        .maybeSingle<{ attachment_ids: string[] | null }>(),
    ]);
    if (!error && data) {
      const sessionAttachmentIds = new Set(session?.attachment_ids ?? []);
      const rows = new Map<string, DriveObjectRow>(
        data.map((row) => [row.id as string, row as DriveObjectRow]),
      );
      for (const id of ids) {
        const row = rows.get(id);
        if (!row || !belongsToConversation(row, audience, sessionAttachmentIds)) continue;
        const attachment = await signDriveObject(row);
        if (attachment) signed.set(id, attachment);
      }
    }
  }

  const resolvedBySignature = await resolveUnidentifiedAttachments(
    tenantId,
    unresolved,
    audience,
  );

  return messages.map((message) => {
    if (!message.attachments?.length) return message;
    const attachments = message.attachments.map((attachment) => {
      const fresh = signed.get(attachment.driveObjectId);
      if (fresh) return fresh;
      if (UUID_RE.test(attachment.driveObjectId)) {
        return { ...attachment, driveObjectId: "" };
      }
      const resolved = resolvedBySignature.get(attachmentSignature(attachment));
      return resolved ?? attachment;
    });
    return { ...message, attachments };
  });
}

async function resolveUnidentifiedAttachments(
  tenantId: string,
  attachments: StoredAttachment[],
  audience: AttachmentAudience,
): Promise<Map<string, StoredAttachment>> {
  const filenames = Array.from(new Set(attachments.map((a) => a.filename)));
  if (filenames.length === 0) return new Map();
  // A name is not an id: it is matched only among the files of the people in
  // this conversation. Matched across the agent computer, typing a filename
  // into a message returned a link to whoever's file had that name.
  const owners = [audience.ownerUserId, audience.viewerUserId].filter((id): id is string => Boolean(id));
  if (owners.length === 0) return new Map();
  const { data, error } = await supabaseAdmin()
    .from("drive_objects")
    .select("id, filename, mime_type, size_bytes, kind, status, r2_key, trashed_at, created_at")
    .eq("tenant_id", tenantId)
    .eq("kind", "file")
    .eq("status", "ready")
    .is("trashed_at", null)
    .in("owner_user_id", owners)
    .in("filename", filenames)
    .order("created_at", { ascending: false });
  if (error || !data) return new Map();

  const out = new Map<string, StoredAttachment>();
  for (const target of attachments) {
    const row = (data as DriveObjectRow[]).find(
      (candidate) =>
        candidate.filename === target.filename &&
        (candidate.mime_type ?? "application/octet-stream") === target.mimeType &&
        (target.sizeBytes === null || candidate.size_bytes === target.sizeBytes),
    );
    const signed = await signDriveObject(row);
    if (signed) {
      out.set(attachmentSignature(target), signed);
    }
  }
  return out;
}

async function signDriveObject(row: DriveObjectRow | undefined): Promise<StoredAttachment | null> {
  if (!row || row.kind !== "file" || row.status !== "ready" || row.trashed_at || !row.r2_key) {
    return null;
  }
  try {
    return {
      driveObjectId: row.id,
      filename: row.filename,
      mimeType: row.mime_type ?? "application/octet-stream",
      sizeBytes: row.size_bytes,
      downloadUrl: browserFileUrl(await presignGet(row.r2_key, {
        expiresIn: 60 * 60,
        downloadFilename: row.filename,
      })),
    };
  } catch {
    return null;
  }
}

function attachmentSignature(attachment: StoredAttachment): string {
  return [
    attachment.filename,
    attachment.mimeType,
    attachment.sizeBytes ?? "",
  ].join("\u0000");
}

function extractCreatedAt(m: Record<string, unknown>): string {
  const candidates = [m.createdAt, m.created_at, m.timestamp];
  for (const c of candidates) {
    if (typeof c === "string" && c.length > 0) return c;
    if (c instanceof Date) return c.toISOString();
    if (typeof c === "number") return new Date(c).toISOString();
  }
  return new Date().toISOString();
}

async function loadSessionApprovals(sessionId: string): Promise<Map<string, ApprovalLookupRow>> {
  const { data, error } = await supabaseAdmin()
    .from("pending_approvals")
    .select("id, status, run_id, tool_call_id, resource, diff_preview")
    .eq("session_id", sessionId)
    .order("requested_at", { ascending: true });
  if (error) return new Map();

  const out = new Map<string, ApprovalLookupRow>();
  for (const row of (data ?? []) as ApprovalLookupRow[]) {
    if (!row.tool_call_id) continue;
    const previous = out.get(row.tool_call_id);
    if (!previous || shouldPreferApproval(row, previous)) {
      out.set(row.tool_call_id, row);
    }
  }
  return out;
}

async function repairMissingApprovals(input: {
  tenantId: string;
  agentId: string;
  sessionId: string;
  userId: string;
  body: unknown;
  approvals: Map<string, ApprovalLookupRow>;
}): Promise<Map<string, ApprovalLookupRow>> {
  const missing = collectMissingPendingApprovals(input.body, input.approvals);
  if (missing.length === 0) return input.approvals;

  const next = new Map(input.approvals);
  for (const approval of missing) {
    const existing = await findExistingApproval(input.sessionId, approval.toolCallId);
    if (existing) {
      next.set(approval.toolCallId, existing);
      continue;
    }

    const { data, error } = await supabaseAdmin()
      .from("pending_approvals")
      .insert({
        tenant_id: input.tenantId,
        agent_id: input.agentId,
        session_id: input.sessionId,
        run_id: approval.runId || null,
        tool_call_id: approval.toolCallId || null,
        kind: "tool_call",
        status: "pending",
        resource: approval.toolName,
        diff_preview: JSON.stringify({
          runId: approval.runId,
          toolCallId: approval.toolCallId,
          toolName: approval.toolName,
          args: approval.args,
        }),
        requester: input.userId,
      })
      .select("id, status, run_id, tool_call_id, resource, diff_preview")
      .single();
    if (error || !data?.tool_call_id) {
      const raced = await findExistingApproval(input.sessionId, approval.toolCallId);
      if (raced) next.set(approval.toolCallId, raced);
      continue;
    }
    next.set(data.tool_call_id, data as ApprovalLookupRow);
  }
  return next;
}

async function findExistingApproval(
  sessionId: string,
  toolCallId: string,
): Promise<ApprovalLookupRow | null> {
  const { data, error } = await supabaseAdmin()
    .from("pending_approvals")
    .select("id, status, run_id, tool_call_id, resource, diff_preview")
    .eq("session_id", sessionId)
    .eq("tool_call_id", toolCallId)
    .order("requested_at", { ascending: true });
  if (error || !data) return null;

  let selected: ApprovalLookupRow | null = null;
  for (const row of data as ApprovalLookupRow[]) {
    if (!selected || shouldPreferApproval(row, selected)) selected = row;
  }
  return selected;
}

function shouldPreferApproval(
  candidate: ApprovalLookupRow,
  current: ApprovalLookupRow,
): boolean {
  return approvalStatusRank(candidate.status) >= approvalStatusRank(current.status);
}

function approvalStatusRank(status: ApprovalLookupRow["status"]): number {
  if (status === "approved" || status === "denied") return 3;
  if (status === "expired") return 2;
  return 1;
}

function collectMissingPendingApprovals(
  body: unknown,
  approvals: Map<string, ApprovalLookupRow>,
): Array<{
  toolCallId: string;
  runId: string;
  toolName: string;
  args: unknown;
}> {
  if (!body || typeof body !== "object") return [];
  const obj = body as { messages?: unknown; uiMessages?: unknown };
  const out: Array<{
    toolCallId: string;
    runId: string;
    toolName: string;
    args: unknown;
  }> = [];
  for (const collection of [obj.uiMessages, obj.messages]) {
    if (!Array.isArray(collection)) continue;
    for (const raw of collection) {
      if (!isRecord(raw)) continue;
      const pendingApprovals = extractPendingApprovals(raw);
      for (const pending of pendingApprovals.values()) {
        const toolCallId = stringField(pending.toolCallId);
        if (!toolCallId || approvals.has(toolCallId)) continue;
        const toolName = stringField(pending.toolName) ?? "tool";
        const args = pending.args ?? pending.arguments ?? pending.input;
        out.push({
          toolCallId,
          runId: stringField(pending.runId) ?? "",
          toolName,
          args,
        });
      }
    }
    if (out.length > 0) return out;
  }
  return out;
}

function extractPendingApprovals(m: Record<string, unknown>): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  const content = isRecord(m.content) ? m.content : null;
  const metadata = isRecord(content?.metadata)
    ? content.metadata
    : isRecord(m.metadata)
      ? m.metadata
      : null;
  const pending = isRecord(metadata?.pendingToolApprovals)
    ? metadata.pendingToolApprovals
    : null;
  if (!pending) return out;
  for (const value of Object.values(pending)) {
    if (!isRecord(value)) continue;
    const toolCallId = stringField(value.toolCallId);
    if (toolCallId) out.set(toolCallId, value);
  }
  return out;
}

function approvalFromTool(input: {
  tool: StoredToolCall;
  pendingApproval?: Record<string, unknown>;
  storedApproval?: ApprovalLookupRow;
}): StoredApproval {
  const preview = parseJsonObject(input.storedApproval?.diff_preview ?? null);
  const status = input.storedApproval?.status;
  return {
    approvalId: input.storedApproval?.id,
    runId:
      input.storedApproval?.run_id ??
      stringField(input.pendingApproval?.runId) ??
      stringField(preview.runId) ??
      undefined,
    toolCallId: input.tool.toolCallId,
    name:
      input.storedApproval?.resource ??
      stringField(input.pendingApproval?.toolName) ??
      input.tool.name,
    input:
      input.pendingApproval?.args ??
      preview.args ??
      input.tool.input,
    decision:
      status === "approved" ? "approve" : status === "denied" ? "reject" : undefined,
  };
}

function parseJsonObject(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
