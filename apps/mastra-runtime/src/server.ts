// Side-effect import FIRST: installs a streaming-aware retrying global `fetch`
// that survives a flaky egress (a black-holed connection is retried
// on a fresh one). See outbound-retry-fetch.ts for the measured evidence.
import "./outbound-retry-fetch.js";
import { registerTiktokPostFormRoutes } from "./tiktok-post-forms.js";

// Second side-effect import: initializes Sentry when SENTRY_DSN is set (no-op
// otherwise). After the fetch shim so retried requests report as one error.
import { captureRuntimeError, captureRuntimeMessage } from "./sentry.js";
import { parseVersionEditor, type VersionEditor } from "./agent-version-editor.js";


import { serve } from "@hono/node-server";
import { MastraServer, type HonoApp, type HonoBindings, type HonoVariables } from "@mastra/hono";
import type { MastraDBMessage, StorageThreadType } from "@mastra/core/memory";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { audioInputRoutes } from "./audio-input.js";
import {
  CLI_SIGN_IN_ACTIONS,
  CLI_SIGN_IN_KINDS,
  CliSignInError,
  cliSignIn,
  listGithubRepositories,
} from "./cli-signin.js";
import { codingThreadRoutes } from "./coding-thread-info.js";
import {
  claudeApiKeyFor,
  claudeApiRelayRoute,
  claudeApiRelayUrl,
  isClaudeApiPath,
  startClaudeApiRelay,
} from "./claude-api-relay.js";
import { codingActivityRoutes } from "./coding-activity-store.js";
import { ClaudeCodeCommandsError, listClaudeCodeCommands } from "./claude-code-commands.js";
import { readClaudePlanUsage } from "./claude-code-usage.js";
import { threadForkRoutes } from "./thread-fork.js";
import { threadHistoryWithoutToolFileBytes } from "./thread-history-trim.js";
import { dataDeletionRoutes } from "./data-deletion-routes.js";
import { initSharedKeyAccess, sharedKeyAccessRoutes } from "./shared-key-access.js";
import { browserSignInSiteRoutes } from "./browser-signin-sites-routes.js";
import { initInstagramTokens } from "./tools/instagram-token.js";
import { sharedKeyUsable } from "./shared-key-policy.js";
import { addLibraryVoice, listVoices, VoiceApiError } from "./tools/voice.js";

import {
  createRuntimeState,
  deleteEditorAgent,
  readResourceWorkingMemory,
  getAgentVersion,
  listAgentVersions,
  getEditorAgent,
  agentSummary,
  judgeLanguageModel,
  listEditorAgents,
  recordAgentAssessment,
  reloadAgents,
  restoreAgentVersion,
  setAgentChannel,
  upsertEditorAgent,
  type AgentAssessmentRun,
  type RuntimeAgentConfig,
  type RuntimeState,
} from "./agents.js";
import {
  addEvalTest,
  deleteEvalDataset,
  getEvalRun,
  listEvalRuns,
  listEvalTests,
  normalizeEvalTest,
  removeEvalTest,
  startEvalRun,
  startRealEvalRun,
  cancelEvalRun,
  EVAL_MODEL_PATTERN,
  updateEvalTest,
  type EvalTestInput,
} from "./evals.js";
import { AGENTOS_PLATFORM } from "./agentos-adapter.js";
import { agentosTurns } from "./agentos-turns.js";
import { getLarkConnectError, isLarkConnectRetrying, larkSecretKeys, reconnectLarkChannel } from "./channels.js";
import { safeErrorForLog } from "./lark-connect-error.js";
import { commandMode, commandSandboxStatus } from "./command-sandbox.js";
import { VISITOR_COMMANDS_NEED_SANDBOX } from "./visitor-turn.js";
import { hasGatewaySecret, healthBody } from "./gateway-auth.js";
import { fetchLarkBotInfo } from "./lark-bot-info.js";
import { fetchLarkGroupAccess } from "./lark-group-access.js";
import { migrateLegacyLarkStore } from "./lark-store.js";
import {
  clearLarkRegistration,
  getLarkRegistration,
  startLarkRegistration,
} from "./lark-register.js";
import { getDiscordConnectError } from "./discord-gateway.js";
import { getWechatConnectError } from "./wechat-adapter.js";
import {
  disconnectWechatChannel,
  getWechatRegistration,
  startWechatLogin,
  submitWechatVerifyCode,
} from "./wechat-register.js";
import {
  DiscordCredentialError,
  disconnectDiscordChannel,
  registerDiscordChannel,
} from "./discord-register.js";
import {
  disconnectImessageChannel,
  PhotonContactError,
  PhotonCredentialError,
  registerImessageChannel,
  registerImessageContact,
  updateImessageDmPolicy,
} from "./imessage-register.js";
import { disconnectEmailChannel, EmailCredentialError, registerEmailChannel } from "./email-register.js";
import {
  disconnectLineChannel,
  lineBotInfoForAgent,
  registerLineChannel,
  updateLineDmPolicy,
} from "./line-register.js";
import { registerSlackSocketChannel, disconnectSlackSocketChannel } from "./slack-socket.js";
import { slackBotInfoForAgent } from "./slack-bot-info.js";
import {
  clearSlackConfig,
  saveSlackConfig,
  slackConfigStatus,
  workspaceSlackConfigStatus,
  SlackConfigError,
  type SlackConfigScope,
} from "./slack-config.js";
import {
  completeSlackOAuth,
  disconnectSlackChannel,
  registerSlackChannel,
  slackAgentStatus,
  SlackRegisterError,
  updateSlackChannelMessages,
} from "./slack-register.js";
import {
  completeSlackAccessOAuth,
  disconnectSlackAccess,
  registerSlackAccess,
  slackAccessStatus,
} from "./slack-access.js";
import {
  disconnectTeamsChannel,
  registerTeamsChannel,
  TeamsCredentialError,
  type TeamsAppType,
} from "./teams-register.js";
import {
  detectSkillBundleCommonRoot,
  isAdminAgentSlug,
  isSkillBundleJunkEntry,
  loadEnv,
  normalizeSkillBundleEntryPath,
  sanitizeWorkspaceSegment,
  tenantSharedSkillsPath,
  SKILL_BUNDLE_ALLOWED_EXTENSIONS,
  SKILL_BUNDLE_MAX_COMPRESSED_BYTES,
  SKILL_BUNDLE_MAX_FILES,
  SKILL_BUNDLE_MAX_UNCOMPRESSED_BYTES,
  type SkillBundleFile,
} from "./config.js";
import { adoptMovedRoot } from "./root-move.js";
import {
  agentsAttachedToSkill,
  deleteEditorSkill,
  getEditorSkillResolved,
  getEditorSkillVersion,
  importTenantSkillsFromDisk,
  isAutoAttachedSkillId,
  listEditorSkillVersions,
  listEditorSkills,
  materializeAttachedSkillsForAgent,
  normalizeSkillId,
  publishEditorSkillBundle,
  restoreEditorSkillVersion,
  summarizeEditorSkill,
  upsertEditorSkill,
} from "./skill-editor.js";
import { retireOlderVolumeCodex } from "./builtin-cli-codex.js";
import { seedBuiltInCliSkills } from "./builtin-cli-skills.js";
import {
  ensureDefaultTenantSkillsInEditor,
  isBakedDefaultSkill,
} from "./skill-bootstrap.js";
import {
  SkillFileError,
  editEditorSkillFile,
  listEditorSkillFiles,
  readEditorSkillFile,
} from "./skill-files.js";
import {
  installAgentPlugin,
  listInstalledAgentPlugins,
  unpackAgentPluginArchive,
  uninstallAgentPlugin,
  PLUGIN_BUNDLE_MAX_COMPRESSED_BYTES,
} from "./agent-plugins.js";
import { reportSkillEvent } from "./skill-events.js";
import { listAgentWorkspaceTree } from "./workspace-tree.js";
import { unzipSync } from "fflate";
import {
  applyRuntimeSecretsToEnv,
  holdRuntimeSecretStore,
  listRuntimeSecretStatuses,
  loadRuntimeSecretStore,
  normalizeRuntimeSecretNamespace,
  patchRuntimeSecrets,
  statusByNamespace,
  validateRuntimeSecretPatch,
} from "./secrets.js";
import {
  recoverOrphanedRuns,
  registerBackgroundRunRoutes,
  startBackgroundRunSweeper,
} from "./background-runs.js";
import { startTaskDispatcher } from "./task-dispatcher.js";
import {
  commitMcpClientSnapshot,
  healMissingActiveMcpClientVersions,
} from "./mcp.js";
import { evictLiveMcpClient } from "./mcp-live.js";
import {
  readAssessmentSweeperConfig,
  startAssessmentSweeper,
} from "./assessment-sweeper.js";
import {
  readSweeperConfig,
  startObservabilitySweeper,
} from "./observability-sweeper.js";
import { startEventLoopStallLog } from "./event-loop-stall.js";
import {
  exportArchiveDay,
  planArchive,
  queryArchive,
  type ArchiveQueryInput,
} from "./observability-archive.js";
import { exportAgentRuns, type ExportRunsInput } from "./observability-export.js";
import { startRunLogPruner } from "./background-run-log-retention.js";
import { ADMIN_ONLY_TOOL_IDS, knownRuntimeToolIds, listToolCatalog } from "./tools.js";
import { listBundleCatalog } from "./bundles.js";
import { listBuiltinTools } from "./builtin-tools.js";
import { newAgentSlugProblem } from "./agent-slug.js";
import { AGENT_SLUG_PATTERN } from "./tools/agent-admin.js";
import { cancelDispatch, liveDispatchIds } from "./tools/agent-run.js";
import { agentActivity } from "./agent-activity.js";
import { closeLiveCardsOnShutdown } from "./live-card.js";
import {
  acquireBrowserForTakeover,
  BROWSER_TOOL_IDS,
  browserAgentForProfile,
  closeAllBrowserSessions,
  setBrowserOwnPrograms,
  watchBrowser,
} from "./tools/browser.js";
import {
  BROWSER_LOOPBACK_ENV,
  createBrowserOwners,
  createLoopbackRoute,
  createMacDials,
  refusedBrowserLoopbackLog,
  startBrowserLoopback,
} from "./browser-loopback.js";
import { browserDensity } from "./tools/browser-sharp.js";
import {
  attachBrowserTakeover,
  attachBrowserWatch,
  BROWSER_TAKEOVER_PATH,
  takeoverPicture,
  watchPicture,
} from "./browser-takeover.js";
import { verifyBrowserTakeoverToken, verifyBrowserWatchToken } from "./browser-takeover-token.js";
import { createPreviewIdleStop } from "./preview-idle-stop.js";
import { attachPreviewTunnel, createPreviewPorts } from "./preview-ports.js";
import { getProjectIndexStore } from "./projects/store.js";
import { createTerminals, TERMINAL_PATH, terminalSize } from "./terminal.js";
import { startAgentShell } from "./terminal-shell.js";
import { verifyTerminalToken } from "./terminal-token.js";
import {
  larkAuthConfirm,
  larkAuthStart,
  larkAuthStatus,
  larkUserIdentity,
  type StageId as LarkAuthStageId,
} from "./tools/lark-auth.js";
import { startLarkSignInWatch } from "./lark-signin-watch.js";
import { registerWorkspaceRoutes } from "./routes/workspace.js";
import { registerProjectRoutes } from "./routes/projects.js";
import { registerOpsRoutes } from "./routes/ops.js";
import { WebSocketServer } from "ws";
import { attachTwilioBridge, attachWebBridge } from "./voice/bridges.js";
import {
  buildPhoneCallTools,
  phoneCallPolicy,
  type HandOffRequest,
  type PhoneCallControl,
  type PhoneCallInfo,
} from "./voice/call-tools.js";
import { startVoiceCallTrace, type VoiceCallTrace } from "./voice/call-trace.js";
import { startCallHandOffs } from "./voice/hand-off.js";
import { takePendingTransfer, transferLiveCall } from "./voice/live-call.js";
import { readReceptionGuide, recordCallMessage } from "./voice/reception.js";
import {
  createVoiceTranscriptMirror,
  type VoiceCallInfo,
  type VoiceTranscriptMirror,
} from "./voice/transcript-mirror.js";
import {
  MAX_TRANSFER_TARGETS,
  parseTransferTargets,
  TransferTargetsError,
  type TransferTarget,
} from "./voice/transfer-targets.js";
import {
  disconnectVoiceChannel,
  readTransferTargets,
  readVoiceModelPreference,
  readVoicePreference,
  registerVoiceChannel,
  setTransferTargets,
  setVoiceModelPreference,
  setVoicePreference,
  VoiceRegisterError,
} from "./voice/register.js";
import {
  DEFAULT_REALTIME_MODEL,
  DEFAULT_REALTIME_VOICE,
  isRealtimeModel,
  isRealtimeVoice,
  REALTIME_MODELS,
  REALTIME_VOICES,
} from "./voice/realtime-session.js";
import { resolveVoiceAgent } from "./voice/resolve-agent.js";
import {
  createPhoneStreamTokenLedger,
  mintPhoneStreamToken,
  verifyPhoneStreamToken,
} from "./voice/phone-stream-token.js";
import {
  hangupTwiml,
  inboundCallTwiml,
  outboundCallTwiml,
  STREAM_TOKEN_PARAMETER,
  transferWasAnswered,
} from "./voice/twilio-protocol.js";
import { twilioSecretKeys, verifyTwilioSignature } from "./voice/twilio-signature.js";
import { verifyVoiceToken } from "./voice/voice-token.js";
import { canonicalToolIds } from "./tool-id-aliases.js";
import {
  parseGroupMembershipSync,
  pullGroupMembership,
  setAgentGroupIds,
} from "./group-membership.js";

/** Where the two voice transports connect. Also embedded in the TwiML we return. */
const VOICE_TWILIO_STREAM_PATH = "/voice/twilio/stream";
const VOICE_WEB_STREAM_PATH = "/voice/web/stream";

// One bad floating promise must not take down the whole tenant box. Mastra
// wires per-agent channels with a fire-and-forget `void channels.initialize()`
// (no catch), so a channel connect failure used to surface as an unhandled
// rejection — and Node's default handler killed the process, crash-looping the
// container and 503ing every request for the tenant. The Lark adapter is
// guarded at the source (channels.ts); this is the backstop for the same
// pattern anywhere else. Log loudly and keep serving.
process.on("unhandledRejection", (reason) => {
  console.error("[runtime] unhandled promise rejection (kept alive):", safeErrorForLog(reason));
});

const env = loadEnv();
// Where this computer's folder has moved off /home/mastra (the Mac app):
// Claude Code sessions filed under the old path take the new path's name
// before any coding run looks for them (root-move.ts).
adoptMovedRoot(env.root);
const runtimeSecretStore = await loadRuntimeSecretStore(env);
holdRuntimeSecretStore(runtimeSecretStore);
applyRuntimeSecretsToEnv(runtimeSecretStore);
try {
  await initSharedKeyAccess({ env, store: runtimeSecretStore });
} catch (err) {
  // The stored policy is already active. Only the one-time carry-over failed,
  // and it retries on the next boot, so this must not stop the computer.
  console.error("[shared-key-access] could not finish start-up", err);
}
// Each agent's Instagram token lasts 60 days; renew it while the computer is
// awake (tools/instagram-token.ts). The instagram_* tools renew on use too.
initInstagramTokens({ env, store: runtimeSecretStore });
// Claude Code on the Keychain's Anthropic key, through a relay that puts the
// key on its requests so an agent's commands never hold it
// (claude-api-relay.ts). Started before any agent is built: their commands
// are given its address, and none of them can take the port first.
try {
  const relay = await startClaudeApiRelay({ secrets: () => [env.gatewaySecret, env.gatewaySecretPrevious] });
  console.log(`[claude-api-relay] listening on ${relay.url}`);
} catch (err) {
  console.warn(`[claude-api-relay] not started: ${err instanceof Error ? err.message : String(err)}`);
}
// Before any agent runs: move every Lark agent onto its own keyring, out of
// the one shared store (lark-store.ts). Once per volume.
try {
  migrateLegacyLarkStore(env.root);
} catch (error) {
  console.error("[lark-store] migration failed; retried on first Lark use:", error);
}
const state = await createRuntimeState(env);
await healMissingActiveMcpClientVersions(state);
// Default skills (e.g. `xlsx`) ship inside the runtime tarball at
// `<runtime>/default-skills/`. Publish them into editor.skill once on
// boot if they're not already there so every fresh tenant has the
// built-in library available without an operator import step.
await ensureDefaultTenantSkillsInEditor(state);
// The built-in CLIs' skill packs (Google Workspace, Lark): onto the volume and
// into the library, as their install would have done. Best-effort — a failure
// leaves Settings → CLI → Update as the way to bring them in.
try {
  const seeded = await seedBuiltInCliSkills({
    root: env.root,
    importFromDisk: (dir) => importTenantSkillsFromDisk(state, dir),
  });
  if (seeded.copied.length || seeded.imported.length || seeded.errors.length) {
    console.log(
      `[builtin-cli-skills] copied=${seeded.copied.length} imported=${seeded.imported.length} errors=${seeded.errors.length}`,
    );
  }
} catch (error) {
  console.error("[builtin-cli-skills] seeding failed:", error);
}
// Codex follows the newest copy: a volume copy older than (or the same as) the
// one built into this image is removed, so `codex` resolves to the built-in
// release. Best-effort: a failure leaves the volume copy in use, as before.
try {
  const codex = await retireOlderVolumeCodex({ root: env.root });
  if (codex.action === "retired") {
    console.log(
      `[builtin-cli-codex] volume copy ${codex.volume} taken out of use; using built-in ${codex.builtIn}` +
        (codex.spaceFreed ? "" : " (its files are deleted on the next container start)"),
    );
  } else if (codex.reason !== "no-volume-copy" && codex.reason !== "no-built-in-copy") {
    console.log(
      `[builtin-cli-codex] kept volume copy (${codex.reason}): volume=${codex.volume ?? "?"} built-in=${codex.builtIn ?? "?"}`,
    );
  }
} catch (error) {
  console.error("[builtin-cli-codex] check failed:", error);
}

// Routes that bypass our gateway-secret auth. Health probes (the host's warmup,
// load balancers) need to reach us before the gateway secret is in scope, and
// the OpenAPI spec is harmless to expose so Studio can discover routes.
const PUBLIC_PATHS = new Set([
  "/",
  "/health",
  "/healthz",
  "/openapi.json",
  "/callback",
  "/cards",
]);

// Channel routes that external platforms / browsers reach WITHOUT our gateway
// secret — the channel provider/adapter verifies them itself (Slack HMAC,
// OAuth state). The Slack OAuth redirect lands the user's browser on
// `/slack/oauth/callback`; Slack posts events / slash-commands to
// `/slack/events/:id` and `/slack/commands/:id`. `/slack/connect` and
// `/slack/disconnect` are deliberately NOT here — only the control plane calls
// them, with the gateway secret.
function isPublicChannelPath(path: string): boolean {
  if (path === "/slack/oauth/callback") return true;
  if (path.startsWith("/slack/events/") || path.startsWith("/slack/commands/")) return true;
  // LINE posts signed webhook events here; the adapter verifies the
  // `x-line-signature` HMAC over the raw body (line-adapter.ts) — same trust
  // model as the Slack event paths above.
  if (/^\/api\/agents\/[A-Za-z0-9_-]+\/channels\/line\/webhook$/.test(path)) return true;
  // Slack (agent_view register flow): signed events/interactivity payloads per
  // agent — the adapter verifies Slack's HMAC over the raw body — and the
  // OAuth install redirect, which lands the operator's browser here and is
  // authenticated by the signed `state` parameter (slack-register.ts).
  if (/^\/api\/agents\/[A-Za-z0-9_-]+\/channels\/slack\/webhook$/.test(path)) return true;
  if (path === "/api/channels/slack/oauth/callback") return true;
  // Slack ACCESS install redirect (the `slack` connection lane): same trust
  // model — the signed `state` binds it to one agent, and its signed purpose
  // keeps a channel state from completing it (slack-access.ts).
  if (path === "/api/connections/slack/oauth/callback") return true;
  // Bot Framework posts signed Teams activities here; the adapter's stack
  // validates the connector JWT in the Authorization header (401 on
  // missing/invalid) — same trust model as the Slack/LINE paths above.
  if (/^\/api\/agents\/[A-Za-z0-9_-]+\/channels\/teams\/webhook$/.test(path)) return true;
  // Photon posts signed iMessage events here; its adapter verifies the
  // `X-Spectrum-Signature` HMAC over the raw body (imessage-adapter.ts) — same
  // trust model as the LINE path above.
  if (/^\/api\/agents\/[A-Za-z0-9_-]+\/channels\/imessage\/webhook$/.test(path)) return true;
  // AgentMail posts signed email events here; the adapter verifies the Svix
  // signature over the raw body (email-adapter.ts).
  if (/^\/api\/agents\/[A-Za-z0-9_-]+\/channels\/email\/webhook$/.test(path)) return true;
  // Twilio posts the inbound-call webhook here and then dials the stream
  // socket; neither carries our gateway secret. The webhook is authenticated by
  // Twilio's `X-Twilio-Signature` HMAC over the raw body + URL, and the socket
  // by the short-lived stream token minted into the TwiML we return
  // (voice/phone-stream-token.ts).
  // `transfer-status` is Twilio reporting how a transfer went (same HMAC).
  if (/^\/api\/agents\/[A-Za-z0-9_-]+\/channels\/voice\/(?:incoming|outbound|transfer-status)$/.test(path)) return true;
  return false;
}

const app = new Hono<{ Bindings: HonoBindings; Variables: HonoVariables }>();

// Report uncaught route errors to Sentry (when configured), then answer
// exactly like Hono's default handler would: HTTPException keeps its own
// response, everything else is a plain 500. Expected 4xx-style HTTPExceptions
// are not error-worthy, so only 5xx and non-HTTPException errors are captured.
app.onError((err, c) => {
  if (err instanceof HTTPException) {
    if (err.status >= 500) {
      captureRuntimeError(err, { path: c.req.path, method: c.req.method });
    }
    return err.getResponse();
  }
  captureRuntimeError(err, { path: c.req.path, method: c.req.method });
  console.error("[runtime] unhandled route error:", err);
  return c.text("Internal Server Error", 500);
});

// Global auth middleware: must be registered BEFORE we mount Mastra's adapter
// so it covers every Mastra-shipped route (memory, observability, agents, …).
app.use("*", async (c, next) => {
  const path = c.req.path;
  if (PUBLIC_PATHS.has(path) || isPublicChannelPath(path)) return next();
  // The Mac's own Claude Code, in a chat that works in a folder on the Mac,
  // with API key on: the relay checks its own key (claude-api-relay.ts). The
  // local edition only, where this port is reachable from the Mac and nowhere
  // else; in the cloud the route is not there at all.
  if (env.edition === "local" && isClaudeApiPath(path)) return next();
  if (requestHasGatewaySecret(c)) return next();
  return c.json({ error: "unauthorized" }, 401);
});

function requestHasGatewaySecret(c: Context): boolean {
  return hasGatewaySecret(
    { authorization: c.req.header("authorization"), mastraAuth: c.req.header("x-mastra-auth") },
    env.gatewaySecret,
  );
}

// Health endpoints — the host's probes hit these during warmup before any
// authenticated request is made.
app.get("/", (c) => healthResponse(c, state));
app.get("/health", (c) => healthResponse(c, state));
app.get("/healthz", (c) => healthResponse(c, state));
registerBackgroundRunRoutes(app, state);
app.route("/admin/claude-activity", codingActivityRoutes);

// Hot-reload endpoints owned by us. They live outside `/api/*` (Mastra's
// reserved prefix) so they don't collide with the adapter's route table.
app.post("/admin/reload", async (c) => {
  const rows = await reloadAgents(state);
  return c.json({ ok: true, agents: rows.map((row) => row.slug) });
});

// Observability archive: the control plane orchestrates the retention sweep
// and the archive queries (it owns R2 credentials + the partition manifest);
// these endpoints only ever see presigned URLs. All three run on the SAME
// capped DuckDB connection as the hot store, so a pathological request errors
// instead of harming the box. See docs/plans/observability-history.md.
app.post("/admin/observability/archive/plan", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { before?: string };
  if (!body.before) return c.json({ error: "before (YYYY-MM-DD) required" }, 400);
  try {
    const domains = await planArchive(state.observabilityDb, body.before);
    return c.json({ ok: true, domains });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});

app.post("/admin/observability/archive/export", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    domain?: string;
    day?: string;
    putUrl?: string;
  };
  if (!body.domain || !body.day || !body.putUrl) {
    return c.json({ error: "domain, day, putUrl required" }, 400);
  }
  try {
    const result = await exportArchiveDay(state.observabilityDb, {
      domain: body.domain,
      day: body.day,
      putUrl: body.putUrl,
    });
    return c.json({ ok: true, ...result });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 500);
  }
});

app.post("/admin/observability/archive/query", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Partial<ArchiveQueryInput>;
  if (!Array.isArray(body.getUrls) || (body.mode !== "list" && body.mode !== "trace")) {
    return c.json({ error: "getUrls[] and mode (list|trace) required" }, 400);
  }
  try {
    const result = await queryArchive(state.observabilityDb, body as ArchiveQueryInput);
    return c.json({ ok: true, ...result });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 500);
  }
});

// Per-agent run export (the Traces page's Export CSV). One call covers one
// agent over one date range from whichever store holds it: `source: "hot"`
// reads the live event tables, `source: "archive"` the presigned partitions.
// The control plane calls it once per lane and stitches the halves.
app.post("/admin/observability/export", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Partial<ExportRunsInput>;
  if (!body.entityId || !body.start || !body.end) {
    return c.json({ error: "entityId, start, end required" }, 400);
  }
  if (body.source !== "hot" && body.source !== "archive") {
    return c.json({ error: "source must be hot or archive" }, 400);
  }
  try {
    const result = await exportAgentRuns(state.observabilityDb, body as ExportRunsInput);
    return c.json({ ok: true, ...result });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 500);
  }
});

/**
 * Stop ONE dispatched teammate without stopping the turn that asked for it.
 *
 * A dispatch runs inline inside its caller's tool call (see tools/agent-run.ts),
 * so there is no run record to cancel — only the in-process AbortController
 * the tool registered under the dispatch id it streamed to the client. The
 * child aborts, the tool returns `cancelled`, and the caller's turn carries
 * on and decides what to do about it.
 *
 * 404 means the dispatch already finished, or belongs to another process.
 */
app.post("/admin/agent-run/:dispatchId/cancel", async (c) => {
  const dispatchId = c.req.param("dispatchId") ?? "";
  if (!cancelDispatch(dispatchId)) {
    return c.json({ error: "dispatch not running", live: liveDispatchIds().length }, 404);
  }
  return c.json({ ok: true });
});

/**
 * The agents mid-turn on this box right now, by slug, whatever started the
 * turn: channel messages, `agent_run` teammates, and queued group mentions
 * included (agent-activity.ts). The org chart's running count merges this with
 * the control plane's run rows, which only cover runs it started itself.
 */
app.get("/admin/agents/active", (c) => {
  const agents = agentActivity().busyAgentIds().filter((slug) => state.agents.has(slug));
  return c.json({ agents });
});

// Read-only agent workspace tree for the control plane's workspace panel.
// In-process fs walk (~ms) replacing the provider exec the control plane used
// before (3-5s per listing); it falls back to exec on runtimes without this.
app.get("/admin/workspace/tree", async (c) => {
  const agentSlug = c.req.query("agent") ?? "";
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(agentSlug)) {
    return c.json({ error: "agent must be a valid slug" }, 400);
  }
  const subPath = c.req.query("path") ?? "";
  const body = await listAgentWorkspaceTree(env.root, agentSlug, subPath);
  return c.json(body, "error" in body ? 400 : 200);
});

app.route("/admin/audio-input", audioInputRoutes({ env, store: runtimeSecretStore }));
// Find and remove what an agent, a person or a connection left on this volume
// (docs/data-deletion.md); driven by the control plane's deletion jobs.
app.route("/admin/data-deletion", dataDeletionRoutes({ env, state }));
// A new conversation that starts as a copy of another, up to one reply
// (docs/chat-fork.md); the web app's "Fork from this reply".
app.route("/admin/coding/thread-info", codingThreadRoutes(env, state));
app.route("/admin/memory/threads/fork", threadForkRoutes({ env, state }));
app.route("/admin/shared-key-access", sharedKeyAccessRoutes({ env, store: runtimeSecretStore }));
// The sites a website sign-in may be typed on: written here only, after the
// control plane checked the agent's owner pressed Allow or edited the list
// (browser-signin-sites-routes.ts).
app.route("/admin/browser-signins/sites", browserSignInSiteRoutes({ env, store: runtimeSecretStore }));

app.get("/admin/secrets/runtime", (c) => {
  const namespace = normalizeRuntimeSecretNamespace(c.req.query("namespace"));
  if (c.req.query("namespace") && !namespace) {
    return c.json({ error: "invalid namespace" }, 400);
  }
  const secrets = listRuntimeSecretStatuses(runtimeSecretStore, namespace ?? undefined);
  return c.json({
    namespaces: statusByNamespace(secrets),
    secrets,
  });
});

app.put("/admin/secrets/runtime", async (c) => {
  const body = (await c.req.json()) as {
    namespace?: unknown;
    patch?: unknown;
    source?: unknown;
  };
  const namespace = normalizeRuntimeSecretNamespace(body.namespace);
  if (!namespace) return c.json({ error: "unknown secret namespace" }, 400);

  const patch = validateRuntimeSecretPatch(namespace, body.patch);
  if (typeof patch === "string") return c.json({ error: patch }, 400);

  try {
    await patchRuntimeSecrets({
      env,
      store: runtimeSecretStore,
      namespace,
      patch,
      source: stringFrom(body.source),
    });
    const rows = await reloadAgents(state);
    const secrets = listRuntimeSecretStatuses(runtimeSecretStore, namespace);
    return c.json({
      ok: true,
      namespace,
      namespaces: statusByNamespace(listRuntimeSecretStatuses(runtimeSecretStore)),
      secrets,
      agents: rows.map((row) => row.slug),
    });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

// Compatibility endpoint for callers that only know about the initial LLM use
// case. Internally this is just the namespaced runtime secret store.
app.get("/admin/secrets/llm", (c) => {
  const secrets = listRuntimeSecretStatuses(runtimeSecretStore, "llm");
  return c.json({
    namespaces: statusByNamespace(secrets),
    secrets,
  });
});

app.put("/admin/secrets/llm", async (c) => {
  const body = (await c.req.json()) as { patch?: unknown; source?: unknown };
  const patch = validateRuntimeSecretPatch("llm", body.patch);
  if (typeof patch === "string") return c.json({ error: patch }, 400);

  try {
    await patchRuntimeSecrets({
      env,
      store: runtimeSecretStore,
      namespace: "llm",
      patch,
      source: stringFrom(body.source) ?? "llm-compat",
    });
    const rows = await reloadAgents(state);
    const secrets = listRuntimeSecretStatuses(runtimeSecretStore, "llm");
    return c.json({
      ok: true,
      namespace: "llm",
      namespaces: statusByNamespace(secrets),
      secrets,
      agents: rows.map((row) => row.slug),
    });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

// --- Slack App-Config credentials (gateway-authed) ------------------------
//
// The App-Config token pair that MINTS a Slack app, in one of two scopes:
// `agentSlug` present → that AGENT's own pair; absent → the WORKSPACE default
// every agent without one falls back to (slack-config.ts owns the precedence,
// and explains why per-agent is the safer shape). Pasted by an owner/admin from
// their own Slack. Stored on demand, so a save makes
// `/admin/channels/slack/register` work without a restart.

/** `agentSlug=` in the query / body picks the scope; absent means workspace. */
function slackConfigScopeFrom(agentSlug: string | null | undefined): SlackConfigScope {
  return agentSlug ? { kind: "agent", agentSlug } : { kind: "workspace" };
}

app.get("/admin/channels/slack/config", (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  return c.json(
    agentSlug
      ? slackConfigStatus(runtimeSecretStore, agentSlug)
      : workspaceSlackConfigStatus(runtimeSecretStore),
  );
});

app.post("/admin/channels/slack/config", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    refreshToken?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const refreshToken = stringFrom(body?.refreshToken);
  if (!refreshToken) return c.json({ error: "refreshToken is required" }, 400);
  try {
    await saveSlackConfig({
      env,
      store: runtimeSecretStore,
      scope: slackConfigScopeFrom(agentSlug),
      refreshToken,
    });
    return c.json(
      agentSlug
        ? slackConfigStatus(runtimeSecretStore, agentSlug)
        : workspaceSlackConfigStatus(runtimeSecretStore),
    );
  } catch (err) {
    // 422: Slack rejected the paste (typo / already-consumed single-use token).
    // The control plane surfaces the message verbatim — it tells the operator
    // exactly what to do next.
    const status = err instanceof SlackConfigError ? 422 : 500;
    return c.json({ error: err instanceof Error ? err.message : String(err) }, status);
  }
});

// Durable identity of an agent's connected Slack app — which bot in the
// workspace this agent actually is (Lark/LINE parity). The control plane
// backfills the mirror's bot name/avatar/app id from this; secrets in the stored
// installation never cross this boundary (see slack-bot-info.ts).
app.get("/admin/channels/slack/bot-info", async (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const bot = await slackBotInfoForAgent(state.slackProvider, agentSlug);
  return c.json({ bot });
});

app.delete("/admin/channels/slack/config", async (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  await clearSlackConfig({
    env,
    store: runtimeSecretStore,
    scope: slackConfigScopeFrom(agentSlug),
  });
  return c.json(
    agentSlug
      ? slackConfigStatus(runtimeSecretStore, agentSlug)
      : workspaceSlackConfigStatus(runtimeSecretStore),
  );
});

// --- Lark/Feishu channel: scan-to-create registration --------------------
//
// These are control-plane-only (gated by the global gateway-secret middleware;
// Lark is WebSocket-only so there is NO inbound webhook to carve out public).
// `register` starts/returns the in-flight QR handshake; the GET polls it; on a
// successful scan the runtime persists the minted creds + opens the WS.

app.post("/admin/channels/lark/register", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const registration = startLarkRegistration(
    { state, store: runtimeSecretStore },
    agentSlug,
  );
  return c.json({ registration });
});

app.get("/admin/channels/lark/register", (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const registration = getLarkRegistration(agentSlug);
  // A recorded WS connect failure (crash guard in channels.ts) outranks a
  // stale/absent handshake entry: a `completed` registration only proves the
  // scan minted creds, not that the socket is up. Reporting it as a synthetic
  // `error` registration reuses the existing wire shape — the control plane's
  // reconcile maps it to the mirror's `lastError` unchanged. An in-flight scan
  // still wins so the QR flow isn't masked.
  const inFlight =
    registration?.status === "pending" || registration?.status === "awaiting_scan";
  const connectError = getLarkConnectError(agentSlug);
  if (connectError && !inFlight) {
    return c.json({
      registration: {
        agentSlug,
        status: "error" as const,
        error: connectError,
        retrying: isLarkConnectRetrying(agentSlug),
      },
    });
  }
  return c.json({ registration: registration ?? null });
});

// Try the agent's existing bot again, on the credentials it already has. Unlike
// POST /register this mints nothing, and it leaves the agent's other channels
// and every other bot connected. The attempt's result comes back in the response.
app.post("/admin/channels/lark/reconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const result = await reconnectLarkChannel(agentSlug);
  return c.json(
    result ?? {
      connected: false,
      retrying: false,
      error: "This agent's Lark connection is no longer set up on this agent computer. Disconnect it, then connect again.",
    },
  );
});

// Durable identity of an agent's connected Lark channel app, resolved from the
// persisted creds (registration state is ephemeral — gone after a restart).
// The control plane calls this to backfill the mirror's bot name/avatar for
// connections made before identity was captured at registration time.
app.get("/admin/channels/lark/bot-info", async (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const keys = larkSecretKeys(agentSlug);
  // Same resolution order as the channels resolver: per-agent creds first,
  // legacy un-suffixed slot as fallback.
  const appId = process.env[keys.appId] || process.env.LARK_APP_ID;
  const appSecret = process.env[keys.appSecret] || process.env.LARK_APP_SECRET;
  if (!appId || !appSecret) return c.json({ appId: null, domain: null, bot: null });
  const domain = process.env[keys.domain] === "lark" ? "lark" : "feishu";
  const bot = await fetchLarkBotInfo(appId, appSecret, domain);
  return c.json({ appId, domain, bot });
});

// Which groups the agent's Lark bot is in, and whether it may read them
// (`im:message.group_msg`, which scan-to-create can't request). The agent
// page shows "can't read group messages" from this; `refresh=1` re-checks
// right after an admin grants it.
app.get("/admin/channels/lark/group-access", async (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const keys = larkSecretKeys(agentSlug);
  const appId = process.env[keys.appId] || process.env.LARK_APP_ID;
  const appSecret = process.env[keys.appSecret] || process.env.LARK_APP_SECRET;
  if (!appId || !appSecret) return c.json({ access: null });
  const brand = process.env[keys.domain] === "lark" ? "lark" : "feishu";
  const access = await fetchLarkGroupAccess({
    appId,
    appSecret,
    brand,
    refresh: c.req.query("refresh") === "1",
  });
  return c.json({ access });
});

app.post("/admin/channels/lark/disconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  // Forget the registration (aborts any in-flight scan), then flip the flag
  // off — setAgentChannel reloads agents, and reloadAgents' teardown closes
  // the Lark WebSocket. Clearing the map entry (not just aborting) is what keeps
  // a disconnected channel disconnected: a lingering `completed` entry would let
  // the control plane's GET reconcile flip the mirror back to `active`. Creds
  // are left in the secret store so a re-connect can reuse them.
  clearLarkRegistration(agentSlug);
  await setAgentChannel(state, agentSlug, { lark: { enabled: false } });
  return c.json({ ok: true });
});

// --- Lark user authorization (gateway-authed; the control plane is the caller)
//
// The SAME state machine the in-chat lark_auth_setup / lark_auth_confirm tools
// drive (tools/lark-auth.ts facade), exposed over HTTP so the control plane's
// connect card can run the flow from the agent's page: start returns the
// verification URL to render as a QR, confirm is the non-blocking "did the
// browser step land" check the card polls. Per-agent: the flow reads/writes
// the calling agent's own lark-cli config home, exactly like the tools.

const LARK_AUTH_STAGES: ReadonlySet<string> = new Set([
  "config",
  "login",
  "permissions",
  "ready",
]);

function larkAuthAgentSlug(value: unknown): string | null {
  const slug = stringFrom(value);
  // The slug lands in filesystem paths (agents/<slug>/…) — enforce the same
  // shape agent_create does so a crafted value can't traverse.
  return slug && AGENT_SLUG_PATTERN.test(slug) ? slug : null;
}

app.get("/admin/lark/auth", async (c) => {
  const agentSlug = larkAuthAgentSlug(c.req.query("agent"));
  if (!agentSlug) return c.json({ error: "agent is required" }, 400);
  return c.json(await larkAuthStatus(agentSlug));
});

app.post("/admin/lark/auth/start", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    brand?: unknown;
    domains?: unknown;
    scopes?: unknown;
  } | null;
  const agentSlug = larkAuthAgentSlug(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const strings = (value: unknown): string[] | undefined =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : undefined;
  return c.json(
    await larkAuthStart(agentSlug, {
      brand: stringFrom(body?.brand),
      domains: strings(body?.domains),
      scopes: strings(body?.scopes),
      // The connect card only calls this on a person's click — that is the ask.
      userSignIn: true,
    }),
  );
});

app.post("/admin/lark/auth/confirm", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    stage?: unknown;
  } | null;
  const agentSlug = larkAuthAgentSlug(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const stage = stringFrom(body?.stage);
  if (!stage || !LARK_AUTH_STAGES.has(stage)) {
    return c.json({ error: "stage must be one of config, login, permissions, ready" }, 400);
  }
  return c.json(await larkAuthConfirm(agentSlug, stage as LarkAuthStageId));
});

// Could this agent's Claude Code run on the Keychain's Anthropic key, for a
// message sent with API key on? For its Claude Code card
// (claude-api-relay.ts). Says nothing about the key itself.
app.get("/admin/claude-code/api-key", (c) => {
  const agentSlug = larkAuthAgentSlug(c.req.query("agent"));
  if (!agentSlug) return c.json({ error: "agent is not a valid agent" }, 400);
  const verdict = claudeApiKeyFor(agentSlug);
  const relay = claudeApiRelayUrl() !== null;
  return c.json({
    relay,
    keySet: verdict.ok || verdict.reason !== "no_key",
    approved: verdict.ok || verdict.reason === "invalid_key",
    // What the Keychain holds is not an Anthropic API key (0.358.0).
    keyValid: verdict.ok || verdict.reason !== "invalid_key",
    usable: relay && verdict.ok,
  });
});

// The relay again, for Claude Code on the Mac in a chat that works in a folder
// there: with API key on, the Agent OS app points it here
// (CodingPolicy.swift `withClaudeApiKey`). The local edition only.
if (env.edition === "local") {
  app.all(`/claude-api/*`, claudeApiRelayRoute({ secrets: () => [env.gatewaySecret, env.gatewaySecretPrevious] }));
}

// A coding tool's own sign-in, run here for a person who pressed a button on
// its connect card (cli-signin.ts): Claude Code and GitHub, each per agent.
// One endpoint, five actions: status, start,
// input (the one-time code Claude Code asks for), cancel, signout. Nothing a
// tool signs in with ever leaves this agent computer.
app.post("/admin/cli-signin", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    kind?: unknown;
    agentSlug?: unknown;
    action?: unknown;
    text?: unknown;
  } | null;
  const kind = CLI_SIGN_IN_KINDS.find((candidate) => candidate === body?.kind);
  const action = CLI_SIGN_IN_ACTIONS.find((candidate) => candidate === body?.action);
  if (!kind || !action) return c.json({ error: "a known kind and action are required" }, 400);
  // The slug lands in a filesystem path: same shape check as the Lark sign-in.
  const agentSlug = body?.agentSlug === undefined || body?.agentSlug === null ? null : larkAuthAgentSlug(body.agentSlug);
  if (body?.agentSlug !== undefined && body?.agentSlug !== null && !agentSlug) {
    return c.json({ error: "agentSlug is not a valid agent" }, 400);
  }
  try {
    return c.json(
      await cliSignIn({
        env,
        kind,
        agentSlug,
        action,
        ...(typeof body?.text === "string" ? { text: body.text } : {}),
      }),
    );
  } catch (err) {
    if (err instanceof CliSignInError) return c.json({ error: err.message }, err.status);
    console.error("[cli-signin] failed:", err instanceof Error ? err.message : err);
    return c.json({ error: "The sign-in could not be run on this agent computer." }, 500);
  }
});

app.post("/admin/github/repositories", async (c) => {
  const body = await c.req.json().catch(() => null);
  const slug = larkAuthAgentSlug(body?.agentSlug);
  if (!slug || !Number.isSafeInteger(body.page) || body.page < 1) {
    return c.json({ error: "agentSlug and page are required" }, 400);
  }
  try {
    return c.json(await listGithubRepositories(env, slug, body.page));
  } catch (err) {
    if (err instanceof CliSignInError) return c.json({ error: err.message }, err.status);
    return c.json({ error: "Could not list GitHub repositories" }, 502);
  }
});

app.post("/admin/claude-code/usage", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown; token?: unknown } | null;
  const slug = larkAuthAgentSlug(body?.agentSlug);
  if (!slug) return c.json({ error: "agentSlug is required" }, 400);
  const token = body?.token;
  if (token != null && typeof token !== "string") return c.json({ error: "invalid credential" }, 400);
  try {
    return c.json(await readClaudePlanUsage(env, slug, token ?? null));
  } catch (err) {
    if (err instanceof CliSignInError) return c.json({ error: err.message }, err.status);
    return c.json({ error: "Could not read Claude Code usage" }, 502);
  }
});

// The voice picker beside Send, for an agent that voices scripts
// (`voice_generate`, Voice Kai): list the ElevenLabs account's voices or the
// Voice Library, and add a picked library voice to the account. Both run on
// this computer's own ElevenLabs key, which never leaves this process; the
// person-facing answer is a state, never ElevenLabs' own words. docs/voice.md.
function voicePickerGate(agentSlug: string): { state: "no-key" | "not-approved" } | { apiKey: string } {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) return { state: "no-key" };
  if (!sharedKeyUsable("elevenlabs", agentSlug)) return { state: "not-approved" };
  return { apiKey };
}

function pickerText(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

app.post("/admin/voices", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const agentSlug = larkAuthAgentSlug(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const gate = voicePickerGate(agentSlug);
  if ("state" in gate) return c.json(gate);
  const source = body?.source === "library" ? "library" : "account";
  const language = pickerText(body?.language, 3);
  const gender = pickerText(body?.gender, 10);
  const page = typeof body?.page === "number" && Number.isInteger(body.page) ? Math.min(Math.max(body.page, 0), 50) : 0;
  try {
    const found = await listVoices({
      apiKey: gate.apiKey,
      source,
      search: pickerText(body?.search, 100),
      language: language && /^[a-zA-Z]{2,3}$/.test(language) ? language : undefined,
      gender: gender && ["female", "male", "neutral"].includes(gender) ? gender : undefined,
      limit: source === "library" ? 30 : 100,
      page,
    });
    return c.json({ state: "ready", voices: found.voices, hasMore: found.has_more });
  } catch (err) {
    return c.json({ state: "failed", reason: err instanceof VoiceApiError ? err.reason : "other" });
  }
});

app.post("/admin/voices/add", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const agentSlug = larkAuthAgentSlug(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const voiceId = pickerText(body?.voiceId, 64);
  const publicOwnerId = pickerText(body?.publicOwnerId, 128);
  const name = pickerText(body?.name, 60);
  if (!voiceId || !/^[A-Za-z0-9]+$/.test(voiceId) || !publicOwnerId || !/^[A-Za-z0-9_-]+$/.test(publicOwnerId) || !name) {
    return c.json({ error: "voiceId, publicOwnerId and name are required" }, 400);
  }
  const gate = voicePickerGate(agentSlug);
  if ("state" in gate) return c.json(gate);
  try {
    const added = await addLibraryVoice({ apiKey: gate.apiKey, voiceId, publicOwnerId, name });
    return c.json({ state: "ready", voiceId: added });
  } catch (err) {
    return c.json({ state: "failed", reason: err instanceof VoiceApiError ? err.reason : "other" });
  }
});

// Claude Code's own commands, for the `/` menu of an agent that drives the
// `claude` CLI (claude-code-commands.ts). Lists them; never runs one.
app.post("/admin/claude-code/commands", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  // The slug lands in a filesystem path: same shape check as the sign-in.
  const agentSlug = larkAuthAgentSlug(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  try {
    return c.json(await listClaudeCodeCommands(env, agentSlug));
  } catch (err) {
    if (err instanceof CliSignInError) return c.json({ error: err.message }, err.status);
    if (err instanceof ClaudeCodeCommandsError) return c.json({ error: err.message }, 502);
    console.error("[claude-code-commands] failed:", err instanceof Error ? err.message : err);
    return c.json({ error: "Claude Code's commands could not be listed on this agent computer." }, 500);
  }
});

// --- Voice channel admin (gateway-authed; the control plane is the caller) ---
// Synchronous like LINE: validate the pasted Twilio credentials against Twilio,
// point the number's voice webhook at this runtime, persist per-agent secrets.
// A success here means the runtime itself proved it can use the credentials.

app.post("/admin/channels/voice/register", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    accountSid?: unknown;
    authToken?: unknown;
    phoneNumber?: unknown;
    webhookUrl?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const accountSid = stringFrom(body?.accountSid);
  const authToken = stringFrom(body?.authToken);
  const phoneNumber = stringFrom(body?.phoneNumber);
  const webhookUrl = stringFrom(body?.webhookUrl);
  if (!agentSlug || !accountSid || !authToken || !phoneNumber || !webhookUrl) {
    return c.json(
      { error: "agentSlug, accountSid, authToken, phoneNumber and webhookUrl are required" },
      400,
    );
  }
  if (!state.agents.get(agentSlug)) return c.json({ error: "agent not found" }, 404);
  try {
    return c.json(
      await registerVoiceChannel({ agentSlug, accountSid, authToken, phoneNumber, webhookUrl }),
    );
  } catch (err) {
    if (err instanceof VoiceRegisterError) {
      return c.json({ error: err.message }, err.status as 400 | 422 | 502);
    }
    console.error("[voice] register failed:", err);
    return c.json({ error: "voice registration failed" }, 502);
  }
});

app.post("/admin/channels/voice/disconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  await disconnectVoiceChannel(agentSlug);
  return c.json({ ok: true });
});

// Which realtime voice and model the agent's calls use — phone and browser
// alike. The GET reports the full voice and model lists so the control plane
// renders whatever this runtime actually supports instead of keeping its own
// copy in lockstep.
app.get("/admin/channels/voice/settings", (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  if (!state.agents.get(agentSlug)) return c.json({ error: "agent not found" }, 404);
  return c.json({
    voice: readVoicePreference(agentSlug) ?? null,
    defaultVoice: DEFAULT_REALTIME_VOICE,
    voices: REALTIME_VOICES,
    model: readVoiceModelPreference(agentSlug) ?? null,
    defaultModel: DEFAULT_REALTIME_MODEL,
    models: REALTIME_MODELS,
    transferTargets: readTransferTargets(agentSlug),
    maxTransferTargets: MAX_TRANSFER_TARGETS,
  });
});

app.post("/admin/channels/voice/settings", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    voice?: unknown;
    model?: unknown;
    transferTargets?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  if (!state.agents.get(agentSlug)) return c.json({ error: "agent not found" }, 404);
  // Each field is applied only when PRESENT in the body, so a save that
  // touches one setting cannot silently reset the other. `null` resets to the
  // default; anything else must be a value the realtime API accepts, or the
  // session would fail on the NEXT call — far from where the bad value came in.
  const hasVoice = body != null && "voice" in body;
  const hasModel = body != null && "model" in body;
  const hasTransferTargets = body != null && "transferTargets" in body;
  if (!hasVoice && !hasModel && !hasTransferTargets) {
    return c.json({ error: "provide voice, model and/or transferTargets" }, 400);
  }
  // The transfer list is validated whole before anything is written: a call
  // must never be able to reach a number the owner did not enter correctly.
  let transferTargets: TransferTarget[] = [];
  if (hasTransferTargets) {
    try {
      transferTargets = body?.transferTargets === null ? [] : parseTransferTargets(body?.transferTargets);
    } catch (err) {
      if (err instanceof TransferTargetsError) return c.json({ error: err.message }, 422);
      throw err;
    }
  }
  const voice = body?.voice === null ? null : stringFrom(body?.voice);
  if (hasVoice && voice !== null && !isRealtimeVoice(voice)) {
    return c.json({ error: `voice must be null or one of: ${REALTIME_VOICES.join(", ")}` }, 422);
  }
  const model = body?.model === null ? null : stringFrom(body?.model);
  if (hasModel && model !== null && !isRealtimeModel(model)) {
    return c.json({ error: `model must be null or one of: ${REALTIME_MODELS.join(", ")}` }, 422);
  }
  if (hasVoice) await setVoicePreference(agentSlug, voice ?? null);
  if (hasModel) await setVoiceModelPreference(agentSlug, model ?? null);
  if (hasTransferTargets) await setTransferTargets(agentSlug, transferTargets);
  return c.json({
    ok: true,
    ...(hasVoice ? { voice } : {}),
    ...(hasModel ? { model } : {}),
    ...(hasTransferTargets ? { transferTargets } : {}),
  });
});

// --- LINE channel admin (gateway-authed; the control plane is the caller) ---
// Registration is synchronous (validate pasted creds → persist → set webhook
// → enable channel), so unlike Lark there is no poll-able state machine.

app.post("/admin/channels/line/register", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    channelSecret?: unknown;
    channelAccessToken?: unknown;
    webhookUrl?: unknown;
    dmPolicy?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const channelSecret = stringFrom(body?.channelSecret);
  const channelAccessToken = stringFrom(body?.channelAccessToken);
  const webhookUrl = stringFrom(body?.webhookUrl);
  if (!agentSlug || !channelSecret || !channelAccessToken || !webhookUrl) {
    return c.json(
      { error: "agentSlug, channelSecret, channelAccessToken and webhookUrl are required" },
      400,
    );
  }
  try {
    const result = await registerLineChannel(
      { state, store: runtimeSecretStore },
      {
        agentSlug,
        channelSecret,
        channelAccessToken,
        webhookUrl,
        dmPolicy: body?.dmPolicy === "open" ? "open" : "paired",
      },
    );
    return c.json(result);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 422);
  }
});

app.post("/admin/channels/line/disconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  await disconnectLineChannel(state, agentSlug);
  return c.json({ ok: true });
});

app.post("/admin/channels/line/config", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    dmPolicy?: unknown;
    visitorCommands?: unknown;
    groups?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const dmPolicy = body?.dmPolicy === "open" ? "open" : body?.dmPolicy === "paired" ? "paired" : null;
  if (!agentSlug || !dmPolicy) {
    return c.json({ error: "agentSlug and dmPolicy ('paired' | 'open') are required" }, 400);
  }
  const requested = requestedVisitorCommands(body?.visitorCommands);
  if (requested && commandMode(env) !== "sandboxed") {
    return c.json({ error: VISITOR_COMMANDS_NEED_SANDBOX }, 409);
  }
  // Answer @-mentions in LINE groups; left out, it stays as it was.
  const groups = typeof body?.groups === "boolean" ? body.groups : undefined;
  const applied = await updateLineDmPolicy(state, agentSlug, dmPolicy, requested, groups);
  return c.json({ ok: true, dmPolicy, ...applied });
});

// Durable identity of an agent's connected LINE channel (Lark parity: the
// control plane backfills the mirror's bot name/avatar from this).
app.get("/admin/channels/line/bot-info", async (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const bot = await lineBotInfoForAgent(agentSlug);
  return c.json({ bot });
});

// --- iMessage (Photon) channel admin (gateway-authed; the control plane is
// the caller) --- Registration is synchronous, LINE-shaped (validate the
// pasted project pair → register the webhook → persist → enable channel). The
// webhook is API-managed, so there is nothing for the operator to paste back
// and no /status to reconcile.

app.post("/admin/channels/imessage/register", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    projectId?: unknown;
    projectSecret?: unknown;
    webhookUrl?: unknown;
    dmPolicy?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const projectId = stringFrom(body?.projectId);
  const projectSecret = stringFrom(body?.projectSecret);
  const webhookUrl = stringFrom(body?.webhookUrl);
  if (!agentSlug || !projectId || !projectSecret || !webhookUrl) {
    return c.json({ error: "agentSlug, projectId, projectSecret and webhookUrl are required" }, 400);
  }
  // 409, not 404: the control plane reads a 404 from this route as "the image
  // predates iMessage", and an unknown agent must not masquerade as that.
  const agent = await getEditorAgent(state, agentSlug).catch(() => null);
  if (!agent) return c.json({ error: "this agent isn't loaded on the agent computer" }, 409);
  try {
    const result = await registerImessageChannel(
      { state, store: runtimeSecretStore },
      {
        agentSlug,
        projectId,
        projectSecret,
        webhookUrl,
        dmPolicy: body?.dmPolicy === "open" ? "open" : "paired",
      },
    );
    return c.json(result);
  } catch (err) {
    if (err instanceof PhotonCredentialError) return c.json({ error: err.message }, 422);
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

// Let a person text the agent: on a shared Photon pool, register their number
// (Photon delivers nothing from people the project hasn't registered) and
// return the pool number assigned to them; on a dedicated line, the line.
// Callers: the member pairing flow, the connected panel's "add a person", and
// the landing page's "Send an iMessage" — all through the control plane.
app.post("/admin/channels/imessage/contacts", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    phoneNumber?: unknown;
    firstName?: unknown;
    lastName?: unknown;
    message?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const phoneNumber = stringFrom(body?.phoneNumber);
  if (!agentSlug || !phoneNumber) {
    return c.json({ error: "agentSlug and phoneNumber are required" }, 400);
  }
  try {
    const result = await registerImessageContact(agentSlug, {
      phoneNumber,
      firstName: stringFrom(body?.firstName) || null,
      lastName: stringFrom(body?.lastName) || null,
      message: stringFrom(body?.message) || null,
    });
    return c.json(result);
  } catch (err) {
    if (err instanceof PhotonContactError) {
      return c.json({ error: err.message, code: err.code }, err.code === "not_connected" ? 409 : 422);
    }
    if (err instanceof PhotonCredentialError) return c.json({ error: err.message, code: "credentials" }, 422);
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.post("/admin/channels/imessage/disconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  await disconnectImessageChannel({ state, store: runtimeSecretStore }, agentSlug);
  return c.json({ ok: true });
});

app.post("/admin/channels/imessage/config", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    dmPolicy?: unknown;
    visitorCommands?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const dmPolicy = body?.dmPolicy === "open" ? "open" : body?.dmPolicy === "paired" ? "paired" : null;
  if (!agentSlug || !dmPolicy) {
    return c.json({ error: "agentSlug and dmPolicy ('paired' | 'open') are required" }, 400);
  }
  const requested = requestedVisitorCommands(body?.visitorCommands);
  if (requested && commandMode(env) !== "sandboxed") {
    return c.json({ error: VISITOR_COMMANDS_NEED_SANDBOX }, 409);
  }
  const visitorCommands = await updateImessageDmPolicy(state, agentSlug, dmPolicy, requested);
  return c.json({ ok: true, dmPolicy, visitorCommands });
});

// --- Email (AgentMail) channel admin (gateway-authed; the control plane is the
// caller) --- Registration is synchronous, LINE-shaped (validate the pasted key
// and inbox → register the webhook → persist → enable channel).

app.post("/admin/channels/email/register", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    apiKey?: unknown;
    inbox?: unknown;
    webhookUrl?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const apiKey = stringFrom(body?.apiKey);
  const inbox = stringFrom(body?.inbox);
  const webhookUrl = stringFrom(body?.webhookUrl);
  if (!agentSlug || !apiKey || !inbox || !webhookUrl) {
    return c.json({ error: "agentSlug, apiKey, inbox and webhookUrl are required" }, 400);
  }
  // 409, not 404: the control plane reads a 404 from this route as "the image
  // predates email", and an unknown agent must not masquerade as that.
  const agent = await getEditorAgent(state, agentSlug).catch(() => null);
  if (!agent) return c.json({ error: "this agent isn't loaded on the agent computer" }, 409);
  try {
    const result = await registerEmailChannel(
      { state, store: runtimeSecretStore },
      { agentSlug, agentName: agent.name, apiKey, inbox, webhookUrl },
    );
    return c.json(result);
  } catch (err) {
    if (err instanceof EmailCredentialError) return c.json({ error: err.message }, 422);
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.post("/admin/channels/email/disconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  await disconnectEmailChannel({ state, store: runtimeSecretStore }, agentSlug);
  return c.json({ ok: true });
});

// --- Discord channel admin (gateway-authed; the control plane is the caller) ---
// BYO bot, synchronous paste (validate the token + its app settings → persist
// → enable channel). The Gateway session opens when the rebuilt agent's
// channels initialize, so /status reports whether that actually worked.

app.post("/admin/channels/discord/register", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    botToken?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const botToken = stringFrom(body?.botToken);
  if (!agentSlug || !botToken) {
    return c.json({ error: "agentSlug and botToken are required" }, 400);
  }
  // 409, not 404: the control plane reads a 404 from this route as "the image
  // predates Discord", and an unknown agent must not masquerade as that.
  const agent = await getEditorAgent(state, agentSlug).catch(() => null);
  if (!agent) return c.json({ error: "this agent isn't loaded on the agent computer" }, 409);
  try {
    const result = await registerDiscordChannel(
      { state, store: runtimeSecretStore },
      { agentSlug, botToken },
    );
    return c.json(result);
  } catch (err) {
    if (err instanceof DiscordCredentialError) return c.json({ error: err.message }, 422);
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.post("/admin/channels/discord/disconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  await disconnectDiscordChannel(state, agentSlug);
  return c.json({ ok: true });
});

// The last Gateway failure (discord-gateway.ts), null while the session is
// healthy — the control plane surfaces it as the card's `lastError`.
app.get("/admin/channels/discord/status", (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  return c.json({ error: getDiscordConnectError(agentSlug) });
});

// --- WeChat (ClawBot) channel admin (gateway-authed; the control plane is the
// caller) --- Lark-shaped: POST starts a QR login and returns the first QR,
// GET reports the handshake (and, once connected, any receive failure as a
// synthetic `error` registration — the same wire shape Lark uses), and the
// verify-code route hands over the number WeChat shows on the phone.

app.post("/admin/channels/wechat/register", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  // 409, not 404: the control plane reads a 404 as "the image predates WeChat".
  const agent = await getEditorAgent(state, agentSlug).catch(() => null);
  if (!agent) return c.json({ error: "this agent isn't loaded on the agent computer" }, 409);
  try {
    const registration = await startWechatLogin({ state, store: runtimeSecretStore }, agentSlug);
    return c.json({ registration });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.get("/admin/channels/wechat/register", (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const registration = getWechatRegistration(agentSlug);
  const inFlight =
    registration?.status === "awaiting_scan" ||
    registration?.status === "scanned" ||
    registration?.status === "needs_code";
  const connectError = getWechatConnectError(agentSlug);
  if (connectError && !inFlight) {
    // A receive failure on a live connection, not a failed handshake: the
    // adapter clears it on its next good poll, so the control plane shows it
    // on the card without persisting it over the stored `active` row.
    return c.json({
      registration: { agentSlug, status: "error" as const, error: connectError, transient: true },
    });
  }
  return c.json({ registration });
});

app.post("/admin/channels/wechat/verify-code", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown; code?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const code = stringFrom(body?.code)?.replace(/\s+/g, "");
  if (!agentSlug || !code || !/^\d{1,12}$/.test(code)) {
    return c.json({ error: "agentSlug and the number shown in WeChat are required" }, 400);
  }
  if (!submitWechatVerifyCode(agentSlug, code)) {
    return c.json({ error: "this connection isn't waiting for a number right now" }, 409);
  }
  return c.json({ ok: true });
});

app.post("/admin/channels/wechat/disconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  await disconnectWechatChannel({ state, store: runtimeSecretStore }, agentSlug);
  return c.json({ ok: true });
});

// --- Teams channel admin (gateway-authed; the control plane is the caller) ---
// Registration is synchronous, LINE-shaped (validate pasted creds → persist →
// enable channel). No /status or /bot-info: there is no async handshake to
// reconcile and no bot identity beyond what the connect already returned.

app.post("/admin/channels/teams/register", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    appId?: unknown;
    appPassword?: unknown;
    tenantId?: unknown;
    appType?: unknown;
    webhookUrl?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  const appId = stringFrom(body?.appId);
  const appPassword = stringFrom(body?.appPassword);
  const tenantId = stringFrom(body?.tenantId) || null;
  const appType: TeamsAppType = body?.appType === "MultiTenant" ? "MultiTenant" : "SingleTenant";
  const webhookUrl = stringFrom(body?.webhookUrl);
  if (!agentSlug || !appId || !appPassword || !webhookUrl) {
    return c.json({ error: "agentSlug, appId, appPassword and webhookUrl are required" }, 400);
  }
  if (appType === "SingleTenant" && !tenantId) {
    return c.json({ error: "tenantId is required for single-tenant apps" }, 400);
  }
  const agent = await getEditorAgent(state, agentSlug).catch(() => null);
  if (!agent) return c.json({ error: "agent not found" }, 404);
  try {
    const result = await registerTeamsChannel(
      { state, store: runtimeSecretStore },
      { agentSlug, agentName: agent.name, appId, appPassword, tenantId, appType, webhookUrl },
    );
    return c.json(result);
  } catch (err) {
    if (err instanceof TeamsCredentialError) {
      return c.json({ error: err.message }, 422);
    }
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.post("/admin/channels/teams/disconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  await disconnectTeamsChannel(state, agentSlug);
  return c.json({ ok: true });
});

// Preview (preview-ports.ts): the programs agents are running on a port, for
// the Browser tab of a chat to list, with Stop: in the cloud, and on the
// person's own computer (where the tunnel below also reaches them). Each with
// the connections open to it, the memory it holds, and when it will stop by
// itself if nobody uses it (preview-idle-stop.ts).
const previewPorts = createPreviewPorts({ root: env.root });
// A server nobody has used for an hour stops by itself: in use while a page
// holds a connection to it, while the coding tool that started it runs, or
// while its chat (else its agent) has a run going.
const previewIdleStop = createPreviewIdleStop({
  ports: previewPorts,
  busy: () => ({ agents: new Set(agentActivity().busyAgentIds()), chats: agentActivity().busyChats() }),
});
previewIdleStop.start();
app.get("/preview/ports", async (c) => {
  return c.json({ ports: previewIdleStop.annotate(await previewPorts.list()) });
});
// Stop beside a program in the app's list. Only a program on that list: a
// port anything else on this computer listens on is answered `stopped: false`.
app.post("/preview/ports/stop", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { port?: unknown; agentSlug?: unknown } | null;
  const port = Number(body?.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return c.json({ error: "port is required" }, 400);
  const ended = await previewPorts.stop(port, stringFrom(body?.agentSlug) || null);
  if (ended.length > 0) console.log(`[preview] stopped the program on port ${port} (${ended.length} process(es))`);
  return c.json({ stopped: ended.length > 0 });
});

// The other direction (browser-loopback.ts): servers on the Mac that an
// agent's browser opens at `localhost`. Nothing here can reach the Mac, so the
// Mac app asks what is wanted, with a long wait, and connects back for each
// with `CONNECT mac-dial:<id>`, or says no. A local edition only, like the rest.
const macDials = createMacDials();
app.get("/preview/mac/dials", async (c) => {
  if (env.edition !== "local") return c.notFound();
  const asked = Number(c.req.query("wait") ?? 0);
  const wait = Number.isFinite(asked) ? Math.min(Math.max(asked, 0), 30_000) : 0;
  return c.json({ dials: await macDials.next(wait, c.req.raw.signal) });
});
app.post("/preview/mac/dials/:id/refuse", (c) => {
  if (env.edition !== "local") return c.notFound();
  return c.json({ ok: macDials.refuse(c.req.param("id")) });
});

// Slack channel setup is called by the control plane. On a Mac the agent uses
// an installed workspace app and opens its socket from this runtime.
app.post("/admin/channels/slack/socket", async (c) => {
  if (env.edition !== "local") return c.notFound();
  const body = await c.req.json().catch(() => null);
  const agentSlug = stringFrom(body?.agentSlug);
  const appToken = stringFrom(body?.appToken);
  const botToken = stringFrom(body?.botToken);
  if (!agentSlug || !appToken || !botToken) return c.json({ error: "Both Slack tokens are required." }, 400);
  if (!(await getEditorAgent(state, agentSlug))) return c.json({ error: "agent not found" }, 404);
  try {
    const bot = await registerSlackSocketChannel(state, runtimeSecretStore, { agentSlug, appToken, botToken });
    return c.json({ bot });
  } catch (err) {
    if (err instanceof SlackRegisterError) {
      return c.json({ error: err.message, code: err.code }, err.code === "app_in_use" ? 409 : 422);
    }
    throw err;
  }
});

// Cloud provisions the app and finishes the install through its public OAuth callback.
app.post("/admin/channels/slack/register", async (c) => {
  if (env.edition === "local") return c.json({ error: "Use Slack Socket Mode on this computer." }, 400);
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    returnUrl?: unknown;
    iconPng?: unknown;
    directMessages?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  const agent = await getEditorAgent(state, agentSlug).catch(() => null);
  if (!agent) return c.json({ error: "agent not found" }, 404);
  // The agent's avatar as a base64 PNG, rendered by the control plane. A
  // pixel-art icon is a few KB; the cap just keeps a bad caller from stuffing
  // megabytes through the register body. Oversized → ignored, not an error
  // (the icon is best-effort everywhere).
  const iconPng = stringFrom(body?.iconPng);
  try {
    const result = await registerSlackChannel(
      { state, store: runtimeSecretStore },
      {
        agentSlug,
        agentName: agent.name,
        description: agent.description ?? null,
        returnUrl: stringFrom(body?.returnUrl) || null,
        iconPngBase64: iconPng && iconPng.length <= 700_000 ? iconPng : null,
        // Absent = keep what the app has in Slack (see registerSlackChannel).
        directMessages: typeof body?.directMessages === "boolean" ? body.directMessages : null,
      },
    );
    return c.json(result);
  } catch (err) {
    // No usable App-Config chain → the typed 409 the control plane turns into
    // the Slack setup prompt. `invalid_refresh_token` lands here too: a
    // consumed chain (e.g. one the legacy provider rotated away) needs a
    // fresh paste, and the message says exactly that.
    if (
      err instanceof SlackConfigError &&
      (err.code === "not_configured" || err.code === "invalid_refresh_token")
    ) {
      return c.json({ error: err.message, code: "slack_not_configured" }, 409);
    }
    if (err instanceof SlackConfigError) {
      return c.json({ error: err.message }, 502);
    }
    if (err instanceof SlackRegisterError) {
      const status =
        err.code === "no_public_url" ? 409 : err.code === "network_error" ? 502 : 422;
      return c.json({ error: err.message }, status);
    }
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.post("/admin/channels/slack/disconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  if (env.edition === "local") await disconnectSlackSocketChannel(state, agentSlug);
  else await disconnectSlackChannel(state, agentSlug);
  return c.json({ ok: true });
});

// The owner's switch on the Slack card: whether the agent reads a channel's
// recent messages when it is mentioned there (slack-channel-context.ts).
// Answers with what the agent holds now.
app.post("/admin/channels/slack/settings", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    channelMessages?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug || typeof body?.channelMessages !== "boolean") {
    return c.json({ error: "agentSlug and channelMessages (true | false) are required" }, 400);
  }
  const agent = await getEditorAgent(state, agentSlug).catch(() => null);
  if (!agent) return c.json({ error: "agent not found" }, 404);
  const applied = await updateSlackChannelMessages(state, agentSlug, body.channelMessages);
  return c.json({ ok: true, ...applied });
});

// Durable state of an agent's register-flow Slack connection (registered /
// installed / enabled + bot identity). The control plane's reconcile reads
// this first and falls back to the legacy provider's install list when the
// agent was never registered here.
app.get("/admin/channels/slack/status", async (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  return c.json(await slackAgentStatus(state, runtimeSecretStore, agentSlug));
});

// --- Slack access: the `slack` connection lane ------------------------------
//
// Gateway-authed; the control plane's lane handler is the caller. The agent's
// second Slack app, the one that signs it in to a person's own Slack
// (slack-access.ts) — not the channel bot above. It mints with the SAME
// App-Config chain, so `slack_not_configured` sends the card to the same token
// form the channel card uses.

app.get("/admin/connections/slack/status", async (c) => {
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  return c.json(await slackAccessStatus(runtimeSecretStore, agentSlug));
});

app.post("/admin/connections/slack/register", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    agentSlug?: unknown;
    returnUrl?: unknown;
    connectedBy?: unknown;
  } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  // Who the token will act for. The control plane stamps the signed-in user;
  // without one the slack_* tools would refuse every turn, so refuse here.
  const connectedBy = stringFrom(body?.connectedBy);
  if (!connectedBy) return c.json({ error: "connectedBy is required" }, 400);
  const agent = await getEditorAgent(state, agentSlug).catch(() => null);
  if (!agent) return c.json({ error: "agent not found" }, 404);
  try {
    const result = await registerSlackAccess(
      { env, store: runtimeSecretStore },
      {
        agentSlug,
        agentName: agent.name,
        returnUrl: stringFrom(body?.returnUrl) || null,
        connectedBy,
      },
    );
    return c.json(result);
  } catch (err) {
    if (
      err instanceof SlackConfigError &&
      (err.code === "not_configured" || err.code === "invalid_refresh_token")
    ) {
      return c.json({ error: err.message, code: "slack_not_configured" }, 409);
    }
    if (err instanceof SlackConfigError) return c.json({ error: err.message }, 502);
    if (err instanceof SlackRegisterError) {
      const status =
        err.code === "no_public_url" ? 409 : err.code === "network_error" ? 502 : 422;
      return c.json({ error: err.message }, status);
    }
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.post("/admin/connections/slack/disconnect", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { agentSlug?: unknown } | null;
  const agentSlug = stringFrom(body?.agentSlug);
  if (!agentSlug) return c.json({ error: "agentSlug is required" }, 400);
  return c.json(await disconnectSlackAccess({ env, store: runtimeSecretStore }, agentSlug));
});

app.put("/admin/agents", async (c) => {
  const body = (await c.req.json()) as { agents?: unknown };
  if (!Array.isArray(body.agents)) {
    return c.json({ error: "agents must be an array" }, 400);
  }
  for (const agent of body.agents) {
    const input = normalizeAgentPayload(agent);
    if (!input.ok) return c.json({ error: input.error }, 400);
    await upsertEditorAgent(state, input.agent);
  }
  const rows = await reloadAgents(state);
  return c.json({ ok: true, agents: rows.map((row) => row.slug) });
});

// `?view=summary` leaves out the prompt text (see agentSummary) — the control
// plane's default list reads it, and fetches one agent's full config when its
// page opens.
app.get("/admin/editor/agents", async (c) => {
  const rows = await listEditorAgents(state);
  return c.json({
    agents: c.req.query("view") === "summary" ? rows.map(agentSummary) : rows,
    capabilities: editorCapabilities(),
  });
});

app.post("/admin/editor/agents", async (c) => {
  const input = normalizeAgentPayload(await c.req.json());
  if (!input.ok) return c.json({ error: input.error }, 400);
  // This endpoint also saves an existing agent, so the rule for new slugs
  // applies only when there is no agent of that slug yet (agent-slug.ts).
  const slugProblem = newAgentSlugProblem(input.agent.slug);
  if (slugProblem && !(await getEditorAgent(state, input.agent.slug).catch(() => null))) {
    return c.json({ error: `invalid agent slug: ${slugProblem}` }, 400);
  }
  // upsertEditorAgent reloads the served agents itself — do NOT reload again
  // here (see the PATCH route below for why a second reload is harmful).
  const agent = await upsertEditorAgent(state, input.agent);
  return c.json({ ok: true, agent, capabilities: editorCapabilities() }, 201);
});

app.get("/admin/editor/agents/:agentId", async (c) => {
  try {
    const agent = await getEditorAgent(state, c.req.param("agentId"));
    if (!agent) return c.json({ error: "agent not found" }, 404);
    return c.json({ ok: true, agent, capabilities: editorCapabilities() });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.patch("/admin/editor/agents/:agentId", async (c) => {
  const agentId = c.req.param("agentId");
  // An edit is of the agent in the path. A `slug` in the body used to win, so
  // a caller cleared to edit one agent could save another by naming it there.
  // The control plane now sends the path's slug in the body too; this is the
  // same rule at the place that does the saving.
  const raw: unknown = await c.req.json();
  const body =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? { ...(raw as Record<string, unknown>), slug: agentId.trim().toLowerCase() }
      : raw;
  const input = normalizeAgentPayload(body, agentId);
  if (!input.ok) return c.json({ error: input.error }, 400);
  const refError = await validateAddedListRefs(input.agent);
  if (refError) return c.json({ error: refError }, 400);
  // upsertEditorAgent ends with its own `reloadAgents` — the served agents are
  // rebuilt before this returns. Runtime 0.77.0 added a SECOND reload here (and
  // on create / delete / publish / restore), which was actively harmful: the
  // two reloads ran ~100ms apart, and the second one "disconnected" Lark
  // channels whose WebSocket handshake from the first reload had not finished
  // yet — a no-op in the SDK — so every editor mutation orphaned one live
  // socket per Lark agent, still bound to the ousted instance. Lark
  // load-balances inbound events across all live sockets, so stale instances
  // kept answering (with stale instructions) and every render posted once per
  // instance (4× duplicated replies observed live on 2026-09-02). The
  // in-flight case is now also closed in guardLarkConnect (channels.ts) and
  // reloads are serialized in agents.ts; still, never reload twice per
  // mutation.
  const agent = await upsertEditorAgent(state, input.agent);
  return c.json({ ok: true, agent, capabilities: editorCapabilities() });
});

/**
 * Stamp a finished `agent_assessment` run and/or save a named regression test
 * on an agent's metadata. Metadata-only (no version row) — see
 * `recordAgentAssessment`.
 */
app.post("/admin/editor/agents/:agentId/assessments", async (c) => {
  const body = await c.req.json().catch(() => null);
  const input = normalizeAssessmentPayload(body);
  if (!input.ok) return c.json({ error: input.error }, 400);
  try {
    const assessments = await recordAgentAssessment(state, c.req.param("agentId"), input.value);
    return c.json({ ok: true, assessments });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, message.includes("not found") ? 404 : 400);
  }
});

// --- Agent evaluation (docs/agent-evaluation.md) ---------------------------
// Gateway-authed like every /admin route. The caller is the `agent_eval`
// tool, which has already checked the person's run / edit access with the
// control plane; these routes only validate shape and do the work.

/** A catalog-style model id: `<provider>/<model>`. */
const EVAL_JUDGE_MODEL_PATTERN = /^[a-z0-9][a-z0-9-]*\/[A-Za-z0-9._:-]+$/;

function evalError(c: Context, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const status = /^no (agent|test|run)\b/.test(message) ? 404 : 400;
  return c.json({ error: message }, status);
}

app.get("/admin/evals/:slug/tests", async (c) => {
  try {
    return c.json({ ok: true, tests: await listEvalTests(state, c.req.param("slug")), real_tasks: true, default_model: state.rows.find(r => r.slug === c.req.param("slug"))?.model });
  } catch (err) {
    return evalError(c, err);
  }
});

app.post("/admin/evals/:slug/tests", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = normalizeEvalTest(body?.test);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const slug = c.req.param("slug");
  if (!state.agents.has(slug)) return c.json({ error: `no agent '${slug}'` }, 404);
  try {
    const createdBy = typeof body?.created_by === "string" ? body.created_by : null;
    const test = await addEvalTest(state, slug, parsed.value as EvalTestInput, createdBy);
    return c.json({ ok: true, test });
  } catch (err) {
    return evalError(c, err);
  }
});

app.patch("/admin/evals/:slug/tests/:ref", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = normalizeEvalTest(body?.test, { partial: true });
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  try {
    const test = await updateEvalTest(state, c.req.param("slug"), c.req.param("ref"), parsed.value);
    return c.json({ ok: true, test });
  } catch (err) {
    return evalError(c, err);
  }
});

app.delete("/admin/evals/:slug/tests/:ref", async (c) => {
  try {
    const test = await removeEvalTest(state, c.req.param("slug"), c.req.param("ref"));
    return c.json({ ok: true, test });
  } catch (err) {
    return evalError(c, err);
  }
});

app.post("/admin/evals/:slug/runs", async (c) => {
  const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
  if (!userId) return c.json({ error: "user_id is required: a run executes as a person" }, 400);
  const callerSlug = typeof body.caller_agent_slug === "string" ? body.caller_agent_slug : null;
  const requested = typeof body.judge_model === "string" ? body.judge_model.trim() : "";
  if (requested && !EVAL_JUDGE_MODEL_PATTERN.test(requested)) {
    return c.json({ error: `judge_model must be a catalog id like 'openai/gpt-5.5', not '${requested}'` }, 400);
  }
  // Default judge: the model of the agent asking (it already has working
  // credentials on this computer), else the computer's default model.
  const callerModel = callerSlug ? state.rows.find((row) => row.slug === callerSlug)?.model : undefined;
  const judgeModelId = requested || callerModel || env.defaultModel;
  try {
    const models = body.models;
    if (models !== undefined && (!Array.isArray(models) || !models.length || models.length > 3 || models.some(m => typeof m !== "string" || !EVAL_MODEL_PATTERN.test(m)))) {
      return c.json({ error: "Choose between 1 and 3 models." }, 400);
    }
    const started = await (Array.isArray(models) ? startRealEvalRun : startEvalRun)(state, {
      models: models as string[],
      slug: c.req.param("slug"),
      userId,
      userEmail: typeof body.user_email === "string" ? body.user_email : null,
      trials: typeof body.trials === "number" ? body.trials : 1,
      blockUnmockedTools: body.block_unmocked_tools === true,
      judgeModelId,
      judgeModel: judgeLanguageModel(env, judgeModelId),
      locale: typeof body.locale === "string" ? body.locale : null,
      label: typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 80) : null,
    });
    return c.json({ ok: true, ...started, judge_model: judgeModelId, status: "running" });
  } catch (err) {
    return evalError(c, err);
  }
});

app.post("/admin/evals/:slug/runs/:runId/cancel", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (!cancelEvalRun(c.req.param("slug"), c.req.param("runId"), body.user_id)) {
    return c.json({ error: "Active run not found" }, 404);
  }
  return c.json({ ok: true });
});

app.get("/admin/evals/:slug/runs", async (c) => {
  try {
    return c.json({ ok: true, runs: await listEvalRuns(state, c.req.param("slug")) });
  } catch (err) {
    return evalError(c, err);
  }
});

app.get("/admin/evals/:slug/runs/:runId", async (c) => {
  try {
    const run = await getEvalRun(state, c.req.param("slug"), c.req.param("runId"));
    if (!run) return c.json({ error: `no run '${c.req.param("runId")}'` }, 404);
    return c.json({ ok: true, run });
  } catch (err) {
    return evalError(c, err);
  }
});

function normalizeAssessmentPayload(value: unknown):
  | {
      ok: true;
      value: {
        run?: AgentAssessmentRun;
        saveTest?: { name: string; prompt: string; criteria: string | null };
      };
    }
  | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "assessment payload must be an object" };
  }
  const body = value as Record<string, unknown>;
  const out: {
    run?: AgentAssessmentRun;
    saveTest?: { name: string; prompt: string; criteria: string | null };
  } = {};
  if (body.run !== undefined) {
    const run = body.run;
    if (!run || typeof run !== "object" || Array.isArray(run)) {
      return { ok: false, error: "run must be an object" };
    }
    const record = run as Record<string, unknown>;
    if (
      typeof record.at !== "string" ||
      typeof record.thread_id !== "string" ||
      typeof record.prompt !== "string" ||
      typeof record.by !== "string"
    ) {
      return { ok: false, error: "run requires at, thread_id, prompt, and by strings" };
    }
    out.run = {
      at: record.at,
      thread_id: record.thread_id,
      prompt: record.prompt,
      criteria: typeof record.criteria === "string" ? record.criteria : null,
      by: record.by,
      ...(typeof record.test_name === "string" ? { test_name: record.test_name } : {}),
      ...(record.allow_side_effects === true ? { allow_side_effects: true } : {}),
    };
  }
  if (body.save_test !== undefined) {
    const test = body.save_test;
    if (!test || typeof test !== "object" || Array.isArray(test)) {
      return { ok: false, error: "save_test must be an object" };
    }
    const record = test as Record<string, unknown>;
    if (typeof record.name !== "string" || typeof record.prompt !== "string") {
      return { ok: false, error: "save_test requires name and prompt strings" };
    }
    out.saveTest = {
      name: record.name,
      prompt: record.prompt,
      criteria: typeof record.criteria === "string" ? record.criteria : null,
    };
  }
  if (!out.run && !out.saveTest) {
    return { ok: false, error: "provide run and/or save_test" };
  }
  return { ok: true, value: out };
}

/**
 * Reject ids being ADDED to an agent's list fields that don't resolve to
 * anything: tool ids outside the runtime registry, MCP client ids with no
 * stored client, skill ids with no stored skill. A typo'd id otherwise
 * persists fine and only surfaces later as "the agent silently has no such
 * tool". Only additions relative to the agent's current config are checked —
 * agents may legitimately carry legacy ids from removed tools, and keeping or
 * dropping those must not block a save.
 */
async function validateAddedListRefs(
  input: Partial<RuntimeAgentConfig> & { slug: string },
): Promise<string | null> {
  if (
    !input.tool_names?.length &&
    !input.mcp_client_ids?.length &&
    !input.skill_names?.length &&
    !input.subagent_slugs?.length
  ) {
    return null;
  }
  const current = await getEditorAgent(state, input.slug).catch(() => null);

  if (input.subagent_slugs?.length) {
    if (input.subagent_slugs.includes(input.slug)) {
      return `an agent cannot be its own subagent (${input.slug}).`;
    }
    const held = new Set(current?.subagent_slugs ?? []);
    const existing = new Set((await listEditorAgents(state)).map((a) => a.slug));
    const unknown = input.subagent_slugs.filter((slug) => !existing.has(slug) && !held.has(slug));
    if (unknown.length > 0) {
      return `unknown subagent_slugs: ${unknown.join(", ")}. Reference agents that exist in this agent computer.`;
    }
  }

  if (input.tool_names?.length) {
    const known = knownRuntimeToolIds();
    const held = new Set(current?.tool_names ?? []);
    const unknown = input.tool_names.filter((id) => !known.has(id) && !held.has(id));
    if (unknown.length > 0) {
      return `unknown tool_names: ${unknown.join(", ")}. Pick ids from the tool catalog (agent tools list / GET /admin/editor/tools).`;
    }
    // Admin-only tools attach to the workspace 管理者 alone. Additions only —
    // an admin row that already carries them re-saves fine, and
    // resolveToolsByName drops the ids at build for any row that slips
    // through another write path.
    if (!isAdminAgentSlug(input.slug)) {
      const adminOnly = input.tool_names.filter(
        (id) => ADMIN_ONLY_TOOL_IDS.has(id) && !held.has(id),
      );
      if (adminOnly.length > 0) {
        return `admin-only tool_names: ${adminOnly.join(", ")}. These agent computer ops tools can only be attached to the agent computer 管理者.`;
      }
    }
  }

  if (input.mcp_client_ids?.length) {
    const held = new Set(current?.mcp_client_ids ?? []);
    const unknown: string[] = [];
    for (const id of input.mcp_client_ids) {
      if (held.has(id)) continue;
      const stored = await state.editor.mcp.getById(id).catch(() => null);
      if (!stored) unknown.push(id);
    }
    if (unknown.length > 0) {
      return `unknown mcp_client_ids: ${unknown.join(", ")}. Connect the MCP client first; existing ids are listed under GET /admin/editor/tools.`;
    }
  }

  if (input.skill_names?.length) {
    const skills = await listEditorSkills(state);
    const known = new Set(skills.map((skill) => skill.id));
    const held = new Set((current?.skill_names ?? []).map(normalizeSkillId));
    const unknown = input.skill_names.filter((id) => {
      const canonical = normalizeSkillId(id);
      return !known.has(canonical) && !held.has(canonical);
    });
    if (unknown.length > 0) {
      return `unknown skill_names: ${unknown.join(", ")}. Install or create the skill first; existing ids are listed under GET /admin/skills.`;
    }
  }

  return null;
}

app.delete("/admin/editor/agents/:agentId", async (c) => {
  try {
    // deleteEditorAgent reloads on its own (no second reload — see PATCH).
    const result = await deleteEditorAgent(state, c.req.param("agentId"));
    if (!result.deleted) return c.json({ error: "agent not found" }, 404);
    // Its evaluation tests and runs go with it (evals.ts). Best-effort: a
    // leftover test set is inert and a re-created slug starts from it.
    await deleteEvalDataset(state, c.req.param("agentId")).catch((err: unknown) => {
      console.warn(`[evals] test set not removed for deleted agent ${c.req.param("agentId")}: ${String(err)}`);
    });
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.get("/admin/editor/agents/:agentId/versions", async (c) => {
  try {
    const result = await listAgentVersions(state, c.req.param("agentId"));
    return c.json({ ok: true, ...result, capabilities: editorCapabilities() });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
  }
});

app.get("/admin/editor/agents/:agentId/versions/:versionId", async (c) => {
  try {
    const version = await getAgentVersion(
      state,
      c.req.param("agentId"),
      c.req.param("versionId"),
    );
    if (!version) return c.json({ error: "version not found" }, 404);
    return c.json({ ok: true, version, capabilities: editorCapabilities() });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
  }
});

app.post("/admin/editor/agents/:agentId/versions/:versionId/restore", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    // restoreAgentVersion reloads on its own (no second reload — see PATCH).
    const agent = await restoreAgentVersion(
      state,
      c.req.param("agentId"),
      c.req.param("versionId"),
      parseVersionEditor(body.editor) ?? { kind: "system" },
    );
    return c.json({ ok: true, agent, capabilities: editorCapabilities() });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.get("/admin/editor/tools", async (c) => {
  const mcpClients = await listMcpClients();
  return c.json({
    firstPartyTools: listToolCatalog(),
    // Tools and skills that travel together (bundles.ts); each catalog tool
    // names its bundle, and the picker offers a bundle as one item.
    bundles: listBundleCatalog(),
    // The always-on roster (workspace + skill tools), derived from the same
    // core functions the Agent builds from — see builtin-tools.ts. The control
    // plane used to hand-maintain this list to render the "Built-in tools"
    // dialog and it drifted; serving it makes the runtime the source of truth.
    // Any agent's slug does: the roster never varies by agent, and a workspace
    // with no rows still answers (the paths are not read to register tools).
    builtinTools: await listBuiltinTools(state.env, state.rows[0]?.slug ?? "agent").catch(
      (err: unknown) => {
        // Never fail the whole Tools screen over the built-in listing — the
        // UI falls back to its static copy when this is absent.
        console.warn("[builtin-tools] could not derive the built-in roster", err);
        return undefined;
      },
    ),
    mcpClients,
    toolProviders: Object.keys(state.editor.getToolProviders()),
    capabilities: {
      canCreateCodeTools: false,
      canConnectMcpClients: true,
      canAttachMcpClientsToAgents: true,
      mcpTransports: ["stdio", "http"],
      // HTTP MCP servers can carry static headers and control-plane-owned
      // OAuth connections (mcp-live.ts). The UI gates its auth options on this.
      mcpHttpAuth: true,
    },
  });
});

app.post("/admin/editor/mcp-clients", async (c) => {
  const input = normalizeMcpClientPayload(await c.req.json());
  if (!input.ok) return c.json({ error: input.error }, 400);

  const existing = await findMcpClient(input.client.id);
  if (!existing) {
    await state.editor.mcp.create({
      id: input.client.id,
      name: input.client.name,
      description: input.client.description,
      servers: input.client.servers,
    });
  }

  // editor.mcp.update() (and the LibSQL store underneath it) only writes
  // thin record fields and silently drops `name`/`description`/`servers`.
  // Persist the snapshot the same way we do for agents — write a new
  // mcp_client_versions row and bump the client's activeVersionId.
  await commitMcpClientSnapshot(
    state,
    input.client.id,
    {
      name: input.client.name,
      description: input.client.description,
      servers: input.client.servers,
    },
    { status: "published" },
  );

  const saved = await findMcpClient(input.client.id);
  return c.json({ ok: true, mcpClient: saved ?? input.client }, existing ? 200 : 201);
});

// Delete a stored MCP client. Detaches it from every agent that references it
// first (each detach writes a new agent version and reloads agents), then
// removes the client record and drops mcp-live's cached connection. The
// control plane cleans up its own OAuth connection rows after calling this.
app.delete("/admin/editor/mcp-clients/:id", async (c) => {
  const id = normalizeIdentifier(c.req.param("id"));
  if (!id) return c.json({ error: "invalid MCP client id" }, 400);
  const stored = await state.editor.mcp.getById(id).catch(() => null);
  if (!stored) return c.json({ ok: true, deleted: false });

  try {
    const rows = await listEditorAgents(state);
    for (const row of rows) {
      if ((row.mcp_client_ids ?? []).includes(id)) {
        await upsertEditorAgent(state, {
          slug: row.slug,
          mcp_client_ids: (row.mcp_client_ids ?? []).filter((clientId) => clientId !== id),
        });
      }
    }
    await state.editor.mcp.delete(id);
    evictLiveMcpClient(id);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
  return c.json({ ok: true, deleted: true });
});

// Tool catalog discovery for agents. `GET /info` also surfaces this
// data, but it's bundled together with a lot of unrelated runtime
// status. A dedicated endpoint keeps the loopback contract for the
// `tool_catalog_list` agent tool minimal: the agent should never have
// to parse build hashes, host metadata, or memory store info just to
// learn which tool ids exist.
app.get("/admin/catalog/tools", (c) => {
  return c.json({ tools: listToolCatalog(), bundles: listBundleCatalog() });
});

app.get("/admin/skills", async (c) => {
  const skills = await listEditorSkills(state);
  return c.json({ skills });
});

app.get("/admin/skills/:skillId", async (c) => {
  const resolved = await getEditorSkillResolved(state, c.req.param("skillId"));
  if (!resolved) return c.json({ error: "skill not found" }, 404);
  const skill = await summarizeEditorSkill(state, resolved);
  return c.json({ skill });
});

app.post("/admin/skills", async (c) => {
  const body = (await c.req.json()) as {
    skillId?: unknown;
    description?: unknown;
    instructions?: unknown;
    actor?: unknown;
  };
  const skillId = stringFrom(body.skillId);
  if (!skillId) return c.json({ error: "skillId is required" }, 400);
  const instructions = typeof body.instructions === "string" ? body.instructions : "";
  if (!instructions.trim()) {
    return c.json({ error: "instructions is required" }, 400);
  }
  // Optional provenance from the caller (`skill_upsert` passes the chat
  // requestContext's user/agent). Control-plane uploads don't send it —
  // they stamp the workspace_skills index synchronously themselves.
  const actor =
    body.actor && typeof body.actor === "object"
      ? (body.actor as { userId?: unknown; agentSlug?: unknown })
      : null;
  const actorUserId = actor ? stringFrom(actor.userId) : undefined;
  const actorAgentSlug = actor ? stringFrom(actor.agentSlug) : undefined;
  try {
    const resolved = await upsertEditorSkill(state, {
      skillId,
      description: stringFrom(body.description),
      instructions,
    });
    const skill = await summarizeEditorSkill(state, resolved);
    const propagatedToAgents = await propagateSkillToAttachedAgents(skillId);
    // Report agent-authored changes so the control plane's skill library can
    // attribute them ("Created by <user> with @<agent>"). Only when an actor
    // is present — actor-less calls come from the control plane, which
    // already stamps its own provenance.
    if (actorUserId || actorAgentSlug) {
      reportSkillEvent(env, {
        kind: "upserted",
        skillId: skill.id,
        name: skill.name,
        description: skill.description,
        activeVersionNumber: skill.activeVersionNumber ?? null,
        versionCount: skill.versionCount,
        agentSlug: actorAgentSlug ?? null,
        userId: actorUserId ?? null,
      });
    }
    // `propagatedToAgents` lists `skill_names` holders only; `autoAttached`
    // says agents carry this id anyway (base / Agent Manager / membership
    // skills), so `skill_upsert` doesn't report it as attached to nobody.
    return c.json(
      { ok: true, skill, propagatedToAgents, autoAttached: isAutoAttachedSkillId(skillId) },
      201,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.delete("/admin/skills/:skillId", async (c) => {
  const skillId = c.req.param("skillId");
  const canonical = normalizeSkillId(skillId);
  if (!canonical) {
    return c.json({ error: "invalid skill id" }, 400);
  }
  // Sweep the skill out of every attached agent BEFORE the editor.skill
  // delete so we don't leave dangling on-disk files referencing a
  // skillId that no longer exists. Compare via `normalizeSkillId` so
  // legacy `skills/<id>` refs in older agent snapshots also get pruned.
  const attached = await agentsAttachedToSkill(state, canonical);
  await deleteEditorSkill(state, canonical);
  for (const slug of attached) {
    const row = state.rows.find((agent) => agent.slug === slug);
    const remaining = (row?.skill_names ?? []).filter(
      (id) => normalizeSkillId(id) !== canonical,
    );
    await materializeAttachedSkillsForAgent(state, slug, remaining);
  }
  // Keep the control plane's workspace_skills index in step. Idempotent with
  // the control plane's own delete-route pruning; covers agent-driven
  // deletes the control plane never sees.
  reportSkillEvent(env, { kind: "deleted", skillId: canonical });
  return c.json({ ok: true, propagatedToAgents: attached });
});

app.get("/admin/skills/:skillId/versions", async (c) => {
  const versions = await listEditorSkillVersions(state, c.req.param("skillId"));
  return c.json({ versions });
});

app.get("/admin/skills/:skillId/versions/:versionId", async (c) => {
  const version = await getEditorSkillVersion(
    state,
    c.req.param("skillId"),
    c.req.param("versionId"),
  );
  if (!version) return c.json({ error: "version not found" }, 404);
  return c.json({ version });
});

app.post("/admin/skills/:skillId/restore", async (c) => {
  const skillId = c.req.param("skillId");
  const body = (await c.req.json().catch(() => ({}))) as { versionId?: unknown };
  const versionId = stringFrom(body.versionId);
  if (!versionId) return c.json({ error: "versionId is required" }, 400);
  try {
    const resolved = await restoreEditorSkillVersion(state, skillId, versionId);
    const skill = await summarizeEditorSkill(state, resolved);
    const propagatedToAgents = await propagateSkillToAttachedAgents(skillId);
    return c.json({ ok: true, skill, propagatedToAgents });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

// One file of a skill (`skill_file_read` / `skill_file_edit`, skill-files.ts).
//
// These routes know nothing about people. A skill's files run on every agent
// that carries it, so the tool checks the person in the chat against each of
// `attachedAgents` (tools/skill-files.ts) and sends the ones it checked back as
// `authorizedAgents` with the change.
app.get("/admin/skills/:skillId/files", async (c) => {
  try {
    const listing = await listEditorSkillFiles(state, c.req.param("skillId"));
    if (!listing) return c.json({ error: "skill not found" }, 404);
    return c.json({
      ...listing,
      attachedAgents: await agentsAttachedToSkill(state, listing.id),
      builtIn: await isBakedDefaultSkill(listing.id),
    });
  } catch (err) {
    return skillFileFailure(c, err);
  }
});

app.get("/admin/skills/:skillId/files/content", async (c) => {
  try {
    return c.json(
      await readEditorSkillFile(state, c.req.param("skillId"), c.req.query("path") ?? ""),
    );
  } catch (err) {
    return skillFileFailure(c, err);
  }
});

app.post("/admin/skills/:skillId/files", async (c) => {
  const skillId = normalizeSkillId(c.req.param("skillId"));
  if (!skillId) return c.json({ error: "invalid skill id" }, 400);
  const body = (await c.req.json().catch(() => ({}))) as {
    path?: unknown;
    oldText?: unknown;
    newText?: unknown;
    overwrite?: unknown;
    delete?: unknown;
    authorizedAgents?: unknown;
    actor?: unknown;
  };
  if (typeof body.path !== "string" || !body.path.trim()) {
    return c.json({ error: "path is required" }, 400);
  }
  if (await isBakedDefaultSkill(skillId)) {
    return c.json(
      {
        error: `'${skillId}' ships with Agent OS, and an update would replace a file changed here.`,
        code: "built_in",
      },
      403,
    );
  }
  // An agent that picked the skill up after the caller's check was never
  // checked: nothing is changed, and the caller starts over.
  if (Array.isArray(body.authorizedAgents)) {
    const authorized = new Set(body.authorizedAgents);
    const attached = await agentsAttachedToSkill(state, skillId);
    if (attached.some((slug) => !authorized.has(slug))) {
      return c.json(
        {
          error: "the agents carrying this skill changed while the request was being checked",
          code: "carriers_changed",
          attachedAgents: attached,
        },
        409,
      );
    }
  }
  const actor =
    body.actor && typeof body.actor === "object"
      ? (body.actor as { userId?: unknown; agentSlug?: unknown })
      : null;
  const actorUserId = actor ? stringFrom(actor.userId) : undefined;
  const actorAgentSlug = actor ? stringFrom(actor.agentSlug) : undefined;
  try {
    const result = await editEditorSkillFile(state, {
      skillId,
      path: body.path,
      ...(typeof body.oldText === "string" ? { oldText: body.oldText } : {}),
      ...(typeof body.newText === "string" ? { newText: body.newText } : {}),
      overwrite: body.overwrite === true,
      delete: body.delete === true,
    });
    const skill = await summarizeEditorSkill(state, result.resolved);
    const propagatedToAgents = await propagateSkillToAttachedAgents(skillId);
    if (actorUserId || actorAgentSlug) {
      reportSkillEvent(env, {
        kind: "upserted",
        skillId: skill.id,
        name: skill.name,
        description: skill.description,
        activeVersionNumber: skill.activeVersionNumber ?? null,
        versionCount: skill.versionCount,
        agentSlug: actorAgentSlug ?? null,
        userId: actorUserId ?? null,
      });
    }
    return c.json({
      ok: true,
      path: result.path,
      action: result.action,
      bytes: result.bytes,
      skill: {
        id: skill.id,
        activeVersionNumber: skill.activeVersionNumber,
        versionCount: skill.versionCount,
        files: skill.files,
      },
      propagatedToAgents,
    });
  } catch (err) {
    return skillFileFailure(c, err);
  }
});

/** A refusal the caller can act on keeps its status; anything else is ours. */
function skillFileFailure(c: Context, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return c.json({ error: message }, err instanceof SkillFileError ? err.status : 500);
}

// One-shot operator endpoint that scans the legacy on-disk
// `<root>/skills/<id>/SKILL.md` layout (the pre-editor.skill source of
// truth) and publishes anything not yet known to `editor.skill`. Safe to
// rerun — skills already present in `editor.skill` are skipped without
// creating a duplicate version. Use this after upgrading to the editor.skill
// model so existing `skill_names` attachments stop dangling.
app.post("/admin/skills/import", async (c) => {
  const result = await importTenantSkillsFromDisk(
    state,
    tenantSharedSkillsPath(env.root),
  );
  for (const skillId of result.imported) {
    await propagateSkillToAttachedAgents(skillId);
  }
  return c.json({ ok: true, ...result });
});

async function propagateSkillToAttachedAgents(skillId: string): Promise<string[]> {
  const attached = await agentsAttachedToSkill(state, skillId);
  for (const slug of attached) {
    const row = state.rows.find((agent) => agent.slug === slug);
    if (!row) continue;
    await materializeAttachedSkillsForAgent(state, slug, row.skill_names);
  }
  return attached;
}

// Multi-file skill upload. Accepts a zipped bundle under the `file`
// multipart field; the operator can optionally override the skill id
// with a `skillId` field, otherwise we derive it from the SKILL.md
// frontmatter inside the bundle.
//
// Policy (see config.ts for the constants):
//   * ≤2MB compressed, ≤10MB uncompressed, ≤50 files.
//   * SKILL.md must exist at the bundle root.
//   * Only text-like extensions (.md/.txt/.json/.yaml/.yml/.csv/.sh/.py/.js/.ts).
//   * No path traversal, no `.history/` entries, no symlinks (fflate
//     ignores file-mode metadata so unzipped entries are plain files).
app.post("/admin/skills/bundle", async (c) => {
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: "expected multipart/form-data body" }, 400);
  }

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return c.json({ error: "missing 'file' field" }, 400);
  }
  if (file.size > SKILL_BUNDLE_MAX_COMPRESSED_BYTES) {
    return c.json(
      {
        error: `bundle exceeds compressed cap (${SKILL_BUNDLE_MAX_COMPRESSED_BYTES} bytes)`,
        code: "compressed_too_large",
      },
      413,
    );
  }

  let zipBytes: Uint8Array;
  try {
    zipBytes = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    return c.json(
      { error: `could not read upload: ${err instanceof Error ? err.message : String(err)}` },
      400,
    );
  }

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zipBytes);
  } catch (err) {
    return c.json(
      { error: `not a valid zip archive: ${err instanceof Error ? err.message : String(err)}` },
      400,
    );
  }

  // Pass 1: drop directory entries + OS junk (__MACOSX, .DS_Store,
  // Thumbs.db, AppleDouble ._* files) so they never reach the
  // allowlist. Tools like Finder's "Compress" and `zip -r` smuggle
  // these in automatically — rejecting on them would just confuse the
  // operator.
  const realEntries: Array<{ rawPath: string; data: Uint8Array }> = [];
  for (const [rawPath, data] of Object.entries(entries)) {
    if (rawPath.endsWith("/") || rawPath.endsWith("\\")) continue;
    if (isSkillBundleJunkEntry(rawPath)) continue;
    realEntries.push({ rawPath, data });
  }

  // Pass 2: if every remaining entry lives under the same top-level
  // folder (the shape of "zip a folder" output), strip that wrapper so
  // an `xlsx/SKILL.md` bundle still resolves SKILL.md at the root.
  const commonRoot = detectSkillBundleCommonRoot(
    realEntries.map((entry) => entry.rawPath),
  );
  const rootPrefix = commonRoot ? `${commonRoot}/` : "";

  const files: SkillBundleFile[] = [];
  let totalUncompressed = 0;
  for (const { rawPath, data } of realEntries) {
    const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const stripped = rootPrefix && normalized.startsWith(rootPrefix)
      ? normalized.slice(rootPrefix.length)
      : normalized;

    const rel = normalizeSkillBundleEntryPath(stripped);
    if (!rel) {
      return c.json(
        { error: `invalid path in bundle: ${rawPath}`, code: "invalid_path", path: rawPath },
        400,
      );
    }

    const dot = rel.lastIndexOf(".");
    const ext = dot >= 0 ? rel.slice(dot).toLowerCase() : "";
    if (!SKILL_BUNDLE_ALLOWED_EXTENSIONS.has(ext)) {
      return c.json(
        {
          error: `file type ${ext || "(no extension)"} not allowed in skill bundles`,
          code: "disallowed_extension",
          path: rel,
        },
        400,
      );
    }

    totalUncompressed += data.byteLength;
    if (totalUncompressed > SKILL_BUNDLE_MAX_UNCOMPRESSED_BYTES) {
      return c.json(
        {
          error: `bundle exceeds uncompressed cap (${SKILL_BUNDLE_MAX_UNCOMPRESSED_BYTES} bytes)`,
          code: "uncompressed_too_large",
        },
        413,
      );
    }

    files.push({ path: rel, data });
    if (files.length > SKILL_BUNDLE_MAX_FILES) {
      return c.json(
        {
          error: `bundle has more than ${SKILL_BUNDLE_MAX_FILES} files`,
          code: "too_many_files",
        },
        413,
      );
    }
  }

  if (files.length === 0) {
    return c.json({ error: "bundle is empty", code: "empty" }, 400);
  }

  const skillMdEntry = files.find((entry) => entry.path === "SKILL.md");
  if (!skillMdEntry) {
    return c.json(
      {
        error: "bundle missing SKILL.md at root",
        code: "missing_skill_md",
      },
      400,
    );
  }

  // Skill id resolution: explicit form field wins; otherwise we parse
  // the frontmatter `name:` from SKILL.md; otherwise we fall back to
  // the uploaded filename (minus `.zip`). The runtime helper applies
  // the strict slug regex and throws if nothing usable is found.
  const overrideId = stringFrom(form.get("skillId"));
  let resolvedId = overrideId;
  if (!resolvedId) {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(skillMdEntry.data);
    const fmName = text.match(/^---\n[\s\S]*?\nname:\s*([^\n]+)\n[\s\S]*?\n---/m)?.[1]?.trim();
    if (fmName) {
      resolvedId = fmName.replace(/^["']|["']$/g, "");
    } else {
      resolvedId = file.name.replace(/\.zip$/i, "");
    }
  }

  try {
    const resolved = await publishEditorSkillBundle(state, {
      skillId: resolvedId,
      files,
    });
    const skill = await summarizeEditorSkill(state, resolved);
    const propagatedToAgents = await propagateSkillToAttachedAgents(resolvedId);
    return c.json(
      {
        ok: true,
        skill,
        propagatedToAgents,
        fileCount: files.length,
        uncompressedBytes: totalUncompressed,
      },
      201,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

// --- Agent Plugins (https://agent-plugins.org, spec v1.0.0) -----------------
//
// A plugin is a directory with a `plugin.json` manifest, optional
// `skills/*/SKILL.md` skills, and an optional `mcp.json` of MCP servers.
// Uploaded as a zip of that directory; agent-plugins.ts validates it against
// the spec, materializes it under `<root>/plugins/<name>/`, publishes its
// skills into editor.skill (plugin-prefixed ids), and registers its MCP
// servers as one stored MCP client. Attachment to agents stays manual via
// the existing `skill_names` / `mcp_client_ids` paths.
app.get("/admin/plugins", async (c) => {
  const plugins = await listInstalledAgentPlugins(env.root);
  return c.json({ plugins });
});

app.post("/admin/plugins", async (c) => {
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: "expected multipart/form-data body" }, 400);
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return c.json({ error: "missing 'file' field" }, 400);
  }
  if (file.size > PLUGIN_BUNDLE_MAX_COMPRESSED_BYTES) {
    return c.json(
      {
        error: `plugin archive exceeds compressed cap (${PLUGIN_BUNDLE_MAX_COMPRESSED_BYTES} bytes)`,
        code: "compressed_too_large",
      },
      413,
    );
  }
  let zipBytes: Uint8Array;
  try {
    zipBytes = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    return c.json(
      { error: `could not read upload: ${err instanceof Error ? err.message : String(err)}` },
      400,
    );
  }
  const unpacked = unpackAgentPluginArchive(zipBytes);
  if (!unpacked.ok) {
    return c.json({ error: unpacked.error, code: unpacked.code }, unpacked.status);
  }
  try {
    const result = await installAgentPlugin(state, unpacked.files);
    if (!result.ok) {
      return c.json({ error: result.error, code: result.code }, result.status);
    }
    return c.json({ ok: true, ...result.report }, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

app.delete("/admin/plugins/:pluginName", async (c) => {
  try {
    const result = await uninstallAgentPlugin(state, c.req.param("pluginName"));
    if (!result.ok) return c.json({ error: result.error }, result.status);
    return c.json({ ok: true, ...result.report });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

registerTiktokPostFormRoutes(app);
registerWorkspaceRoutes(app, { root: env.root, state });
registerOpsRoutes(app, { root: env.root, state });
registerProjectRoutes(app, {
  root: env.root,
  onMembershipSynced: () => reloadAgents(state).then(() => undefined),
});

// Group membership push: the control plane replaces each listed agent's full
// list of HQ groups, and being in one attaches the group tools (agents.ts).
// Rebuild so the change takes effect this turn; a failed reload just defers
// to the next one, since the copy is already written.
app.post("/v1/group-membership/sync", async (c) => {
  const entries = parseGroupMembershipSync(await c.req.json().catch(() => null));
  if (!entries) return c.json({ error: "agents array required" }, 400);
  setAgentGroupIds(env.root, entries);
  if (entries.length > 0) await reloadAgents(state).catch(() => undefined);
  return c.json({ synced: entries.length });
});


// Per-agent skill listing. Skills are tenant-shared (single editor.skill
// namespace per runtime) — there is no per-agent skill library — so this
// endpoint always returns the full tenant library. The agent-aware
// shape is retained for back-compat with the existing UI that resolves
// `skill_names` against this list.
app.get("/admin/agents/:agentId/skills", async (c) => {
  const agentId = c.req.param("agentId");
  const row = state.rows.find((agent) => agent.slug === agentId);
  if (!row) return c.json({ error: `unknown agent ${agentId}` }, 404);
  const skills = await listEditorSkills(state);
  return c.json({ skills });
});

// Per-agent skill upsert is a thin alias over the tenant-scoped upsert
// endpoint. Skills are global; the `agentId` here is purely scope for
// downstream propagation logging and tenant-routing.
app.post("/admin/agents/:agentId/skills", async (c) => {
  const agentId = c.req.param("agentId");
  const row = state.rows.find((agent) => agent.slug === agentId);
  if (!row) return c.json({ error: `unknown agent ${agentId}` }, 404);
  const body = (await c.req.json()) as {
    skillId?: unknown;
    description?: unknown;
    instructions?: unknown;
  };
  const skillId = stringFrom(body.skillId);
  if (!skillId) return c.json({ error: "skillId is required" }, 400);
  const instructions = typeof body.instructions === "string" ? body.instructions : "";
  if (!instructions.trim()) {
    return c.json({ error: "instructions is required" }, 400);
  }
  try {
    const resolved = await upsertEditorSkill(state, {
      skillId,
      description: stringFrom(body.description),
      instructions,
    });
    const skill = await summarizeEditorSkill(state, resolved);
    const propagatedToAgents = await propagateSkillToAttachedAgents(skillId);
    return c.json({ ok: true, skill, propagatedToAgents }, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

// Mastra's built-in write handlers currently resolve Memory through the
// editor-hydrated agent and can fail with "Memory is not initialized" even
// though the storage domain is healthy. These narrow fallbacks write to the
// same LibSQL memory tables that the built-in read handlers already query.
app.post("/api/memory/threads", async (c) => {
  const agentId = stringFrom(c.req.query("agentId"));
  if (agentId && !state.rows.some((agent) => agent.slug === agentId)) {
    return c.json({ error: `unknown agent ${agentId}` }, 404);
  }

  const body = await readJsonBody(c);
  if (!body.ok) return c.json({ error: body.error }, 400);

  const threadId = stringFrom(body.value.threadId);
  const resourceId = stringFrom(body.value.resourceId);
  if (!threadId) return c.json({ error: "threadId is required" }, 400);
  if (!resourceId) return c.json({ error: "resourceId is required" }, 400);

  const memoryStore = await state.storage.getStore("memory");
  if (!memoryStore) return c.json({ error: "Memory storage is not initialized" }, 400);

  const existing = await memoryStore.getThreadById({ threadId });
  if (existing) {
    if (existing.resourceId !== resourceId) {
      return c.json({ error: "Access denied: thread belongs to a different resource" }, 403);
    }
    return c.json(existing);
  }

  const now = new Date();
  const thread: StorageThreadType = {
    id: threadId,
    resourceId,
    title: stringFrom(body.value.title),
    metadata: recordFrom(body.value.metadata),
    createdAt: now,
    updatedAt: now,
  };
  const saved = await memoryStore.saveThread({ thread });
  return c.json(saved, 201);
});

// Batch-delete memory threads (and their messages) by id. The control plane
// calls this when an agent is hard-deleted (e.g. the Lark uninstall hook) to
// purge that agent's chat transcripts from the shared LibSQL memory store.
// Memory threads aren't agent-scoped at the storage layer, so the caller
// resolves the agent's thread ids from Supabase `chat_sessions` and passes
// them here. Best-effort per id: a failure on one thread doesn't abort the
// rest.
app.post("/admin/memory/threads/delete", async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | { threadIds?: unknown }
    | null;
  const threadIds = Array.isArray(body?.threadIds)
    ? body.threadIds.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      )
    : [];
  if (threadIds.length === 0) return c.json({ ok: true, deleted: 0, errors: [] });

  const memoryStore = await state.storage.getStore("memory");
  if (!memoryStore) return c.json({ error: "Memory storage is not initialized" }, 400);

  let deleted = 0;
  const errors: string[] = [];
  for (const threadId of threadIds) {
    try {
      await memoryStore.deleteThread({ threadId });
      deleted += 1;
    } catch (err) {
      errors.push(`${threadId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return c.json({ ok: true, deleted, errors });
});

// Read the working-memory profile one agent keeps about one user (the "task
// memory" it maintains across threads) for display in the chat UI. Documents
// are scoped per agent per user, so `agentSlug` is part of the identity of the
// document; omitting it reads the legacy shared document at the bare
// resourceId, which is what a control plane deployed before that change asks
// for during a rollout.
app.get("/admin/memory/working", async (c) => {
  const resourceId = c.req.query("resourceId");
  if (!resourceId) return c.json({ error: "resourceId is required" }, 400);
  const agentSlug = stringFrom(c.req.query("agentSlug"));
  if (agentSlug && !state.rows.some((agent) => agent.slug === agentSlug)) {
    return c.json({ error: `unknown agent ${agentSlug}` }, 404);
  }
  const threadId = c.req.query("threadId") ?? "";
  const workingMemory = await readResourceWorkingMemory(state, resourceId, threadId, agentSlug);
  return c.json({ workingMemory: workingMemory ?? null });
});

app.post("/api/memory/save-messages", async (c) => {
  const agentId = stringFrom(c.req.query("agentId"));
  if (agentId && !state.rows.some((agent) => agent.slug === agentId)) {
    return c.json({ error: `unknown agent ${agentId}` }, 404);
  }

  const body = await readJsonBody(c);
  if (!body.ok) return c.json({ error: body.error }, 400);
  if (!Array.isArray(body.value.messages)) {
    return c.json({ error: "messages must be an array" }, 400);
  }

  const memoryStore = await state.storage.getStore("memory");
  if (!memoryStore) return c.json({ error: "Memory storage is not initialized" }, 400);

  const messages: MastraDBMessage[] = [];
  for (const raw of body.value.messages) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return c.json({ error: "message payloads must be objects" }, 400);
    }
    const message = raw as Record<string, unknown>;
    const threadId = stringFrom(message.threadId);
    const resourceId = stringFrom(message.resourceId);
    const role = stringFrom(message.role);
    if (!threadId || !resourceId || !role) {
      return c.json({ error: "each message must include threadId, resourceId, and role" }, 400);
    }
    const thread = await memoryStore.getThreadById({ threadId });
    if (!thread) return c.json({ error: `thread ${threadId} not found` }, 404);
    if (thread.resourceId !== resourceId) {
      return c.json({ error: "Access denied: message belongs to a different resource" }, 403);
    }
    messages.push({
      ...message,
      id: stringFrom(message.id) ?? crypto.randomUUID(),
      role,
      threadId,
      resourceId,
      type: stringFrom(message.type) ?? "text",
      content: message.content,
      createdAt: dateFrom(message.createdAt) ?? new Date(),
    } as MastraDBMessage);
  }

  // Dedupe: when the caller hits this route as a fallback for Mastra's
  // unreliable internal save hook, both writes (Mastra's auto-persist and
  // this explicit save) can land — once a `@mastra/core` upgrade fixes the
  // hook, every turn appears twice in the UI. The caller passes
  // `dedupeAfter` as an ISO timestamp recorded just BEFORE invoking
  // `agent.stream()`; if Mastra already wrote rows during the stream
  // (i.e. any message in the thread is newer than that timestamp), we skip
  // this save entirely. If we see none, Mastra's hook silently no-op'd and
  // we save as a fallback.
  const dedupeAfter = dateFrom(body.value.dedupeAfter);
  if (dedupeAfter && messages.length > 0) {
    const threadIds = new Set(messages.map((m) => m.threadId).filter((id): id is string => Boolean(id)));
    let hookAlreadyPersisted = false;
    for (const threadId of threadIds) {
      const probe = await memoryStore.listMessages({
        threadId,
        perPage: 1,
        page: 0,
        filter: { dateRange: { start: dedupeAfter, startExclusive: false } },
      }).catch(() => null);
      if (probe && Array.isArray(probe.messages) && probe.messages.length > 0) {
        hookAlreadyPersisted = true;
        break;
      }
    }
    if (hookAlreadyPersisted) {
      return c.json({ ok: true, skipped: true, reason: "mastra-hook-already-persisted" });
    }
  }

  const saved = await memoryStore.saveMessages({ messages });
  return c.json(saved);
});

// Retired routes must never revive an old tool call after the UI has moved
// on to conversational confirmation. Old run records are ended at boot.
app.use("/api/agents/:slug/:action", async (c, next) => {
  if (["approve-tool-call", "decline-tool-call", "resume"].includes(c.req.param("action"))) {
    return c.json({ error: "Approval pauses have been retired. Continue in the conversation." }, 410);
  }
  return next();
});

// LINE inbound webhook. Registered explicitly (and BEFORE `MastraServer.init()`
// so Hono runs us first) instead of relying on Mastra's auto-generated channel
// webhook routes: the adapter snapshots `apiRoutes` ONCE at init, so an agent
// whose LINE channel is enabled after boot — the normal connect flow, which
// hot-reloads agents — would never get its route mounted. Resolving the agent
// per-request keeps this correct across `reloadAgents()`.
//
// Auth: the path is carved out of the gateway-secret middleware
// (isPublicChannelPath); the adapter's `handleWebhook` verifies LINE's
// `x-line-signature` HMAC over the raw body and 401s mismatches.
app.post("/api/agents/:agentId/channels/line/webhook", async (c) => {
  const slug = c.req.param("agentId");
  const channels = state.agents.get(slug)?.getChannels();
  if (!channels?.hasAdapter("line")) {
    return c.json({ error: "line channel is not enabled for this agent" }, 404);
  }
  // `waitUntil` backgrounds the agent turn so LINE gets its 200 within the
  // webhook timeout; failures land in the runtime log, not the response.
  return channels.handleWebhookEvent("line", c.req.raw, {
    waitUntil: (task) =>
      void task.catch((err) => {
        console.error(`[line] webhook processing failed for agent ${slug}:`, err);
      }),
  });
});

// Slack inbound webhook (register-flow apps; legacy provider installs keep
// posting to `/slack/events/:id`). Same shape and reasoning as the LINE route
// above: registered explicitly, agent resolved per request so a channel
// enabled after boot gets its route, adapter verifies Slack's HMAC itself.
app.post("/api/agents/:agentId/channels/slack/webhook", async (c) => {
  const slug = c.req.param("agentId");
  const channels = state.agents.get(slug)?.getChannels();
  if (!channels?.hasAdapter("slack")) {
    // Slack's URL verification can arrive while the channel is still being
    // wired (the manifest declares the request_url before the OAuth install
    // enables the channel). Answering the challenge is stateless and keeps
    // the minted app's event subscription valid.
    const body = (await c.req.json().catch(() => null)) as {
      type?: unknown;
      challenge?: unknown;
    } | null;
    if (body?.type === "url_verification" && typeof body.challenge === "string") {
      return c.json({ challenge: body.challenge });
    }
    return c.json({ error: "slack channel is not enabled for this agent" }, 404);
  }
  // `waitUntil` backgrounds the agent turn so Slack gets its 200 within its
  // 3-second event deadline; failures land in the runtime log.
  return channels.handleWebhookEvent("slack", c.req.raw, {
    waitUntil: (task) =>
      void task.catch((err) => {
        console.error(`[slack] webhook processing failed for agent ${slug}:`, err);
      }),
  });
});

// Teams inbound webhook. Same shape and reasoning as the LINE route above:
// registered explicitly (BEFORE `MastraServer.init()`), agent resolved per
// request so a channel enabled after boot gets its route. Auth: the path is
// carved out of the gateway-secret middleware (isPublicChannelPath); the
// adapter's stack validates the Bot Framework connector JWT in the
// Authorization header and 401s missing/invalid tokens. No challenge branch —
// Bot Framework has no URL-verification handshake.
app.post("/api/agents/:agentId/channels/teams/webhook", async (c) => {
  const slug = c.req.param("agentId");
  const channels = state.agents.get(slug)?.getChannels();
  if (!channels?.hasAdapter("teams")) {
    return c.json({ error: "teams channel is not enabled for this agent" }, 404);
  }
  // `waitUntil` backgrounds the agent turn so Bot Framework gets its 200
  // within its ~15-second delivery window; failures land in the runtime log.
  return channels.handleWebhookEvent("teams", c.req.raw, {
    waitUntil: (task) =>
      void task.catch((err) => {
        console.error(`[teams] webhook processing failed for agent ${slug}:`, err);
      }),
  });
});

// Agent OS turn delivery (agentos-adapter.ts). Same explicit, per-request
// agent resolution as the LINE route above, but NOT carved out of the
// gateway-secret middleware: only the control plane's turn dispatcher calls
// it. No `waitUntil`: the adapter answers once core has accepted the message
// (a run started, or the message joined the running one), which is what the
// dispatcher records as delivered. An unknown agent answers 410, so the
// dispatcher fails that turn instead of reading a 404 as an old image.
app.post("/api/agents/:agentId/channels/agentos/webhook", async (c) => {
  const slug = c.req.param("agentId");
  const channels = state.agents.get(slug)?.getChannels();
  if (!channels?.hasAdapter(AGENTOS_PLATFORM)) {
    return c.json({ error: "this agent is not on this agent computer" }, 410);
  }
  return channels.handleWebhookEvent(AGENTOS_PLATFORM, c.req.raw);
});

// Is this agent computer still running the turn? The control plane asks when
// a turn's lease runs out. `outcome` (when present) is how a turn that ended
// here finished, for a complete call that never got through.
app.get("/admin/agentos/turns/:turnId", (c) => {
  const turnId = c.req.param("turnId");
  if (agentosTurns.byTurn(turnId)) return c.json({ alive: true });
  const ended = agentosTurns.ended(turnId);
  return c.json(ended ? { alive: false, outcome: ended.outcome, error: ended.error } : { alive: false });
});

// Stop, pressed on the turn's card in Agent OS.
app.post("/admin/agentos/turns/:turnId/cancel", (c) => {
  return c.json({ cancelled: agentosTurns.cancel(c.req.param("turnId")) });
});

// iMessage inbound webhook (Photon). Same shape and reasoning as the LINE
// route above: registered explicitly (BEFORE `MastraServer.init()`), agent
// resolved per request so a channel enabled after boot gets its route. Auth:
// the path is carved out of the gateway-secret middleware
// (isPublicChannelPath); Photon's adapter verifies the `X-Spectrum-Signature`
// HMAC and rejects mismatches (401) and stale timestamps (400).
app.post("/api/agents/:agentId/channels/imessage/webhook", async (c) => {
  const slug = c.req.param("agentId");
  const channels = state.agents.get(slug)?.getChannels();
  if (!channels?.hasAdapter("imessage")) {
    return c.json({ error: "imessage channel is not enabled for this agent" }, 404);
  }
  // `waitUntil` backgrounds the agent turn so Photon gets its 200 promptly;
  // failures land in the runtime log, not the response.
  return channels.handleWebhookEvent("imessage", c.req.raw, {
    waitUntil: (task) =>
      void task.catch((err) => {
        console.error(`[imessage] webhook processing failed for agent ${slug}:`, err);
      }),
  });
});

// Email inbound webhook (AgentMail). Same shape and reasoning as the iMessage
// route above. Auth: the path is carved out of the gateway-secret middleware
// (isPublicChannelPath), and the adapter verifies the Svix signature.
app.post("/api/agents/:agentId/channels/email/webhook", async (c) => {
  const slug = c.req.param("agentId");
  const channels = state.agents.get(slug)?.getChannels();
  if (!channels?.hasAdapter("email")) {
    return c.json({ error: "email channel is not enabled for this agent" }, 404);
  }
  // `waitUntil` backgrounds the agent turn: AgentMail allows 15 seconds for a 2xx.
  return channels.handleWebhookEvent("email", c.req.raw, {
    waitUntil: (task) =>
      void task.catch((err) => {
        console.error(`[email] webhook processing failed for agent ${slug}:`, err);
      }),
  });
});

// Slack OAuth install redirect (register flow). The operator's browser lands
// here after approving the install; the signed `state` binds the request to
// one agent and this runtime (slack-register.ts). On success the channel is
// enabled and the browser goes back to the workspace page that started the
// connect (or a bare confirmation when none was passed).
app.get("/api/channels/slack/oauth/callback", async (c) => {
  const oauthError = c.req.query("error");
  if (oauthError) {
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>Slack connection failed</title><p>Slack did not complete the install: ${escapeHtml(oauthError)}. You can close this window and try connecting again from your agent computer.</p>`,
      400,
    );
  }
  const code = c.req.query("code");
  const stateParam = c.req.query("state");
  if (!code || !stateParam) {
    return c.html(
      '<!doctype html><meta charset="utf-8"><title>Slack connection failed</title><p>This link is incomplete. Start the connect again from your agent computer.</p>',
      400,
    );
  }
  try {
    const result = await completeSlackOAuth(
      { state, store: runtimeSecretStore },
      { code, state: stateParam },
    );
    if (result.returnUrl) return c.redirect(result.returnUrl);
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>Slack connected</title><p>The agent is now connected to ${
        result.teamName ? escapeHtml(result.teamName) : "your Slack workspace"
      }. You can close this window.</p>`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[slack] oauth callback failed:", err);
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>Slack connection failed</title><p>${escapeHtml(message)}</p><p>You can close this window and try connecting again from your agent computer.</p>`,
      400,
    );
  }
});

// Slack ACCESS install redirect (the `slack` connection lane). The person's
// browser lands here after approving the install in their own Slack; the
// signed `state` binds it to one agent (slack-access.ts). On success the
// browser goes back to the page that started the connect, whose card is
// polling the lane status — or to a bare confirmation when none was passed.
app.get("/api/connections/slack/oauth/callback", async (c) => {
  const oauthError = c.req.query("error");
  if (oauthError) {
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>Slack connection failed</title><p>Slack did not finish connecting: ${escapeHtml(oauthError)}. You can close this window and try again from your agent computer.</p>`,
      400,
    );
  }
  const code = c.req.query("code");
  const stateParam = c.req.query("state");
  if (!code || !stateParam) {
    return c.html(
      '<!doctype html><meta charset="utf-8"><title>Slack connection failed</title><p>This link is incomplete. Start the connect again from your agent computer.</p>',
      400,
    );
  }
  try {
    const result = await completeSlackAccessOAuth(
      { env, store: runtimeSecretStore },
      { code, state: stateParam },
    );
    if (result.returnUrl) return c.redirect(result.returnUrl);
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>Slack connected</title><p>The agent can now work in ${
        result.teamName ? escapeHtml(result.teamName) : "your Slack workspace"
      }${result.userName ? ` as ${escapeHtml(result.userName)}` : ""}. You can close this window.</p>`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[slack-access] oauth callback failed:", err);
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>Slack connection failed</title><p>${escapeHtml(message)}</p><p>You can close this window and try again from your agent computer.</p>`,
      400,
    );
  }
});

// Stored messages leave without the file bytes their tool calls hold (a
// picture a tool read is megabytes of base64, stored twice). Must register
// BEFORE `MastraServer.init()` so it wraps Mastra's own handlers for these
// routes. See thread-history-trim.ts.
app.use("/api/memory/threads/:threadId/messages", threadHistoryWithoutToolFileBytes);
app.use("/api/memory/network/threads/:threadId/messages", threadHistoryWithoutToolFileBytes);

// Mount Mastra's full HTTP surface (`/api/agents`, `/api/memory/*`,
// `/api/observability/*`, `/api/editor/*`, …). The adapter reads our Mastra
// instance and wires its built-in handlers onto the same Hono app, so our
// admin/health routes and Mastra's API live side by side.
const mastraServer = new MastraServer({
  app: app as unknown as HonoApp,
  mastra: state.mastra,
  // We trust the gateway-secret middleware above and don't want Mastra's
  // per-route auth gates to interfere — the runtime is private to its container
  // and the gateway is the only public entrypoint.
  customRouteAuthConfig: new Map(),
  // Stream chunks include tool definitions and approval payloads. The
  // Next.js proxy needs the full chunks to scrape `tool-call-approval` /
  // `tool-call-suspended` events into `pending_approvals`, so opt out of
  // Mastra's redactor.
  streamOptions: { redact: false },
});
await mastraServer.init();

// Fail-fast crash recovery: anything still marked queued/running/waiting on
// disk from a prior process gets flipped to `failed`. Must run AFTER routes
// are registered (so the recover routine can use the same helpers Mastra
// exposes via `app`) and BEFORE we open the listening socket (so we don't
// race with a fresh enqueue ping). See background-runs.ts for details.
const recovery = await recoverOrphanedRuns(state);
if (recovery.failed > 0) {
  console.log(
    JSON.stringify({
      level: "warn",
      msg: "background-runs recovered orphans",
      scanned: recovery.scanned,
      failed: recovery.failed,
      epoch: state.runtimeEpoch,
    }),
  );
}

// Run logs are kept RUN_LOG_KEEP_DAYS after their last write, then deleted
// here with no backup. After orphan recovery, so a run the last process left
// "running" is settled first; an unfinished run's log is never deleted.
// See background-run-log-retention.ts.
const runLogPruner = startRunLogPruner(env.root);

// Mirror local background-run state onto the Agent OS control plane every few
// minutes. Without this, headless paths (cron, agent delegation) without a
// connected chat client never converge their `background_agent_runs`
// rows. The sweeper is a no-op when `agentOsApiUrl` is not configured (e.g.
// `self-test`).
const backgroundRunSweeper = startBackgroundRunSweeper(state);

// Per-tenant schedule tick (projects.md §7.3): asks the control plane to
// dispatch THIS tenant's due task tickets every minute. The control plane's
// cron is the watchdog for runtimes that are asleep or down. No-op without
// `agentOsApiUrl` (e.g. `self-test`).
const taskDispatcher = startTaskDispatcher(state);

// Stale-span sweeper: closes root spans still RUNNING from before this
// process started (and, as a backstop, any past the threshold), and clears
// the abandoned mark from runs that ended after all. See
// `observability-sweeper.ts` for the rationale. This is the safety net for
// the cases the SIGTERM handler below cannot cover (hard kill, OOM,
// mid-flush crash) and also reconciles historical residue from earlier
// deployments that predate the shutdown handler.
const observabilitySweeper = startObservabilitySweeper(state, readSweeperConfig());

// Hidden agent_assessment test threads are user-invisible, so nothing else
// ever deletes them; this TTL sweeper reclaims the DB rows and any per-thread
// workspace directories the target agents wrote during tests.
const assessmentSweeper = startAssessmentSweeper(state, readAssessmentSweeperConfig());

// A line in the logs each time the event loop stands still for 2 s or more,
// the way the provider's readiness check sees it fail, and a Sentry warning
// for one long enough to fail that check, at most hourly (event-loop-stall.ts).
startEventLoopStallLog({
  report: (stall) => captureRuntimeMessage("agent computer event loop stalled", stall, "warning"),
});

// Realtime voice: Twilio answers a phone call by connecting a bidirectional
// Media Streams socket, and the web app opens an equivalent socket from the
// browser. Both land on the same session core (src/voice/), differing only in
// codec — `audio/pcmu` for the phone, `audio/pcm` @24kHz for the browser.

/**
 * Read a Twilio webhook's form and check its `X-Twilio-Signature` against the
 * agent's auth token. Null means forged or unsigned. Twilio signs the URL it
 * dialled; behind the provider's TLS terminator the request looks like
 * http:// internally, so the URL is rebuilt from the forwarded host with https
 * — signing the internal URL would never match.
 */
async function readSignedTwilioForm(
  c: Context,
  slug: string,
): Promise<{ form: Record<string, string>; forwardedHost: string } | null> {
  const form = Object.fromEntries(
    Array.from((await c.req.formData()).entries()).map(([k, v]) => [k, String(v)]),
  );
  const { authToken: authTokenKey } = twilioSecretKeys(slug);
  const forwardedHost = c.req.header("x-forwarded-host") ?? c.req.header("host") ?? "";
  const signedUrl = `https://${forwardedHost}${new URL(c.req.url).pathname}`;
  const valid = verifyTwilioSignature({
    authToken: process.env[authTokenKey],
    signature: c.req.header("x-twilio-signature"),
    url: signedUrl,
    params: form,
  });
  return valid ? { form, forwardedHost } : null;
}

// The stream socket is public, so each TwiML answer carries a token that the
// socket checks before it voices anyone (voice/phone-stream-token.ts). Minted
// only below, after `readSignedTwilioForm` accepted the webhook — which also
// means the agent has a phone number configured, since the signature is
// checked against that agent's own Twilio auth token.
const phoneStreamTokens = createPhoneStreamTokenLedger();
function phoneStreamToken(agentSlug: string): string {
  return mintPhoneStreamToken(env.gatewaySecret, { tenantId: env.tenantId, agentSlug });
}

app.post("/api/agents/:agentId/channels/voice/incoming", async (c) => {
  const slug = c.req.param("agentId");
  const signed = await readSignedTwilioForm(c, slug);
  if (!signed) {
    console.warn(`[voice/twilio] rejected unsigned inbound call for agent ${slug}`);
    return c.text("forbidden", 403);
  }
  const { form, forwardedHost } = signed;
  if (!state.agents.get(slug)) return c.text("agent not found", 404);
  return c.body(
    inboundCallTwiml({
      streamUrl: `wss://${forwardedHost}${VOICE_TWILIO_STREAM_PATH}`,
      agentSlug: slug,
      streamToken: phoneStreamToken(slug),
      ...(form.From ? { from: form.From } : {}),
      ...(form.To ? { to: form.To } : {}),
    }),
    200,
    { "content-type": "text/xml" },
  );
});

// Outbound: Twilio fetches this once the callee answers, with `AnsweredBy`
// already decided (we ask for SYNCHRONOUS machine detection). A human gets the
// stream; an answering machine gets a hangup, never a realtime session.
app.post("/api/agents/:agentId/channels/voice/outbound", async (c) => {
  const slug = c.req.param("agentId");
  const signed = await readSignedTwilioForm(c, slug);
  if (!signed) {
    console.warn(`[voice/twilio] rejected unsigned outbound TwiML fetch for agent ${slug}`);
    return c.text("forbidden", 403);
  }
  const { form, forwardedHost } = signed;
  return c.body(
    outboundCallTwiml({
      streamUrl: `wss://${forwardedHost}${VOICE_TWILIO_STREAM_PATH}`,
      agentSlug: slug,
      streamToken: phoneStreamToken(slug),
      answeredBy: form.AnsweredBy ?? null,
      ...(form.purpose ? { purpose: form.purpose } : {}),
      ...(form.From ? { from: form.From } : {}),
      ...(form.To ? { to: form.To } : {}),
    }),
    200,
    { "content-type": "text/xml" },
  );
});

// A transfer ended (the `action` of transferCallTwiml). Answered means the
// person and the caller talked and one of them hung up, so the call is over.
// Anything else — no answer, busy, failed — brings the caller back to the
// agent, with what the call was about, to take a message instead.
app.post("/api/agents/:agentId/channels/voice/transfer-status", async (c) => {
  const slug = c.req.param("agentId");
  const signed = await readSignedTwilioForm(c, slug);
  if (!signed) {
    console.warn(`[voice/twilio] rejected unsigned transfer status for agent ${slug}`);
    return c.text("forbidden", 403);
  }
  const { form, forwardedHost } = signed;
  const transfer = form.CallSid ? takePendingTransfer(form.CallSid) : undefined;
  const xml = { "content-type": "text/xml" };
  if (transferWasAnswered(form.DialCallStatus) || !state.agents.get(slug)) {
    return c.body(hangupTwiml(), 200, xml);
  }
  return c.body(
    inboundCallTwiml({
      streamUrl: `wss://${forwardedHost}${VOICE_TWILIO_STREAM_PATH}`,
      agentSlug: slug,
      streamToken: phoneStreamToken(slug),
      // `Direction` is the PARENT call's: "inbound", or "outbound-api" when the
      // agent placed it — the caller's number is then `To`, not `From`.
      ...(form.Direction?.startsWith("outbound") ? { direction: "outbound" as const } : {}),
      ...(form.From ? { from: form.From } : {}),
      ...(form.To ? { to: form.To } : {}),
      resume: {
        transferTarget: transfer?.targetName ?? "",
        ...(transfer?.summary ? { context: transfer.summary } : {}),
      },
    }),
    200,
    xml,
  );
});

const httpServer = serve({ fetch: app.fetch, port: env.port }, (info) => {
  console.log(
    JSON.stringify({
      level: "info",
      msg: "mastra-runtime listening",
      port: info.port,
      tenantId: env.tenantId,
      epoch: state.runtimeEpoch,
      agents: state.rows.map((row) => row.slug),
    }),
  );
  // Watch each agent's personal Lark sign-in, so its owner hears when it has
  // ended (lark-signin-watch.ts): a first look a minute from now, then hourly.
  startLarkSignInWatch(env.root, larkUserIdentity);
  // Pull the whole group-membership list once per boot (group-membership.ts):
  // pushes are best-effort, and this is what repairs one that never landed.
  // Rebuild only when an agent actually gained or lost the group tools.
  void pullGroupMembership({
    root: env.root,
    apiUrl: env.agentOsApiUrl,
    gatewaySecret: env.gatewaySecret,
    tenantId: env.tenantId,
  })
    .then((changed) => (changed ? reloadAgents(state) : undefined))
    .catch((error) =>
      console.warn(`[group-membership] boot pull failed: ${error instanceof Error ? error.message : String(error)}`),
    );
});

// WebSocket upgrade for the two voice transports. Hono's node adapter serves
// plain HTTP, so the sockets are handled off the returned server directly
// rather than through the app — `noServer` keeps the upgrade decision here so
// an unknown path is refused instead of being left hanging.
const voiceWss = new WebSocketServer({ noServer: true });
// The phone stream socket is accepted before it has proved anything (its proof
// arrives in the first frame), so cap what an unproven peer can make us hold.
// Twilio's frames are small: ~300 bytes of audio, a few KB for `start`.
const phoneStreamWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const takeoverWss = new WebSocketServer({ noServer: true });
// The way from the person's own computer to a program an agent is running on
// a port (preview-ports.ts). Not attached in the cloud, where a CONNECT is
// closed unanswered, as it always was.
if (env.edition === "local") {
  attachPreviewTunnel(httpServer, { gatewaySecret: env.gatewaySecret, ports: previewPorts, dials: macDials });
  // The proxy the agents' browsers send `localhost` through, so a server on
  // the Mac from an agent's folder opens there (browser-loopback.ts). The
  // browser's launcher reads the address; a browser started before this is
  // listening reaches `localhost` directly, as before.
  //
  // Only while agent commands run in their sandbox. The proxy takes a browser
  // for an agent's by what this server started, and a command outside the
  // sandbox is started by this server too, so it could start a Chromium of
  // its own and pass for one. The launcher also starts the browser unhidden
  // for the proxy (browser-launcher.sh), which is only safe from commands
  // that are in the sandbox.
  if (commandMode(env) !== "sandboxed") {
    console.warn("[browser-loopback] not started: agent commands are not sandboxed on this agent computer");
  } else {
    startBrowserLoopback({
      owner: createBrowserOwners({ agentFor: browserAgentForProfile }),
      route: createLoopbackRoute({
        ownProgram: async (agent, port) => {
          const program = await previewPorts.find(port);
          return program && program.agentSlug === agent ? program.hosts : null;
        },
        mac: macDials,
      }),
      onRefused: refusedBrowserLoopbackLog(),
    })
      .then((loopback) => {
        process.env[BROWSER_LOOPBACK_ENV] = `socks5://127.0.0.1:${loopback.port}`;
        // From now on a browser may reach the Mac, so a conversation whose
        // turns are not the person's is kept off it (tools/browser-mac-reach.ts).
        setBrowserOwnPrograms(async (agent, port) => {
          const program = await previewPorts.find(port);
          return Boolean(program && program.agentSlug === agent);
        });
        console.log(`[browser-loopback] listening on 127.0.0.1:${loopback.port}`);
      })
      .catch((error) =>
        console.warn(`[browser-loopback] not started: ${error instanceof Error ? error.message : String(error)}`),
      );
  }
}
// The Mac app's Terminal (terminal.ts): a shell in one agent's sandbox, for
// the person whose computer this is. Frames are keystrokes and pastes, so a
// megabyte is plenty.
const terminalWss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
// The Projects an agent is on are part of its sandbox; looked up when a
// shell starts, so they are the ones it is on now.
const terminalProjects = new Map<string, string[]>();
const terminals = createTerminals({
  start: (request) =>
    startAgentShell(env, { ...request, projectDirs: terminalProjects.get(request.agentSlug) ?? [] }),
});
httpServer.on("upgrade", (request, socket, head) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (path === TERMINAL_PATH) {
    // A local edition only. In the cloud this address does not exist: a shell
    // on a computer several people share is a larger question than this one.
    const refuse = (status: string) => {
      socket.write(`HTTP/1.1 ${status}\r\n\r\n`);
      socket.destroy();
    };
    if (env.edition !== "local") return refuse("404 Not Found");
    // The control plane checked that this person may run this agent and signed
    // both names into the token (terminal-token.ts). Its purpose is signed too,
    // so a token for the voice or the browser socket does not open a shell.
    const params = new URL(request.url ?? "/", "http://localhost").searchParams;
    const verdict = verifyTerminalToken(env.gatewaySecret, params.get("token") ?? "");
    if (!verdict.ok) {
      console.warn(`[terminal] refusing socket: token ${verdict.reason}`);
      return refuse("401 Unauthorized");
    }
    const agentSlug = verdict.payload.agentSlug;
    if (verdict.payload.tenantId !== env.tenantId || !state.rows.some((agent) => agent.slug === agentSlug)) {
      console.warn(`[terminal] refusing socket: no agent '${agentSlug}' here`);
      return refuse("403 Forbidden");
    }
    const asked = {
      agentSlug,
      user: sanitizeWorkspaceSegment(verdict.payload.user, "anonymous"),
      thread: params.get("thread"),
      cols: terminalSize(params.get("cols"), 80),
      rows: terminalSize(params.get("rows"), 24),
    };
    terminalWss.handleUpgrade(request, socket, head, (ws) => {
      void getProjectIndexStore(env.root)
        .agentMemberships(agentSlug)
        .catch(() => [])
        .then((memberships) => {
          terminalProjects.set(agentSlug, memberships.map((membership) => `${env.root}/projects/${membership.projectId}`));
          terminals.attach(ws, asked);
        });
    });
    return;
  }
  if (path === BROWSER_TAKEOVER_PATH) {
    // A person taking the controls of an agent's browser (browser-takeover.ts).
    // Same trust model as the web voice socket below: the control plane
    // checked the user may run this agent and minted a token scoped to it;
    // the token's purpose is part of its signature, so a voice token cannot
    // open this door. The runtime adds one check of its own — the agent must
    // actually browse — so a token for a non-browsing agent can't conjure a
    // Chromium here.
    const params = new URL(request.url ?? "/", "http://localhost").searchParams;
    const token = params.get("token") ?? "";
    const watching = params.get("mode") === "watch";
    const browses = (agentSlug: string) => {
      const row = state.rows.find((agent) => agent.slug === agentSlug);
      return Boolean(row && (row.tool_names ?? []).some((name) => BROWSER_TOOL_IDS.has(name)));
    };
    const binary = params.get("frames") === "binary";
    const local = env.edition === "local";
    // A watch of one chat: the Browser tab beside that chat, in the cloud and
    // on a person's own computer alike. The control plane checked that the
    // person may open the chat before signing it into the token, so the chat
    // comes from the token and the address's `thread` is not read. The
    // person's clicks and keys reach the chat's tabs (`hands`,
    // browser-shared-hands.ts); nothing is held, and a watch keeps the agent
    // computer awake only while the person uses the page.
    const watchVerdict = watching ? verifyBrowserWatchToken(env.gatewaySecret, token) : null;
    if (watchVerdict?.ok) {
      const { agentSlug, thread, tenantId } = watchVerdict.payload;
      if (tenantId !== env.tenantId || !browses(agentSlug)) {
        console.warn(`[browser-watch] refusing socket: '${agentSlug}' has no browser here`);
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
      const picture = watchPicture({ local, scale: browserDensity(env).scale, binary });
      takeoverWss.handleUpgrade(request, socket, head, (ws) => {
        void attachBrowserWatch(ws, { agentSlug, watch: watchBrowser(agentSlug, thread, { hands: true }), picture });
      });
      return;
    }
    // Where to point a browser that had to be launched for this takeover (it
    // opens blank). Client-named and therefore validated, not trusted —
    // `takeoverStartUrl` accepts http(s) only.
    const startUrl = params.get("url");
    const verdict = verifyBrowserTakeoverToken(env.gatewaySecret, token);
    if (!verdict.ok) {
      console.warn(`[browser-takeover] refusing socket: token ${verdict.reason}`);
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    const agentSlug = verdict.payload.agentSlug;
    if (!browses(agentSlug)) {
      console.warn(`[browser-takeover] refusing socket: '${agentSlug}' has no browser`);
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    // How the page is drawn for this client: sharp and without a time limit on
    // a person's own computer, as it always was in the cloud. A client that
    // can take frames as pictures says so.
    const picture = takeoverPicture({ local, scale: browserDensity(env).scale, binary });
    // The conversation the person is looking at, when the socket was opened
    // from a chat's Browser tab or card. Client-named: it picks among the tabs
    // of an agent the token already lets them drive.
    const thread = params.get("thread");
    if (watching) {
      // A watch opened with a takeover token names its chat itself. That was
      // how a person's own computer opened one before the watch token, and it
      // is enough there, where one person owns every chat. In the cloud an
      // agent's chats can be other people's: a watch there needs the chat
      // signed in (the watch token, above).
      if (!local) {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return;
      }
      takeoverWss.handleUpgrade(request, socket, head, (ws) => {
        void attachBrowserWatch(ws, {
          agentSlug,
          watch: watchBrowser(agentSlug, thread, { hands: true }),
          picture: watchPicture({ local, scale: browserDensity(env).scale, binary }),
        });
      });
      return;
    }
    takeoverWss.handleUpgrade(request, socket, head, (ws) => {
      void attachBrowserTakeover(ws, {
        agentSlug,
        acquire: () => acquireBrowserForTakeover(agentSlug, startUrl, thread),
        picture,
      });
    });
    return;
  }
  const isTwilio = path === VOICE_TWILIO_STREAM_PATH;
  const isWeb = path === VOICE_WEB_STREAM_PATH;
  if (!isTwilio && !isWeb) {
    socket.destroy();
    return;
  }
  // The browser opens this socket itself — it cannot hold the gateway secret,
  // and a WebSocket cannot be proxied through the serverless Next app. Instead
  // the control plane authenticates the user and mints a short-lived token
  // scoped to ONE agent, signed with the gateway secret this runtime already
  // holds. Twilio's socket cannot carry one in its URL, so its token travels
  // in the stream's `start` frame instead: minted into the TwiML that named
  // this URL, checked by the bridge before it voices anyone (below).
  let tokenAgentSlug: string | null = null;
  if (isWeb) {
    const token = new URL(request.url ?? "/", "http://localhost").searchParams.get("token") ?? "";
    const verdict = verifyVoiceToken(env.gatewaySecret, env.tenantId, token);
    if (!verdict.ok) {
      console.warn(`[voice/web] refusing socket: token ${verdict.reason}`);
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    tokenAgentSlug = verdict.payload.agentSlug;
  }
  (isTwilio ? phoneStreamWss : voiceWss).handleUpgrade(request, socket, head, (ws) => {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      console.warn("[voice] refusing socket: no OPENAI_API_KEY runtime secret");
      // Say WHY before hanging up — a bare close reads as "voice is broken",
      // and the browser dialog can only relay a reason it was given. The
      // phone lane has no way to show text, so only the web lane gets a frame.
      if (isWeb) {
        try {
          ws.send(
            JSON.stringify({
              type: "error",
              error:
                "This agent computer has no OpenAI API key — add OPENAI_API_KEY in Settings → Keychain to enable voice calls.",
            }),
          );
        } catch {
          /* socket already gone */
        }
      }
      ws.close();
      return;
    }
    // One mirror and one observability trace per call, created when the bridge
    // reports the call (the first moment the call metadata — SID, direction,
    // numbers — is known). The mirror is flushed when the socket dies; the
    // trace is ended by the bridge's onCallEnd, whichever way the call ends.
    // They share a thread id so the trace row links to the call's conversation.
    let mirror: VoiceTranscriptMirror | null = null;
    let callTrace: VoiceCallTrace | null = null;
    // Phone calls only: what `hand_off` queued, and the transcript it will be
    // handed off with, both released when the call ends (voice/hand-off.ts).
    let phoneCall: PhoneCallInfo | null = null;
    const handOffs: HandOffRequest[] = [];
    const transcript: Array<{ role: "user" | "assistant"; text: string }> = [];
    const deps = {
      apiKey,
      resolveAgent: async (slug: string) => {
        // On the web lane the TOKEN decides which agent is voiced, not the
        // client's `start` frame — otherwise a token minted for one agent
        // would open a session as any other.
        const binding = await resolveVoiceAgent(state, tokenAgentSlug ?? slug);
        if (!binding) return null;
        // Calls run on the shared OpenAI key, whatever model the agent chats on.
        if (!sharedKeyUsable("openai", binding.slug)) {
          console.warn(`[voice] refusing call: ${binding.slug} is not approved for the shared OpenAI key`);
          return null;
        }
        const voice = readVoicePreference(binding.slug);
        const model = readVoiceModelPreference(binding.slug);
        return { ...binding, ...(voice ? { voice } : {}), ...(model ? { model } : {}) };
      },
      onCallStart: (info: VoiceCallInfo) => {
        const threadId = crypto.randomUUID();
        mirror = createVoiceTranscriptMirror({ storage: state.storage, info, threadId });
        callTrace = startVoiceCallTrace({
          observability: state.mastra.observability,
          info,
          agentName: state.agents.get(info.agentSlug)?.name,
          threadId,
        });
        return { tracingContext: callTrace.tracingContext, threadId };
      },
      onCallEnd: (outcome: { agentSlug: string; error: string | null }) => {
        callTrace?.end(outcome.error);
        callTrace = null;
        if (phoneCall && handOffs.length > 0) {
          void startCallHandOffs({
            call: phoneCall,
            requests: handOffs.splice(0),
            transcript: transcript.splice(0),
          });
        }
      },
      onTranscript: (_agentSlug: string, role: "user" | "assistant", text: string) => {
        mirror?.record(role, text);
        callTrace?.recordUtterance(role, text);
        if (isTwilio) transcript.push({ role, text });
      },
      preparePhoneCall: async (input: { call: PhoneCallInfo; control: PhoneCallControl }) => {
        phoneCall = input.call;
        const transferTargets = readTransferTargets(input.call.agentSlug);
        const guide = await readReceptionGuide(input.call.agentSlug);
        return {
          tools: buildPhoneCallTools({
            call: input.call,
            control: input.control,
            transferTargets,
            takeMessage: (message) => recordCallMessage({ call: input.call, message }),
            handOff: (request) => {
              handOffs.push(request);
            },
          }),
          lanePolicy: phoneCallPolicy({ transferTargets, guide }),
        };
      },
      transferCall: transferLiveCall,
    };
    ws.on("close", () => mirror?.flush());
    if (isTwilio) {
      attachTwilioBridge(ws, deps, {
        // The stream is Twilio's, for a call we answered, only if it presents
        // the token from our TwiML: signed by this computer, unexpired, and
        // not already used to open another stream.
        verifyStart: (parameters) => {
          const verdict = verifyPhoneStreamToken(
            env.gatewaySecret,
            env.tenantId,
            parameters[STREAM_TOKEN_PARAMETER],
          );
          if (!verdict.ok) return { ok: false, reason: `token ${verdict.reason}` };
          if (!phoneStreamTokens.consume(verdict.payload)) return { ok: false, reason: "token already used" };
          return { ok: true, agentSlug: verdict.payload.agentSlug };
        },
      });
    } else attachWebBridge(ws, deps);
  });
});

installShutdownHandlers({
  httpServer,
  timers: [backgroundRunSweeper, observabilitySweeper, assessmentSweeper, taskDispatcher, runLogPruner],
});

/**
 * Wire SIGTERM/SIGINT to a graceful shutdown that:
 *  1. Stops accepting new HTTP connections (the gateway will retry on a
 *     warm instance instead of half-completing on a draining one).
 *  2. Cancels our periodic timers so they don't fire mid-teardown.
 *  3. Closes open Lark cards, saying the turn was interrupted: nothing will
 *     ever touch them again, and a person is reading them.
 *  4. Calls `mastra.shutdown()`, which delegates to
 *     `observability.shutdown()` and flushes every exporter's in-memory
 *     buffer — critically, this drains the `DefaultExporter` event buffer
 *     into DuckDB so the SPAN_ENDED rows for in-flight runs actually land
 *     instead of being lost when the process exits.
 *
 * Why this matters: every time the host scales the runtime down or you hit
 * "Update to latest" in Studio, the host sends SIGTERM. Without this
 * handler, in-flight spans never see their close event written and show
 * up as "Running" forever in the Studio Traces list. The sweeper in
 * `observability-sweeper.ts` is the safety net for the cases SIGTERM
 * can't reach (hard kill / OOM); this handler is the primary fix.
 *
 * A hard deadline (`SHUTDOWN_DEADLINE_MS`) keeps a stuck exporter from
 * blocking exit indefinitely — the host will SIGKILL after its own
 * grace window anyway, and exit(1) lets us log the timeout cause first.
 */
function installShutdownHandlers(input: {
  httpServer: { close: (cb?: (err?: Error | undefined) => void) => unknown };
  timers: Array<NodeJS.Timeout | null>;
}): void {
  const SHUTDOWN_DEADLINE_MS = 10_000;
  let shuttingDown = false;
  const handle = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      console.log(
        JSON.stringify({ level: "warn", msg: "shutdown signal during shutdown, ignoring", signal }),
      );
      return;
    }
    shuttingDown = true;
    console.log(JSON.stringify({ level: "info", msg: "shutdown signal received", signal }));

    const deadline = setTimeout(() => {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "shutdown deadline exceeded — forcing exit",
          deadlineMs: SHUTDOWN_DEADLINE_MS,
        }),
      );
      process.exit(1);
    }, SHUTDOWN_DEADLINE_MS);
    deadline.unref?.();

    void (async () => {
      // Stop accepting new connections first. Existing requests get to
      // complete (Node `server.close()` semantics) while we drain the
      // observability buffer in parallel.
      const closing = new Promise<void>((resolve) => {
        try {
          input.httpServer.close((err) => {
            if (err) {
              console.warn(
                JSON.stringify({
                  level: "warn",
                  msg: "httpServer close emitted error",
                  error: err instanceof Error ? err.message : String(err),
                }),
              );
            }
            resolve();
          });
        } catch (error) {
          console.warn(
            JSON.stringify({
              level: "warn",
              msg: "httpServer close threw",
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          resolve();
        }
      });

      for (const timer of input.timers) {
        if (timer) clearInterval(timer);
      }

      try {
        // Bounded well inside the deadline; adds no time when no card is open.
        const cards = await closeLiveCardsOnShutdown();
        if (cards > 0) console.log(JSON.stringify({ level: "info", msg: "closed live cards", cards }));

        // Close the agents' Chromiums too. Not just tidiness: a browser that
        // outlives this process keeps its profile's SingletonLock, and that lock
        // names a LIVE pid on THIS host — the one case the stale-lock sweep in
        // tools/browser.ts deliberately refuses to break (it can't tell an
        // orphan from a real second browser). Closing here is what keeps the
        // next boot's profiles launchable.
        await Promise.allSettled([closing, state.mastra.shutdown(), closeAllBrowserSessions()]);
        console.log(JSON.stringify({ level: "info", msg: "shutdown complete", signal }));
        clearTimeout(deadline);
        process.exit(0);
      } catch (error) {
        console.error(
          JSON.stringify({
            level: "error",
            msg: "shutdown error",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        process.exit(1);
      }
    })();
  };
  process.on("SIGTERM", handle);
  process.on("SIGINT", handle);
}

// The health paths are public (the provider's readiness probe carries no
// secret), and this server's address is on the open internet. So a caller
// without the gateway secret learns only that the server answers; the tenant
// id, the agent slugs and the sandbox state go to the control plane and the
// ops scripts, which send the secret (gateway-auth.ts).
function healthResponse(c: Context, runtime: RuntimeState) {
  return c.json(
    healthBody(
      {
        tenantId: runtime.env.tenantId,
        uptime: process.uptime(),
        agents: runtime.rows.map((row) => row.slug),
        // Whether agent commands run in the per-agent sandbox; why it is
        // unavailable is in the boot log ("[command-sandbox]").
        commandSandbox: commandSandboxState(runtime.env),
      },
      requestHasGatewaySecret(c),
    ),
  );
}

function commandSandboxState(env: RuntimeState["env"]): string {
  if (env.sandboxIsolation !== "bwrap") return env.sandboxIsolation === "uid" ? "uid" : "off";
  const status = commandSandboxStatus();
  if (!status) return "pending";
  if (status.ok) return "active";
  // Asked for and not working: commands are off ("unavailable"), unless the
  // operator chose to run them without it ("unsandboxed").
  return env.sandboxFailOpen ? "unsandboxed" : "unavailable";
}

function editorCapabilities() {
  return {
    source: "mastra-editor-storage",
    editableFields: [
      "name",
      "description",
      "instructions",
      "model",
      "tool_names",
      "mcp_client_ids",
      "skill_names",
      "subagent_slugs",
      "skillsFormat",
    ],
    modelFormat: "provider/model-name",
    toolRegistry: "workspace tools, first-party runtime tools, MCP clients, and provider tools",
    skillFormats: ["xml", "json", "markdown"],
  };
}

function normalizeAgentPayload(
  value: unknown,
  fallbackSlug?: string,
):
  | { ok: true; agent: Partial<RuntimeAgentConfig> & { slug: string; changeMessage?: string; editor?: VersionEditor } }
  | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "agent payload must be an object" };
  }
  const body = value as Record<string, unknown>;
  const slug = stringFrom(body.slug) || fallbackSlug || "";
  if (!/^[a-z0-9](?:[a-z0-9-]{0,63}[a-z0-9])?$/.test(slug)) {
    return { ok: false, error: "invalid agent slug" };
  }
  const skillsFormat = stringFrom(body.skillsFormat);
  if (skillsFormat && !["xml", "json", "markdown"].includes(skillsFormat)) {
    return { ok: false, error: "invalid skillsFormat" };
  }
  const status = stringFrom(body.status);
  if (status && !["published", "archived"].includes(status)) {
    return { ok: false, error: "invalid agent status" };
  }
  // Renamed ids arrive from callers that predate a rename (the control plane's
  // seeds, stored prompts telling an agent to attach `feed_post`); canonical
  // before validation, so they pass and store as the new id.
  const toolNames = stringArrayFrom(body.tool_names);
  return {
    ok: true,
    agent: {
      slug,
      name: stringFrom(body.name),
      description: nullableStringFrom(body.description),
      instructions: stringFrom(body.instructions),
      model: stringFrom(body.model),
      tool_names: toolNames && canonicalToolIds(toolNames),
      mcp_client_ids: stringArrayFrom(body.mcp_client_ids),
      skill_names: stringArrayFrom(body.skill_names),
      subagent_slugs: stringArrayFrom(body.subagent_slugs),
      skillsFormat: skillsFormat as RuntimeAgentConfig["skillsFormat"] | undefined,
      status: status as RuntimeAgentConfig["status"] | undefined,
      changeMessage: stringFrom(body.changeMessage)?.slice(0, 300),
      editor: parseVersionEditor(body.editor) ?? { kind: "system" },
    },
  };
}

type RuntimeMcpClient = {
  id: string;
  name: string;
  description?: string;
  status?: string;
  servers: Record<string, {
    type: "stdio" | "http";
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    timeout?: number;
    /** Static request headers for HTTP servers (stored on the runtime volume). */
    headers?: Record<string, string>;
    /**
     * OAuth connection owned by the control plane; `ref` is the connection row
     * id the runtime presents to /api/runtime/mcp-oauth/token (see mcp-live.ts).
     */
    auth?: { kind: "oauth"; ref: string };
  }>;
};

async function listMcpClients(): Promise<RuntimeMcpClient[]> {
  const rows = (await state.editor.mcp.listResolved({
    perPage: false,
    status: "published",
    orderBy: { field: "createdAt", direction: "ASC" },
  })).mcpClients;
  return rows.map((client) => ({
    id: client.id,
    name: client.name,
    description: client.description,
    status: client.status,
    servers: client.servers,
  }));
}

async function findMcpClient(id: string): Promise<RuntimeMcpClient | null> {
  const rows = await listMcpClients();
  return rows.find((client) => client.id === id) ?? null;
}

function normalizeMcpClientPayload(
  value: unknown,
): { ok: true; client: RuntimeMcpClient } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "mcp client payload must be an object" };
  }
  const body = value as Record<string, unknown>;
  const id = normalizeIdentifier(stringFrom(body.id) || "");
  if (!id) return { ok: false, error: "invalid MCP client id" };

  const name = stringFrom(body.name) || id;
  const description = stringFrom(body.description);
  const serverName = normalizeIdentifier(stringFrom(body.serverName) || id);
  if (!serverName) return { ok: false, error: "invalid MCP server name" };

  const transport = stringFrom(body.transport);
  if (transport !== "stdio" && transport !== "http") {
    return { ok: false, error: "transport must be stdio or http" };
  }

  const timeout = numberFrom(body.timeout);
  const server: RuntimeMcpClient["servers"][string] = { type: transport };
  if (timeout !== undefined) server.timeout = timeout;

  if (transport === "stdio") {
    const command = stringFrom(body.command);
    if (!command) return { ok: false, error: "command is required for stdio MCP" };
    server.command = command;
    server.args = stringArrayFrom(body.args) ?? [];
    server.env = stringRecordFrom(body.env);
  } else {
    const url = stringFrom(body.url);
    if (!url) return { ok: false, error: "url is required for HTTP MCP" };
    try {
      server.url = new URL(url).toString();
    } catch {
      return { ok: false, error: "invalid MCP server URL" };
    }
    const headers = stringRecordFrom(body.headers);
    if (headers && Object.keys(headers).length > 0) server.headers = headers;
    // Control-plane-owned OAuth connection reference (see mcp-live.ts).
    const authRef = stringFrom(body.authRef);
    if (authRef) server.auth = { kind: "oauth", ref: authRef };
  }

  return {
    ok: true,
    client: {
      id,
      name,
      description,
      servers: { [serverName]: server },
    },
  };
}

function stringFrom(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * A channel config body's `visitorCommands`: a boolean sets it, anything else
 * leaves it as it is (the "who can chat" buttons don't send it).
 */
function requestedVisitorCommands(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

/** For the OAuth-callback pages, whose text can carry Slack-provided strings. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function nullableStringFrom(value: unknown): string | null | undefined {
  if (value === null) return null;
  return stringFrom(value);
}

function stringArrayFrom(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
}

function stringRecordFrom(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .map(([key, val]) => [key.trim(), typeof val === "string" ? val.trim() : ""] as const)
    .filter(([key, val]) => key && val);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function recordFrom(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function dateFrom(value: unknown): Date | undefined {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

async function readJsonBody(
  c: Context,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string }> {
  let parsed: unknown;
  try {
    parsed = await c.req.json();
  } catch {
    return { ok: false, error: "body must be valid JSON" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "body must be a JSON object" };
  }
  return { ok: true, value: parsed as Record<string, unknown> };
}

function numberFrom(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalizeIdentifier(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,63}[a-z0-9])?$/.test(trimmed)) return "";
  return trimmed;
}
