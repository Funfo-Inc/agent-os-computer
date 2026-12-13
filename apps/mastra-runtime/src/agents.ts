import { CONVERSATIONAL_CONFIRMATION_INSTRUCTIONS } from "./conversational-confirmation.js";
import { chatModel, evalCandidateModel, runModelOf } from "./eval-model.js";
import { ChannelPostNotes } from "./channel-post-notes.js";
import { ASK_USER_TOOL_ID } from "./tools/ask-user.js";
import { migrateEvalExperimentSchema } from "./eval-storage-schema.js";
import { changedSnapshotFields, recordVersionEditor, removeVersionEditors, type VersionEditor } from "./agent-version-editor.js";
import { Agent, type ModelWithRetries } from "@mastra/core/agent";
import { Mastra } from "@mastra/core";
import { AgentChannels } from "@mastra/core/channels";
import { ModelRouterLanguageModel } from "@mastra/core/llm";
import { sharedKeyForModel, withSharedKeyGate } from "./shared-key-policy.js";
import { ConsoleLogger, LogLevel } from "@mastra/core/logger";
import {
  PrefillErrorHandler,
  ProviderHistoryCompat,
  ToolCallFilter,
} from "@mastra/core/processors";
import type { RequestContext } from "@mastra/core/request-context";
import {
  MastraCompositeStore,
  type StorageAgentSnapshotType,
  type StorageConditionalField,
  type StorageMCPClientToolsConfig,
  type StorageModelConfig,
  type StorageResolvedAgentType,
  type StorageSkillConfig,
  type StorageToolConfig,
} from "@mastra/core/storage";
import { DuckDBConnection, ObservabilityStorageDuckDB } from "@mastra/duckdb";
import { MastraEditor } from "@mastra/editor";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { SlackProvider } from "@mastra/slack";
import {
  Observability,
  DefaultExporter,
  SensitiveDataFilter,
} from "@mastra/observability";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { TEMPORARY_ACCESS_SYSTEM_PROMPT } from "./temporary-access.js";
import {
  ensureAgentTree,
  loadAgentRows,
  isProjectManagerSlug,
  removeAgentTree,
  type RuntimeEnv,
} from "./config.js";
import { removeAgentLarkStore } from "./lark-store.js";
import { pruneAgentChannelRoutes } from "./channel-route-prune.js";
import { coalesceReloads } from "./reload-coalescer.js";
import { withoutRetiredSeedLines } from "./retired-seed-lines.js";
import { agentScopedStorage } from "./agent-scoped-storage.js";
import { compactChatStore } from "./chat-store-compact.js";
import { convertStoredFileBytes } from "./file-ref-convert.js";
import { fileRefStorage } from "./file-ref-storage.js";
import {
  layDownMissingSkillsForAgent,
  materializeAttachedSkillsForAgent,
  normalizeSkillId,
  syncMembershipSkillsForAgent,
} from "./skill-editor.js";
import { AGENTOS_PLATFORM } from "./agentos-adapter.js";
import { presentVisualTool, PRESENT_VISUAL_SYSTEM_PROMPT } from "./tools/present-visual.js";
import { PRESENT_VISUAL_TOOL_ID } from "./visual-artifact.js";
import { AGENTOS_INSTRUCTIONS_KEY, connectCardTurn } from "./agentos-turns.js";
import {
  formatAgentOsContextBlock,
  formatAttachmentManifest,
  formatChannelContextBlock,
  formatDispatchContextBlock,
  formatWebContextBlock,
  pickOcrToolId,
  readAttachmentsFromRequestContext,
  readChannelFromRequestContext,
  readDelegationFromRequestContext,
  readRawAttachmentRecords,
  isTaskRun,
  readRunSurface,
  readStringFromRequestContext,
} from "./agent-request-context.js";
import { stageThreadAttachments } from "./attachment-staging.js";
import { NativePdfInput } from "./native-pdf-input.js";
import { LocalAttachmentBytes } from "./local-attachment-bytes.js";
import { channelMessageArrivalAt, channelMessageMentionedAgent } from "./channel-arrivals.js";
import { disconnectChannelAdapters, hasExternalChannel, resolveChannelsForAgent } from "./channels.js";
import { groupContextStatusFor } from "./lark-group-thread.js";
import { migrateLarkThreadKeys } from "./lark-thread-keys.js";
import { resolveLarkSenderProfile } from "./lark-user-profile.js";
import { watchFallbackModel } from "./codex-fallback-alert.js";
import { buildCodexModel, codexFallbackModel, isCodexModel } from "./codex-model.js";
import { BACKGROUND_FOLLOW_UP_TOOL_ID, backgroundFollowUpTool } from "./tools/background-follow-up.js";
import { MAC_FOLDER_OPEN_TOOL_ID, macFolderOpenTool } from "./tools/mac-folder.js";
import { drivesCodingCli } from "./coding-run-background.js";
import { anthropicThinking, withAnthropicRequestShape } from "./anthropic-request.js";
import { LOCALE_HEADER, NOTICE_HEADER, type LaneLanguageModel, withLaneFallback } from "./lane-fallback-model.js";
import { laneFallbackCandidates } from "./model-lanes.js";
import { isOpenRouterModel, openRouterProviderOptions, parseOpenRouterModel } from "./openrouter-model.js";
import { normalizePromptLocale } from "./prompt-locale.js";
import { RefusedTurnFilter, withRefusalReply } from "./provider-refusal.js";
import { withStreamReconnect } from "./stream-reconnect-model.js";
import { isVisitorTurn, restrictToListedTools, visitorListedTools } from "./visitor-turn.js";
import { prepareVisibilityTool, visibilityOpportunitiesTool, visibilityDraftTool, visibilityMeasureTool, visibilityReviewTool, visibilityStatusTool } from "./tools/ai-visibility-project.js";
import { visibilityTool } from "./tools/ai-visibility.js";
import { resolveMcpToolsForAgents } from "./mcp-live.js";
import { META_ADS_CONNECTION_TOOL_ID, resolveMetaAdsTools } from "./tools/meta-ads.js";
import { connectionPersonFromRequestContext } from "./connection-person.js";
import { DISPATCH_TRIGGER_KIND } from "./tools/common.js";
import { MCP_AUTH_SYSTEM_PROMPT, buildMcpAuthTools } from "./tools/mcp-auth.js";
import { connectionLaneIdsForTools } from "./tools/auth-requirements.js";
import {
  REQUEST_CONNECTION_SYSTEM_PROMPT,
  REQUEST_CONNECTION_TOOL_ID,
  requestConnectionTool,
} from "./tools/request-connection.js";
import {
  REQUEST_CHANNEL_SYSTEM_PROMPT,
  REQUEST_CHANNEL_TOOL_ID,
  requestChannelTool,
} from "./tools/request-channel.js";
import { AGENT_CREATE_TOOL_ID } from "./tools/agent-admin.js";
import {
  TALENT_OFFER_TOOL_ID,
  TALENT_SCOUTING_SYSTEM_PROMPT,
  talentOfferTool,
} from "./tools/talent-pool.js";
import { progressRunId } from "./background-run-progress.js";
import { PROGRESS_UPDATE_TOOL_ID, PROGRESS_UPDATE_SYSTEM_PROMPT, progressUpdateTool } from "./tools/progress-update.js";
import { SLACK_BOT_POST_TOOL_ID, createSlackBotPostTool } from "./tools/slack-bot-post.js";
import { CHANNEL_HISTORY_TOOL_ID, createChannelHistoryTool } from "./tools/channel-history.js";
import { LINE_PAUSE_TOOL_ID, linePauseTool, offersLinePause } from "./tools/line-pause.js";
import { LINE_NOT_WITH_STAFF_NOTE, activeLinePause, lineHandoverNote } from "./line-pause.js";
import { PHONE_CALL_TOOL_ID } from "./tools/phone.js";
import { REPLY_BUTTONS_TOOL_ID, replyButtonsTool } from "./tools/reply-buttons.js";
import { FILE_LINK_TOOL_ID, fileLinkTool } from "./tools/file-link.js";
import { BROWSER_LINK_TOOL_ID, browserLinkTool } from "./tools/browser-link.js";
import { CHAT_SEND_FILE_TOOL_ID, chatSendFileTool } from "./tools/chat-send-file.js";
import { TRANSCRIBE_AUDIO_TOOL_ID, transcribeAudioTool } from "./tools/transcribe-audio.js";
import { agentDirectoryTool, withAgentDirectory } from "./tools/agent-run.js";
import { skillFileEditTool, skillFileReadTool, withSkillFileTools } from "./tools/skill-files.js";
import { chatSendsFiles } from "./chat-files.js";
import { channelTurn } from "./reply-buttons.js";
import { HTML_LINK_TOOL_ID, HTML_LINK_VISIBILITY_TOOL_ID, htmlLinkTool, htmlLinkVisibilityTool } from "./tools/html-link.js";
import { channelPageFolder } from "./workspace-scope.js";
import {
  SELF_CAPABILITIES_TOOL_ID,
  SELF_TOOLS_SYSTEM_PROMPT,
  SELF_UPDATE_TOOL_ID,
  selfCapabilitiesTool,
  selfUpdateTool,
} from "./tools/self-tools.js";
import {
  adminOnlyTools,
  bindToolToAgentSlug,
  composeToolSystemPrompts,
  guardToolForAssessment,
  groupMemberTools,
  projectChatTools,
  defaultTaskTools,
  projectManagerTools,
  agentManagerTools,
  resolveToolsByName,
  withWorkspaceScope,
} from "./tools.js";
import { expandBundles } from "./bundles.js";
import { TASK_MANAGE_TOOL_ID } from "./tools/schedules.js";
import { canonicalToolId, canonicalToolIds } from "./tool-id-aliases.js";
import { channelTurnWithoutMember, withholdMemberOnlyTools, withoutMemberOnlyTools } from "./member-only-tools.js";
import { agentGroupIds } from "./group-membership.js";
import {
  getAgentVersionInternal,
  latestAgentVersionId,
  listAgentVersionInternals,
  publicAgentVersion,
  readVersionStamp,
  type AgentVersionHelperOptions,
  type AgentVersionInternal,
  type VersionInfo,
} from "./agent-versions.js";
import { agentWorkspaceConfig } from "./workspace.js";
import { setLiveAgents } from "./live-agents.js";
import { liveCardsEnabled } from "./live-card.js";
import { delegationFileHandoff } from "./delegation-files.js";
import { materializeMemberProjects } from "./projects/materialize.js";
import { getProjectIndexStore } from "./projects/store.js";
import { autoProjectToolsForMemberships } from "./tools/projects.js";
import { RUNTIME_LIMITS } from "./runtime-limits.js";
import {
  CompactedHistoryFilter,
  compactContextFragment,
  compactSummaryPathFor,
  readCompactSummary,
} from "./compact-context.js";
import { callerOriginTools } from "./caller-origin.js";
import {
  appOriginOf,
  ContextBudget,
  groupAttachmentRecallMsFromEnv,
  isChatPlatformGroupTurn,
  toolMediaBytesFromEnv,
} from "./context-budget.js";
import { LineSteerNotes } from "./line-steer.js";
import { contextBudgetForModel } from "./model-context.js";
import { compactObservabilityStore } from "./observability-compact.js";
import { capLegacySpanPayloads } from "./observability-legacy-cap.js";
import { SelfHealingDuckDBConnection } from "./observability-reopen.js";
import { ensureObservabilityStoreUsable } from "./observability-store-guard.js";
import { SpanAttributeTrimmer } from "./span-attribute-trim.js";
import { TurnUsageExporter } from "./turn-usage.js";
import { installAgentActivityTracking } from "./agent-activity.js";
import { COMMANDS_OFF_NOTE, commandMode } from "./command-sandbox.js";
import { editionContext } from "./edition.js";
import { rememberAgentName } from "./agent-names.js";

// Every run of every agent built here reports which agent is busy, whatever
// started it (agent-activity.ts; read by GET /admin/agents/active).
installAgentActivityTracking();

// Markdown profile the agent maintains itself via the auto-injected
// `updateWorkingMemory` tool. Working memory is powered by the agent's OWN model
// (no separate API key), so it works on any model — including a ChatGPT
// subscription — and is the only durable memory layer.
//
// Scoped per agent per user (see agent-scoped-storage.ts), so the fields mean
// THIS agent's relationship with this user: "Ongoing tasks" is the work this
// agent is carrying, not the roster's shared backlog. A group conversation
// (an Agent OS group or discussion, a Lark/Slack/Teams/Discord group) has
// notes of its own, shared by everyone in it (group-memory.ts). The heading
// says so because the template is what the model sees and fills in.
const WORKING_MEMORY_TEMPLATE = `# Memory — your own notes about this user (in a group conversation: about this group)
- **User** (or group):
- **About them**:
- **Preferences**:
- **Goals**:
- **Ongoing tasks** (work you are carrying for them):
- **Key facts to remember**:
`;

/** A turn that came from a Slack channel or group DM, not a 1-on-1 direct message. */
function slackChannelTurn(requestContext: { get?: (key: string) => unknown } | undefined): boolean {
  const turn = channelTurn(requestContext);
  return turn?.platform === "slack" && !turn.isDM;
}

/**
 * Per-agent messaging-channel config, persisted in the agent's stored
 * `metadata.channels` (NOT a versioned snapshot field — see
 * `hasAgentSnapshotInput`, which omits it so a channel toggle doesn't mint an
 * agent version). The channel *credentials* live in the runtime secret store
 * (e.g. Lark's `LARK_APP_ID`/`LARK_APP_SECRET`), not here — this only records
 * which platforms an agent listens on.
 */
export type AgentChannelConfig = {
  /** Lark/Feishu via the WebSocket adapter (`@larksuite/vercel-chat-adapter`). */
  lark?: { enabled: boolean };
  /**
   * LINE Messaging API via the webhook adapter (line-adapter.ts). `dmPolicy`
   * gates who gets agent replies: `paired` (default) = only LINE users linked
   * to a workspace member (line-pairing.ts); `open` = anyone who friended the
   * Official Account. NOTE: setAgentChannel patches at the platform key, so
   * every writer of `line` must resend `enabled` alongside `dmPolicy`.
   * `visitorCommands` lets a visitor's turn on an `open` line run commands
   * in the visitor sandbox (visitor-turn.ts `visitorCommandsAllowed`). Off
   * unless the owner switched it on; a writer that doesn't resend it turns
   * it off, so reconnecting the account does. `groups` is kept the same way.
   */
  line?: {
    enabled: boolean;
    dmPolicy?: "paired" | "open";
    visitorCommands?: boolean;
    /** Answer @-mentions in LINE groups the account is in (docs/channels/line-official-account.md). */
    groups?: boolean;
  };
  /**
   * iMessage via a Photon project and its webhook adapter
   * (imessage-adapter.ts). Same `dmPolicy` contract as LINE — `paired`
   * (default) gates replies to senders linked to a workspace member
   * (imessage-pairing.ts), since anyone who can text the line could
   * otherwise talk to the agent — and the same caveat: every writer of
   * `imessage` must resend `enabled`. `visitorCommands` as on LINE.
   */
  imessage?: { enabled: boolean; dmPolicy?: "paired" | "open"; visitorCommands?: boolean };
  /**
   * Discord via `@chat-adapter/discord` over the Gateway WebSocket (BYO bot,
   * discord-register.ts). Gateway-only, so like Lark it pins the workspace
   * always-on (the control plane does that before connecting).
   */
  discord?: { enabled: boolean };
  /**
   * WeChat via ClawBot's iLink long-poll (wechat-adapter.ts): one personal
   * WeChat per agent, connected by QR login (wechat-register.ts). Long-poll
   * only, so like Lark it pins the workspace always-on.
   */
  wechat?: { enabled: boolean };
  /**
   * Email via an AgentMail inbox and its webhook adapter (email-adapter.ts).
   * The address is public by nature, so there is no `dmPolicy`: connecting it
   * means anyone can write to this agent. Replies only, with automated mail
   * dropped and a per-sender cap.
   */
  email?: { enabled: boolean };
  /**
   * Slack via the per-agent webhook adapter (`@chat-adapter/slack`, agent_view
   * experience), enabled by the register flow (slack-register.ts) once the
   * OAuth install lands. Agents connected through the legacy Mastra-level
   * `SlackProvider` do NOT have this flag — their installs live inside the
   * provider and keep flowing through `/slack/events/:id`.
   * `channelMessages: false` is the owner's "don't read the channel" switch
   * (Channels tab): no recent messages above a mention
   * (slack-channel-context.ts) and no `channel_history` tool. Absent means on.
   * Kept across a reconnect (slack-register.ts), unlike LINE's switches: it is
   * a privacy choice, and reconnecting must not undo it.
   */
  slack?: { enabled: boolean; channelMessages?: boolean };
  /**
   * Microsoft Teams via the per-agent webhook adapter (`@chat-adapter/teams`).
   * BYO bot: the operator registers their own Entra app + Azure Bot and pastes
   * the credentials through the register flow (teams-register.ts).
   */
  teams?: { enabled: boolean };
};

/** One finished `agent_assessment` run stamped on the target agent. */
export type AgentAssessmentRun = {
  at: string;
  thread_id: string;
  prompt: string;
  criteria: string | null;
  /** Resource (user) id the hidden test thread was scoped to. */
  by: string;
  /** Present when the run replayed a saved test. */
  test_name?: string;
  /** Present when the side-effect block was explicitly lifted. */
  allow_side_effects?: boolean;
};

/** A named regression test saved on an agent via `agent_assessment` save_as. */
export type AgentAssessmentTest = {
  name: string;
  prompt: string;
  criteria: string | null;
  updated_at: string;
};

/**
 * Assessment history persisted in agent metadata (`metadata.assessments`) —
 * the same metadata-only lane as `channels`, so stamping a run never mints an
 * agent version. Runs are newest-first and capped; tests are keyed by name.
 */
export type AgentAssessments = {
  runs: AgentAssessmentRun[];
  tests: AgentAssessmentTest[];
};

export type RuntimeAgentConfig = {
  id?: string;
  slug: string;
  name: string;
  description?: string | null;
  instructions: string;
  communicationRules: string;
  systemPrompt: string;
  model: string;
  tool_names: string[];
  mcp_client_ids: string[];
  skill_names: string[];
  /**
   * Slugs of other agents in this tenant that this agent may delegate to
   * (Mastra subagents → `agent-<slug>` delegation tools). Read back from the
   * editor's native `agents` field by `storedAgentToRuntimeConfig`; the
   * `SUBAGENTS_PROTOTYPE` env override can add more (see `resolveSubagentSlugs`).
   */
  subagent_slugs?: string[];
  channels?: AgentChannelConfig;
  /** Assessment history + saved regression tests (absent when never assessed). */
  assessments?: AgentAssessments;
  skillsFormat?: "xml" | "json" | "markdown";
  /**
   * `published` is the only live state: an agent is loaded and answering the
   * moment it is saved. `archived` unloads it without deleting its history.
   * There is no draft state — "not ready for the team yet" is expressed by
   * ownership and `run_visibility` on the control plane, not by a lifecycle
   * flag (legacy `draft` rows are promoted on boot, see
   * `healAgentReleaseState`).
   */
  status: "published" | "archived";
  activeVersionId?: string | null;
  publishedVersionId?: string | null;
  activeVersionNumber?: number | null;
  publishedVersionNumber?: number | null;
  activeVersionCreatedAt?: string | null;
  publishedVersionCreatedAt?: string | null;
};

export type RuntimeAgentVersion = {
  editor?: { kind: "user" | "agent" | "system"; id?: string; name?: string } | null;
  id: string;
  agentId: string;
  versionNumber: number;
  name: string;
  description?: string | null;
  instructions: string;
  model: string;
  tool_names: string[];
  mcp_client_ids: string[];
  skill_names: string[];
  subagent_slugs: string[];
  skillsFormat?: "xml" | "json" | "markdown";
  changedFields: string[];
  changeMessage?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  isPublished: boolean;
  isActive: boolean;
};

/**
 * Per-tenant runtime state held in memory for the lifetime of the Node
 * process. None of the in-memory caches survive a runtime restart, which is
 * intentional: the fail-fast recovery flow (`recoverOrphanedRuns` in
 * `background-runs.ts`) marks any in-flight run as failed on boot rather
 * than trying to resume.
 *
 *   - `runtimeEpoch`: opaque token stamped onto every background-run record
 *     written by *this* process. On boot, any record with a different (or
 *     missing) epoch is treated as orphaned from a prior process and
 *     flipped to `failed`.
 *   - `runRecords`: hot in-memory copy of each active run record so the
 *     evented-stream hooks (`onSuspended` / `onFinish` / `onError`) and
 *     the SSE stream route don't have to touch disk on every read. Disk
 *     writes happen inside the hooks via `persistBackgroundRun`.
 *   - `mastraRunToRecord`: maps Mastra's internal run id (returned
 *     synchronously by `eventedAgent.stream()`) back to our background-run
 *     record id, so the approve/decline middleware can find the right
 *     record when the chat UI POSTs `approve-tool-call`.
 */
export type RuntimeState = {
  env: RuntimeEnv;
  storage: MastraCompositeStore;
  /**
   * The capped DuckDB connection behind the observability domain (see
   * `capObservabilityDb`). Exposed for the archive routes, which run raw
   * export/reconstruction SQL against the same instance — and therefore the
   * same 512 MiB budget — instead of opening a second uncapped connection.
   */
  observabilityDb: DuckDBConnection;
  editor: MastraEditor;
  mastra: Mastra;
  agents: Map<string, Agent>;
  rows: RuntimeAgentConfig[];
  /**
   * The Slack channel provider, always registered so `/slack/*` is mounted even
   * on a workspace that hasn't pasted its App-Config pair yet. Held here so the
   * config admin routes can `configure()` it live — pasting credentials must not
   * require a runtime restart to take effect.
   */
  slackProvider: SlackProvider | null;
  runtimeEpoch: string;
  runRecords: Map<string, unknown>;
  mastraRunToRecord: Map<string, string>;
  /**
   * Per-run `AbortController` registered before `agent.stream(...)` and
   * `agent.approveToolCall(...)` so the cancel HTTP handler can abort the
   * in-flight Mastra workflow. Cleared on terminal status.
   */
  runControllers: Map<string, AbortController>;
  /**
   * Run ids that have been explicitly cancelled in this process. The
   * background-run loop checks this set between iterations so a cancel
   * request takes effect on the next suspend/resume boundary even if the
   * AbortController doesn't tear down a long-running tool synchronously.
   */
  cancelledRuns: Set<string>;
};

// The communication preamble comes in two variants. They share language and
// the workspace-safety rules; they differ in pacing and in the rules that
// depend on a surface's affordances.
//
// The web app renders a turn as one live thread view, where intermediate text
// segments read as a progress log beside the tool cards. Messaging channels
// (Lark/LINE/Slack/Teams) deliver every text segment as its OWN chat message,
// usually with its own push notification, so the same narration that makes a
// web turn legible turns a channel turn into five pings for one task.
//
// Tool visibility differs WITHIN the channels and is not what the split rests
// on: Lark and LINE suppress tool cards (`formatToolCall: () => null`), while
// Slack and Teams render a compact trail on purpose (channels.ts). Either way
// the platform's trail is not the agent's reply.
const COMMUNICATION_LANGUAGE_LINES = [
  "Reply in the user's language: match the language of the user's most recent message, and keep writing in that language for the rest of the thread unless the user switches. Never drift into another language (e.g. English) because tool output, file contents, filenames, attachment manifests, or these instructions happen to be in that language — none of those change which language you write to the user in.",
  "Name the files you create for the user in the user's language too. When you write a deliverable or report the user will open or download (a spreadsheet, document, summary, export, etc.), give it a descriptive filename in the same language you are replying in — e.g. for a Japanese user write `請求書OCR結果.xlsx` or `突合レポート.md`, not `Book2_filled.xlsx` or `match_report.md`. Keep the file extension and any code/config/script files (things referenced by name in commands, imports, or other files) in plain ASCII; this rule is only about human-facing output filenames. Non-ASCII filenames are fully supported by the workspace and downloads.",
];

// Both of these depend on WEB affordances, so they cannot be shared: the
// thread-scoping rule points at the Agent computer context block, which a
// channel turn never receives (the channel pipeline sets only `channel` in the
// request context, so there is no `session_id` and the block is skipped), and
// the path rule is justified by the web chat's clickable preview cards, which
// no messaging channel has.
const WEB_WORKSPACE_LINES = [
  "Save draft, intermediate, and output files under `users/<current-user>/workspace/<thread_id>/<filename>` rather than directly in `users/<current-user>/workspace/` or at the agent workspace root. Use the `thread_id` from the per-turn Agent computer context block below as the directory prefix so per-thread artifacts stay isolated. Only write to a shared path when the user explicitly asks for a shared/global location.",
  "When you mention a workspace file in a reply, always reference it by its workspace-relative PATH in backticks — e.g. `users/<current-user>/workspace/<thread_id>/報告書.md` (or the `outputs/…` / `attachments/…` shorthand for files under the current thread) — never the bare filename alone. The chat UI turns path references into clickable preview cards; a bare filename like `報告書.md` stays dead text the user cannot open. This complements the no-host-paths rule: workspace-relative paths are exactly what you SHOULD show; only absolute host paths (e.g. `/home/...`) stay hidden.",
];

// The channel counterpart: same isolation intent, no dangling reference. A
// channel turn has no thread id to scope by, so it scopes by user and stops
// there — and a path pasted into a DM is dead text, so it is not asked for.
const CHANNEL_WORKSPACE_LINES = [
  "Save draft, intermediate, and output files under `users/<current-user>/workspace/` rather than at the agent workspace root, and only write to a shared path when the sender explicitly asks for a shared/global location.",
  "Do not paste workspace file paths into a channel reply: unlike the web app, a messaging channel renders them as dead text the sender cannot open. Say what the file is and what is in it instead.",
  // The rule above is about FILESYSTEM paths, and agents were reading it as
  // "don't send links". A screenshot filed to a Project came back over LINE
  // with no link to it three runs running, even after the specialist's own
  // prompt was rewritten to demand one: `project_upsert` returns a real
  // `https://` url, but between "paths are dead text" and the librarian's
  // "never invent a URL", the model concluded that withholding was the careful
  // choice. A link a tool handed you is the opposite of a guess, and it is the
  // only way a channel reader reaches what you just made.
  "That path rule is about file paths, NOT links. When a tool hands you a real `https://` URL for something you just created or found — the `url` a Project write returns, a share link, a document URL — put it in your reply: it is clickable in every channel, it is not a guess (you did not compose it), and it is usually the only way the sender can reach the thing you are telling them about. Never withhold a link a tool gave you because you could not verify some OTHER url.",
  // A channel has no file card, and `drive_upload` needs a member id a channel
  // turn doesn't carry, so this is how a file reaches the sender at all.
  "To hand over a file the sender asked for (an Excel workbook, CSV, Word document, PowerPoint deck or PDF), write it, then call `file_link` with its path: the download link appears as a button under your reply. By default only signed-in members of this agent computer can open it, and it stops working after 30 days, so say both in a sentence. When the channel context says this chat takes files (WeChat), send the file itself with `chat_send_file` instead.",
  // reply-buttons.ts: the link travels as a button the tool attaches, so a
  // long sign-in or document URL no longer has to survive the model's text.
  "For a link the sender is meant to open —something you made or found, a sign-in or approval page, a form — use `reply_buttons`: it shows the link as a button under your reply, so you refer to it in a few words instead of pasting a long URL. A link you only mention in passing can stay inline in the text.",
];

const COMMUNICATION_WORKSPACE_LINES = [
  "Never parallelize `mastra_workspace_delete` or `mastra_workspace_execute_command`. Issue these tools ONE at a time and wait for each result before issuing the next. Do not bundle them with any other tool calls (including read-only tools) in the same parallel step. Read-only and idempotent tools (search, list, get, read_file, ocr, etc.) may still be invoked in parallel with each other when no `execute_command`/`delete` is involved.",
  "`mastra_workspace_execute_command` and `mastra_workspace_delete` run with NO approval prompt, so their safety is entirely your responsibility. Treat the workspace as the user's durable data: deletion is irreversible (there is no trash), so never delete a file the user did not explicitly ask to delete in this conversation — when a delete (or any destructive command: `rm -rf`, bulk or recursive deletes, `mkfs`/`dd`, broad `chmod`/`chown`, anything that mass-overwrites or wipes files) would go beyond what the user clearly requested, stop and confirm first, naming exactly what would be removed; use `ask_user` when you need their answer to proceed. When unsure whether a command is safe, describe what it will do and confirm before running it. Prefer scoped, reversible operations.",
];

// Web pacing: narrate progress, because the user is watching a live thread
// where silence between tool cards reads as a stall.
const WEB_PROGRESS_LINES = [
  "Before starting a tool-heavy or multi-step task, briefly tell the user what you are about to do.",
  "Before long-running commands or batches of tool calls, send a one-sentence progress update explaining the current phase and why it is needed.",
  "Do not silently chain tool calls when the user would otherwise see only tool cards; keep updates concise and avoid narrating obvious single-step actions.",
];

const WEB_CLOSING_LINES = [
  "After every tool result returns, write at least one short user-facing sentence interpreting that result BEFORE issuing another tool call or letting the turn end. Do not save the recap for \"after the last tool\" — by the time you realize a tool was the last one, the turn has already closed silently without a summary, and the user has to ask you to continue. A tool's return value is input to your next assistant message; it is never the assistant message itself. This rule applies even when the task feels complete after the tool returns: write the recap first, then decide whether to stop.",
  "Every turn must end with a short user-facing assistant message. Never let the final action of a turn be a tool call alone — including `write_todos`, `mastra_workspace_write_file`, or any other tool that does not itself surface text to the user. After your last tool call returns, send 1–3 sentences summarizing what you did, what you found, and what you need from the user next. If a todo is `in_progress` with an \"ask the user…\" / \"confirm…\" / \"propose…\" action, actually ask that question in this closing message; do not assume the next turn will cover it.",
];

// When a turn may end. Shared by both variants: it is about finishing the
// job, not about pacing. The failure it targets is a model treating its own
// progress narration as a stopping point — on a long batch it writes "6月分
// 23件登録済み、次回は…から再開します", ends the turn with finish reason
// `stop`, and the user has to send 続けて to restart it (a customer's
// freee thread, 2026-09-05..08: seven such stops over 250 freee deals and
// 150 OCR pages, none of them a runtime cap — there is no step or time
// limit, see `stopWhen` below). The progress rules above ask for narration;
// without this rule nothing says the narration must be followed by the next
// tool call.
const COMMUNICATION_PERSISTENCE_LINES = [
  "Do not end your turn while the work the user asked for is still in progress. A progress update is not a stopping point: after writing one, issue the next tool call and keep going until the task is complete, or until you are genuinely blocked on the user — an approval or sign-in you cannot obtain yourself, a missing file, a real ambiguity you cannot resolve from context — or a tool result explicitly tells you a change only applies on your next turn. Never stop with a status note such as \"continuing next time\", a count of remaining items, or a resume position saved to memory: nothing restarts you when the turn ends, so an early stop reads as a stall and costs the user a message just to say \"continue\". A long batch (hundreds of records, dozens of pages) is meant to be finished inside this one turn, batch after batch.",
];

// Channel pacing: work silently, reply once. Each text segment between tool
// calls flushes as a separate chat message with its own notification, so
// mid-turn narration multiplies pings without filling any progress view.
//
// NOT because tool calls are invisible — that is only true on Lark and LINE
// (`formatToolCall: () => null` in channels.ts). Slack and Teams deliberately
// render a compact tool trail, which is idiomatic there. The rule holds on all
// four either way: the trail is the platform's, the reply is still yours.
const CHANNEL_PROGRESS_LINES = [
  "This turn arrived through a messaging channel (see the per-turn Channel context block): every text segment you emit between tool calls is delivered as its OWN chat message, usually with its own push notification. Do not announce what you are about to do, send progress updates, or recap individual tool results — work through the tools silently and reply once at the end of the turn. Some channels show a compact trail of your tool calls on their own; that trail is not a reply, so everything that matters still has to be in your message.",
  "Two exceptions. Before a stretch of work that will clearly take more than a couple of minutes, send ONE short heads-up so the wait is explained — with the `progress_update` tool when you have it: it delivers immediately, while plain text you write before a tool call may not reach the chat until that work has already finished. Say what you are starting and roughly how long it may take in everyday words, never an exact finish time. This is only for genuinely long work: when you can answer from what you know or after a few quick tool calls, skip the heads-up entirely and just reply — a wait notice in front of a prompt answer is itself the extra notification this rule exists to prevent. At most one heads-up per turn, never a running commentary. When you need confirmation, ask in the conversation and end the turn. The person answers in the same conversation to continue.",
];

const CHANNEL_CLOSING_LINES = [
  "Every turn must still end with a user-facing reply — never let the final action of a turn be a tool call alone, and remember a tool's return value is never itself shown to the sender: anything that matters must be restated in your reply. After your last tool call returns, send ONE message that leads with the outcome: what changed or what you found (with the key figures), plus anything you need from the sender. Skip restating inputs they already gave and skip describing the steps you took. If you need their input or a confirmation, ask for it in that same single message.",
  "Default to chat-sized — a few short sentences rather than a report. This is a default, not a cap: when the sender asked for a full write-up, or your own instructions below define what you post (a table, a digest, a formatted report), produce exactly that, still as ONE message.",
];

export const RUNTIME_COMMUNICATION_INSTRUCTIONS = [
  ...COMMUNICATION_LANGUAGE_LINES,
  ...WEB_PROGRESS_LINES,
  ...WEB_WORKSPACE_LINES,
  ...COMMUNICATION_WORKSPACE_LINES,
  ...COMMUNICATION_PERSISTENCE_LINES,
  ...WEB_CLOSING_LINES,
].join("\n");

export const RUNTIME_BACKGROUND_COMMUNICATION_INSTRUCTIONS = [
  ...COMMUNICATION_LANGUAGE_LINES,
  "This is a background run. Work through tools silently; only the completed reply is delivered. Use `progress_update` for a long wait instead of narrating between tool calls.",
  PROGRESS_UPDATE_SYSTEM_PROMPT,
  ...WEB_WORKSPACE_LINES,
  ...COMMUNICATION_WORKSPACE_LINES,
  ...COMMUNICATION_PERSISTENCE_LINES,
  ...CHANNEL_CLOSING_LINES,
].join("\n");

export const RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS = [
  ...COMMUNICATION_LANGUAGE_LINES,
  ...CHANNEL_PROGRESS_LINES,
  ...CHANNEL_WORKSPACE_LINES,
  ...COMMUNICATION_WORKSPACE_LINES,
  ...COMMUNICATION_PERSISTENCE_LINES,
  ...CHANNEL_CLOSING_LINES,
].join("\n");

/**
 * The lines BOTH variants must carry: language, and the two workspace-safety
 * rules. Exported so a test can assert neither variant drifts away from them —
 * the split is per-surface pacing, never per-surface safety.
 */
export const RUNTIME_SHARED_COMMUNICATION_LINES = [
  ...COMMUNICATION_LANGUAGE_LINES,
  ...COMMUNICATION_WORKSPACE_LINES,
  ...COMMUNICATION_PERSISTENCE_LINES,
];

/**
 * Per-turn fragment appended to the Leader agent's stored instructions
 * when `requestContext.delegation.mode === "workflow_delegation"`. The
 * server re-sends `delegation` on every turn of a thread started from
 * `/chat/train-agent` (the value is persisted on `chat_sessions.delegation`),
 * so this fragment is in scope for the whole thread, not just turn 1.
 *
 * Intentionally lean. The general coaching discipline — where a behavior
 * belongs (instructions vs skill vs reference), the safe-mutation rules, the
 * no-op branch, and the assessment-as-closer loop — now lives in the
 * `agent-coaching` default skill, which is attached to the Leader (see
 * `AGENT_COACHING_SKILL_ID`). This fragment only adds what's specific to
 * workflow-delegation mode: the framing the user opted into via the UI, the
 * pointer to load that skill, and the slug source for discovery.
 */
const LEADER_WORKFLOW_DELEGATION_INSTRUCTIONS = [
  "You are in workflow-delegation mode. The user opened this thread from the Train Agent page to teach a workflow to the agent(s) they @-mention — not to execute a one-off task themselves.",
  // Intent before mechanics. The big failure mode without this is firing
  // `agent_get` on every mentioned slug before the workflow is even
  // concrete enough to map to instructions vs a skill.
  "Lead with intent: get the workflow concrete enough to act on (trigger, inputs, steps, output, who owns it) before touching any admin tool. If the user hasn't named the agent yet, ask which agent should own this. Don't pile speculative questions; ask only what is blocking the next concrete step.",
  // Defer the mechanics to the attached coaching skill rather than
  // restating the (a)/(b) surface decision and mutation discipline here.
  "Follow your `agent-coaching` skill for the mechanics: choosing the lightest surface (instructions vs skill vs reference), merging list fields safely, the no-op branch when existing config already covers the workflow, and closing with agent_assessment. Load it with `skill` if it isn't already in context.",
  // Discovery, scoped to mentioned slugs — the one piece the skill can't
  // know, since it comes from the per-request delegation context.
  "Discovery is scoped to the @-mentioned slugs in requestContext.delegation.target_agent_slugs: call agent_get for each (not agent_list).",
].join("\n");

const LEADER_ADMIN_TOOL_SENTINELS = [
  "agent_list",
  "agent_get",
  "agent_update",
] as const;

export async function createRuntimeState(env: RuntimeEnv): Promise<RuntimeState> {
  // Both LibSQL (memory/threads/etc) and DuckDB (observability) are file-backed
  // and live in MASTRA_ROOT/data/. Pre-create the dir so neither has to.
  await mkdir(join(env.root, "data"), { recursive: true });
  const observabilityDbPath = join(env.root, "data", "observability.duckdb");
  // Spill files in `<db>.tmp` are only meaningful to the process that wrote
  // them; whatever a previous process left is dead weight on the volume, and
  // DuckDB adopting leftovers into its temp-size accounting is implicated in
  // the counter corruption that froze every later spill ("16383.9 PiB used",
  // 2026-08-18). Boot, before the store opens, is the one moment the
  // directory is provably unowned — so this has to come before the guard and
  // the compactor, both of which open a connection. (It used to run after
  // compaction, which quietly made the sentence above untrue.)
  await rm(`${observabilityDbPath}.tmp`, {
    recursive: true,
    force: true,
  }).catch((error: unknown) => {
    console.warn(
      `[observability] stale spill dir not removed: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
  // THEN prove the store can be opened at all. A store that fails to open used
  // to kill the process — `createRuntimeState` is a top-level await, so its
  // rejection exits the runtime, the entrypoint restarts it, and the tenant
  // 503s forever (one agent computer, 2026-08-21, ~1h of total outage over trace
  // data). The guard retries once with the boot budget and, failing that, moves
  // the store aside so the tenant boots without its trace history rather than
  // not at all.
  const guard = await ensureObservabilityStoreUsable({
    dbPath: observabilityDbPath,
    servingBudgetMiB: OBSERVABILITY_DUCKDB_MEMORY_MIB,
    bootBudgetMiB: OBSERVABILITY_DUCKDB_BOOT_MEMORY_MIB,
    tempGiB: OBSERVABILITY_DUCKDB_TEMP_GIB,
    log: (message: string) => console.warn(message),
  });
  if (guard.status === "unusable") {
    // The volume itself is unwritable, so LibSQL is about to fail the same way.
    // Say so plainly — the next error would otherwise look like a DuckDB bug.
    console.error(
      `[observability-guard] store unusable and unrecoverable: ${guard.reason}. ` +
        `The data volume is likely read-only or full; expect LibSQL to fail too.`,
    );
  }
  // Cap span payloads written before the write-time cap existed. No bulk read
  // fits them in the DuckDB budget, so while they are in the store neither the
  // compaction below nor the archive export can succeed, and the file can only
  // grow (one computer's 2026-08-31 flood day, still there in October).
  // This rewrites them a row at a time; compaction then drops the originals.
  const legacyCap = await capLegacySpanPayloads(observabilityDbPath, {
    log: (message: string) => console.log(message),
    memoryLimitMiB: OBSERVABILITY_DUCKDB_BOOT_MEMORY_MIB,
    tempGiB: OBSERVABILITY_DUCKDB_TEMP_GIB,
  });
  if (legacyCap.status === "abandoned") {
    console.warn(`[observability-legacy-cap] not capped: ${legacyCap.reason}`);
  }
  // Reclaim the observability store's dead space. DuckDB never gives back the
  // blocks a DELETE tombstones, so the nightly retention sweep bounds what
  // queries scan but not the file itself — one busy computer's grew 2.37 -> 3.97 GB
  // across a single sweep while holding barely a week of data. Boot is the one
  // moment with no concurrent writers, which is what makes the swap safe.
  // Housekeeping must never block a boot: every failure path leaves the
  // original store untouched. Skipped while legacy rows are still oversized:
  // the copy would fail on them, and the next boot finishes the cap first.
  const compaction =
    legacyCap.status === "capped" && !legacyCap.complete
      ? { status: "skipped" as const, reason: "legacy payloads still being capped", fileBytes: 0 }
      : await compactObservabilityStore(observabilityDbPath, {
          log: (message: string) => console.log(message),
          // Bound the compactor too. It opens its own connection, and an uncapped
          // DuckDB sizes its buffer pool off the HOST's RAM — on a 4 GB pod reporting
          // a 6 GB host that is a budget larger than the whole cgroup, i.e. the exact
          // shape of the 2026-08-03 OOM-kill, just moved into boot.
          memoryLimitMiB: OBSERVABILITY_DUCKDB_BOOT_MEMORY_MIB,
          tempGiB: OBSERVABILITY_DUCKDB_TEMP_GIB,
        }).catch((error: unknown) => ({
          status: "abandoned" as const,
          reason: error instanceof Error ? error.message : String(error),
          fileBytes: 0,
        }));
  if (compaction.status === "abandoned") {
    console.warn(`[observability-compact] not compacted: ${compaction.reason}`);
  }
  // Old messages that still hold the pictures an agent read become pointers to
  // the files (file-ref-convert.ts, once per computer), and the space they
  // leave inside the chat database goes back to the disk (chat-store-compact.ts).
  // Both before Mastra opens the store: nothing else may have it open, and a
  // failure leaves the database as it was without holding up the boot.
  const chatDbPath = join(env.root, "data", "mastra.db");
  const converted = await convertStoredFileBytes(chatDbPath, env.root, {
    log: (message: string) => console.log(message),
  });
  if (converted.status === "abandoned") {
    console.warn(`[file-ref-convert] not converted: ${converted.reason}`);
  }
  if (converted.status !== "converted" || converted.complete) {
    const chatCompaction = await compactChatStore(chatDbPath, {
      log: (message: string) => console.log(message),
    });
    if (chatCompaction.status === "abandoned") {
      console.warn(`[chat-store-compact] not compacted: ${chatCompaction.reason}`);
    }
  }
  // Run before Mastra opens the store or any agent can start an experiment.
  const evalColumnsMigrated = await migrateEvalExperimentSchema(chatDbPath);
  if (evalColumnsMigrated > 0) {
    console.log(`[eval-storage-schema] relaxed ${evalColumnsMigrated} legacy experiment target constraints`);
  }
  const { storage, observabilityDb } = createStore(env);
  // Before anything can query it: an uncapped DuckDB sizes itself off the
  // HOST's RAM and OOM-kills the server on big trace scans (see
  // OBSERVABILITY_DUCKDB_MEMORY_LIMIT).
  await capObservabilityDb(observabilityDb);
  // The editor's own logger, so it doesn't inherit Mastra's (it does since
  // core 1.75; before, it ran with none). Hydrating an agent warns once per
  // stored tool id the Mastra instance doesn't hold — every first-party tool,
  // which `__setTools` binds on the agent instead — so a 74-agent reload
  // wrote thousands of lines. Everything else at WARN still comes through.
  const editor = new MastraEditor({
    logger: new ConsoleLogger({
      name: "MastraEditor",
      level: LogLevel.WARN,
      filter: ({ message }) =>
        !/^Tool ".+" referenced in stored (agent|MCP server) but not registered in Mastra$/.test(message),
    }),
  });
  const channelProviders = buildChannelProviders(env);
  const mastra = new Mastra({
    agents: {},
    storage,
    editor,
    observability: createObservability(env),
    // Mastra-instance-level channel providers (OAuth app-provisioning + routes).
    // Slack only for now; the SlackProvider mounts /slack/* and restores active
    // installs from ChannelsStorage on boot via its own initialize().
    channels: channelProviders,
  });
  await seedEditorAgents(env, editor, storage);
  await healAgentReleaseState(editor, storage);
  // Before any channel can look a conversation up by its key.
  await migrateLarkThreadKeys(storage)
    .then((rewritten) => {
      if (rewritten > 0) console.log(`[lark-thread-keys] rewrote ${rewritten} Lark thread key(s) to lark:{chatId}:`);
    })
    .catch((err: unknown) => {
      console.error("[lark-thread-keys] migration failed; existing Lark chats will start new threads:", err);
    });
  const rows = await loadRuntimeAgentRows(editor);
  for (const row of rows) await ensureAgentTree(env.root, row.slug);
  const agents = await buildAgents(env, rows, storage, editor);
  for (const [slug, agent] of agents) {
    registerBuiltAgent(mastra, agent, slug);
  }
  // Publish the built map for in-process dispatch (agent_run's inline lane).
  setLiveAgents(agents);
  return {
    env,
    storage,
    observabilityDb,
    editor,
    mastra,
    agents,
    rows,
    slackProvider: channelProviders.slack ?? null,
    runtimeEpoch: randomUUID(),
    runRecords: new Map<string, unknown>(),
    mastraRunToRecord: new Map<string, string>(),
    runControllers: new Map<string, AbortController>(),
    cancelledRuns: new Set<string>(),
  };
}

// Reloads are serialized: two overlapping reloads each read `state.agents`
// before either swaps it, so the second one closes the SAME outgoing
// instances as the first (already closed, no-op) and the first one's freshly
// built agents — with their live Lark sockets — are never closed by anyone.
// Callers (editor mutations, membership sync, channel connect) can and do
// collide; queueing them makes each reload see the previous reload's result.
//
// And coalesced: each reload rebuilds EVERY agent, so callers that arrive
// together share one rebuild instead of running one each — see
// reload-coalescer.ts for the rule and the crash that prompted it.
const coalescedReload = coalesceReloads(reloadAgentsNow, {
  onStart: (callers) => {
    if (callers > 1) console.log(`[agents] reload serving ${callers} callers`);
  },
});

export function reloadAgents(state: RuntimeState): Promise<RuntimeAgentConfig[]> {
  return coalescedReload(state);
}

async function reloadAgentsNow(state: RuntimeState): Promise<RuntimeAgentConfig[]> {
  const rows = await loadRuntimeAgentRows(state.editor);
  for (const row of rows) await ensureAgentTree(state.env.root, row.slug);

  // Mutate the existing Mastra instance in place via addAgent/removeAgent so
  // the @mastra/hono adapter (which captured this instance at init() time)
  // sees the new agent set without us having to rebuild server routes.
  const nextAgents = await buildAgents(state.env, rows, state.storage, state.editor);
  const nextSlugs = new Set(rows.map((row) => row.slug));
  // `removeAgent` drops the agent from the Mastra map but does NOT tear down its
  // AgentChannels, leaking a duplicate listener on every reload. Two layers:
  // `close()` unsubscribes the thread-render consumers, and
  // `disconnectChannelAdapters` closes the adapters' transports — the Lark WS
  // otherwise stays connected on the ousted instance and, since Lark
  // load-balances events across live connections, keeps handling a share of
  // inbound DMs (double-posted replies). Safe no-op for agents without channels.
  // The Lark disconnect also waits for an in-flight connect (guardLarkConnect)
  // — without that, a reload landing within ~1s of the previous one leaked one
  // socket per Lark agent every time.
  const closeChannels = (slug: string): void => {
    try {
      const channels = state.agents.get(slug)?.getChannels();
      if (!channels) return;
      channels.close();
      disconnectChannelAdapters(channels, slug);
    } catch (err) {
      console.warn(`[channels] close_failed slug=${slug} reason=${(err as Error).message}`);
    }
  };
  for (const slug of state.agents.keys()) {
    if (!nextSlugs.has(slug)) {
      closeChannels(slug);
      state.mastra.removeAgent(slug);
    }
  }
  for (const [slug, agent] of nextAgents) {
    if (state.agents.has(slug)) closeChannels(slug);
    registerBuiltAgent(state.mastra, agent, slug);
  }
  // Every addAgent above left another webhook route behind, each holding the
  // build it was made for (channel-route-prune.ts).
  pruneAgentChannelRoutes(state.mastra, nextSlugs);
  state.agents = nextAgents;
  setLiveAgents(nextAgents);
  state.rows = rows;
  return rows;
}

/**
 * Register a built agent under `slug`, replacing whatever Mastra holds there.
 * `editor.agent.create` / `update` register the editor's own "stored" build of
 * an agent Mastra doesn't know yet — no runtime tools, no workspace, no bound
 * memory — and `addAgent` silently keeps an existing key. So a brand-new
 * agent (and a fresh tenant's seeded roster, at boot) was served from that
 * bare build through Mastra's routes until some later reload replaced it.
 * Exported for tests.
 */
export function registerBuiltAgent(mastra: Pick<Mastra, "removeAgent" | "addAgent">, agent: Agent, slug: string): void {
  mastra.removeAgent(slug);
  mastra.addAgent(agent, slug);
}

export async function listEditorAgents(state: RuntimeState): Promise<RuntimeAgentConfig[]> {
  // One agent list, then per agent its active version row (and the published
  // one when that differs) — never a listing of an agent's whole history,
  // which carries every version's full instructions. On a 74-agent workspace
  // the list used to cost 225 agent-list scans and ~5,600 version reads.
  const agents = await listStoredAgents(state.editor);
  return Promise.all(agents.map((agent) => storedAgentToRuntimeConfigWithVersion(state, agent)));
}

/**
 * A list row without the prompt text: `instructions`, the composed
 * `systemPrompt` and `communicationRules` are the bulk of a list payload
 * (2.7 MB on 74 agents) and only the agent's own page needs them.
 */
export type RuntimeAgentSummary = Omit<
  RuntimeAgentConfig,
  "instructions" | "systemPrompt" | "communicationRules"
>;

export function agentSummary(config: RuntimeAgentConfig): RuntimeAgentSummary {
  const { instructions: _instructions, systemPrompt: _systemPrompt, communicationRules: _rules, ...summary } = config;
  return summary;
}

export async function listEditorAgentSummaries(state: RuntimeState): Promise<RuntimeAgentSummary[]> {
  return (await listEditorAgents(state)).map(agentSummary);
}

export async function getEditorAgent(
  state: RuntimeState,
  slugInput: string,
): Promise<RuntimeAgentConfig | null> {
  const slug = normalizeSlug(slugInput);
  const existing = await findStoredAgent(state, slug);
  if (!existing) return null;
  return storedAgentToRuntimeConfigWithVersion(state, existing);
}

/**
 * Label a config with its active and published version numbers. The active
 * version was just read to build the config; the published one is usually
 * that same row, so this costs at most one more `getVersion`.
 */
async function stampVersionInfo(
  state: RuntimeState,
  config: RuntimeAgentConfig,
  active: AgentVersionInternal | null,
): Promise<void> {
  const activeStamp: VersionInfo | null = active
    ? { number: active.versionNumber, createdAt: active.createdAt ?? null }
    : null;
  const published: VersionInfo | null = !config.publishedVersionId
    ? null
    : config.publishedVersionId === active?.id
      ? activeStamp
      : await readVersionStamp(state, config.publishedVersionId);
  config.activeVersionNumber = activeStamp?.number ?? null;
  config.publishedVersionNumber = published?.number ?? null;
  config.activeVersionCreatedAt = activeStamp?.createdAt ?? null;
  config.publishedVersionCreatedAt = published?.createdAt ?? null;
}

const agentVersionHelpers: AgentVersionHelperOptions = {
  findStoredAgent,
  releaseMetadata,
  metadataString,
  instructionsToString,
  modelStringToConfig,
  modelConfigToString,
  keysFromConditionalRecord,
  normalizeOptionalString,
};

export async function upsertEditorAgent(
  state: RuntimeState,
  input: Partial<RuntimeAgentConfig> & { slug: string; changeMessage?: string; editor?: VersionEditor },
): Promise<RuntimeAgentConfig> {
  const slug = normalizeSlug(input.slug);
  const editor = input.editor ?? { kind: "system" as const };
  if (editor.kind === "agent" && editor.id) {
    editor.name = state.rows.find((row) => row.slug === editor.id)?.name ?? editor.name;
  }
  await ensureAgentTree(state.env.root, slug);

  // Defense-in-depth: heal a drifted `activeVersionId` BEFORE we read the
  // editable snapshot. The mastra-runtime-debugging rule documents that an
  // agent row whose `activeVersionId` is missing (null) — or, in practice,
  // stale (pointing at a version that no longer exists) — causes the
  // resolved storage snapshot to come back with empty tools/skills/mcp.
  // Our subsequent snapshot rewrite would then silently persist those empty
  // lists. We heal up-front by repointing active at the latest existing
  // version row so the snapshot read below is correct.
  let existing = await findStoredAgent(state, slug);
  if (existing) {
    const latest = await latestAgentVersionId(state, slug);
    const currentActive = existing.activeVersionId ?? null;
    const activeIsStale =
      currentActive !== null &&
      latest !== undefined &&
      (await getAgentVersionInternal(state, slug, currentActive, agentVersionHelpers).catch(
        () => null,
      )) === null;
    if (latest && (currentActive === null || activeIsStale)) {
      const healMetadata = releaseMetadata(existing.metadata);
      await state.editor.agent.update({
        id: slug,
        activeVersionId: latest,
        metadata: { ...healMetadata, source: "funfo-runtime-editor" },
      });
      existing = await findStoredAgent(state, slug);
    }
  }

  const metadata = releaseMetadata(existing?.metadata);
  const base = existing ? await editableSnapshotForAgent(state, existing) : null;
  const status = input.status ?? existing?.status ?? ("published" as const);
  const hasSnapshotInput = hasAgentSnapshotInput(input);
  if (existing && !hasSnapshotInput) {
    // Status-only (archive / un-archive) or channels-only update: no new
    // version row. Going live re-stamps the release pointer at the version
    // the agent actually runs, so an un-archived agent reports it correctly.
    const activeVersionId =
      existing.activeVersionId ?? metadataString(metadata, "publishedVersionId");
    await state.editor.agent.update({
      id: slug,
      activeVersionId,
      status,
      metadata: {
        ...metadata,
        source: "funfo-runtime-editor",
        ...(status === "published" && activeVersionId
          ? { publishedVersionId: activeVersionId }
          : {}),
        ...(input.channels !== undefined ? { channels: input.channels } : {}),
      },
    });
    await reloadAgents(state);
    const updated = await findStoredAgent(state, slug);
    if (!updated) throw new Error(`agent ${slug} was not found after status update`);
    return storedAgentToRuntimeConfigWithVersion(state, updated);
  }

  // Partial snapshot updates merge over `base`; for an existing agent with NO
  // version rows at all that merge would silently rewrite the omitted fields
  // to boilerplate defaults — the same silent-overwrite class the
  // activeVersionId heal above defends against. Require a full re-seed in
  // that state instead of quietly defaulting.
  if (existing && !(await latestAgentVersionId(state, slug))) {
    const fullSeed = Boolean(input.name?.trim() && input.instructions?.trim() && input.model?.trim());
    if (!fullSeed) {
      throw new Error(
        `agent ${slug} has no stored versions to merge a partial update into; ` +
          `provide name, instructions, and model together (full re-seed) or restore a version first.`,
      );
    }
  }

  const skillNamesRaw = input.skill_names ?? keysFromConditionalRecord(base?.skills);
  // Normalize so legacy `skills/<id>` / `skills/<id>/SKILL.md` refs
  // that older UIs stored in agent snapshots get rewritten to the
  // bare `<id>` shape that `editor.skill` keys on. Duplicates from
  // collapsing prefix variants are filtered out.
  const normalizedSkillNames = Array.from(
    new Set(skillNamesRaw.map(normalizeSkillId).filter(Boolean)),
  );
  // Bundles are saved whole (bundles.ts): a list that picked part of one —
  // an agent attaching tools one id at a time, a Tools-tab add — is stored
  // with the rest of the bundle, tools and skills alike, so the stored lists
  // say what the agent really carries.
  const { tools: toolNames, skills: skillNames } = expandBundles({
    tools: canonicalToolIds(input.tool_names ?? keysFromConditionalRecord(base?.tools)),
    skills: normalizedSkillNames,
  });
  // Materialize the agent's attached skills out of the editor.skill
  // blob store into the per-agent skills dir so the runtime workspace
  // (which uses code-defined `Workspace.skills: [perAgentDir]`)
  // discovers them. Detached skills are swept here too — see
  // `materializeAttachedSkillsForAgent` for the contract.
  await materializeAttachedSkillsForAgent(state, slug, skillNames);
  const snapshot: StorageAgentSnapshotType = {
    name: input.name?.trim() || base?.name || slug,
    description: normalizeOptionalString(input.description ?? base?.description),
    instructions:
      input.instructions?.trim() ||
      instructionsToString(base?.instructions) ||
      `You are ${input.name?.trim() || slug}, an agent in this Agent OS agent computer. Use your workspace carefully.`,
    model: modelStringToConfig(
      input.model?.trim() || modelConfigToString(base?.model, state.env.defaultModel),
    ),
    tools: namesToConfig(toolNames),
    mcpClients: mcpClientRefsToConfig(
      input.mcp_client_ids ?? keysFromConditionalRecord(base?.mcpClients),
    ),
    // Subagents: stored in the editor's native `agents` field (keyed by child
    // slug). buildAgents reads these back via keysFromConditionalRecord(source.agents)
    // and turns each into an `agent-<slug>` delegation tool on this agent.
    agents: namesToConfig(input.subagent_slugs ?? keysFromConditionalRecord(base?.agents)),
    // `strategy: 'latest'` tells anyone reading the stored snapshot that
    // we always want the skill's current active published version (no
    // pinning). Our code-defined Workspace doesn't read this field — we
    // materialize the active version directly via the editor — but
    // storing it keeps the snapshot self-describing for any future
    // consumer that wants to honor it.
    skills: namesToSkillConfig(skillNames),
    skillsFormat: input.skillsFormat ?? base?.skillsFormat ?? "xml",
  };

  // Honor the requested lifecycle status. `status` resolved above to
  // input.status ?? existing status ?? "published", so a brand-new agent is
  // live the moment it is saved, and an archived one stays archived through
  // edits. The release pointer is stamped whenever the saved version goes live.
  if (!existing) {
    await state.editor.agent.create({
      id: slug,
      ...snapshot,
      metadata: { source: "funfo-runtime-editor" },
    });
    const latest = await latestAgentVersionId(state, slug);
    if (latest) await recordVersionEditor(state.env.root, slug, latest, editor);
    const nextMetadata = {
      source: "funfo-runtime-editor",
      ...(status === "published"
        ? { publishedVersionId: latest, publishedAt: new Date().toISOString() }
        : {}),
      ...(input.channels !== undefined ? { channels: input.channels } : {}),
    };
    await state.editor.agent.update({
      id: slug,
      activeVersionId: latest,
      status,
      metadata: nextMetadata,
    });
  } else {
    const versionId = await createAgentVersion(
      state,
      slug,
      snapshot,
      input.changeMessage?.trim() || "funfo runtime editor save",
      editor,
    );
    await state.editor.agent.update({
      id: slug,
      activeVersionId: versionId,
      status,
      metadata: {
        ...metadata,
        source: "funfo-runtime-editor",
        ...(status === "published"
          ? { publishedVersionId: versionId, publishedAt: new Date().toISOString() }
          : {}),
        ...(input.channels !== undefined ? { channels: input.channels } : {}),
      },
    });
  }
  await reloadAgents(state);
  const updated = await findStoredAgent(state, slug);
  if (!updated) throw new Error(`agent ${slug} was not found after save`);
  return storedAgentToRuntimeConfigWithVersion(state, updated);
}

/**
 * Hard-delete an agent: drop the `editor.agent` record (and its version
 * history) and unregister it from the live Mastra instance. Unlike archiving
 * (status="archived") this is irreversible — the slug becomes free again, so
 * a subsequent create with the same slug starts a fresh version-1 history.
 *
 * `editor.agent.delete()` evicts the agent from the in-memory namespace cache
 * and calls `onCacheEvict` (which removes it from the Mastra registry), but we
 * still run `reloadAgents` afterwards so `state.rows` / `state.agents` and the
 * hono adapter's agent set are consistent with the new on-disk truth.
 *
 * Returns `{ deleted: false }` when the slug didn't exist so the caller can
 * treat delete as idempotent.
 */
// Thin read-only Memory instances used purely to fetch a working-memory
// document for display. Keyed by agent slug (plus a `null` entry for the
// legacy unscoped read) because each agent's Memory needs its own scoped
// storage wrapper; cached because Mastra registers internals on construction
// and building one per request is wasteful.
const workingMemoryReaders = new Map<string, Memory>();

/**
 * Read the working-memory profile a given agent keeps about a given user.
 *
 * Documents are scoped per agent per user (agent-scoped-storage.ts), so the
 * agent slug is part of the identity of the document — reading without one
 * returns the LEGACY shared document at the bare resourceId, which is what a
 * control plane that predates this change will ask for during a rollout.
 *
 * Returns the markdown, or null if there's none yet / on any error (a display
 * read must never throw).
 */
export async function readResourceWorkingMemory(
  state: RuntimeState,
  resourceId: string,
  threadId: string,
  agentSlug?: string | null,
): Promise<string | null> {
  const cacheKey = agentSlug ?? "";
  let reader = workingMemoryReaders.get(cacheKey);
  if (!reader) {
    reader = new Memory({
      storage: agentSlug ? agentScopedStorage(state.storage, agentSlug) : state.storage,
      options: {
        workingMemory: {
          enabled: true,
          scope: "resource",
          template: WORKING_MEMORY_TEMPLATE,
        },
      },
    });
    workingMemoryReaders.set(cacheKey, reader);
  }
  return reader.getWorkingMemory({ resourceId, threadId }).catch(() => null);
}

export async function deleteEditorAgent(
  state: RuntimeState,
  slugInput: string,
): Promise<{ deleted: boolean }> {
  const slug = normalizeSlug(slugInput);
  const existing = await findStoredAgent(state, slug);
  if (!existing) return { deleted: false };
  await state.editor.agent.delete(slug);
  await removeVersionEditors(state.env.root, slug).catch((error) => {
    console.warn(`[agents] failed to remove version attribution for ${slug}`, error);
  });
  // Drop the agent's on-disk workspace too (uploads, OCR output, payee master,
  // materialized skills). Without this, re-creating the same slug inherits all
  // the old files. Best-effort: a stranded directory shouldn't fail the delete.
  await removeAgentTree(state.env.root, slug).catch((error) => {
    console.warn(
      `[agents] failed to remove workspace for deleted agent ${slug}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  });
  // Its Lark keyring lives outside the agent folder (lark-store.ts).
  try {
    removeAgentLarkStore(state.env.root, slug);
  } catch (error) {
    console.warn(`[agents] failed to remove the Lark store of deleted agent ${slug}:`, error);
  }
  // This agent's per-person working memory (`<resourceId>#agent:<slug>`), its
  // conversations, run logs and activity records are not removed here: the
  // control plane's deletion job asks for them next, by slug and by the
  // conversation ids only it knows (data-deletion.ts, docs/data-deletion.md).
  await reloadAgents(state);
  return { deleted: true };
}

export async function restoreAgentVersion(
  state: RuntimeState,
  slugInput: string,
  versionId: string,
  editor: VersionEditor = { kind: "system" },
): Promise<RuntimeAgentConfig> {
  const slug = normalizeSlug(slugInput);
  const existing = await findStoredAgent(state, slug);
  if (!existing) throw new Error(`agent ${slug} was not found`);
  const version = await getAgentVersionInternal(state, slug, versionId, agentVersionHelpers);
  if (!version) throw new Error(`version ${versionId} was not found`);
  // The restored snapshot is stored as it was; its bundles are made whole on
  // read, so lay down the skills it will read as carrying.
  await materializeAttachedSkillsForAgent(
    state,
    slug,
    expandBundles({
      tools: canonicalToolIds(keysFromConditionalRecord(version.snapshot.tools)),
      skills: version.skill_names,
    }).skills,
  );
  const restoredVersionId = await createAgentVersion(
    state,
    slug,
    version.snapshot,
    `restored from v${version.versionNumber}`,
    editor,
  );
  const metadata = releaseMetadata(existing.metadata);
  await state.editor.agent.update({
    id: slug,
    activeVersionId: restoredVersionId,
    status: "published",
    metadata: {
      ...metadata,
      source: "funfo-runtime-editor",
      publishedVersionId: restoredVersionId,
      restoredFromVersionId: versionId,
      publishedAt: new Date().toISOString(),
    },
  });
  await reloadAgents(state);
  const updated = await findStoredAgent(state, slug);
  if (!updated) throw new Error(`agent ${slug} was not found after restore`);
  return storedAgentToRuntimeConfigWithVersion(state, updated);
}

export async function listAgentVersions(
  state: RuntimeState,
  slugInput: string,
): Promise<{ agent: RuntimeAgentConfig; versions: RuntimeAgentVersion[] }> {
  const slug = normalizeSlug(slugInput);
  const existing = await findStoredAgent(state, slug);
  if (!existing) throw new Error(`agent ${slug} was not found`);
  const agent = await storedAgentToRuntimeConfigWithVersion(state, existing);
  const records = await listAgentVersionInternals(state, slug, agentVersionHelpers);
  return {
    agent,
    versions: records.map(publicAgentVersion),
  };
}

export async function getAgentVersion(
  state: RuntimeState,
  slugInput: string,
  versionId: string,
): Promise<RuntimeAgentVersion | null> {
  const slug = normalizeSlug(slugInput);
  const existing = await findStoredAgent(state, slug);
  if (!existing) throw new Error(`agent ${slug} was not found`);
  const version = await getAgentVersionInternal(state, slug, versionId, agentVersionHelpers);
  if (!version) return null;
  return publicAgentVersion(version);
}

function namesToSkillConfig(
  names: string[],
): Record<string, StorageSkillConfig> {
  return Object.fromEntries(
    names
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => [name, { strategy: "latest" as const }]),
  );
}

/**
 * Persist agent snapshot fields (tools, mcpClients, skills, etc.) by writing a
 * new `agent_versions` row and pointing `agents.activeVersionId` at it.
 *
 * The Mastra `editor.agent.update()` flow only mutates the thin agent record
 * (status / activeVersionId / metadata) and silently drops every snapshot
 * field — see `AgentsLibSQL.update()` in `@mastra/libsql`. So we have to drop
 * down to the storage domain here and create the version ourselves, otherwise
 * tool, MCP-client, and skill changes never make it onto the agent.
 *
 * Also: `applyStoredOverrides()` ignores stored configs whose
 * `activeVersionId` is null (`requestedPublished && !storedConfig.activeVersionId
 * → return code agent`), so we must also bump the active version pointer for
 * the runtime to honour the snapshot at all.
 */
async function createAgentVersion(
  state: RuntimeState,
  slug: string,
  snapshot: StorageAgentSnapshotType,
  changeMessage: string,
  editor: VersionEditor,
): Promise<string> {
  const agentsStore = await state.storage.getStore("agents");
  if (!agentsStore) throw new Error("agents storage domain is unavailable");
  const latest = await agentsStore.getLatestVersion(slug);
  const versionId = randomUUID();
  await recordVersionEditor(state.env.root, slug, versionId, editor);
  await agentsStore.createVersion({
    id: versionId,
    agentId: slug,
    versionNumber: (latest?.versionNumber ?? 0) + 1,
    changedFields: changedSnapshotFields(snapshot, latest),
    changeMessage,
    ...snapshot,
  });
  return versionId;
}

/**
 * Build the Mastra-level channel providers. Slack only — and LEGACY-ONLY now:
 * the `SlackProvider` keeps mounting `/slack/*` so installs made before the
 * agent_view migration keep receiving events (their bot tokens live in the
 * provider's ChannelsStorage and are restored on boot via `initialize()`).
 *
 * The provider is deliberately NOT seeded with an App-Config pair anymore. New
 * connections go through the register flow (slack-register.ts), which owns each
 * agent's single-use rotation chain via slack-config.ts — seeding the
 * provider too would put two rotation owners on one chain and guarantee one of
 * them ends up with a consumed refresh token. An unseeded provider simply
 * fails `connect()` with "not configured", and nothing calls it: the control
 * plane routes new connects to `/admin/channels/slack/register`.
 */
function buildChannelProviders(env: RuntimeEnv): Record<string, SlackProvider> {
  const slack = new SlackProvider({
    baseUrl: env.slack.publicBaseUrl ?? undefined,
    encryptionKey: env.slack.encryptionKey ?? undefined,
  });
  return { slack };
}

/**
 * DuckDB's working-memory budget. Without an explicit limit DuckDB sizes
 * itself off ~80% of what it believes is system RAM — and it reads the HOST's
 * /proc/meminfo (6 GB on the cloud host's nodes), not the pod cgroup (4 GB). With
 * the observability store past 3 GB on one computer, one Traces-page query was
 * enough to blow through the cgroup cap and OOM-kill the whole server
 * (2026-08-02/03: oom_kill counter climbing on every audit-page load).
 * Over-budget queries spill to `<db>.tmp` on the volume — slow beats dead.
 * The buffer cache this bounds also stops the day-long "idle creep" that
 * audit polling otherwise bakes into node's RSS.
 *
 * This was a flat 512 MiB, measured on the 4 GB pod of that incident. It is now
 * DERIVED from the cgroup like every other cap (`runtime-limits.ts`), because a
 * fixed number silently stops fitting when the box changes: after that computer was
 * resized to 8 GB the constant stayed at 6% of the machine, and on 2026-08-14 a
 * Traces query failed with `Out of Memory Error: 495.9 MiB/512.0 MiB used` while
 * ~5 GB sat idle. Small boxes are unaffected — the derivation floors at the old
 * 512 MiB.
 */
const OBSERVABILITY_DUCKDB_MEMORY_MIB = RUNTIME_LIMITS.observabilityDuckDbMemoryMiB;
/** Boot-only headroom for the store guard and the compactor. See runtime-limits. */
const OBSERVABILITY_DUCKDB_BOOT_MEMORY_MIB = RUNTIME_LIMITS.observabilityDuckDbBootMemoryMiB;
const OBSERVABILITY_DUCKDB_TEMP_GIB = RUNTIME_LIMITS.observabilityDuckDbTempGiB;

function createStore(env: RuntimeEnv): {
  storage: MastraCompositeStore;
  observabilityDb: DuckDBConnection;
} {
  // LibSQL handles memory/threads/messages/agents/etc.; DuckDB handles the
  // observability domain (logs + metrics + traces) since LibSQL doesn't
  // implement metrics and only partially implements logs.
  const libsql = new LibSQLStore({
    id: "tenant-storage",
    url: `file:${env.root}/data/mastra.db`,
  });
  // Construct the connection ourselves (instead of via DuckDBStore) so boot
  // can apply instance-wide settings through the public `execute` surface —
  // DuckDBStoreConfig exposes no settings pass-through. Self-healing: a
  // serving-time instance fatal (a failed autocheckpoint invalidates the
  // whole DuckDB instance, permanently) reopens in place instead of leaving
  // traces dead until someone bounces the tenant — see observability-reopen.ts.
  const observabilityDb: SelfHealingDuckDBConnection = new SelfHealingDuckDBConnection(
    {
      path: `${env.root}/data/observability.duckdb`,
      // Applied when DuckDB creates the instance, so no instance — the boot
      // one or one a reopen re-creates — exists for a moment at the library's
      // 2 GB default before `capObservabilityDb` runs.
      memoryLimit: `${OBSERVABILITY_DUCKDB_MEMORY_MIB}MiB`,
      threads: 2,
    },
    {
      // The reborn instance starts with DuckDB defaults; without the re-cap it
      // would size its buffer pool off the HOST's RAM — the unbounded-store
      // OOM class this file spent August closing out.
      reapplySettings: capObservabilityDb,
      // A store quarantined while serving is replaced by an empty file.
      rebuildSchema: (): Promise<void> => observabilityStorage.init(),
      log: (message: string) => console.warn(message),
    },
  );
  const observabilityStorage: ObservabilityStorageDuckDB = new ObservabilityStorageDuckDB({
    db: observabilityDb,
  });
  const storage = new MastraCompositeStore({
    id: "tenant-composite",
    default: libsql,
    domains: {
      observability: observabilityStorage,
    },
  });
  return { storage, observabilityDb };
}

/**
 * Cap DuckDB before any query can run. `SET memory_limit`/`SET threads` are
 * instance-global in DuckDB, so applying them once on the shared connection
 * covers every later query. Fail loudly (same doctrine as the editor-fork
 * assertions): a runtime that silently boots with an unbounded DuckDB is the
 * exact regression this guards against, and the canary health gate should
 * catch it at deploy time rather than the next OOM at 3 a.m.
 */
async function capObservabilityDb(db: DuckDBConnection): Promise<void> {
  await db.executeBatch([
    `SET memory_limit = '${OBSERVABILITY_DUCKDB_MEMORY_MIB}MiB'`,
    "SET threads = 2",
    // Spill budget for queries that exceed memory_limit. Left unset, DuckDB
    // derives it from whatever disk happens to be free when the DB opens —
    // on a nearly-full volume that hands heavy trace queries an arbitrarily
    // small budget, and the failure surfaces as a traces-page 500.
    `SET max_temp_directory_size = '${OBSERVABILITY_DUCKDB_TEMP_GIB}GiB'`,
    // The trace queries all carry explicit ORDER BYs, so insertion order buys
    // nothing — and preserving it is what forces DuckDB to hold whole
    // intermediates in memory instead of streaming them. On the 512 MiB floor
    // this was the difference between a page of traces and `failed to pin
    // block` (2026-08-18).
    "SET preserve_insertion_order = false",
  ]);
  const rows = await db.query<{ value: string }>(
    "SELECT current_setting('memory_limit') AS value",
  );
  // DuckDB normalizes the value (e.g. "512.0 MiB", "1.0 GiB" once the derived
  // budget reaches a GiB). Verify against what we ASKED for rather than a fixed
  // ceiling: the old check hard-rejected anything over 600 MiB, which would now
  // refuse to boot the moment the derivation hands a big box its 1–2 GiB share.
  // A tolerance covers DuckDB's rounding; anything wildly above means the SET
  // didn't take and we're back to the unbounded default this guards against.
  const applied = (rows[0]?.value ?? "").trim();
  const match = /^([\d.]+)\s*(MiB|GiB)$/i.exec(applied);
  const appliedMiB = match
    ? Number(match[1]) * (match[2]?.toLowerCase() === "gib" ? 1024 : 1)
    : Number.NaN;
  if (!Number.isFinite(appliedMiB) || appliedMiB > OBSERVABILITY_DUCKDB_MEMORY_MIB * 1.1) {
    throw new Error(
      `observability DuckDB memory_limit did not apply (asked for ` +
        `${OBSERVABILITY_DUCKDB_MEMORY_MIB}MiB, read back "${applied}"); ` +
        `refusing to boot with an unbounded analytical store.`,
    );
  }
}

function createObservability(env: RuntimeEnv): Observability {
  return new Observability({
    configs: {
      default: {
        serviceName: `mastra-runtime-${env.tenantId}`,
        // The second one stores nothing: it counts the model calls of each
        // Agent OS turn, reported when the turn ends (turn-usage.ts).
        exporters: [new DefaultExporter(), new TurnUsageExporter()],
        // Order matters: redaction sees the original values, then the trimmer
        // bounds what actually lands in the store. `attributes.instructions`
        // alone measured 62% of every span's bytes on one busy computer — the agent's
        // whole system prompt duplicated per span, already recoverable from
        // `resolvedVersionId`. See span-attribute-trim.ts.
        spanOutputProcessors: [new SensitiveDataFilter(), new SpanAttributeTrimmer()],
      },
    },
  });
}

/**
 * Provider options that make the model STREAM its reasoning/thinking tokens.
 *
 * A retired provider's egress blackholed an idle outbound runtime->model
 * socket after ~70s. A reasoning model (gpt-5.x via the OpenAI Responses API, Claude
 * extended thinking, Gemini thinking) spends the start of a turn reasoning
 * server-side with NO bytes on the wire, which trips that drop and surfaces as
 * `AI_APICallError: read ETIMEDOUT` from `…doStream`. Requesting a STREAMED
 * reasoning summary turns that silent window into a steady trickle of
 * `reasoning-delta` chunks on the same socket, keeping it warm (and, as a
 * bonus, surfacing "thinking" in the chat UI).
 *
 * Derived from the `provider/model` prefix of the stored model string. For a
 * non-reasoning model the provider just emits an ignorable warning, so this is
 * safe to apply unconditionally per provider.
 */
type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

function reasoningProviderOptions(
  model: string,
): Record<string, Record<string, JsonValue>> | undefined {
  const provider = model.split("/")[0]?.toLowerCase();
  switch (provider) {
    case "openai":
    // Codex models run on the tenant's ChatGPT subscription but are built from
    // the @ai-sdk/openai provider (id "openai") over the Responses API, so the
    // same provider-options key and reasoning-summary behavior apply.
    case "codex":
      // `reasoningSummary: "auto"` => Responses `reasoning.summary`, which
      // streams `response.reasoning_summary_text.delta` as `reasoning-delta`
      // chunks. We leave `reasoningEffort` at the model default so the model
      // still reasons as it normally would.
      //
      // `store: false` is REQUIRED for the Codex subscription backend (it's
      // stateless and 400s on store:true). Setting it here at the SDK level —
      // not just in the request body — makes @ai-sdk/openai emit prior
      // assistant/tool items INLINE instead of as `item_reference` ids the
      // backend never persisted (which 400 with "Item ... not found"). The
      // codexFetch body patch additionally drops reasoning items, which can't
      // round-trip without encrypted_content.
      return { openai: { reasoningSummary: "auto", store: false } };
    case "anthropic":
      // Thinking streams `thinking` deltas: adaptive with summarized display
      // on the models that reject a budget, a modest budget on Haiku 4.5. The
      // per-model wrapper (anthropic-request.ts) re-applies this for each
      // lane rung, since a fallback may be a different family.
      return { anthropic: { thinking: anthropicThinking(model) } };
    case "google":
      return { google: { thinkingConfig: { includeThoughts: true } } };
    case "openrouter":
      // Reasoning comes back on its own where the model reasons; what an
      // OpenRouter id may carry is a provider pin (openrouter-model.ts).
      return openRouterProviderOptions(model);
    default:
      return undefined;
  }
}

/**
 * A resolved model object for one catalog id: the ChatGPT-subscription
 * provider for `codex/*`, otherwise the same router Mastra would build from
 * the bare string (`resolveModelConfig` does `new ModelRouterLanguageModel(id)`
 * with the runtime's custom gateways, of which this runtime registers none —
 * so this is equivalent, and the API key is still resolved from env per call).
 * Every one is wrapped so a connection that drops before the reply shows
 * anything is retried on the same model (stream-reconnect-model.ts).
 */
function resolvedLaneModel(env: RuntimeEnv, model: string): LaneLanguageModel {
  if (isCodexModel(model)) return withStreamReconnect(model, buildCodexModel(env, model));
  // An OpenRouter id's `@provider` pin is ours, not OpenRouter's: the router
  // gets the bare id and the pin travels as a provider option.
  const routed = new ModelRouterLanguageModel(parseOpenRouterModel(model)?.routerId ?? model);
  return withStreamReconnect(model, isAnthropicModel(model) ? withAnthropicRequestShape(routed, model) : routed);
}

/**
 * The model agent evaluation grades replies with (evals.ts): the same
 * resolved model an agent on this catalog id gets, minus the lane fallback —
 * a judge that silently switched models mid-run would grade inconsistently.
 */
export function judgeLanguageModel(env: RuntimeEnv, model: string): LaneLanguageModel {
  return resolvedLaneModel(env, model);
}

function isAnthropicModel(model: string): boolean {
  return model.trim().toLowerCase().startsWith("anthropic/");
}

/**
 * The agent's model with same-lane overload fallback (lane-fallback-model.ts):
 * a catalog model is wrapped so that a request its own model can't take —
 * overloaded, rate-limited, 5xx — is retried on it a couple of times, then
 * re-issued to the other models on the same credential, strongest first,
 * instead of failing the run. Cross-lane
 * failover (a codex usage limit → `CODEX_FALLBACK_MODEL`) stays with
 * `agentModelConfig` below; the wrapper lets account-class errors through
 * untouched so that path still fires.
 *
 * A model the catalog doesn't list has no lane to walk: it is returned the
 * way it always was — the Codex provider for `codex/*`, the registry string
 * for anything else, which Mastra resolves itself — except an `anthropic/*`
 * id, which still needs its per-model request shape (anthropic-request.ts).
 */
function laneModelConfig(env: RuntimeEnv, row: RuntimeAgentConfig): LaneLanguageModel | string {
  const candidates = laneFallbackCandidates(row.model);
  if (candidates.length === 0) {
    if (isCodexModel(row.model) || isAnthropicModel(row.model) || isOpenRouterModel(row.model)) {
      return withSharedKeyGate(resolvedLaneModel(env, row.model), row.model, row.slug);
    }
    // What Mastra would build from this string itself, as an object so the
    // shared-key check can wrap it. An id on no shared key stays a string.
    return sharedKeyForModel(row.model)
      ? withSharedKeyGate(new ModelRouterLanguageModel(row.model), row.model, row.slug)
      : row.model;
  }
  return withSharedKeyGate(
    withLaneFallback({
      agentSlug: row.slug,
      primary: { id: row.model, model: resolvedLaneModel(env, row.model) },
      fallbacks: candidates.map((id) => ({ id, model: resolvedLaneModel(env, id) })),
    }),
    row.model,
    row.slug,
  );
}

/**
 * The model-call headers the lane fallback reads (lane-fallback-model.ts
 * reads and removes them, so no provider sees them). Only for a model that
 * has a lane, since only the lane's wrapper removes them.
 *
 * - The reader's language, when the run already knows it, for the note a
 *   model switch writes into the reply. An HQ turn knows it (channels.ts
 *   copies the turn's locale into the run's `locale`), so does a web chat
 *   send (the chat route sends the caller's setting), and agent_run hands it
 *   on to a delegated run. Other runs guess it from the prompt.
 * - No note at all for a member of the public on a LINE account: a 1-on-1
 *   chat on an `open` account, or a group (visitor-turn.ts).
 */
export function laneHeaderOptions(
  row: RuntimeAgentConfig,
  requestContext: RequestContext | undefined,
): { modelSettings?: { headers: Record<string, string> } } {
  // The lane is the model's this run is on: a turn may name another (eval-model.ts).
  const model = chatModel(requestContext, row.slug, row.model);
  if (laneFallbackCandidates(model).length === 0) return {};
  const headers: Record<string, string> = {};
  const locale = normalizePromptLocale(requestContext?.get?.("locale"));
  if (locale) headers[LOCALE_HEADER] = locale;
  const channel = readChannelFromRequestContext(requestContext?.get?.("channel"));
  if (channel?.platform === "line" && isVisitorTurn(requestContext, row.channels)) headers[NOTICE_HEADER] = "off";
  return Object.keys(headers).length > 0 ? { modelSettings: { headers } } : {};
}

/**
 * Resolve the `model` field for an agent's `Agent` ctor.
 *
 * Every agent gets its lane-fallback model (`laneModelConfig`). A `codex/*`
 * agent additionally gets — if the workspace has configured a fallback
 * (`CODEX_FALLBACK_MODEL`) — an ordered `ModelWithRetries[]` so a codex
 * failure the lane can't absorb (usually a subscription usage-limit 429)
 * fails over to an API-key model instead of failing the run. When no
 * fallback is set the return is the lane model alone.
 *
 * The fallback entry is wrapped by `watchFallbackModel` so the first call that
 * actually runs on it alerts the workspace owner: failing over is silent and
 * moves spend from the flat-rate subscription onto the workspace's OpenAI API
 * key, which is not something to discover on an invoice.
 *
 * Read at build time, so a runtime-secrets push of `CODEX_FALLBACK_MODEL`
 * followed by `reloadAgents` takes effect without a restart.
 */
function agentModelConfig(
  env: RuntimeEnv,
  row: RuntimeAgentConfig,
): ModelConfigResult {
  const lane = laneModelConfig(env, row);
  // A safety refusal reads as a plain reply (provider-refusal.ts). Outside the
  // lane: another model on the same key is no answer to a flagged message. A
  // bare string is an id the catalog doesn't list, which Mastra resolves itself.
  const primary = typeof lane === "string" ? lane : withRefusalReply(row.model, lane);
  if (!isCodexModel(row.model)) return primary;
  const fallback = codexFallbackModel();
  if (!fallback) return primary;
  console.log(
    `[codex-fallback] enabled agent=${row.slug} primary=${row.model} fallback=${fallback}`,
  );
  const watched = watchFallbackModel(fallback, { agentSlug: row.slug, primaryModel: row.model });
  const fallbackModel = withRefusalReply(
    fallback,
    withSharedKeyGate(
      isAnthropicModel(fallback) ? withAnthropicRequestShape(watched, fallback) : watched,
      fallback,
      row.slug,
    ),
  );
  return [
    { id: "codex-primary", model: primary, maxRetries: 1 },
    {
      id: "codex-fallback",
      model: fallbackModel,
      providerOptions: reasoningProviderOptions(fallback),
    },
  ] satisfies ModelWithRetries[];
}
type ModelConfigResult = LaneLanguageModel | string | ModelWithRetries[];

/**
 * Resolve the subagent slugs for an agent. Sources, unioned:
 *   1. `row.subagent_slugs` — the stored config (editor `agents` field).
 *   2. `SUBAGENTS_PROTOTYPE` env JSON — `{ "<parentSlug>": ["<childSlug>", …] }`
 *      — an escape hatch for forcing links without editing stored config.
 * Self-references are dropped. Returns [] when nothing applies (the default), so
 * the feature is inert until an agent actually has subagents configured.
 */
function resolveSubagentSlugs(row: RuntimeAgentConfig): string[] {
  const fromRow = Array.isArray(row.subagent_slugs) ? row.subagent_slugs : [];
  let fromEnv: string[] = [];
  const raw = process.env.SUBAGENTS_PROTOTYPE;
  if (raw) {
    try {
      const map = JSON.parse(raw) as Record<string, unknown>;
      const v = map[row.slug];
      if (Array.isArray(v)) fromEnv = v.filter((s): s is string => typeof s === "string");
    } catch {
      // Malformed override: ignore rather than break the whole boot.
    }
  }
  return [...new Set([...fromRow, ...fromEnv])].filter((slug) => slug && slug !== row.slug);
}

/**
 * The `agents` config for a Mastra Agent: a DynamicArgument that resolves the
 * agent's subagent slugs against the (progressively populated) built-agent map
 * at REQUEST time — by which point every sibling is present, so the parallel
 * build order doesn't matter. Mastra turns each entry into an `agent-<slug>`
 * delegation tool. Returns undefined when the agent has no subagents.
 */
function subagentConfigFor(
  row: RuntimeAgentConfig,
  built: Map<string, Agent>,
): (() => Record<string, Agent>) | undefined {
  const slugs = resolveSubagentSlugs(row);
  if (slugs.length === 0) return undefined;
  return () => {
    const out: Record<string, Agent> = {};
    for (const slug of slugs) {
      const child = built.get(slug);
      if (child) out[slug] = child;
    }
    return out;
  };
}


async function buildAgents(
  env: RuntimeEnv,
  rows: RuntimeAgentConfig[],
  storage: MastraCompositeStore,
  editor: MastraEditor,
): Promise<Map<string, Agent>> {
  // Populated as each agent finishes hydrating; the subagent closures
  // (subagentConfigFor) read from it lazily at request time, so the parallel
  // build below doesn't need any dependency ordering.
  const built = new Map<string, Agent>();
  await Promise.all(
    rows.map(async (row) => {
      // Memory is the runtime's source of truth for chat history (LibSQL
      // thread + message rows under MASTRA_ROOT/data/mastra.db). We keep
      // a handle on the instance so we can re-attach it to the agent
      // after `applyStoredOverrides` runs — the editor returns a forked
      // Agent and we've observed the fork's create/save routes failing
      // with "Memory is not initialized" until we explicitly re-bind
      // memory via `__setMemory`.
      // Working memory is the only durable memory layer: the agent maintains a
      // profile via an auto-injected `updateWorkingMemory` tool using its OWN
      // model, so it needs no extra API key and works on a ChatGPT subscription.
      // Observational memory is deliberately absent. Its observer compaction is
      // lossy and fires mid-run: on 2026-07-27 it squashed a background run's
      // 31.8k-token context into a 422-token summary between data collection
      // and the page write, and the post-compaction model claimed completion
      // without writing. Without it, context is deterministic and a run that
      // truly outgrows the model window fails loudly instead of confabulating.
      const memory = new Memory({
        // Scoped storage: working-memory rows land under
        // `<resourceId>#agent:<slug>` so this agent keeps its OWN document per
        // user, while threads/messages stay under the bare resourceId. See
        // agent-scoped-storage.ts for why this sits at the store rather than
        // in a second memory layer with its own tool.
        // And a file the agent read is saved as a pointer to the file, not as
        // two more copies of its bytes (file-ref.ts).
        storage: fileRefStorage(agentScopedStorage(storage, row.slug), env.root),
        options: {
          // With no compaction layer, this window alone bounds cross-turn
          // recall; Mastra's default of 10 is too thin for a working thread.
          lastMessages: 30,
          workingMemory: {
            enabled: true,
            // `resource` scope = one profile per resourceId, and this runtime
            // sets resourceId to the USER id (see tools.ts / thread creation).
            // So when many users share an agent, each user gets their own
            // isolated working memory across all of their conversations — and
            // with the wrapper above, each AGENT gets its own per user too.
            scope: "resource",
            template: WORKING_MEMORY_TEMPLATE,
          },
        },
      });
      // Materialize the Project bundles this agent is a member of (§5): resolve
      // the mirror, refresh the projects/<id> symlinks, and grant the canonical
      // paths via the workspace's allowedPaths. Fail open to "no projects" so a
      // membership/mirror hiccup never blocks agent construction.
      const projectMemberships = await getProjectIndexStore(env.root)
        .agentMemberships(row.slug)
        .catch(() => []);
      const memberProjectIds = projectMemberships.map((m) => m.projectId);
      await materializeMemberProjects(env.root, row.slug, memberProjectIds).catch(() => []);
      // The authoring conventions for Pages/Tables ride membership the same way
      // the member toolset does, so an agent that can write a Page always has
      // the guidance for writing a good one. Done here (rather than in each
      // materialize caller) because this is the one path every membership push
      // reloads through. Best-effort: guidance is not worth failing a build for.
      await syncMembershipSkillsForAgent(
        { env, editor, storage },
        row.slug,
        memberProjectIds.length > 0,
        row.skill_names,
      ).catch(() => undefined);
      // Skills a bundle brings (bundles.ts) to an agent saved holding part of
      // it: the row already lists them, this puts any missing one on disk.
      // Write-if-absent only, so it costs a stat per skill on a whole agent.
      await layDownMissingSkillsForAgent({ env, editor, storage }, row.slug, row.skill_names).catch(
        () => undefined,
      );
      // Bind agent-scoped tools (per-agent OAuth: gbp_*, freee_receipt_upload)
      // to THIS agent's identity, so their control-plane token mints resolve
      // the agent's own connection — correct even when the agent runs as a
      // delegated subagent inside another agent's request.
      // Project members additionally get the minimal member toolset injected —
      // role-scoped, no `tool_names` entry needed (same pattern as the MCP auth
      // tools below), so membership alone makes a Project usable and the tools
      // disappear on the rebuild after the membership is revoked.
      //
      // Channels resolved HERE (not at the setChannels wiring below) so a
      // connected channel can auto-attach `progress_update` the same way —
      // the live adapter is the grant. `channelConfig` is defined only for an
      // enabled platform WITH creds present, so the tool never resolves to a
      // dead adapter. Durable background runs also receive it per turn below.
      const channelConfig = resolveChannelsForAgent(row.channels, row.name, row.slug, storage, env.edition);
      // Any agent whose tools imply a connection lane gets the in-chat connect
      // card tool (`request_connection`) auto-attached — no `tool_names` entry,
      // same pattern as the MCP auth tools / channel-gated progress_update, so
      // existing agents pick it up on the next build. Bound + assessment-guarded
      // explicitly because auto-attach bypasses resolveToolsByName's wrapping.
      const runtimeTools = {
        ...resolveToolsByName(row.tool_names, { agentSlug: row.slug }),
        ...(connectionLaneIdsForTools(row.tool_names).length > 0
          ? {
              [REQUEST_CONNECTION_TOOL_ID]: guardToolForAssessment(
                bindToolToAgentSlug(requestConnectionTool, row.slug),
                REQUEST_CONNECTION_TOOL_ID,
              ),
            }
          : {}),
        ...autoProjectToolsForMemberships(projectMemberships),
        // Being on a Project, any role, attaches posting in a Project's chat;
        // the control plane decides which Project each call reaches.
        ...(projectMemberships.length > 0 ? projectChatTools() : {}),
        // The 管理者 always carries the report tools, stored or not.
        ...adminOnlyTools(row.slug),
        // Being added to an HQ group is the grant for the group tools; the
        // control plane still decides which groups each call reaches.
        ...(agentGroupIds(env.root, row.slug).length > 0 ? groupMemberTools() : {}),
        // Every agent manages its own tasks (the chat's Tasks tab); a member's
        // Project Manager any agent's. The catalog task_manage in
        // tool_names reaches any agent's and wins.
        ...((row.tool_names ?? []).includes(TASK_MANAGE_TOOL_ID) ? {} : defaultTaskTools(row.slug)),
        // A member's Agent Manager evaluates the person's agents (agent_eval).
        ...agentManagerTools(row.slug),
        // A member's Project Manager gives tasks to the person's colleagues too
        // (task_assign), stored or not.
        ...projectManagerTools(row.slug),
        // An agent that drives a coding CLI (Claude Code Cody, Codex Ada) can
        // ask to be woken when a long background run finishes, instead of
        // polling it (tools/background-follow-up.ts). Attached here, not stored
        // in tool_names, so agents created before it get it with the image.
        ...(drivesCodingCli(row.tool_names)
          ? {
              [BACKGROUND_FOLLOW_UP_TOOL_ID]: guardToolForAssessment(
                backgroundFollowUpTool,
                BACKGROUND_FOLLOW_UP_TOOL_ID,
              ),
              // In the Mac app the same agents can run their coding CLI in a
              // folder on the person's Mac (tools/mac-folder.ts). The cloud
              // has no Mac to run it on, so the tool is not there at all.
              ...(env.edition === "local"
                ? { [MAC_FOLDER_OPEN_TOOL_ID]: guardToolForAssessment(macFolderOpenTool, MAC_FOLDER_OPEN_TOOL_ID) }
                : {}),
            }
          : {}),
        // Agent OS conversations alone don't count: every agent has them,
        // and their turns get the tool per turn (channelTurnTools below).
        ...(hasExternalChannel(channelConfig) ? {
          [PROGRESS_UPDATE_TOOL_ID]: guardToolForAssessment(
            bindToolToAgentSlug(progressUpdateTool, row.slug), PROGRESS_UPDATE_TOOL_ID,
          ),
        } : {}),
        // A live Slack channel is the grant for writing there as the agent's
        // own bot outside a reply (a reminder from a task): tools/slack-bot-post.ts.
        ...(channelConfig?.adapters?.slack ? {
          [SLACK_BOT_POST_TOOL_ID]: guardToolForAssessment(
            bindToolToAgentSlug(createSlackBotPostTool({ storage }), row.slug), SLACK_BOT_POST_TOOL_ID,
          ),
        } : {}),
      };
      // Subagents: a DynamicArgument resolved per-request against `built`.
      // Mastra preserves this across the editor fork (it spreads the ctor
      // config) and exposes each as an `agent-<slug>` delegation tool in the
      // normal stream path — verified end-to-end in subagent-probe.ts.
      const subagents = subagentConfigFor(row, built);
      rememberAgentName(row.slug, row.name);
      const agent = new Agent({
        id: row.slug,
        name: row.name,
        instructions: row.systemPrompt,
        ...(subagents ? { agents: subagents } : {}),
        // `defaultOptions` is merged into every `agent.stream()` /
        // `agent.resumeStream()` (and therefore `approveToolCall` /
        // `declineToolCall`) call. Resolved per request (DynamicArgument) so the
        // delegation hooks below can close over the live `requestContext` — the
        // subagent file handoff needs the same workspace identity the agent's
        // own filesystem tools resolve, and the hooks themselves are handed no
        // context by Mastra.
        defaultOptions: ({ requestContext }) => ({
          // Stream reasoning/thinking tokens so the otherwise-silent server-side
          // reasoning window keeps bytes flowing on the runtime->model socket and
          // doesn't trip an egress's ~70s idle drop. `defaultOptions` is
          // merged into every stream()/resumeStream() call.
          providerOptions: reasoningProviderOptions(runModelOf(requestContext, row.slug, row.model)),
          // No step cap. Mastra's stream loop defaults to `stopWhen:
          // stepCountIs(5)`, which silently ends a multi-tool turn with no
          // final assistant text (the user has to send another message to
          // "wake" the agent). We used to lift that to a fixed budget (60,
          // then 120 interactive / 150 on task lanes) and every raise was
          // chasing a legitimate run that had tripped it. A task can run for
          // hours, and a step ceiling is not what bounds cost anyway: the
          // context limiter below (half the model window), the Stop control /
          // abort signal, and the model finishing its turn are. Mastra only
          // consults `stopWhen` when the call passes no `maxSteps`, so an
          // explicit per-call cap (agent_run's `max_steps`) still wins. Set
          // here rather than on the control plane's lanes so channel-
          // originated runs (Lark/LINE DMs via core's AgentChannels pipeline,
          // which pass no options) behave the same as chat and tasks.
          stopWhen: () => false,
          // Wait for the whole model step before running its tools. Core 1.71
          // made eager execution the default, which starts a tool as soon as
          // its call part streams — and on the OpenAI Responses API a tool
          // can then run with `{}` arguments (mastra-ai/mastra#26207, fixed
          // after 1.75). Only stream() reads it, and it reaches channel wakes
          // and approval resumes through this same merge.
          eagerToolExecution: false,
          // Confirmation is a normal message and a new turn, never a suspension.
          requireToolApproval: false,
          // A subagent runs in its OWN workspace root, so a file it downloads
          // for the parent lands somewhere the parent cannot open — same
          // relative path, different root, which reads as the child lying about
          // work it actually did. These hooks mirror files across the boundary
          // at both edges. Inert for an agent with no subagents.
          ...(subagents ? { delegation: delegationFileHandoff(env.root, row.slug, requestContext) } : {}),
          // The note a model switch writes into the reply speaks the reader's
          // language: known on an HQ turn and in the web chat, guessed from
          // the prompt elsewhere. A customer on a public LINE account gets none.
          ...laneHeaderOptions(row, requestContext),
        }),
        // Context-size guards, resolved per request (DynamicArgument).
        // Background runs (requestContext carries `background_run_id`: task
        // schedules, manual "Run now", ticket mentions) additionally strip
        // tool calls/results from the LOADED history — prior runs' bulk tool
        // output (e.g. a full day's Lark fetch) is what blew a task thread
        // past the model window and the runtime's memory cap on 2026-08-02.
        // The current run's own in-flight tool results are untouched
        // (ToolCallFilter's step filtering stays opt-in/off). Interactive
        // chats keep tool results recallable and only get the token-budget
        // backstop, which trims oldest-first at every step of the loop.
        // Both shape only the prompt sent to the model (core ≥1.70): stored
        // messages are never edited.
        // Every lane additionally drops recalled messages older than the
        // thread's `/compact` summary file (compact-context.ts) — inert
        // until the user compacts, and always ahead of the token limiter so
        // the budget applies to the already-compacted view.
        // The token budget is half this agent's model window (was a fixed
        // 180k) — derivation and the provider window table live in
        // model-context.ts. Mastra trims "best-fit": a message too big for
        // what's left is dropped WHOLE, not cut, so callers that build large
        // prompts must keep each one well under the smallest budget.
        // The budget is enforced by ContextBudget (context-budget.ts): core's
        // limiter, with pictures counted at what the provider charges for
        // them (core counts 765 tokens for a photo that costs 24,000) and old
        // pictures leaving the prompt before any text does.
        // A group on a chat platform (Lark, Slack, Teams, Discord) is one
        // memory thread that every member's mention lands in. Its earlier
        // turns' tool calls and results are stripped whole, and ContextBudget
        // drops files older than a few hours. Both were replayed on every
        // mention until a store group's thread outgrew the model (2026-11-12).
        // No `preserveModelOutput` there: on a task run it keeps what earlier
        // commands printed, which in that group was 133k characters of old
        // shell output nobody reads again. The agent's replies stay.
        // DMs, web chat and in-app groups keep both.
        // On every lane, pictures and files a tool returned are also capped by
        // their size in bytes: 16 page images an agent had read cost few
        // tokens, so they rode along on every later step as a 41 MB request
        // until the agent computer ran out of memory (2026-11-12).
        // A message a model's safety filter refused stays out of later prompts,
        // or every later message would be refused with it (provider-refusal.ts).
        // On a 1-on-1 LINE chat, a customer who writes again before the reply
        // went out gets one reply that answers both (line-steer.ts).
        inputProcessors: ({ requestContext }) => {
          const model = runModelOf(requestContext, row.slug, row.model);
          const groupTurn = isChatPlatformGroupTurn(requestContext);
          const toolMedia = toolMediaBytesFromEnv();
          const earlierToolOutput = requestContext?.get("background_run_id")
            ? [new ToolCallFilter({ preserveModelOutput: true })]
            : groupTurn
              ? // What the agent posted through a tool stays, as a line of
                // text, before the calls themselves are removed
                // (channel-post-notes.ts).
                [new ChannelPostNotes(), new ToolCallFilter()]
              : [];
          return [
            // First, so the budget below counts the note it may add.
            new LineSteerNotes({ agentSlug: row.slug }),
            new RefusedTurnFilter(),
            new CompactedHistoryFilter({ root: env.root, slug: row.slug }),
            ...earlierToolOutput,
            new ContextBudget({
              budget: contextBudgetForModel(model),
              model,
              appOrigin: appOriginOf(env.agentOsApiUrl),
              groupTurn,
              groupAttachmentRecallMs: groupAttachmentRecallMsFromEnv(),
              toolMediaTurnBytes: toolMedia.turn,
              toolMediaEarlierBytes: toolMedia.earlier,
              filesRoot: env.root,
            }),
            // On a person's own computer Drive is at 127.0.0.1, which no
            // provider can download a picture from: the bytes go in the
            // request instead, from the copy staged in the chat's folder,
            // after ContextBudget has dropped what won't be sent
            // (local-attachment-bytes.ts).
            ...(env.edition === "local" ? [new LocalAttachmentBytes({ root: env.root, slug: row.slug })] : []),
          ];
        },
        // Core 1.73 runs three error processors by default. Keep the two that
        // repair a rejected request (provider history shape, e.g. the
        // Responses "missing reasoning item"; assistant-prefill rejections)
        // and drop StreamErrorRetryProcessor: it replays the whole model step
        // on retryable errors, which re-walks lane-fallback-model's ladder
        // after it was already exhausted, burns up to 30 s per doomed Codex
        // usage-limit retry, and keeps the failed attempt's partial text in
        // the reply (mastra-ai/mastra#26081). A connection that drops before
        // anything visible has streamed is retried one layer down instead
        // (stream-reconnect-model.ts), where a replay can't duplicate output.
        errorProcessorDefaults: false,
        errorProcessors: ({ requestContext }) => [
          // Request-only PDF bytes, with a file-tool fallback on PDF rejection.
          // This hook never changes persisted memory or attachment chips.
          new NativePdfInput({ root: env.root, slug: row.slug, model: runModelOf(requestContext, row.slug, row.model) }),
          new ProviderHistoryCompat(),
          new PrefillErrorHandler(),
        ],
        // A catalog model arrives wrapped with same-lane overload fallback
        // (lane-fallback-model.ts): `codex/*` over the tenant's ChatGPT
        // subscription via a custom provider (token pulled from the control
        // plane), everything else over the same router Mastra would build from
        // the registry string, resolving the runtime's API key per call. A
        // custom model id stays the bare string Mastra resolves itself.
        model: agentModelConfig(env, row),
        workspace: agentWorkspaceConfig(env, row.slug, memberProjectIds, row.channels),
        memory,
        tools: runtimeTools,
        skillsFormat: row.skillsFormat,
      });
      const hydrated = await editor.agent.applyStoredOverrides(agent, {
        status: "published",
      });
      // Every agent gets a per-turn `Agent computer context` block appended to its
      // stored instructions. This exposes values that the LLM needs but that
      // are not part of the editable system prompt — notably the current
      // chat thread id (used by the "scope drafts under workspace/<thread_id>/"
      // convention in the Leader's seed prompt) and the workflow-delegation
      // fragment for the Leader.
      //
      // applyStoredOverrides replaces `instructions` with the stored string
      // snapshot; we wrap it again with `__updateInstructions` so the
      // injected fragment is recomputed per-request from `requestContext`.
      const hydratedWithUpdate = hydrated as unknown as {
        __setMemory?: (memory: Memory) => void;
        __setTools?: (tools: typeof runtimeTools) => void;
        __updateInstructions?: (
          fn: (input: { requestContext: RequestContext }) => string | Promise<string>,
        ) => void;
        hasOwnMemory?: () => boolean;
      };
      // Re-bind the Memory instance on the fork. The editor's contract
      // says it preserves `memory` across `__fork()`, but in practice
      // the routes that write thread/message rows on the fork fail with
      // "Memory is not initialized" until we re-attach it here, which
      // makes chat transcripts vanish even though /api/memory/status
      // reports the agent as memory-enabled.
      //
      // These hooks are PRIVATE Mastra API (the `.d.ts` doesn't expose
      // them, but the compiled JS does — see chunk-*.cjs `__setMemory`).
      // If a future @mastra/core bump renames/removes them, persistence
      // would silently regress to "messages vanish after refresh" again.
      // Fail loudly at boot so the regression surfaces in CI / startup
      // logs instead of as a confused user reloading their chat.
      //
      // Mastra stores memory in a private field (`this.#memory`), so we
      // CAN'T identity-check the rebind from outside; `getMemory()` is
      // async (returns a Promise) and there is no sync public accessor
      // for the raw instance. Use the sync `hasOwnMemory()` boolean as
      // a "memory is bound at all" sanity check.
      if (typeof hydratedWithUpdate.__setMemory !== "function") {
        throw new Error(
          `Mastra editor fork is missing __setMemory for agent ${row.slug}; ` +
            `chat persistence would silently break. Pin @mastra/core or update the runtime to match the new API.`,
        );
      }
      // Installed once at build time. A test chooses its exact model per invocation;
      // normal chats retain their configured model and fallback policy.
      const normalModel = agentModelConfig(env, row);
      // A turn that names its model (the client API's `model`) runs exactly
      // as if this agent were set to it: the same same-lane fallback, key
      // check and refusal handling. Built once per model.
      const turnModels = new Map<string, ModelConfigResult>();
      hydrated.model = ({ requestContext }) => {
        const candidate = evalCandidateModel(requestContext, row.slug);
        if (candidate) return withRefusalReply(candidate, resolvedLaneModel(env, candidate));
        // A second attempt at a failed channel turn starts one step down the
        // lane (eval-model.ts `chatModel`), built the same way.
        const asked = chatModel(requestContext, row.slug, row.model);
        if (asked === row.model) return normalModel;
        let built = turnModels.get(asked);
        if (!built) {
          if (turnModels.size >= 32) turnModels.clear();
          built = agentModelConfig(env, { ...row, model: asked });
          turnModels.set(asked, built);
        }
        return built;
      };
      hydratedWithUpdate.__setMemory(memory);
      if (
        typeof hydratedWithUpdate.hasOwnMemory === "function" &&
        !hydratedWithUpdate.hasOwnMemory()
      ) {
        throw new Error(
          `Mastra editor fork did not retain Memory after __setMemory for agent ${row.slug}; ` +
            `verify @mastra/core hook semantics.`,
        );
      }
      // Same doctrine for the context-size guards: `inputProcessors` is plain
      // ctor config the editor fork is supposed to spread through, but memory
      // taught us not to trust that silently — a dropped guard would resurface
      // as the next thread-accumulation OOM months from now.
      {
        const configured = await hydrated.listConfiguredInputProcessors();
        if (configured.length === 0) {
          throw new Error(
            `Mastra editor fork dropped inputProcessors for agent ${row.slug}; ` +
              `context-size guards (ToolCallFilter/ContextBudget) would silently vanish.`,
          );
        }
      }
      // Re-bind concrete runtime tools on the editor fork. Stored agent
      // snapshots only persist tool ids/config, so without restoring the
      // createTool(...) implementations the model sees tool names in the
      // prompt but has no executable tool surface. Same strictness as
      // memory: silent no-ops are how the bug got introduced last time.
      if (typeof hydratedWithUpdate.__setTools !== "function") {
        throw new Error(
          `Mastra editor fork is missing __setTools for agent ${row.slug}; ` +
            `tool wiring would silently break. Pin @mastra/core or update the runtime to match the new API.`,
        );
      }
      // This re-bind REPLACES the fork's tools — including any MCP tools
      // `applyStoredOverrides` resolved. So every agent gets a tools
      // *function* resolved per turn: it decides the lane-gated additions
      // below, and for agents with attached MCP clients it re-merges live MCP
      // tools (mcp-live.ts: per-client cache, OAuth token injection) over the
      // first-party set on every turn, so a broken MCP server degrades to a
      // warning instead of failing the turn.
      const mcpClientIds = row.mcp_client_ids ?? [];
      // Agents with MCP clients automatically get the in-chat auth flow
      // (mcp_auth_setup / mcp_auth_confirm) — no tool_names entry needed,
      // so clones and existing agents pick it up on the next build.
      const mcpAuthTools =
        mcpClientIds.length > 0 ? buildMcpAuthTools(env, editor, mcpClientIds, row.slug) : null;
      // Meta's own ads tools (meta_ads_*), listed from Meta's server each turn
      // with this agent's token (tools/meta-ads.ts). The connection tool is
      // what marks an agent as carrying them, so the bundle brings them.
      const carriesMetaAds = (row.tool_names ?? []).includes(META_ADS_CONNECTION_TOOL_ID);
      // Self-service configuration (`self_capabilities` / `self_update`):
      // every agent may change its OWN tools, skills and instructions from a
      // web chat. Auto-attached like `request_connection` — no tool_names
      // entry, so the fleet picks the pair up on the next build — but injected
      // PER TURN, because unlike every other auto-attach the grant depends on
      // the lane rather than on the agent's config. Bound explicitly
      // (auto-attach bypasses resolveToolsByName's wrapping) so a self-edit
      // lands on THIS agent even when it runs as someone's subagent. No
      // guardToolForAssessment: the surface gate inside already refuses an
      // assessment run, with a message that says what to do instead.
      const selfTools = {
        // Display-only, saved-file visuals are available in web chat. They
        // have no channel/dispatch UI and never belong in stored tool_names.
        // Not resolved by name, so it needs the scope wrapper itself: its path
        // check fails closed without one, refusing the person's own files on
        // every agent computer with the command sandbox on.
        [PRESENT_VISUAL_TOOL_ID]: withWorkspaceScope(bindToolToAgentSlug(presentVisualTool, row.slug)),
        [SELF_CAPABILITIES_TOOL_ID]: bindToolToAgentSlug(selfCapabilitiesTool, row.slug),
        [SELF_UPDATE_TOOL_ID]: bindToolToAgentSlug(selfUpdateTool, row.slug),
        // The in-chat channel setup card (Slack / Lark bot) rides the same
        // web-only gate: every agent can be put in a channel, but only a
        // person in the web app can finish the card. Bound so the card
        // connects THIS agent even when it runs as someone's subagent.
        [REQUEST_CHANNEL_TOOL_ID]: bindToolToAgentSlug(requestChannelTool, row.slug),
        // The account connect card, on EVERY web turn — not only for agents
        // whose tools already imply a lane. "Connect my Slack" usually
        // arrives before the agent carries any slack_* tool: it attaches them
        // with self_update and shows the card in the SAME turn, and the
        // card's `[Connected: …]` message starts the turn that has the tools.
        // Agents with lane tools also get it on every other surface (above).
        [REQUEST_CONNECTION_TOOL_ID]: guardToolForAssessment(
          bindToolToAgentSlug(requestConnectionTool, row.slug),
          REQUEST_CONNECTION_TOOL_ID,
        ),
        // The Talent pool card, for an agent that builds agents (an Agent
        // Manager): asked to find someone, it offers the ready-made
        // specialist instead of hand-building a lookalike. Web-only like
        // the cards above — only a person in the web app can press "Add".
        ...(scoutsTalent(row.tool_names)
          ? {
              [TALENT_OFFER_TOOL_ID]: guardToolForAssessment(talentOfferTool, TALENT_OFFER_TOOL_ID),
            }
          : {}),
      };
      // Link buttons under a channel reply (reply-buttons.ts). Per turn like
      // the pair above, because only a channel turn has a reply to hang them
      // on — the web chat renders links in the text already. Bound so a
      // private send finds THIS agent's live adapter.
      // A file as a download link: members-only, for 30 days. Scoped like
      // html_link: only the sender's (or the task owner's) own files.
      const fileLinkForAgent = guardToolForAssessment(
        withWorkspaceScope(bindToolToAgentSlug(fileLinkTool, row.slug)),
        FILE_LINK_TOOL_ID,
      );
      const channelHistoryForAgent = guardToolForAssessment(
        bindToolToAgentSlug(createChannelHistoryTool(), row.slug),
        CHANNEL_HISTORY_TOOL_ID,
      );
      // The agent's own Slack adapter is what reads a channel (an install of
      // the older shared provider has none), and the owner may have said no.
      const readsSlackChannels = Boolean(channelConfig?.adapters?.slack) && row.channels?.slack?.channelMessages !== false;
      const channelTurnTools = {
        [REPLY_BUTTONS_TOOL_ID]: guardToolForAssessment(
          bindToolToAgentSlug(replyButtonsTool, row.slug),
          REPLY_BUTTONS_TOOL_ID,
        ),
        // The heads-up becomes the live card's status line on every channel
        // turn, Agent OS conversations included.
        [PROGRESS_UPDATE_TOOL_ID]: guardToolForAssessment(
          bindToolToAgentSlug(progressUpdateTool, row.slug),
          PROGRESS_UPDATE_TOOL_ID,
        ),
        // A long answer becomes a page every agent computer member can open,
        // linked by a button under the reply (docs/channels/file-links.md).
        // Scoped like present_visual: only the sender's own files can be
        // linked, never another person's or conversation's.
        [HTML_LINK_TOOL_ID]: guardToolForAssessment(
          withWorkspaceScope(bindToolToAgentSlug(htmlLinkTool, row.slug)),
          HTML_LINK_TOOL_ID,
        ),
        // Public / members-only on the same URL. Public only on the sender's
        // own words, checked against what they wrote (sender-words.ts).
        [HTML_LINK_VISIBILITY_TOOL_ID]: guardToolForAssessment(
          withWorkspaceScope(bindToolToAgentSlug(htmlLinkVisibilityTool, row.slug)),
          HTML_LINK_VISIBILITY_TOOL_ID,
        ),
        [FILE_LINK_TOOL_ID]: fileLinkForAgent,
        // The agent's browser, live, for this conversation: a button that opens
        // it in Agent OS instead of a screenshot per step (tools/browser-link.ts).
        ...((row.tool_names ?? []).some((name) => name.startsWith("browser_"))
          ? { [BROWSER_LINK_TOOL_ID]: guardToolForAssessment(browserLinkTool, BROWSER_LINK_TOOL_ID) }
          : {}),
      };
      // The file itself, sent into the chat, where the app takes files
      // (chat-files.ts: WeChat). Scoped like file_link: only the files this
      // turn may read.
      // Hand one LINE customer to staff (line-pause.ts). Per turn, never listed:
      // in a LINE chat it pauses that chat only; in the web app it lists and
      // resumes pauses, for an agent with LINE connected.
      const linePauseForAgent = guardToolForAssessment(
        bindToolToAgentSlug(linePauseTool, row.slug),
        LINE_PAUSE_TOOL_ID,
      );
      const chatSendFileForAgent = guardToolForAssessment(
        withWorkspaceScope(bindToolToAgentSlug(chatSendFileTool, row.slug)),
        CHAT_SEND_FILE_TOOL_ID,
      );
      // A WeChat voice note WeChat sent without its own transcript arrives as
      // a saved recording (wechat-voice.ts) that only `transcribe_audio` can
      // read, so every WeChat turn has it, listed or not. It spends the
      // computer's OpenAI key only when a recording actually needs it.
      const wechatTranscribeForAgent = withWorkspaceScope(bindToolToAgentSlug(transcribeAudioTool, row.slug));
      // The lookup half of agent_run (tools/agent-run.ts `agent_directory`):
      // the agents it will accept, with what each is for. Never stored in
      // tool_names; added per turn below wherever agent_run survives the cuts.
      const agentDirectoryForAgent = bindToolToAgentSlug(agentDirectoryTool, row.slug);
      // The files inside a skill (tools/skill-files.ts): the scripts and
      // references `skill_upsert` can't reach. Never stored in tool_names;
      // added per turn below, in the web app, wherever skill_upsert survives
      // the cuts. No guardToolForAssessment: the pair is never offered on an
      // assessment run, and the edit refuses one itself.
      const skillFilesForAgent = {
        read: bindToolToAgentSlug(skillFileReadTool, row.slug),
        edit: bindToolToAgentSlug(skillFileEditTool, row.slug),
      };
      // The tools function is a Mastra DynamicArgument: it receives the
      // per-turn requestContext (same as __updateInstructions below). Read the
      // acting agent's owner so MCP OAuth tokens are minted against that
      // member's own connection (Phase 4b per-member credentials); falls back
      // to the caller, then to the workspace-shared connection control-plane
      // side when neither is present.
      const toolsFn = async (ctx?: {
        requestContext?: { get?: (key: string) => unknown };
      }) => {
        const rc = ctx?.requestContext;
        // Channel, background/dispatch and assessment lanes never see the
        // self-management pair: a config change there has no owner watching
        // and no chat to explain itself in. The tools re-check the surface
        // themselves — this only keeps them out of the model's tool list (and
        // out of its token budget) where they could never succeed.
        const base: Record<string, unknown> = {
          ...runtimeTools,
          ...(progressRunId(rc, row.slug) ? {
            [PROGRESS_UPDATE_TOOL_ID]: guardToolForAssessment(
              bindToolToAgentSlug(progressUpdateTool, row.slug), PROGRESS_UPDATE_TOOL_ID,
            ),
          } : {}),
          ...(readRunSurface(rc) === "web" ? selfTools : {}),
          ...(readRunSurface(rc) === "channel" ? channelTurnTools : {}),
          // An Agent OS group draws the setup card under the reply, so "put
          // me in Slack" works there too. The account card needs nothing
          // here: agents whose tools use an account carry it on every turn.
          ...(connectCardTurn(rc)
            ? { [REQUEST_CHANNEL_TOOL_ID]: bindToolToAgentSlug(requestChannelTool, row.slug) }
            : {}),
          ...(readRunSurface(rc) === "channel" && chatSendsFiles(channelTurn(rc)?.platform)
            ? { [CHAT_SEND_FILE_TOOL_ID]: chatSendFileForAgent }
            : {}),
          ...(readRunSurface(rc) === "channel" && channelTurn(rc)?.platform === "wechat"
            ? { [TRANSCRIBE_AUDIO_TOOL_ID]: wechatTranscribeForAgent }
            : {}),
          // A Slack channel (not a direct message): the agent may read
          // further back than the recent messages above its mention, unless
          // the owner switched reading the channel off (tools/channel-history.ts).
          ...(readRunSurface(rc) === "channel" && slackChannelTurn(rc) && readsSlackChannels
            ? { [CHANNEL_HISTORY_TOOL_ID]: channelHistoryForAgent }
            : {}),
          // A scheduled report posted to Lark or Slack needs its file to reach
          // people the same way a chat reply's does.
          ...(isTaskRun(rc) ? { [FILE_LINK_TOOL_ID]: fileLinkForAgent } : {}),
        };
        // Someone on a public address gets only what the owner listed, no extras
        // (visitor-turn.ts); their workspace has only skills (workspace.ts). MCP
        // tools below are listed by the owner too, but not the sign-in pair.
        const visitor = isVisitorTurn(rc, row.channels);
        if (visitor) restrictToListedTools(base, canonicalToolIds(row.tool_names ?? []), rc);
        // A chat channel with nobody signed in behind it: the tools that act for
        // a member would only refuse, so they aren't offered (member-only-tools.ts).
        if (channelTurnWithoutMember(rc)) withholdMemberOnlyTools(base);
        // After both cuts on purpose: the directory is offered exactly where
        // agent_run is, so a visitor or a member-less channel turn gets neither.
        withAgentDirectory(base, agentDirectoryForAgent);
        // After the cuts for the same reason: a visitor's turn has lost
        // skill_upsert by now, so it gets no way into a skill's files either.
        withSkillFileTools(base, rc, skillFilesForAgent);
        // After the visitor cut on purpose: a customer on a LINE account open to
        // anyone is a visitor, and handing them to staff is exactly what their
        // turn may need. The tool can only ever pause the chat it is called in.
        if (offersLinePause(rc, row.channels?.line?.enabled === true)) {
          base[LINE_PAUSE_TOOL_ID] = linePauseForAgent;
        }
        const memberTurn = !visitor && Boolean(rc?.get?.("user_id"));
        const visibility = memberTurn && row.skill_names?.includes("ai-visibility") && mcpClientIds.includes("dataforseo");
        if (memberTurn && isProjectManagerSlug(row.slug)) {
          base.ai_visibility_prepare_project = guardToolForAssessment(
            bindToolToAgentSlug(prepareVisibilityTool(env.root, row.slug), row.slug), "ai_visibility_prepare_project",
          );
        }
        if (visibility) {
          base.ai_visibility_project = bindToolToAgentSlug(visibilityStatusTool(env.root, row.slug), row.slug);
          base.ai_visibility_content_plan = bindToolToAgentSlug(visibilityOpportunitiesTool(env.root, row.slug), row.slug);
          base.ai_visibility_save_draft = guardToolForAssessment(
            bindToolToAgentSlug(visibilityDraftTool(env.root, row.slug), row.slug), "ai_visibility_save_draft",
          );
          base.ai_visibility_review = guardToolForAssessment(
            bindToolToAgentSlug(visibilityReviewTool(env.root, row.slug), row.slug), "ai_visibility_review",
          );
        }
        // Added after the visitor cut, like the MCP tools below: the owner
        // listed them by listing the connection tool. Its change tools refuse
        // every turn a member did not start (metaAdsChangeRefusal).
        const metaAdsTools = carriesMetaAds ? await resolveMetaAdsTools(row.slug) : {};
        if (!mcpAuthTools) return callerOriginTools<unknown>({ ...base, ...metaAdsTools }, rc);
        // Whose own older MCP connections the tools may sign in with: the
        // person this turn acts for (docs/security/connection-fallback.md).
        const ownerUserId = connectionPersonFromRequestContext(rc);
        const mcpTools = await resolveMcpToolsForAgents(env, editor, mcpClientIds, ownerUserId, row.slug);
        // Only an authenticated member running the measurement skill can save
        // captures. The provider call uses this agent's own connected tool.
        const capture = visibility && ownerUserId
          ? visibilityTool(mcpTools.dataforseo_api_request, row.slug)
          : undefined;
        return callerOriginTools<unknown>({
          ...base,
          ...(visitor ? {} : mcpAuthTools),
          // row.slug = the acting agent: per-agent MCP auth resolves its own
          // connection row first (clones get no fallback to the source's).
          ...mcpTools,
          ...metaAdsTools,
          ...(capture ? {
            ai_visibility_capture: guardToolForAssessment(capture, "ai_visibility_capture"),
            ai_visibility_measure: guardToolForAssessment(
              bindToolToAgentSlug(visibilityMeasureTool(env.root, row.slug, mcpTools.dataforseo_api_request), row.slug), "ai_visibility_measure",
            ),
          } : {}),
        }, rc);
      };
      (hydratedWithUpdate.__setTools as (tools: unknown) => void)(toolsFn);
      // Throws rather than skipping, like the __setMemory/__setTools guards
      // above: without this hook every turn falls back to the STATIC prompt
      // from storedAgentToRuntimeConfig, which is always the web variant. A
      // silent no-op would put every channel turn back on progress narration
      // and drop the Channel context block, thread id and attachment manifest
      // with it — invisibly, and only in the fleet.
      if (typeof hydratedWithUpdate.__updateInstructions !== "function") {
        throw new Error(
          `Mastra editor fork is missing __updateInstructions for agent ${row.slug}; ` +
            `per-turn context blocks and the channel communication preamble would silently stop reaching the model. Pin @mastra/core or update the runtime to match the new API.`,
        );
      }
      {
        hydratedWithUpdate.__updateInstructions(async ({ requestContext }) => {
          // Publish the caller's configured model to its tools. Tools that
          // make their own model calls (the OCR pair) read this to inherit the
          // agent's CREDENTIAL LANE — a `codex/*` agent bills its tool calls to
          // the same ChatGPT subscription it runs on — while keeping their own
          // model pinned, so transcript quality never depends on who asked.
          // See tools/ocr-lane.ts.
          requestContext?.set?.("agent_model", runModelOf(requestContext, row.slug, row.model));
          // Which agent is running. `phone_call` needs it to find this
          // agent's own Twilio number and TwiML endpoint — a call has to
          // come FROM the right line. The display name rides along so
          // `agent_run` can tell a dispatched child WHO dispatched it (the
          // child's Dispatch context block renders it).
          requestContext?.set?.("agent_slug", row.slug);
          requestContext?.set?.("agent_name", row.name);

          // Read the channel marker up front: it steers which communication
          // preamble the recompose below picks (channel turns get the
          // silent-work / one-reply pacing), and is rendered as the Channel
          // context block further down.
          const channel = readChannelFromRequestContext(
            requestContext?.get?.("channel"),
          );

          // applyStoredOverrides replaces instructions with the stored
          // workflow snapshot only (no runtime preamble). Recompose every
          // turn so communication_rules + per-tool guidance always reach
          // the model and observability traces (do not use row.instructions).
          const baseText = composeSystemPrompt({
            storedInstructions: row.instructions,
            toolSystemPrompts: withRequestConnectionPrompt(
              withMcpAuthPrompt(
                // A visitor's turn doesn't get guidance for tools it isn't offered,
                // or the model tells a stranger it can message every follower.
                // Nor guidance for the member-only tools on a turn without a member.
                composeToolSystemPrompts(
                  isVisitorTurn(requestContext, row.channels)
                    ? visitorListedTools(row.tool_names ?? [])
                    : channelTurnWithoutMember(requestContext)
                      ? withoutMemberOnlyTools(row.tool_names, canonicalToolId)
                      : row.tool_names,
                ),
                row.mcp_client_ids,
              ),
              row.tool_names,
            ),
            channelTurn: channel !== null,
            backgroundTurn: progressRunId(requestContext, row.slug) !== null,
          });
          const parts: string[] = [baseText];

          // Self-service configuration (and the channel setup card beside
          // it) is a web-chat capability, so its guidance rides the same
          // per-turn gate that decides whether the tools are attached at all
          // (the tools function above). Appending it
          // on a channel or scheduled turn would describe tools that are not
          // in that turn's tool list.
          if (readRunSurface(requestContext) === "web") {
            parts.push(SELF_TOOLS_SYSTEM_PROMPT, REQUEST_CHANNEL_SYSTEM_PROMPT, PRESENT_VISUAL_SYSTEM_PROMPT);
            // The connect card's guidance, unless the lane condition (or an
            // explicit attach) already put it in the base prompt above.
            if (!carriesRequestConnectionPrompt(row.tool_names)) {
              parts.push(REQUEST_CONNECTION_SYSTEM_PROMPT);
            }
            // Team → Talent pool → build: rides the talent_offer grant.
            if (scoutsTalent(row.tool_names)) parts.push(TALENT_SCOUTING_SYSTEM_PROMPT);
          }
          // The setup card's guidance rides the same gate as its tool.
          if (connectCardTurn(requestContext)) parts.push(REQUEST_CHANNEL_SYSTEM_PROMPT);

          // Universal runtime-context block. Currently exposes the chat
          // thread id (≡ chat_sessions.id, ≡ Mastra memory thread). Agents
          // reference this to scope per-thread artifacts in their workspace.
          // Normal Mastra memory already recalls the current thread, so this
          // should not be treated as a cue to call agent_thread_fetch.
          const threadId = readStringFromRequestContext(
            requestContext?.get?.("session_id"),
          );
          if (threadId) {
            parts.push(
              `Agent computer context:\n- thread_id: ${threadId} (the current chat session id; use it to scope draft files under the current user's \`workspace/${threadId}/\` directory. Normal memory already includes this chat's history; do not call agent_thread_fetch for ordinary follow-up questions in this same thread.)`,
            );
          }

          // Commands are off (the sandbox was asked for and cannot start):
          // tell the agent, or it will only know that its tools are missing.
          if (commandMode(env) === "closed") {
            parts.push(`Agent computer context:\n${COMMANDS_OFF_NOTE}`);
          }

          // The Agent OS app on a person's own computer: say so, because the
          // product map every agent carries describes Agent OS Cloud and
          // nothing else tells an agent it is somewhere else (edition.ts).
          const edition = editionContext(env.edition ?? "cloud");
          if (edition) parts.push(edition);

          // `/compact` summary, when this thread has one: re-inject the
          // distilled history every turn so it survives past the recall
          // window (the messages it covers are dropped from context by
          // CompactedHistoryFilter). Absent file = nothing appended.
          const compactPaths = compactSummaryPathFor(
            env.root,
            row.slug,
            requestContext,
          );
          if (compactPaths) {
            const compactSummary = await readCompactSummary(compactPaths);
            if (compactSummary) {
              parts.push(compactContextFragment(compactSummary));
            }
          }

          // Channel-originated turns (Lark/LINE DMs and group threads) carry
          // a `channel` requestContext entry instead of the web identity keys
          // — until now nothing surfaced it, so the model could only GUESS
          // whether it was talking to a web user or a channel sender. Surface
          // platform + conversation type + sender identity explicitly; for
          // Lark, additionally resolve the sender's directory profile
          // (display name + email) through the channel app's contact API —
          // best-effort and cached, silently omitted when the app lacks the
          // contact scopes (see lark-user-profile.ts).
          if (channel?.platform === AGENTOS_PLATFORM) {
            parts.push(
              formatAgentOsContextBlock({
                channel,
                instructions: readStringFromRequestContext(requestContext?.get?.(AGENTOS_INSTRUCTIONS_KEY)),
                receivedAt: channelMessageArrivalAt(channel.platform, channel.messageId) ?? Date.now(),
              }),
            );
            // A turn inside a Project: the control plane set `project_id` after
            // checking that everyone asking can read that Project. The pinned
            // Pages and the map are a convenience, so a failure here must never
            // cost the turn.
            const turnProjectId = readStringFromRequestContext(requestContext?.get?.("project_id"));
            if (turnProjectId) {
              const brief = await getProjectIndexStore(env.root)
                .projectBrief({ agentSlug: row.slug, projectId: turnProjectId })
                .catch((err: unknown) => {
                  console.warn(`[projects] brief failed for ${turnProjectId}`, err);
                  return null;
                });
              if (brief) parts.push(brief);
            }
          } else if (channel) {
            const profile =
              channel.platform === "lark" && channel.userId
                ? await resolveLarkSenderProfile({
                    agentSlug: row.slug,
                    openId: channel.userId,
                  })
                : null;
            parts.push(
              formatChannelContextBlock({
                channel,
                senderName: profile?.name ?? null,
                senderEmail: profile?.email ?? null,
                // Noted by the channel handler as the message came in; "now"
                // when the note is gone (restart), which is seconds later at
                // most since this run is the one that message queued.
                receivedAt:
                  channelMessageArrivalAt(channel.platform, channel.messageId) ?? Date.now(),
                // Lark and LINE groups, Slack channels: what the context step
                // did for this mention, noted seconds ago by the channel
                // handler. Nothing is noted for a reply inside a Slack thread.
                groupHistory:
                  (channel.platform === "lark" || channel.platform === "line" || channel.platform === "slack") &&
                  channel.isDM === false
                    ? groupContextStatusFor(channel.messageId)
                    : null,
                // Slack: the agent holds `channel_history` on this turn.
                readsHistory: slackChannelTurn(requestContext) && readsSlackChannels,
                mentioned: channelMessageMentionedAgent(channel.platform, channel.messageId),
                // Lark replies render as live cards unless LARK_LIVE_CARD=off:
                // Markdown and color tags show there, not in plain posts.
                larkCards: liveCardsEnabled(),
                // Where this sender's long-answer pages go: inside the folder
                // their turn may read, so `html_link` accepts the path.
                pageFolder: channelPageFolder(requestContext),
                visitor: isVisitorTurn(requestContext, row.channels),
                webAppOnly: channelTurnWithoutMember(requestContext),
                // WeChat: the agent sends a file itself (chat_send_file).
                sendsFiles: chatSendsFiles(channel.platform),
                // Slack: `ask_user` posts buttons (slack-questions.ts).
                asksWithButtons: (row.tool_names ?? []).includes(ASK_USER_TOOL_ID),
                // Slack: what `slack_bot_post` takes to write here again later.
                threadRef: channel.platform === "slack" ? (channelTurn(requestContext)?.threadId ?? null) : null,
              }),
            );
            // A LINE customer with staff (line-pause.ts): the agent reads the
            // message but sends nothing unless it takes the chat back first.
            // Otherwise the turn says it isn't with staff, so an old hand-over
            // in the history doesn't keep the agent quiet.
            if (channel.platform === "line" && channel.isDM !== false && channel.userId) {
              const handover = activeLinePause(env.root, row.slug, channel.userId);
              parts.push(handover ? lineHandoverNote(handover) : LINE_NOT_WITH_STAFF_NOTE);
            }
          } else if (
            readStringFromRequestContext(requestContext?.get?.("trigger_kind")) ===
            DISPATCH_TRIGGER_KIND
          ) {
            // Agent-dispatched turns (`agent_run`): the caller identity keys
            // ARE forwarded here — the child's tools must resolve the acting
            // user — but nobody pressed send in the web app, so rendering the
            // web block below would tell the agent to address a person who
            // will never see this run. Name the dispatching agent as the
            // sender and the human as the authority instead.
            parts.push(
              formatDispatchContextBlock({
                parentName: readStringFromRequestContext(
                  requestContext?.get?.("agent_run_parent_agent_name"),
                ),
                parentSlug: readStringFromRequestContext(
                  requestContext?.get?.("agent_run_parent_agent"),
                ),
                callerName: readStringFromRequestContext(
                  requestContext?.get?.("caller_name"),
                ),
                callerEmail: readStringFromRequestContext(
                  requestContext?.get?.("caller_email"),
                ),
              }),
            );
          } else {
            // Web-app turns: surface WHO pressed send — the counterpart of the
            // channel block above. `caller_email`/`caller_name` are set by the
            // control plane chat route and are always the CALLER's identity;
            // `user_email` must not be rendered here (on shared threads it is
            // the owner's email — the workspace-folder key, not the sender).
            // Lanes that don't set the caller keys (tickets, schedules,
            // copilotkit) render no block, same as before.
            const webBlock = formatWebContextBlock({
              callerName: readStringFromRequestContext(
                requestContext?.get?.("caller_name"),
              ),
              callerEmail: readStringFromRequestContext(
                requestContext?.get?.("caller_email"),
              ),
              callerUserId: readStringFromRequestContext(
                requestContext?.get?.("user_id"),
              ),
              ownerUserId: readStringFromRequestContext(
                requestContext?.get?.("owner_user_id"),
              ),
              ownerName: readStringFromRequestContext(
                requestContext?.get?.("owner_name"),
              ),
              ownerEmail: readStringFromRequestContext(
                requestContext?.get?.("owner_email"),
              ),
              agentOwnerKind: readStringFromRequestContext(
                requestContext?.get?.("agent_owner_kind"),
              ),
              agentOwnerName: readStringFromRequestContext(
                requestContext?.get?.("agent_owner_name"),
              ),
              agentOwnerEmail: readStringFromRequestContext(
                requestContext?.get?.("agent_owner_email"),
              ),
            });
            if (webBlock) parts.push(webBlock);
          }

          // Surface the per-turn attachment manifest so the model can see
          // exactly which files are in scope (across the whole thread, not
          // just the latest message). Without this the agent has to guess —
          // typically by passing `attachmentIndex: 0` to gpt_ocr — and
          // can silently OCR the wrong file when older attachments are
          // still pinned to the thread.
          //
          // Before formatting, stage attachments onto disk. Drive download
          // URLs require auth, so skills and shell commands must read staged
          // workspace-relative paths — not curl those URLs. `stageThreadAttachments` is idempotent
          // (skips re-downloading existing files) and downgrades to a
          // skipped-reason on failure so the manifest still renders.
          const rawAttachments = readRawAttachmentRecords(
            requestContext?.get?.("attachments"),
          );
          let attachmentsForManifest = rawAttachments;
          if (rawAttachments.length > 0) {
            try {
              const userIdentifier =
                readStringFromRequestContext(
                  requestContext?.get?.("user_email"),
                ) ??
                readStringFromRequestContext(
                  requestContext?.get?.("user_id"),
                );
              const staged = await stageThreadAttachments({
                env,
                slug: row.slug,
                userIdentifier,
                threadId,
                attachments: rawAttachments,
              });
              if (staged.length > 0) {
                attachmentsForManifest = staged;
                requestContext?.set?.("attachments", staged);
              }
            } catch (error) {
              // Staging is best-effort: a single bad file should not break
              // the turn. Log and fall back to the unaugmented manifest.
              console.warn(
                `[attachment-staging] stage_failed slug=${row.slug} thread_id=${threadId ?? "(none)"} reason=${(error as Error).message}`,
              );
            }
          }
          const attachmentManifest = formatAttachmentManifest(
            readAttachmentsFromRequestContext(attachmentsForManifest),
            pickOcrToolId(row.tool_names),
          );
          if (attachmentManifest) {
            parts.push(attachmentManifest);
            parts.push(
              "Workspace conventions for this thread: long tool outputs (e.g. GPT OCR transcripts) may be written under `attachments/<drive_object_id>/` next to the raw file so they survive across turns. Save your own deliverables under `outputs/`. Read attachment files via relative paths — never curl the drive_object_id URL from a sandbox command.",
            );
          }

          // Leader-only: workflow-delegation fragment. The display name is
          // localized, so detect the Leader by the admin tools that only the
          // coordinator seed receives instead of by `row.name`.
          if (isLeaderAgent(row)) {
            const delegation = readDelegationFromRequestContext(
              requestContext?.get?.("delegation"),
            );
            if (delegation) {
              const slugsLine =
                delegation.target_agent_slugs.length > 0
                  ? `Mentioned agents (requestContext.delegation.target_agent_slugs): ${delegation.target_agent_slugs
                      .map((s) => `@${s}`)
                      .join(", ")}.`
                  : "No agents were @-mentioned yet — ask the user which agent(s) should own this workflow before mutating anything.";
              parts.push(LEADER_WORKFLOW_DELEGATION_INSTRUCTIONS, slugsLine);
            }
          }

          return parts.filter((part) => part.length > 0).join("\n\n");
        });
      }

      // Wire per-agent messaging channels (e.g. Lark WebSocket). Like memory
      // and tools, `applyStoredOverrides` does NOT carry channels across the
      // editor fork, so we attach an AgentChannels to the FINAL fork here.
      // `mastra.addAgent()` then calls `channels.initialize()`, which opens the
      // gateway WebSocket. Skipped when the agent has no active channels or the
      // platform's creds aren't present yet (`channelConfig` — resolved up at
      // the tool merge so it can also gate `progress_update` — is undefined).
      if (channelConfig) {
        const channelHooks = hydrated as unknown as {
          setChannels?: (channels: AgentChannels) => void;
        };
        if (typeof channelHooks.setChannels !== "function") {
          throw new Error(
            `Mastra agent ${row.slug} is missing setChannels; cannot wire messaging channels. ` +
              `Pin @mastra/core or update the runtime to match the new API.`,
          );
        }
        channelHooks.setChannels(new AgentChannels(channelConfig));
      }

      // Register in the shared map so other agents' subagent closures can
      // resolve this one at request time (order-independent — see `built`).
      built.set(row.slug, hydrated);
    }),
  );
  return built;
}

function isLeaderAgent(row: Pick<RuntimeAgentConfig, "tool_names">): boolean {
  return LEADER_ADMIN_TOOL_SENTINELS.every((tool) =>
    row.tool_names.includes(tool),
  );
}

/**
 * Compose the final `systemPrompt` passed to `new Agent({ instructions })`.
 * Layered top-to-bottom: runtime communication preamble → agent's stored
 * instructions → per-tool guidance auto-injected based on attached tool_names.
 */
/**
 * Append the in-chat MCP authorization guidance for agents that carry MCP
 * clients — their auth tools (mcp_auth_setup/confirm) are auto-attached in
 * buildAgents, so the guidance must ride the same condition, not tool_names.
 */
function withMcpAuthPrompt(
  toolSystemPrompts: string | null,
  mcpClientIds: string[] | null | undefined,
): string | null {
  if (!mcpClientIds || mcpClientIds.length === 0) return toolSystemPrompts;
  return [toolSystemPrompts, MCP_AUTH_SYSTEM_PROMPT].filter(Boolean).join("\n\n");
}

/**
 * Append the in-chat connect-card guidance for agents whose tools imply a
 * connection lane — `request_connection` is auto-attached in buildAgents on
 * the SAME lane condition, so the guidance must ride it too, not tool_names
 * (which never lists the id for auto-attached agents).
 */
/**
 * Does the base prompt already carry the connect-card guidance — through the
 * lane condition below, or an explicit `tool_names` attach? The web-turn
 * append checks this so the fragment never appears twice.
 */
export function carriesRequestConnectionPrompt(toolNames: string[] | null | undefined): boolean {
  return (
    connectionLaneIdsForTools(toolNames).length > 0 ||
    Boolean(toolNames?.includes(REQUEST_CONNECTION_TOOL_ID))
  );
}

/**
 * Does this agent build agents? `agent_create` is the Agent Manager's mark —
 * the Project Manager and the Lark specialist read the roster with
 * `agent_list` but never hire. Agents that build get `talent_offer` and the
 * scouting guidance on web turns, so asked to find someone they look in the
 * Talent pool before building. Exported for tests.
 */
export function scoutsTalent(toolNames: string[] | null | undefined): boolean {
  return Boolean(toolNames?.includes(AGENT_CREATE_TOOL_ID));
}

function withRequestConnectionPrompt(
  toolSystemPrompts: string | null,
  toolNames: string[] | null | undefined,
): string | null {
  if (connectionLaneIdsForTools(toolNames).length === 0) return toolSystemPrompts;
  // An explicit tool_names attach already emitted the fragment via
  // composeToolSystemPrompts — don't repeat it.
  if (toolNames?.includes(REQUEST_CONNECTION_TOOL_ID)) return toolSystemPrompts;
  return [toolSystemPrompts, REQUEST_CONNECTION_SYSTEM_PROMPT]
    .filter(Boolean)
    .join("\n\n");
}

export function composeSystemPrompt(input: {
  storedInstructions: string;
  toolSystemPrompts: string | null;
  /**
   * True when the current turn arrived through a messaging channel
   * (`requestContext.channel` is set). Swaps the web progress-narration
   * preamble for the channel one (silent work, one reply per turn). Only
   * the per-turn `__updateInstructions` recompose can know this; the
   * static compose in `storedAgentToRuntimeConfig` always uses the web
   * variant, which is fine because the per-turn recompose overrides it
   * before any model call.
   */
  channelTurn?: boolean;
  /** Durable background delivery: task, scheduled, discussion and dispatch runs. */
  backgroundTurn?: boolean;
}): string {
  const parts = [
    input.channelTurn
      ? RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS
      : input.backgroundTurn
        ? RUNTIME_BACKGROUND_COMMUNICATION_INSTRUCTIONS
        : RUNTIME_COMMUNICATION_INSTRUCTIONS,
    withoutRetiredSeedLines(input.storedInstructions),
  ];
  if (input.toolSystemPrompts) parts.push(input.toolSystemPrompts);
  parts.push(TEMPORARY_ACCESS_SYSTEM_PROMPT, CONVERSATIONAL_CONFIRMATION_INSTRUCTIONS);
  return parts.filter((part) => part.length > 0).join("\n\n");
}

async function seedEditorAgents(
  env: RuntimeEnv,
  editor: MastraEditor,
  storage: MastraCompositeStore,
): Promise<void> {
  const existing = await listStoredAgents(editor);
  if (existing.length > 0) return;

  const agentsStore = await storage.getStore("agents");
  if (!agentsStore) throw new Error("agents storage domain is unavailable");

  const rows = await loadAgentRows(env.root, env.defaultModel);
  for (const row of rows) {
    const id = normalizeSlug(row.slug);
    await editor.agent.create({
      id,
      name: row.name,
      description: row.description ?? undefined,
      instructions: row.instructions,
      model: modelStringToConfig(row.model || env.defaultModel),
      tools: namesToConfig(canonicalToolIds(row.tool_names ?? [])),
      mcpClients: mcpClientRefsToConfig([]),
      skillsFormat: "xml",
      metadata: { source: "agents.json" },
    });
    // editor.agent.create() inserts the thin record + version 1 but leaves
    // activeVersionId null. applyStoredOverrides ignores stored configs that
    // have no active version, so wire it up now or the agent silently runs
    // without any of its persisted overrides.
    const v1 = await agentsStore.getLatestVersion(id);
    await editor.agent.update({
      id,
      activeVersionId: v1?.id,
      status: "published",
      metadata: {
        source: "agents.json",
        publishedVersionId: v1?.id,
        publishedAt: new Date().toISOString(),
      },
    });
  }
}

/**
 * Heal stored release state on boot:
 *
 *   - Agents seeded by older runtimes that left `activeVersionId` null.
 *     Without an active version, applyStoredOverrides refuses to apply the
 *     stored snapshot ("requestedPublished && !storedConfig.activeVersionId"),
 *     which means the agent silently runs as a bare code agent — no tools, no
 *     MCP clients, no skills.
 *   - Legacy `draft` agents. The draft lifecycle is gone (an agent is live as
 *     soon as it is saved), so a stored draft is promoted to `published` on
 *     the version it was already running; nothing else about it changes.
 *   - Published agents missing the `publishedVersionId` release pointer.
 *
 * One bad row must not take the boot down with it: each agent is healed on
 * its own and a failure is logged, not thrown.
 */
async function healAgentReleaseState(
  editor: MastraEditor,
  storage: MastraCompositeStore,
): Promise<void> {
  const agentsStore = await storage.getStore("agents");
  if (!agentsStore) return;
  const stored = await listStoredAgents(editor);
  for (const agent of stored) {
    try {
      const latest = await agentsStore.getLatestVersion(agent.id);
      const activeVersionId = agent.activeVersionId ?? latest?.id;
      if (!activeVersionId) continue;
      const metadata = releaseMetadata(agent.metadata);
      const legacyDraft = (agent.status as string) === "draft";
      const status = legacyDraft ? "published" : agent.status;
      const needsReleasePointer = status === "published" && !metadata.publishedVersionId;
      if (agent.activeVersionId && !legacyDraft && !needsReleasePointer) continue;
      await editor.agent.update({
        id: agent.id,
        activeVersionId,
        status,
        metadata: {
          ...metadata,
          ...(status === "published"
            ? {
                // A promoted draft goes live on what it was running (its
                // latest save), not on whatever an earlier publish pointed at.
                publishedVersionId: legacyDraft
                  ? activeVersionId
                  : (metadata.publishedVersionId ?? activeVersionId),
                publishedAt: metadata.publishedAt ?? new Date().toISOString(),
              }
            : {}),
        },
      });
      if (legacyDraft) {
        console.info(`[agents] promoted legacy draft agent ${agent.id} to published`);
      }
    } catch (error) {
      console.warn(
        `[agents] failed to heal release state for agent ${agent.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}

async function loadRuntimeAgentRows(editor: MastraEditor): Promise<RuntimeAgentConfig[]> {
  // Every published agent is built and registered; archived agents stay
  // unloaded. Legacy `draft` rows were promoted by `healAgentReleaseState`
  // before this runs, so `published` is the whole live fleet.
  const { agents } = await editor.agent.listResolved({
    perPage: false,
    status: "published",
    orderBy: { field: "createdAt", direction: "ASC" },
  });
  return agents.map((agent) => storedAgentToRuntimeConfig(agent));
}

async function listStoredAgents(editor: MastraEditor): Promise<StorageResolvedAgentType[]> {
  // Every stored record regardless of status — this is the editor's view and
  // the boot heal's input, so it still lists legacy `draft` rows (promoted on
  // boot) next to the two states the runtime writes.
  const statuses = ["published", "draft", "archived"] as const;
  const results = await Promise.all(
    statuses.map((status) =>
      editor.agent.listResolved({
        perPage: false,
        status,
        orderBy: { field: "createdAt", direction: "ASC" },
      }),
    ),
  );
  return results.flatMap((result) => result.agents);
}

/**
 * One agent's stored record, resolved the same way `listStoredAgents` resolves
 * each of its rows (the active snapshot merged over the thin record), read by
 * id — not by listing every agent and picking one, which is what this did
 * before and what every save, restore and delete paid three times over.
 */
export async function findStoredAgent(
  state: Pick<RuntimeState, "storage">,
  slug: string,
): Promise<StorageResolvedAgentType | null> {
  const agentsStore = await state.storage.getStore("agents");
  if (!agentsStore) return null;
  return (await agentsStore.getByIdResolved(slug)) ?? null;
}

function storedAgentToRuntimeConfig(
  agent: StorageResolvedAgentType,
  defaultModel = "openai/gpt-6.1-terra",
  version?: AgentVersionInternal,
): RuntimeAgentConfig {
  const source = version?.snapshot ?? agent;
  const metadata = releaseMetadata(agent.metadata);
  const activeVersionId = agent.activeVersionId ?? null;
  // A legacy `draft` row (not yet promoted by the boot heal) reads as live —
  // that is what it always was on the runtime.
  const status: RuntimeAgentConfig["status"] = agent.status === "archived" ? "archived" : "published";
  const publishedVersionId =
    metadata.publishedVersionId ?? (status === "published" ? activeVersionId : null);
  const storedInstructions = instructionsToString(source.instructions);
  // Canonical ids: a row stored before a tool rename reads as the new ids
  // everywhere above storage — build, editor reads, save validation.
  // Bundles read whole (bundles.ts): a row saved holding part of one — before
  // bundles existed, or before a tool joined its bundle — builds, lists and
  // validates as carrying all of it, so it needs no backfill.
  const { tools: tool_names, skills: skill_names } = expandBundles({
    tools: canonicalToolIds(keysFromConditionalRecord(source.tools)),
    skills: keysFromConditionalRecord(source.skills),
  });
  const mcp_client_ids = keysFromConditionalRecord(source.mcpClients);
  const toolSystemPrompts = withRequestConnectionPrompt(
    withMcpAuthPrompt(composeToolSystemPrompts(tool_names), mcp_client_ids),
    tool_names,
  );
  const systemPrompt = composeSystemPrompt({
    storedInstructions,
    toolSystemPrompts,
  });
  return {
    id: agent.id,
    slug: agent.id,
    name: source.name,
    description: source.description ?? null,
    instructions: storedInstructions,
    communicationRules: RUNTIME_COMMUNICATION_INSTRUCTIONS,
    systemPrompt,
    model: modelConfigToString(source.model, defaultModel),
    tool_names,
    mcp_client_ids,
    skill_names,
    subagent_slugs: keysFromConditionalRecord(source.agents),
    channels: channelsFromMetadata(metadata),
    assessments: assessmentsFromMetadata(metadata),
    skillsFormat: source.skillsFormat ?? "xml",
    status,
    activeVersionId,
    publishedVersionId,
  };
}

/**
 * Editor read: the config as the ACTIVE version row stores it. The active
 * version is what runs, so editor reads and the live build describe the same
 * snapshot; the version row is read explicitly (rather than trusting the
 * resolved record alone) because list fields — subagent delegations in
 * particular — must round-trip through the snapshot a save echoes back.
 */
async function storedAgentToRuntimeConfigWithVersion(
  state: RuntimeState,
  agent: StorageResolvedAgentType,
): Promise<RuntimeAgentConfig> {
  const active = agent.activeVersionId
    ? await getAgentVersionInternal(state, agent.id, agent.activeVersionId, agentVersionHelpers, agent).catch(() => null)
    : null;
  const config = storedAgentToRuntimeConfig(agent, state.env.defaultModel, active ?? undefined);
  await stampVersionInfo(state, config, active);
  return config;
}

function instructionsToString(value: StorageAgentSnapshotType["instructions"] | undefined): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .map((block) => ("content" in block && typeof block.content === "string" ? block.content : ""))
    .filter(Boolean)
    .join("\n\n");
}

function modelStringToConfig(value: string): StorageModelConfig {
  const [provider, ...nameParts] = value.split("/");
  const name = nameParts.join("/");
  if (provider && name) return { provider, name };
  return { provider: "custom", name: value };
}

function modelConfigToString(
  value: StorageConditionalField<StorageModelConfig> | undefined,
  fallback: string,
): string {
  const config = Array.isArray(value) ? value[0]?.value : value;
  if (!config) return fallback;
  return `${config.provider}/${config.name}`;
}

function namesToConfig<TConfig extends StorageToolConfig | StorageSkillConfig = StorageToolConfig>(
  names: string[],
): Record<string, TConfig> {
  return Object.fromEntries(
    names
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => [name, {} as TConfig]),
  );
}

function mcpClientRefsToConfig(
  names: string[],
): Record<string, StorageMCPClientToolsConfig> {
  return Object.fromEntries(
    names
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => [name, { tools: {} } satisfies StorageMCPClientToolsConfig]),
  );
}

function keysFromConditionalRecord<T>(
  value: StorageConditionalField<Record<string, T>> | undefined,
): string[] {
  const record = Array.isArray(value) ? value[0]?.value : value;
  return record ? Object.keys(record) : [];
}

type ReleaseMetadata = Record<string, unknown> & {
  publishedVersionId?: string;
  publishedAt?: string;
};

function releaseMetadata(value: unknown): ReleaseMetadata {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

/** Newest-first run history kept per agent; older runs fall off. */
const MAX_ASSESSMENT_RUNS = 5;
/** Saved regression tests kept per agent (keyed by name; oldest evicted). */
const MAX_ASSESSMENT_TESTS = 12;
/** Run-history prompts/criteria are display evidence — store them truncated. */
const ASSESSMENT_RUN_TEXT_CAP = 600;
/** Saved-test prompts replay verbatim, so they may not be truncated — reject instead. */
export const ASSESSMENT_TEST_PROMPT_CAP = 4000;

/** Parse the stored `metadata.assessments` blob into typed AgentAssessments. */
function assessmentsFromMetadata(metadata: ReleaseMetadata): AgentAssessments | undefined {
  const raw = metadata.assessments;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const runs: AgentAssessmentRun[] = (Array.isArray(record.runs) ? record.runs : [])
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item),
    )
    .flatMap((item) => {
      if (
        typeof item.at !== "string" ||
        typeof item.thread_id !== "string" ||
        typeof item.prompt !== "string" ||
        typeof item.by !== "string"
      ) {
        return [];
      }
      return [
        {
          at: item.at,
          thread_id: item.thread_id,
          prompt: item.prompt,
          criteria: typeof item.criteria === "string" ? item.criteria : null,
          by: item.by,
          ...(typeof item.test_name === "string" ? { test_name: item.test_name } : {}),
          ...(item.allow_side_effects === true ? { allow_side_effects: true } : {}),
        },
      ];
    });
  const tests: AgentAssessmentTest[] = (Array.isArray(record.tests) ? record.tests : [])
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item),
    )
    .flatMap((item) => {
      if (typeof item.name !== "string" || typeof item.prompt !== "string") return [];
      return [
        {
          name: item.name,
          prompt: item.prompt,
          criteria: typeof item.criteria === "string" ? item.criteria : null,
          updated_at: typeof item.updated_at === "string" ? item.updated_at : "",
        },
      ];
    });
  if (runs.length === 0 && tests.length === 0) return undefined;
  return { runs, tests };
}

function truncateAssessmentText(value: string, cap: number): string {
  return value.length > cap ? `${value.slice(0, cap)}…` : value;
}

/**
 * Stamp a finished assessment run — and optionally save/overwrite a named
 * regression test — on an agent's metadata. Metadata-only update on the same
 * lane as channel toggles: no version row, no agent reload (nothing behavioral
 * changes; readers re-parse metadata on the next editor read).
 */
export async function recordAgentAssessment(
  state: RuntimeState,
  slugInput: string,
  input: {
    run?: Omit<AgentAssessmentRun, "prompt" | "criteria"> & {
      prompt: string;
      criteria: string | null;
    };
    saveTest?: { name: string; prompt: string; criteria: string | null };
  },
): Promise<AgentAssessments> {
  const slug = normalizeSlug(slugInput);
  const stored = await findStoredAgent(state, slug);
  if (!stored) throw new Error(`agent ${slug} not found`);
  const metadata = releaseMetadata(stored.metadata);
  const current = assessmentsFromMetadata(metadata) ?? { runs: [], tests: [] };

  const runs = input.run
    ? [
        {
          ...input.run,
          prompt: truncateAssessmentText(input.run.prompt, ASSESSMENT_RUN_TEXT_CAP),
          criteria:
            input.run.criteria === null
              ? null
              : truncateAssessmentText(input.run.criteria, ASSESSMENT_RUN_TEXT_CAP),
        },
        ...current.runs,
      ].slice(0, MAX_ASSESSMENT_RUNS)
    : current.runs;

  let tests = current.tests;
  if (input.saveTest) {
    const name = input.saveTest.name.trim();
    if (!name || name.length > 60) {
      throw new Error("saved test names must be 1–60 characters");
    }
    if (input.saveTest.prompt.length > ASSESSMENT_TEST_PROMPT_CAP) {
      throw new Error(
        `saved test prompts replay verbatim and are capped at ${ASSESSMENT_TEST_PROMPT_CAP} characters — shorten the prompt (move bulky fixtures into the test attachments or the agent's skill instead)`,
      );
    }
    const entry: AgentAssessmentTest = {
      name,
      prompt: input.saveTest.prompt,
      criteria: input.saveTest.criteria,
      updated_at: new Date().toISOString(),
    };
    // Re-saving a name updates in place; new names append (oldest evicted).
    const others = current.tests.filter((test) => test.name !== name);
    tests = [...others, entry].slice(-MAX_ASSESSMENT_TESTS);
  }

  const next: AgentAssessments = { runs, tests };
  await state.editor.agent.update({
    id: slug,
    activeVersionId: stored.activeVersionId ?? undefined,
    status: stored.status,
    metadata: { ...metadata, assessments: next },
  });
  return next;
}

/**
 * A stored LINE or iMessage record's `visitorCommands`: present only when it
 * is on and the line is open to anyone, the one case it means anything in.
 */
function visitorCommandsFromRecord(record: Record<string, unknown>): { visitorCommands?: true } {
  return record.dmPolicy === "open" && record.visitorCommands === true ? { visitorCommands: true } : {};
}

/** Parse the stored `metadata.channels` blob into a typed AgentChannelConfig. */
function channelsFromMetadata(metadata: ReleaseMetadata): AgentChannelConfig | undefined {
  const raw = metadata.channels;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const channels: AgentChannelConfig = {};
  const larkRaw = (raw as Record<string, unknown>).lark;
  if (larkRaw && typeof larkRaw === "object" && !Array.isArray(larkRaw)) {
    channels.lark = { enabled: Boolean((larkRaw as Record<string, unknown>).enabled) };
  }
  const lineRaw = (raw as Record<string, unknown>).line;
  if (lineRaw && typeof lineRaw === "object" && !Array.isArray(lineRaw)) {
    const record = lineRaw as Record<string, unknown>;
    channels.line = {
      enabled: Boolean(record.enabled),
      dmPolicy: record.dmPolicy === "open" ? "open" : "paired",
      ...visitorCommandsFromRecord(record),
      ...(record.groups === true ? { groups: true } : {}),
    };
  }
  const imessageRaw = (raw as Record<string, unknown>).imessage;
  if (imessageRaw && typeof imessageRaw === "object" && !Array.isArray(imessageRaw)) {
    const record = imessageRaw as Record<string, unknown>;
    channels.imessage = {
      enabled: Boolean(record.enabled),
      dmPolicy: record.dmPolicy === "open" ? "open" : "paired",
      ...visitorCommandsFromRecord(record),
    };
  }
  const discordRaw = (raw as Record<string, unknown>).discord;
  if (discordRaw && typeof discordRaw === "object" && !Array.isArray(discordRaw)) {
    channels.discord = { enabled: Boolean((discordRaw as Record<string, unknown>).enabled) };
  }
  const wechatRaw = (raw as Record<string, unknown>).wechat;
  if (wechatRaw && typeof wechatRaw === "object" && !Array.isArray(wechatRaw)) {
    channels.wechat = { enabled: Boolean((wechatRaw as Record<string, unknown>).enabled) };
  }
  const emailRaw = (raw as Record<string, unknown>).email;
  if (emailRaw && typeof emailRaw === "object" && !Array.isArray(emailRaw)) {
    channels.email = { enabled: Boolean((emailRaw as Record<string, unknown>).enabled) };
  }
  const slackRaw = (raw as Record<string, unknown>).slack;
  if (slackRaw && typeof slackRaw === "object" && !Array.isArray(slackRaw)) {
    channels.slack = {
      enabled: Boolean((slackRaw as Record<string, unknown>).enabled),
      ...((slackRaw as Record<string, unknown>).channelMessages === false ? { channelMessages: false } : {}),
    };
  }
  const teamsRaw = (raw as Record<string, unknown>).teams;
  if (teamsRaw && typeof teamsRaw === "object" && !Array.isArray(teamsRaw)) {
    channels.teams = { enabled: Boolean((teamsRaw as Record<string, unknown>).enabled) };
  }
  return Object.keys(channels).length > 0 ? channels : undefined;
}

/**
 * Set one platform's channel config without clobbering the others. Reads the
 * agent's current `metadata.channels`, shallow-merges the patch at the platform
 * key, and persists via `upsertEditorAgent` (which reloads agents → rebuilds the
 * adapters). Used by every channel connect/disconnect path so toggling one
 * platform never drops another platform's config. A function patch is given
 * the current config, for a setting that depends on what is stored.
 */
export async function setAgentChannel(
  state: RuntimeState,
  slug: string,
  patch: Partial<AgentChannelConfig> | ((current: AgentChannelConfig) => Partial<AgentChannelConfig>),
): Promise<void> {
  const stored = await findStoredAgent(state, slug);
  const current = stored ? channelsFromMetadata(releaseMetadata(stored.metadata)) ?? {} : {};
  const next = typeof patch === "function" ? patch(current) : patch;
  await upsertEditorAgent(state, { slug, channels: { ...current, ...next } });
}

function metadataString(value: ReleaseMetadata, key: keyof ReleaseMetadata): string | undefined {
  const raw = value[key];
  return typeof raw === "string" && raw ? raw : undefined;
}

function hasAgentSnapshotInput(input: Partial<RuntimeAgentConfig>): boolean {
  return [
    "name",
    "description",
    "instructions",
    "model",
    "tool_names",
    "mcp_client_ids",
    "skill_names",
    "subagent_slugs",
    "skillsFormat",
  ].some((key) => Object.prototype.hasOwnProperty.call(input, key));
}

async function editableSnapshotForAgent(
  state: RuntimeState,
  agent: StorageResolvedAgentType,
): Promise<StorageAgentSnapshotType> {
  const active = agent.activeVersionId
    ? await getAgentVersionInternal(state, agent.id, agent.activeVersionId, agentVersionHelpers, agent).catch(() => null)
    : null;
  return active?.snapshot ?? agent;
}


function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function normalizeOptionalString(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function normalizeSlug(value: string): string {
  return value.trim().toLowerCase();
}
