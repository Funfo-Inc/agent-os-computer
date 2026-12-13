import { NextResponse, type NextRequest } from "next/server";

import { supersedePendingQuestions } from "@/lib/agent-questions/service";
import { currentTenant } from "@/lib/api/current-tenant";
import {
  extractBackgroundRunStatus,
  ingestApprovalEvents,
} from "@/lib/approvals/ingest";
import {
  composeUpstreamContent,
  loadAttachments,
  orderAttachmentsForRuntime,
  parseAttachmentIds,
} from "@/lib/chat/attachments";
import { unopenedAttachmentNotice } from "@/lib/chat/attachment-notice";
import { canRunAgent } from "@/lib/agents/run-access";
import { resolveMentionUserLocale } from "@/lib/discussion/agent-runs";
import { agentSafeDisplayName } from "@/lib/api/user-display-name";
import {
  TEMPLATE_BLOCK_TAGS,
  collapseTemplateBlocks,
} from "@/components/chat/slash-command-templates";
import { parseChatSurface } from "@/lib/chat/chat-surface";
import { imageMarkupFileIds } from "@/lib/chat/image-markup";
import { getSessionAccess } from "@/lib/chat/session-access";
import { voiceChoiceRequestContext } from "@/lib/voices/voice-choice";
import { codingCliRequestContext } from "@/lib/models/coding-cli-options";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 800;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function POST(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  let body: {
    agentId?: unknown;
    sessionId?: unknown;
    content?: unknown;
    messages?: unknown;
    attachments?: unknown;
    delegation?: unknown;
    answeredQuestionId?: unknown;
    surface?: unknown;
    title?: unknown;
    /** `{ model?, effort? }` from the composer's picker on an agent that drives a coding CLI. */
    codingCli?: unknown;
    /** `{ id, name }` from the voice picker on an agent that voices scripts (`voice_generate`). */
    voice?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const content = typeof body.content === "string" ? body.content : "";
  // A surface hosting its own private chat (the Projects dock) tags its turns
  // so it can find that conversation again (`chat-surface.ts`).
  const surface = parseChatSurface(body.surface);
  // Set by the ask_user card when this send IS a card answer: the supersede
  // sweep below must not mark that just-answered question stale.
  const answeredQuestionId =
    typeof body.answeredQuestionId === "string" && UUID_RE.test(body.answeredQuestionId)
      ? body.answeredQuestionId
      : null;
  const attachmentIds = parseAttachmentIds(body.attachments);
  // A picture the person drew on travels as one attachment (the marked-up
  // copy). The clean original and the marks-only overlay that an image edit
  // needs are named in the message's `<image-markup>` block instead: files
  // for the turn's tools, never image parts for the model and never chips.
  const shownAttachmentIds = new Set(attachmentIds);
  const toolOnlyAttachmentIds = imageMarkupFileIds(content).filter(
    (id) => !shownAttachmentIds.has(id),
  );
  if (!content.trim() && attachmentIds.length === 0) {
    return NextResponse.json(
      { error: "content or attachments is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();

  // The client is now authoritative for the session id — it mints a
  // UUIDv4 up front in `newThreadId()` so the URL, the React row's id,
  // and chat_sessions.id are all the same value from first paint. We
  // require it here (a missing or malformed id is a client bug, not a
  // backwards-compatibility case) and probe Supabase to decide whether
  // this is the first send for the thread or a follow-up.
  const sessionId =
    typeof body.sessionId === "string" && UUID_RE.test(body.sessionId)
      ? body.sessionId
      : null;
  if (!sessionId) {
    return NextResponse.json(
      { error: "sessionId must be a UUIDv4 minted by the client" },
      { status: 400, headers: NO_STORE },
    );
  }

  // Independent lookups run concurrently — this path fires on every send, so
  // every avoided serial round-trip is felt directly as time-to-first-token.
  // The session lookup also carries title / attachment_ids / delegation so the
  // follow-up branch below doesn't re-read the same row two more times.
  // Attachment URL re-minting is server-side on purpose: the runtime never
  // trusts a client-supplied URL — anything the client claims to have uploaded
  // must (a) belong to this tenant, (b) be a `kind='file'` row in `ready`
  // status, and (c) survive presignGet() — otherwise we drop it silently
  // rather than failing the whole send.
  const [agent, existingSessionLookup, loadedAttachments, callerName, callerLocale] =
    await Promise.all([
      resolveAgent(tenant.tenantId, body.agentId),
      admin
        .from("chat_sessions")
        .select("id, tenant_id, title, attachment_ids, delegation")
        .eq("id", sessionId)
        .maybeSingle(),
      loadAttachments(tenant.tenantId, tenant.userId, [...attachmentIds, ...toolOnlyAttachmentIds], { agentId: typeof body.agentId === "string" ? body.agentId : undefined }),
      // Caller display name for the runtime's per-turn web-context block.
      agentSafeDisplayName(tenant.userId),
      // The caller's language setting, for what the runtime writes into the
      // reply itself (the note when it switches to another model).
      resolveMentionUserLocale(admin, tenant.userId),
    ]);
  if (!agent.ok) {
    return NextResponse.json({ error: agent.error }, { status: agent.status, headers: NO_STORE });
  }
  if (existingSessionLookup.error) {
    return NextResponse.json(
      { error: existingSessionLookup.error.message },
      { status: 500, headers: NO_STORE },
    );
  }
  let isNewSession = existingSessionLookup.data === null;
  // For follow-up sends, route the request to the *owner's* memory
  // resource so a viewer's POST hits the same Mastra thread the owner
  // wrote. `getSessionAccess` returns the owner userId regardless of
  // who's calling and rejects (404) when the caller has no
  // owner/share grant on the session.
  let ownerUserIdForRuntime = tenant.userId;
  let callerRole: "owner" | "viewer" = "owner";
  if (!isNewSession) {
    if (existingSessionLookup.data?.tenant_id !== tenant.tenantId) {
      // A row exists in a different tenant. Don't leak existence
      // across workspaces — surface as 404 the same way the access
      // helper does.
      return NextResponse.json(
        { error: "session not found" },
        { status: 404, headers: NO_STORE },
      );
    }
    const accessResult = await getSessionAccess(admin, {
      sessionId,
      tenantId: tenant.tenantId,
      userId: tenant.userId,
    });
    if (!accessResult.ok) {
      return NextResponse.json(
        { error: accessResult.error },
        { status: accessResult.status, headers: NO_STORE },
      );
    }
    // Channel-mirror threads (Lark etc.) are read-only from the web UI: the
    // conversation lives on the platform and a web turn would never reach it.
    if (accessResult.access.channelPlatform) {
      return NextResponse.json(
        { error: "channel threads are read-only; reply on the platform" },
        { status: 403, headers: NO_STORE },
      );
    }
    // Same for a background run's thread: it belongs to the feed group,
    // topic, artifact or task the agent was mentioned in, and a turn typed
    // here would land where nobody is reading. Reply in the discussion.
    if (accessResult.access.runSurface) {
      return NextResponse.json(
        { error: "run conversations are read-only; reply in the discussion" },
        { status: 403, headers: NO_STORE },
      );
    }
    // A conversation is with one agent, and the agent named in the body is the
    // one that runs. Run access is checked when a conversation begins, so a
    // follow-up that named a different agent ran it with no check at all: any
    // member could run someone's private agent from a chat of their own, and
    // someone a chat was shared with could run another agent as its owner.
    if (accessResult.access.agentId !== agent.agent.id) {
      return NextResponse.json(
        { error: "this conversation is with a different agent" },
        { status: 403, headers: NO_STORE },
      );
    }
    ownerUserIdForRuntime = accessResult.access.ownerUserId ?? tenant.userId;
    callerRole = accessResult.access.role;
  }

  // Per-user run access: starting a new conversation requires permission to run
  // this agent. Private agents are runnable only by their owner + invited
  // members; public agents by any workspace member (already verified above).
  // Follow-up sends on an existing session are governed by getSessionAccess.
  if (isNewSession) {
    const allowed = await canRunAgent({
      agentId: agent.agent.id,
      runVisibility: agent.agent.run_visibility,
      ownerUserId: agent.agent.owner_user_id,
      userId: tenant.userId,
      tenantId: tenant.tenantId,
      callerRole: tenant.role,
    });
    if (!allowed) {
      return NextResponse.json(
        { error: "you don't have access to run this agent" },
        { status: 403, headers: NO_STORE },
      );
    }
  }

  const now = new Date().toISOString();
  // Title the thread by what the user WROTE. `content` may carry machinery the
  // composer appended — a slash command's canned prompt, the `<agent-mention>`
  // dispatch instruction — and 80 characters of that is markup, not a title
  // ("… from @Sales <agent-mention> The user @-mention"). The client collapses
  // the same blocks for its optimistic title; without this the stored one
  // disagreed with it the moment the thread was reloaded. A message that is
  // nothing but such blocks (a files-only send from the Projects dock carries
  // just its `<dock-reply>` instruction) has no words to title it by.
  // A turn with no words of the person's at all (a specialist's intro
  // kickoff is one hidden block) arrives with the title it should carry.
  const requestedTitle =
    typeof body.title === "string" ? body.title.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const sessionTitle =
    collapseTemplateBlocks(content, TEMPLATE_BLOCK_TAGS).slice(0, 80) ||
    requestedTitle ||
    "New chat";

  // What the model is shown, in the order the person attached it. The
  // tool-only files stay out of this list but count as this turn's files
  // everywhere else: the thread's attachment ids, the manifest, staging.
  const currentAttachments = loadedAttachments.filter((attachment) =>
    shownAttachmentIds.has(attachment.id),
  );
  const currentDriveObjectIds = loadedAttachments.map((attachment) => attachment.id);
  const existingThreadAttachmentIds = isNewSession
    ? []
    : normalizeAttachmentIdList(existingSessionLookup.data?.attachment_ids);
  const threadAttachmentIds = Array.from(
    new Set([...existingThreadAttachmentIds, ...currentDriveObjectIds]),
  );
  const threadAttachmentIdsChanged =
    currentDriveObjectIds.length > 0 &&
    !sameStringSet(existingThreadAttachmentIds, threadAttachmentIds);
  // Common case: the thread has no attachments beyond this turn's — reuse the
  // already-verified rows instead of re-querying drive_objects.
  const threadAttachments = sameStringSet(threadAttachmentIds, currentDriveObjectIds)
    ? loadedAttachments
    : await loadAttachments(tenant.tenantId, tenant.userId, threadAttachmentIds, {
        agentId: typeof body.agentId === "string" ? body.agentId : undefined,
        // A shared thread's history holds attachments uploaded by the OWNER and
        // by viewers. The attachment proxy (`/api/attachments/[id]`) only serves
        // a row when the signed `userId` equals its `owner_user_id`, so signing
        // every row as the CALLER 403s whenever the caller isn't that row's
        // uploader — e.g. a viewer re-running `gpt_ocr` on the owner's PDFs,
        // or the owner fetching a viewer's upload. Sign each row as ITS owner so
        // every thread attachment is fetchable regardless of who uploaded it;
        // access to the thread itself was already gated by `getSessionAccess`.
        signAsOwner: true,
      });
  const currentAttachmentIds = new Set(currentDriveObjectIds);

  // Files the person attached that didn't open are dropped above without a
  // word; the agent is told how many, in a block the chat never shows.
  const unopenedNotice = unopenedAttachmentNotice(
    attachmentIds.length,
    currentAttachments.length,
  );
  const upstreamContent = await composeUpstreamContent(
    unopenedNotice ? `${content.trim()}\n\n${unopenedNotice}` : content,
    currentAttachments,
    agent.agent.model,
  );

  // Thread-sticky workflow-delegation context. The first send of a
  // /chat/train-agent thread arrives with a body.delegation payload; on
  // every subsequent send we read the previously-persisted value off
  // chat_sessions.delegation and union in any @<slug> mentions found in
  // this turn's user content (so the Leader can pick up new targets the
  // user names mid-conversation). Slugs are always re-validated against
  // the tenant's `public.agents` table — a tampered client can't smuggle
  // cross-tenant slugs through, even via the session row.
  const stored = isNewSession
    ? null
    : parseDelegationRecord(existingSessionLookup.data?.delegation);
  const { effective: delegation, shouldPersist } =
    await resolveAndPersistDelegation({
      tenantId: tenant.tenantId,
      bodyDelegation: body.delegation,
      userContent: content,
      stored,
    });

  // First send only: create the Mastra memory thread before the control-plane
  // session row so a sidebar row can't exist without hydratable memory. On
  // follow-ups the thread already exists (it was ensured on turn 1), so the
  // round-trip to the runtime is pure latency — skip it.
  if (isNewSession) {
    const ensuredThread = await ensureRuntimeMemoryThread({
      tenantId: tenant.tenantId,
      agentSlug: agent.agent.slug,
      threadId: sessionId,
      // Always address Mastra under the *owner* of the session — for
      // first sends this is the caller, for shared-thread follow-up
      // sends this is the original creator. That keeps a single
      // `(threadId, ownerId)` memory thread regardless of who's calling.
      resourceId: ownerUserIdForRuntime,
      title: sessionTitle,
    });
    if (!ensuredThread.ok) {
      return NextResponse.json(
        {
          error: "failed to prepare runtime memory thread",
          detail: ensuredThread.error,
        },
        { status: 502, headers: NO_STORE },
      );
    }
  }

  // Only persist a brand-new control-plane session after the runtime memory
  // thread exists. That prevents sidebar rows that cannot be hydrated from
  // Mastra memory if the agent computer is unavailable during first send.
  if (isNewSession) {
    const created = await createSession({
      id: sessionId,
      tenantId: tenant.tenantId,
      agentId: agent.agent.id,
      userId: tenant.userId,
      title: sessionTitle,
      lastMessageAt: now,
      attachmentIds: threadAttachmentIds,
      delegation: delegation ? (delegation as unknown as Json) : null,
    });
    if (!created.ok) {
      // Two concurrent first-sends for the same client-minted id can race
      // (rare but possible if the user double-clicks Send / Enter while
      // the network is slow). PK unique violation → re-probe ownership
      // and fall through to the follow-up branch so the second request
      // doesn't 500 the user.
      const conflictAccess = await getSessionAccess(admin, {
        sessionId,
        tenantId: tenant.tenantId,
        userId: tenant.userId,
      });
      if (conflictAccess.ok) {
        isNewSession = false;
        // A channel mirror can't appear here (the client never mints its
        // thread id), but fall back to the caller defensively.
        ownerUserIdForRuntime = conflictAccess.access.ownerUserId ?? tenant.userId;
        callerRole = conflictAccess.access.role;
      } else {
        return NextResponse.json(
          { error: created.error },
          { status: 500, headers: NO_STORE },
        );
      }
    }
  }
  // Follow-up sends bump the chat_sessions index in ONE update (the sidebar's
  // "last activity" sort, the "New chat" → first-message title rewrite, the
  // attachment-id union, and the delegation context). Transcript persistence
  // itself is owned by the runtime (Mastra writes to mastra_messages /
  // mastra_threads), so we do NOT mirror message content into Supabase.
  //
  // Title and delegation are owner-only: a viewer's send shouldn't rewrite
  // the thread title or widen the delegation target set. The title rewrite
  // keys off the title we read in the combined session lookup — in the rare
  // double-send race (create conflict below) that value is unknown, so the
  // rewrite is skipped and the racing first send's insert keeps the title.
  // last_message_at always bumps so sidebar order reflects activity.
  let followUpSessionUpdate: {
    last_message_at: string;
    title?: string;
    delegation?: Json;
    attachment_ids?: string[];
  } | null = null;
  if (!isNewSession) {
    followUpSessionUpdate = { last_message_at: now };
    if (callerRole === "owner") {
      if (existingSessionLookup.data?.title === "New chat") {
        followUpSessionUpdate.title = sessionTitle;
      }
      if (shouldPersist && delegation) {
        followUpSessionUpdate.delegation = delegation as unknown as Json;
      }
    }
    if (threadAttachmentIdsChanged) {
      followUpSessionUpdate.attachment_ids = threadAttachmentIds;
    }
  }

  const controlRunId = crypto.randomUUID();
  const runtimeRunId = crypto.randomUUID();

  // Pure Mastra: we no longer pre-save a deterministic user row into Mastra
  // memory before enqueuing. `agent.stream()` writes the user + assistant
  // rows itself as part of its normal lifecycle, with its own UUIDs. If the
  // user refreshes mid-stream, the SSE replay endpoint replays the live
  // events; refreshes after stream end hydrate from Mastra memory. Per-turn
  // attachment chips are derived from the Mastra-stored user message parts
  // (image/file/text refs in `content.parts`), not from a side table.
  // Workspace-folder identity. The runtime keys `users/<email>/workspace/...`
  // off `user_email`, so to keep ALL of a shared thread's files in one place —
  // the OWNER's folder, matching the owner-keyed memory thread (`resource`
  // below) — a viewer's turn must write under the owner's email, not the
  // caller's. (`user_id` stays the caller for per-turn audit.) The owner's own
  // sends are unaffected: their email already equals the workspace email.
  let workspaceUserEmail = tenant.userEmail;
  // Identities for the runtime's web-context block, resolved concurrently.
  // The thread creator's only differs from the caller on a viewer's turn in
  // a shared thread; the agent owner's only when someone runs an agent they
  // don't own. Ids that match an already-known identity reuse it instead of
  // paying another lookup.
  let ownerName = callerName;
  let agentOwnerName: string | null = null;
  let agentOwnerEmail: string | null = null;
  const agentOwnerUserId = agent.agent.owner_user_id;
  const needThreadOwnerLookup = Boolean(
    ownerUserIdForRuntime && ownerUserIdForRuntime !== tenant.userId,
  );
  const needAgentOwnerLookup = Boolean(
    agentOwnerUserId &&
      agentOwnerUserId !== tenant.userId &&
      agentOwnerUserId !== ownerUserIdForRuntime,
  );
  if (needThreadOwnerLookup || needAgentOwnerLookup) {
    const [threadOwner, agentOwner] = await Promise.all([
      needThreadOwnerLookup
        ? Promise.all([
            admin.auth.admin.getUserById(ownerUserIdForRuntime),
            agentSafeDisplayName(ownerUserIdForRuntime),
          ])
        : null,
      needAgentOwnerLookup && agentOwnerUserId
        ? Promise.all([
            admin.auth.admin.getUserById(agentOwnerUserId),
            agentSafeDisplayName(agentOwnerUserId),
          ])
        : null,
    ]);
    if (threadOwner) {
      workspaceUserEmail = threadOwner[0].data.user?.email ?? tenant.userEmail;
      ownerName = threadOwner[1];
    }
    if (agentOwner) {
      agentOwnerEmail = agentOwner[0].data.user?.email ?? null;
      agentOwnerName = agentOwner[1];
    }
  }
  if (agentOwnerUserId && !needAgentOwnerLookup) {
    // The agent owner is the caller or the thread creator — reuse.
    if (agentOwnerUserId === tenant.userId) {
      agentOwnerEmail = tenant.userEmail;
      agentOwnerName = callerName;
    } else {
      agentOwnerEmail = workspaceUserEmail;
      agentOwnerName = ownerName;
    }
  }

  const runtimeBody = {
    messages: [{ role: "user", content: upstreamContent }],
    options: {
      // Mastra's /agents/:id/stream endpoint reads memory params from
      // `memory: { thread, resource }` — top-level `threadId` is ignored.
      // We bind the memory thread to our `chat_sessions.id` so the runtime
      // recall and our session index share the same key. `resource` is
      // the session *owner* (not the caller) so a viewer's send writes
      // into the same memory thread Mastra created for the original
      // creator.
      memory: { thread: sessionId, resource: ownerUserIdForRuntime },
      // Mastra workspace/filesystem/sandbox providers read `requestContext`.
      // Keep `runtimeContext` too for any existing app-level logic, but do
      // not rely on it for workspace scoping — without requestContext the
      // runtime falls back to `anonymous`.
      requestContext: {
        tenant_id: tenant.tenantId,
        // `user_id` stays the caller so per-turn audit, attachment
        // resolution, and approval routing reflect who actually sent
        // this turn. The session-level owner is surfaced separately
        // as `owner_user_id` for tools that need to scope by creator.
        // `user_email` is the WORKSPACE-folder identity (owner's email on a
        // shared thread) — see `workspaceUserEmail` above — not the caller's.
        user_id: tenant.userId,
        user_email: workspaceUserEmail,
        // The CALLER's identity, always — unlike `user_email` above, which on
        // a shared thread is rewritten to the owner's email for workspace
        // scoping. The runtime renders these into the per-turn web-context
        // block so the agent knows who actually sent this turn.
        caller_email: tenant.userEmail,
        caller_name: callerName,
        locale: callerLocale,
        // The thread CREATOR's identity. On another member's turn the runtime
        // renders these into the web-context block so the agent knows whose
        // workspace the thread (and its files/memory) belongs to; on the
        // creator's own turns they duplicate the caller keys and the runtime
        // skips them.
        owner_email: workspaceUserEmail,
        owner_name: ownerName,
        owner_user_id: ownerUserIdForRuntime,
        // The AGENT's owner — distinct from both of the above. Rendered as
        // its own `agent_owner` line so "who owns this agent?" has a correct
        // answer to land on instead of the sender's thread role (a model
        // once conflated the two). Ownerless rows are workspace-managed
        // agents (管理者, seeded specialists).
        agent_owner_kind: agentOwnerUserId ? "member" : "workspace",
        agent_owner_email: agentOwnerEmail,
        agent_owner_name: agentOwnerName,
        session_id: sessionId,
        // The model and reasoning effort picked in the composer for the coding
        // CLI this agent drives (Claude Code Cody, Codex Ada). Only what that
        // agent's own CLI lists gets here; nothing for other agents.
        ...codingCliRequestContext(agent.agent, body.codingCli),
        // The voice picked beside Send for an agent that voices scripts
        // (Voice Kai): `voice_generate` voices with it when a call names no
        // voice (docs/voice.md). Nothing for other agents.
        ...voiceChoiceRequestContext(agent.agent, body.voice),
        // Repeat all thread attachments here so any future tool/skill can pull
        // structured metadata (drive id, filename, mime, signed URL)
        // without parsing the prose body. Current-turn attachments are listed
        // first and marked so the runtime prompt can guide the model toward
        // the files the user just attached, while tools can still address
        // older thread attachments by driveObjectId or filename.
        attachments: orderAttachmentsForRuntime(
          threadAttachments,
          currentAttachmentIds,
        ).map((a) => ({
          drive_object_id: a.id,
          filename: a.filename,
          mime_type: a.mimeType,
          size_bytes: a.sizeBytes,
          // The runtime stages `download_url` into the workspace as the
          // user's file, so it must be the untouched original; `model_url`
          // is what any model the runtime calls on the file should read.
          download_url: a.originalUrl,
          model_url: a.downloadUrl,
          current_turn: currentAttachmentIds.has(a.id),
        })),
        // Workflow-delegation mode is thread-sticky: once a thread
        // enters this mode (first send from /chat/train-agent), every
        // subsequent turn forwards the persisted payload so the Leader
        // keeps its per-turn delegation instructions in scope. The
        // slug list grows as the user @-mentions new agents in chat.
        ...(delegation ? { delegation } : {}),
      },
      runtimeContext: {
        tenant_id: tenant.tenantId,
        user_id: tenant.userId,
        user_email: workspaceUserEmail,
        owner_user_id: ownerUserIdForRuntime,
        session_id: sessionId,
      },
    },
  };

  // The run row must exist before the enqueue (the runtime's approval pushes
  // join on it), but the session-index bump is independent — run them
  // concurrently.
  const [runInsert] = await Promise.all([
    admin
      .from("background_agent_runs")
      .insert({
        id: controlRunId,
        tenant_id: tenant.tenantId,
        agent_id: agent.agent.id,
        session_id: sessionId,
        runtime_run_id: runtimeRunId,
        trigger_kind: "chat",
        status: "queued",
        // `created_by` is the caller (who pressed send); `owner_user_id`
        // is the session owner (the resourceId we use to address Mastra).
        // For owner-owned threads these are identical; for shared threads
        // a viewer's send still attributes the run to the owner so the
        // sidebar polling joins correctly.
        created_by: tenant.userId,
        owner_user_id: ownerUserIdForRuntime,
        metadata: {
          agent_slug: agent.agent.slug,
          attachment_ids: [...currentAttachmentIds],
          ...(surface ? { surface } : {}),
        },
      })
      .select("id")
      .single(),
    followUpSessionUpdate
      ? admin.from("chat_sessions").update(followUpSessionUpdate).eq("id", sessionId)
      : Promise.resolve(null),
    // The sender is looking at this thread: stamp their read state now so
    // the reply to their own message never starts out as an unread dot
    // (src/lib/chat/unread.ts). Best-effort — a miss here only means the
    // thread pane's own mark-read does the job a moment later.
    admin
      .from("chat_session_read_state")
      .upsert(
        {
          session_id: sessionId,
          user_id: tenant.userId,
          tenant_id: tenant.tenantId,
          last_read_at: now,
        },
        { onConflict: "session_id,user_id" },
      )
      .then(
        () => null,
        () => null,
      ),
    // A new user turn moves the conversation past any open ask_user question:
    // mark the session's still-pending ones superseded (skipping the question
    // this send answers, already flipped by the answer endpoint) so cards
    // collapse and the inbox stays truthful. Error-swallowing by design.
    supersedePendingQuestions(admin, tenant.tenantId, sessionId, answeredQuestionId),
  ]);
  if (runInsert.error) {
    return NextResponse.json(
      { error: runInsert.error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  const enqueuedResponse = await tenantRuntimeFetch(
    tenant.tenantId,
    "/admin/background-runs",
    {
      method: "POST",
      body: JSON.stringify({
        runId: runtimeRunId,
        controlRunId,
        agentSlug: agent.agent.slug,
        ...runtimeBody,
      }),
    },
  );
  if (!enqueuedResponse.response.ok) {
    const bodyText = await enqueuedResponse.response.text().catch(() => "");
    await updateBackgroundRunStatus(controlRunId, "failed", {
      lastError: `runtime returned ${enqueuedResponse.response.status}: ${bodyText.slice(0, 500)}`,
    });
    return NextResponse.json(
      {
        error: `Mastra runtime returned ${enqueuedResponse.response.status}`,
        body: bodyText.slice(0, 500),
      },
      { status: 502, headers: NO_STORE },
    );
  }

  const { response: upstream } = await tenantRuntimeFetch(
    tenant.tenantId,
    `/admin/background-runs/${encodeURIComponent(runtimeRunId)}/stream`,
    {
      signal: request.signal,
    },
  );
  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => "");
    return NextResponse.json(
      { error: `Mastra runtime returned ${upstream.status}`, body: text.slice(0, 500) },
      { status: 502, headers: NO_STORE },
    );
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const upstreamReader = upstream.body.getReader();
  const approvalKeys = new Set<string>();
  let approvalBuffer = "";
  let lastRunStatus: string | null = null;

  // Pure pass-through proxy: the runtime is the source of truth for the
  // transcript (Mastra memory). We still scrape approval/suspend events out
  // of the SSE stream so the control-plane `pending_approvals` table can
  // surface them to the operator UI.
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await upstreamReader.read();
        if (done) {
          const trailing = approvalBuffer.trim();
          approvalBuffer = "";
          if (trailing) {
            const synthetic = await ingestApprovalEvents(trailing, {
              tenantId: tenant.tenantId,
              agentId: agent.agent.id,
              sessionId,
              userId: tenant.userId,
              seen: approvalKeys,
            });
            for (const line of synthetic) {
              controller.enqueue(encoder.encode(line));
            }
          }
          controller.close();
          return;
        }
        const chunk = decoder.decode(value, { stream: true });
        // Forward the raw upstream bytes BEFORE the approval scan and its
        // Supabase writes — a slow insert must add latency to the approval
        // card, not to every text delta.
        controller.enqueue(encoder.encode(chunk));
        approvalBuffer += chunk;
        const lines = approvalBuffer.split(/\r?\n/);
        approvalBuffer = lines.pop() ?? "";
        const completeApprovalChunk = lines.join("\n");
        const synthetic = completeApprovalChunk
          ? await ingestApprovalEvents(completeApprovalChunk, {
              tenantId: tenant.tenantId,
              agentId: agent.agent.id,
              sessionId,
              userId: tenant.userId,
              seen: approvalKeys,
            })
          : [];
        const observedStatus = extractBackgroundRunStatus(completeApprovalChunk);
        if (observedStatus && observedStatus !== lastRunStatus) {
          lastRunStatus = observedStatus;
          await updateBackgroundRunStatus(controlRunId, observedStatus);
        }
        for (const line of synthetic) {
          controller.enqueue(encoder.encode(line));
        }
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      // Detach only the browser viewer. The runtime-owned background run keeps
      // consuming the Mastra stream and writing to runtime memory/event log.
      await upstreamReader.cancel().catch(() => undefined);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Session-Id": sessionId,
      "X-Agent-Id": agent.agent.id,
      "X-Background-Run-Id": controlRunId,
      "X-Runtime-Run-Id": runtimeRunId,
    },
  });
}

const DELEGATION_MODE_ALLOWLIST = ["workflow_delegation"] as const;
type DelegationMode = (typeof DELEGATION_MODE_ALLOWLIST)[number];
type DelegationPayload = { mode: DelegationMode; target_agent_slugs: string[] };
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const MAX_DELEGATION_TARGETS = 10;
// Looser match for "@<slug>" tokens in free-form chat content. We require a
// boundary on the left (start, whitespace, or punctuation that can't be part
// of a slug) so we don't pick up things like `foo@bar` (email-ish) as a
// mention. The captured group is validated again via `SLUG_RE`.
const MENTION_TOKEN_RE = /(?:^|[^A-Za-z0-9_@-])@([a-z0-9][a-z0-9-]{1,63})\b/gi;
// The composer's dispatch block, and the slugs it names. When a message
// carries one it is the authoritative record of who was mentioned: the picker
// writes DISPLAY names into the prose (`@Sales Ops`) and states each agent's
// slug in the block as `Name (`slug`)`. Reading the prose as slugs instead
// resolves "@Sales Ops" to a `sales` agent — a different agent, persisted into
// the delegation set for the life of the thread.
const AGENT_MENTION_BLOCK_RE = /<agent-mention>([\s\S]*?)<\/agent-mention>/gi;
// Backticked identifiers inside that block. `agent_run` (the tool name the
// directive also mentions) can't match: an underscore ends the run before the
// closing backtick. Whatever survives is still filtered to real tenant agents.
const MENTION_BLOCK_SLUG_RE = /`([a-z0-9][a-z0-9-]{1,63})`/gi;

/**
 * Normalize an arbitrary value off the wire (either request body or a
 * stored jsonb column) into a `DelegationPayload`. Returns `null` for
 * anything that doesn't carry a mode in our allowlist — slugs that fail
 * the format check are dropped silently rather than rejecting the whole
 * payload. Slugs are sorted so the equality check downstream is stable.
 */
function parseDelegationRecord(input: unknown): DelegationPayload | null {
  if (!isRecord(input)) return null;
  const rawMode = typeof input.mode === "string" ? input.mode : null;
  if (!rawMode) return null;
  const mode = DELEGATION_MODE_ALLOWLIST.find((m) => m === rawMode);
  if (!mode) return null;
  const rawSlugs = Array.isArray(input.target_agent_slugs)
    ? input.target_agent_slugs
    : [];
  const slugs = Array.from(
    new Set(
      rawSlugs
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.trim().toLowerCase())
        .filter((s) => SLUG_RE.test(s)),
    ),
  );
  slugs.sort();
  return { mode, target_agent_slugs: slugs };
}

function normalizeAttachmentIdList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item !== "string" || !UUID_RE.test(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const bSet = new Set(b);
  return a.every((item) => bSet.has(item));
}

/**
 * The agent slugs a message mentions.
 *
 * A composer send that resolved mentions carries an `<agent-mention>` block
 * naming each agent by slug; that block wins outright, because the `@…` text
 * beside it is a display name and reading it as a slug lands the work on
 * whichever agent happens to answer to the name's first word. Messages without
 * a block (hand-typed `@slug`, other clients) keep the original prose scan.
 */
function extractMentionedSlugs(text: string): string[] {
  if (!text) return [];
  const out = new Set<string>();
  let sawBlock = false;
  for (const block of text.matchAll(AGENT_MENTION_BLOCK_RE)) {
    sawBlock = true;
    for (const match of (block[1] ?? "").matchAll(MENTION_BLOCK_SLUG_RE)) {
      const slug = match[1]?.toLowerCase();
      if (slug && SLUG_RE.test(slug)) out.add(slug);
    }
  }
  if (sawBlock) return Array.from(out);
  for (const match of text.matchAll(MENTION_TOKEN_RE)) {
    const slug = match[1]?.toLowerCase();
    if (slug && SLUG_RE.test(slug)) out.add(slug);
  }
  return Array.from(out);
}

/**
 * Filter a candidate slug list to only those that exist on this tenant's
 * `public.agents` table. Returns an empty list on lookup error so a
 * Supabase blip can't accidentally widen the delegation set.
 */
async function filterToTenantSlugs(
  tenantId: string,
  slugs: string[],
): Promise<string[]> {
  if (slugs.length === 0) return [];
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("slug")
    .eq("tenant_id", tenantId)
    .in("slug", slugs);
  if (error || !data) return [];
  const valid = new Set<string>();
  for (const row of data) {
    if (row && typeof row.slug === "string") valid.add(row.slug);
  }
  return slugs.filter((slug) => valid.has(slug));
}

/**
 * Compute this turn's effective delegation context and whether it needs
 * to be written back to `chat_sessions.delegation`.
 *
 * The merge rules are:
 *   - Mode comes from the body first (an explicit start-page send) and
 *     falls back to whatever the session was previously in. If neither
 *     side has a mode, the turn isn't a delegation turn and we return
 *     `effective: null` so the runtime sees no delegation context.
 *   - Target slugs are the union of: previously-persisted slugs, slugs
 *     in the current body payload, and `@<slug>` tokens found in this
 *     turn's user content. Capped at `MAX_DELEGATION_TARGETS` and
 *     filtered to the tenant's own agents.
 *   - We persist only when the merged set differs from the stored set
 *     (canonical sorted-slug compare). New threads with a fresh
 *     delegation payload write on turn 1; later turns are typically
 *     no-ops unless the user @-mentions a new agent.
 */
async function resolveAndPersistDelegation(input: {
  tenantId: string;
  bodyDelegation: unknown;
  userContent: string;
  stored: DelegationPayload | null;
}): Promise<{
  effective: DelegationPayload | null;
  shouldPersist: boolean;
}> {
  const body = parseDelegationRecord(input.bodyDelegation);
  const mode = body?.mode ?? input.stored?.mode ?? null;
  if (!mode) return { effective: null, shouldPersist: false };

  const mentioned = extractMentionedSlugs(input.userContent);
  const candidateSlugs = Array.from(
    new Set([
      ...(input.stored?.target_agent_slugs ?? []),
      ...(body?.target_agent_slugs ?? []),
      ...mentioned,
    ]),
  ).slice(0, MAX_DELEGATION_TARGETS);
  const validated = await filterToTenantSlugs(input.tenantId, candidateSlugs);
  validated.sort();

  const effective: DelegationPayload = { mode, target_agent_slugs: validated };
  const stored = input.stored;
  const slugsChanged =
    !stored ||
    stored.target_agent_slugs.length !== effective.target_agent_slugs.length ||
    stored.target_agent_slugs.some(
      (slug, idx) => slug !== effective.target_agent_slugs[idx],
    );
  const modeChanged = stored?.mode !== effective.mode;
  return { effective, shouldPersist: slugsChanged || modeChanged };
}

async function resolveAgent(tenantId: string, input: unknown): Promise<
  | {
      ok: true;
      agent: {
        id: string;
        slug: string;
        model: string | null;
        run_visibility: string | null;
        owner_user_id: string | null;
        tool_names: string[] | null;
      };
    }
  | { ok: false; status: 404 | 500; error: string }
> {
  const admin = supabaseAdmin();
  let query = admin
    .from("agents")
    .select("id, slug, model, run_visibility, owner_user_id, tool_names")
    .eq("tenant_id", tenantId);
  if (typeof input === "string" && input.length > 0) {
    query = UUID_RE.test(input) ? query.eq("id", input) : query.eq("slug", input);
  }
  const { data, error } = await query.order("created_at", { ascending: true }).limit(1);
  if (error) return { ok: false, status: 500, error: error.message };
  const first = data?.[0];
  if (!first) return { ok: false, status: 404, error: "agent not found" };
  return { ok: true, agent: first };
}

async function createSession(input: {
  id: string;
  tenantId: string;
  agentId: string;
  userId: string;
  title: string;
  lastMessageAt: string;
  attachmentIds: string[];
  delegation: Json | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await supabaseAdmin()
    .from("chat_sessions")
    .insert({
      id: input.id,
      tenant_id: input.tenantId,
      agent_id: input.agentId,
      user_id: input.userId,
      title: input.title,
      last_message_at: input.lastMessageAt,
      attachment_ids: input.attachmentIds,
      delegation: input.delegation,
    })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.message };
  return { ok: true };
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
          source: "funfo-chat",
        },
      }),
    },
  );
  if (response.ok) return { ok: true };
  const body = await response.text().catch(() => "");
  return {
    ok: false,
    error: `runtime returned ${response.status}: ${body.slice(0, 500)}`,
  };
}

async function updateBackgroundRunStatus(
  id: string,
  status: string,
  input: { lastError?: string | null } = {},
): Promise<void> {
  const now = new Date().toISOString();
  const patch: {
    status: string;
    updated_at: string;
    started_at?: string;
    completed_at?: string;
    last_error?: string | null;
  } = {
    status,
    updated_at: now,
  };
  if (status === "running") {
    patch.started_at = now;
  }
  if (status === "succeeded" || status === "failed" || status === "cancelled" || status === "timeout") {
    patch.completed_at = now;
  }
  if ("lastError" in input) patch.last_error = input.lastError ?? null;
  await supabaseAdmin().from("background_agent_runs").update(patch).eq("id", id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
