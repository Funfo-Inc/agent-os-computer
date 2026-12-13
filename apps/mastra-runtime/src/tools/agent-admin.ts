import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { isSecretSetForAgent } from "../secrets.js";
import { cliSignIn, hasCliSignIn } from "../cli-signin.js";
import { callAgentOsApi, callRuntimeAdmin } from "../tool-http.js";
import { readSlackAccessCredential } from "../slack-access-store.js";
import { pickFacebookCredentials } from "./facebook-api.js";
import { pickInstagramCredentials } from "./instagram-api.js";
import { pickMetaAdsToken } from "./meta-ads.js";
import { pickXCredentials } from "./x-api.js";
import { lineSecretKeys } from "../line-adapter.js";
import {
  authWarningsForMcpClients,
  authWarningsForToolNames,
  connectionChecks,
  RUNTIME_LOCAL_LANES,
  TOOL_AUTH_REQUIREMENTS,
  type ConnectionLaneId,
  type McpClientAuthView,
} from "./auth-requirements.js";
import { ASK_USER_TOOL_ID } from "./ask-user.js";
import { DRIVE_DOWNLOAD_TOOL_ID } from "./drive-download.js";
import { DRIVE_UPLOAD_TOOL_ID } from "./drive-upload.js";
import { SKILL_UPSERT_TOOL_ID } from "./skills.js";
import { describeError, isRecord, readJson } from "./common.js";
import { loadSpecialistRecipes } from "./specialist-recipes.js";
import {
  minimumScore,
  queryWords,
  scoreFields,
  scoutTalentPool,
  TALENT_OFFER_TOOL_ID,
  talentPoolMatchSchema,
  type TalentPoolMatch,
} from "./talent-pool.js";
import { READ_TODOS_TOOL_ID, WRITE_TODOS_TOOL_ID } from "./todos.js";
import { newAgentSlugProblem } from "../agent-slug.js";

export const AGENT_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,63}[a-z0-9])?$/;
export const AGENT_LIST_TOOL_ID = "agent_list";
export const AGENT_GET_TOOL_ID = "agent_get";
export const AGENT_CREATE_TOOL_ID = "agent_create";
export const AGENT_UPDATE_TOOL_ID = "agent_update";

/**
 * Last-resort model for a created agent when none is specified AND the calling
 * agent's own model can't be resolved (system/CLI runs). Interactive creates
 * use the caller's lane instead — see `newAgentModelOnCallerLane`: the caller is
 * proof of a provider route that actually works on this runtime (e.g. `codex/`
 * subscription vs `openai/` API key), so a hardcoded default here would land
 * new agents on a lane the workspace may not have credentials for.
 */
const NEW_AGENT_MODEL_ID = "gpt-6.1-terra";
const DEFAULT_NEW_AGENT_MODEL = `openai/${NEW_AGENT_MODEL_ID}`;

// Baseline tools injected into every agent_create, whatever the caller passes:
// the todo list for multi-step work, the ask_user options card, skill_upsert
// so every agent can capture a repeated process as a reusable skill, agent_run
// so every agent can hand a task to a teammate, and the
// drive_upload/drive_download file-sharing pair.
// Keep in sync with `DEFAULT_AGENT_BASE_TOOLS` in
// `src/lib/mastra/default-agents.ts` (the control-plane seed path uses the
// same list). agent_run is a string literal: agent-run.ts imports from this
// module, so importing its id constant back would create a cycle.
//
// Doubles as the floor an agent may not strip from ITSELF
// (`SELF_DETACH_PROTECTED_TOOL_IDS` in tools/self-tools.ts): every agent
// starts with these, and detaching `ask_user` mid-conversation would remove
// its own way of asking for them back.
export const DEFAULT_NEW_AGENT_TOOLS = [
  WRITE_TODOS_TOOL_ID,
  READ_TODOS_TOOL_ID,
  ASK_USER_TOOL_ID,
  SKILL_UPSERT_TOOL_ID,
  "agent_run",
  DRIVE_UPLOAD_TOOL_ID,
  DRIVE_DOWNLOAD_TOOL_ID,
] as const;

/** The caller's tool list plus the baseline tools (deduped, order-preserving). */
function withDefaultNewAgentTools(toolNames: readonly string[] | undefined): string[] {
  const merged = [...(toolNames ?? [])];
  for (const tool of DEFAULT_NEW_AGENT_TOOLS) {
    if (!merged.includes(tool)) merged.push(tool);
  }
  return merged;
}

/**
 * Hard cap for `profileHtml` (must match `AGENT_PROFILE_HTML_MAX_BYTES` in the
 * control plane's `src/lib/agents/profile-html.ts`, which enforces it again at
 * the write path).
 */
export const AGENT_PROFILE_HTML_MAX_BYTES = 64 * 1024;

const PROFILE_HTML_PARAM_DESCRIPTION =
  "Self-contained HTML presentation of what this agent does, shown on its chat page (rendered in a sandboxed frame with NO network access). Inline CSS/JS only — external resources are blocked; images must be data: URIs. Max 64 KB.";

/**
 * Decide what an update means for the stored profile. Strict-tool-schema
 * models emit `null` for every field they mean to leave alone (all keys
 * present on the wire), and every other agent_update field already tolerates
 * that as "no change" — so a null `profileHtml` must NOT clear the profile.
 * Deleting it is stated intent via `clear_profile_html`, mirroring the
 * `clear_*` list flags. A null `profileHtml` alongside `clear_profile_html`
 * is the same strict-schema artifact and still means clear.
 */
export function resolveProfileHtmlChange(
  toolId: string,
  profileHtml: string | null | undefined,
  clearProfileHtml: boolean | undefined,
): { save: true; value: string | null } | { save: false } {
  if (clearProfileHtml) {
    if (typeof profileHtml === "string") {
      throw new Error(`${toolId}: pass either profileHtml or clear_profile_html, not both.`);
    }
    return { save: true, value: null };
  }
  if (typeof profileHtml === "string") {
    return { save: true, value: profileHtml };
  }
  return { save: false };
}

/** Reject an oversized profile up front, before any save happens. */
function assertProfileHtmlWithinCap(toolId: string, profileHtml: string): void {
  const bytes = Buffer.byteLength(profileHtml, "utf8");
  if (bytes > AGENT_PROFILE_HTML_MAX_BYTES) {
    throw new Error(
      `${toolId}: profileHtml is too large (${bytes} bytes; max ${AGENT_PROFILE_HTML_MAX_BYTES} bytes / 64 KB). Trim the document — inline everything, no external resources.`,
    );
  }
}

/**
 * Persist an agent's profile HTML on the control plane. `profile_html` is a
 * control-plane-only column (the editor store this runtime keeps never carries
 * it), so it goes through the gateway callback — same channel as the ownership
 * stamp. Unlike the ownership stamp this THROWS on failure: the caller passed
 * content that would otherwise be silently dropped, and the error message tells
 * the model how to retry without re-sending the whole config.
 */
async function saveAgentProfileHtml(
  env: ReturnType<typeof loadEnv>,
  slug: string,
  profileHtml: string | null,
): Promise<void> {
  const apiUrl = env.agentOsApiUrl;
  if (!apiUrl) {
    throw new Error(
      `profileHtml for '${slug}' could not be saved: this runtime has no control-plane API URL configured. The rest of the agent configuration was saved.`,
    );
  }
  const res = await callAgentOsApi(`${apiUrl}/api/runtime/agents/profile`, env.gatewaySecret, {
    tenantId: env.tenantId,
    slug,
    profileHtml,
  });
  if (!res.ok) {
    const body = await readJson(res);
    throw new Error(
      `profileHtml for '${slug}' could not be saved (HTTP ${res.status}): ${describeError(body)}. The rest of the agent configuration was saved — retry with agent_update passing only profileHtml.`,
    );
  }
}

export const agentOutputSchema = z
  .object({
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable().optional(),
    instructions: z.string(),
    model: z.string(),
    tool_names: z.array(z.string()),
    mcp_client_ids: z.array(z.string()),
    skill_names: z.array(z.string()),
    subagent_slugs: z.array(z.string()),
    skillsFormat: z.enum(["xml", "json", "markdown"]).optional(),
    status: z.enum(["published", "archived"]),
    activeVersionId: z.string().nullable().optional(),
  })
  .passthrough();

/**
 * Editor-response fields that are DERIVED from what the payload already
 * carries — dropped from every tool result because they only burn model
 * context (measured: ~65% of a real agent_list entry):
 *
 *   - `systemPrompt` = communicationRules + instructions + tool guidance,
 *     re-concatenated. The parts an admin agent can edit are already present
 *     as `instructions`; the rest is runtime-composed and not editable.
 *   - `communicationRules` = the same multi-KB shared boilerplate on EVERY
 *     agent (and embedded in systemPrompt again).
 *   - `id` duplicates `slug` verbatim.
 *   - The version bookkeeping (published id, numbers, createdAt) collapses
 *     to `activeVersionId`, which stays.
 *
 * Applied AFTER schema parse (the schemas are passthrough, so unknown future
 * editor fields still flow through unless listed here).
 */
const DERIVED_AGENT_FIELDS = [
  "systemPrompt",
  "communicationRules",
  "id",
  "publishedVersionId",
  "activeVersionNumber",
  "publishedVersionNumber",
  "activeVersionCreatedAt",
  "publishedVersionCreatedAt",
] as const;

/** Exported for the self-test. */
export function stripDerivedAgentFields<T extends Record<string, unknown>>(agent: T): T {
  const slim = { ...agent };
  for (const field of DERIVED_AGENT_FIELDS) delete slim[field];
  return slim;
}

/**
 * Ownership/visibility decoration on every read: the runtime editor store has
 * no ownership data, so these fields come from the control plane's
 * acting-scope metadata. Absent entirely when this runtime has no control
 * plane (standalone/dev) or the deployment predates ownership metadata.
 * Shared raw shape so the full (agent_get / detail:'full') and summary
 * (agent_list default) entry schemas describe ownership identically.
 */
const agentOwnershipFieldShapes = {
  owner_user_id: z
    .string()
    .nullable()
    .optional()
    .describe("User id of the member who owns this agent. null = workspace-managed (no human owner)."),
  owner_name: z
    .string()
    .nullable()
    .optional()
    .describe("Display name of the owning member, when resolvable."),
  run_visibility: z
    .enum(["public", "private", "admins"])
    .nullable()
    .optional()
    .describe(
      "Who may chat with this agent: 'public' = any agent computer member, 'private' = owner + explicitly granted members, 'admins' = owner + agent computer owners/admins. null = unknown (no control-plane record yet).",
    ),
  is_owner: z.boolean().optional().describe("True when the calling user owns this agent."),
  can_edit: z.boolean().optional().describe("True when the calling user may modify this agent."),
  can_change_model: z
    .boolean()
    .optional()
    .describe(
      "True when the calling user may change this agent's model. Wider than can_edit for agent computer owners/admins: they may change the model of ANY agent, even where can_edit is false — call agent_update with only slug and model.",
    ),
  granted_members: z
    .array(z.object({ user_id: z.string(), name: z.string().nullable() }))
    .optional()
    .describe(
      "For a private agent you manage: the members explicitly granted access (agent_members). Absent when not private, not managed by you, or not returned by this deployment.",
    ),
} as const;

const ownedAgentSchema = agentOutputSchema.extend(agentOwnershipFieldShapes);

/**
 * agent_list's default per-entry shape: enough to pick the right slug and say
 * whose agent it is, without shipping the roster's instructions (the dominant
 * cost of the old always-full listing — every entry carried its multi-KB
 * prompt into the model context). The full config rides agent_get, or
 * agent_list detail:'full' when several configs must be compared at once.
 */
const agentSummarySchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  model: z.string(),
  status: z.enum(["published", "archived"]),
  tool_count: z.number(),
  skill_count: z.number(),
  subagent_count: z.number(),
  matched_on: z
    .array(z.string())
    .optional()
    .describe(
      "Present only when `query` was passed: which fields the query matched (e.g. 'instructions' — searched but never returned in a summary).",
    ),
});

const ownedAgentSummarySchema = agentSummarySchema.extend(agentOwnershipFieldShapes);

/**
 * What an owner/admin is shown of another member's private agent they hold no
 * grant on: the directory line the web roster shows too — who it is, whose it
 * is, which model it runs — and nothing that is its owner's (prompt, tools,
 * skills, connections). It is shown at all because the model is the one
 * change an admin may still make there (`authorizeAgentAction`'s "model"
 * action); leaving the agent out of the roster hid that power with it.
 */
const hiddenAgentEntrySchema = z
  .object({
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable().optional(),
    model: z.string(),
    status: z.enum(["published", "archived"]),
    config_hidden: z
      .literal(true)
      .describe(
        "Another member's private agent that wasn't shared with you: only its name, owner and model are shown. You may change its model — agent_update with only slug and model; its owner is notified — and nothing else. For anything more, ask its owner.",
      ),
    matched_on: agentSummarySchema.shape.matched_on,
  })
  .extend(agentOwnershipFieldShapes);

/**
 * True when the caller is an owner/admin who may not read this agent's
 * configuration — another member's private agent, unshared. Exported for the
 * self-test.
 */
export function isConfigHiddenFor(scope: ActingScope, slug: string): boolean {
  return scope.all === true && scope.unreadable?.has(slug) === true;
}

/**
 * Project an agent to its directory line (`hiddenAgentEntrySchema`). Built
 * from named fields, never by deleting from the editor payload, so a field
 * the editor adds later can't leak through. Exported for the self-test.
 */
export function hiddenAgentEntry(agent: AgentListSource): {
  slug: string;
  name: string;
  description: string | null;
  model: string;
  status: "published" | "archived";
  config_hidden: true;
} {
  return {
    slug: agent.slug,
    name: agent.name,
    description: agent.description ?? null,
    model: agent.model,
    status: agent.status,
    config_hidden: true,
  };
}

/**
 * The subset of an editor entry that agent_list's `query` and summary
 * projection read. Structural so the self-contained unit tests don't have to
 * fabricate whole editor payloads.
 */
type AgentListSource = {
  slug: string;
  name: string;
  description?: string | null;
  model: string;
  status: "published" | "archived";
  instructions?: string;
  tool_names?: string[];
  skill_names?: string[];
  subagent_slugs?: string[];
};

/** Exported for tests. */
export function summarizeAgentEntry(agent: AgentListSource): z.infer<typeof agentSummarySchema> {
  return {
    slug: agent.slug,
    name: agent.name,
    description: agent.description ?? null,
    model: agent.model,
    status: agent.status,
    tool_count: agent.tool_names?.length ?? 0,
    skill_count: agent.skill_names?.length ?? 0,
    subagent_count: agent.subagent_slugs?.length ?? 0,
  };
}

/**
 * Case-insensitive substring match for agent_list's `query`. Instructions and
 * the attached tool/skill/subagent ids are searched so "which agent handles
 * Lark?" works without pulling every prompt into context — the summary only
 * reports WHERE the query hit (`matched_on`), never the instructions text.
 * Returns the matched field names, or null when nothing matched. Exported for
 * tests.
 */
export function agentQueryMatches(agent: AgentListSource, query: string): string[] | null {
  const needle = query.toLowerCase();
  const inText = (value: string | null | undefined) =>
    typeof value === "string" && value.toLowerCase().includes(needle);
  const inList = (values: string[] | undefined) =>
    (values ?? []).some((value) => value.toLowerCase().includes(needle));
  const matched: string[] = [];
  if (inText(agent.slug)) matched.push("slug");
  if (inText(agent.name)) matched.push("name");
  if (inText(agent.description)) matched.push("description");
  if (inText(agent.instructions)) matched.push("instructions");
  if (inList(agent.tool_names)) matched.push("tool_names");
  if (inList(agent.skill_names)) matched.push("skill_names");
  if (inList(agent.subagent_slugs)) matched.push("subagent_slugs");
  return matched.length > 0 ? matched : null;
}

/** Most agents a word-by-word search returns — it ranks, so the tail is weak. */
const WORD_MATCH_LIMIT = 10;

/**
 * agent_list's fallback when no agent contains the whole query: models
 * searching for "someone" send a bag of synonyms ("receptionist front desk
 * reception 受付"), which no single field holds. Each word then scores
 * against the agent's fields — name, slug and description weigh most,
 * attached ids next, instructions least — and the agents reaching
 * `minimumScore` come back best first. Exported for tests.
 */
export function rankAgentsByWords<T extends AgentListSource>(
  agents: readonly T[],
  query: string,
): Array<{ agent: T; matched: string[] }> {
  const words = queryWords(query);
  if (words.length < 2) return [];
  const floor = minimumScore(words);
  const ranked = agents.flatMap((agent, index) => {
    const { score, matched } = scoreFields(
      [
        { name: "slug", text: agent.slug, weight: 3 },
        { name: "name", text: agent.name, weight: 3 },
        { name: "description", text: agent.description, weight: 3 },
        { name: "tool_names", text: agent.tool_names, weight: 2 },
        { name: "skill_names", text: agent.skill_names, weight: 2 },
        { name: "subagent_slugs", text: agent.subagent_slugs, weight: 2 },
        { name: "instructions", text: agent.instructions, weight: 1 },
      ],
      words,
      query,
    );
    return score >= floor ? [{ agent, matched, score, index }] : [];
  });
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  return ranked.slice(0, WORD_MATCH_LIMIT).map(({ agent, matched }) => ({ agent, matched }));
}

/**
 * The pure core of agent_list: apply the `query` filter, then project each
 * kept entry to the requested shape — summary (default) or the full slimmed
 * config. A query no agent contains whole falls back to word-by-word ranking
 * (`rankAgentsByWords`). Visibility scoping and ownership decoration stay in
 * the tool, where the acting scope lives. Exported for tests.
 */
export function shapeAgentListEntries<T extends AgentListSource & Record<string, unknown>>(
  agents: T[],
  options: { query?: string; full?: boolean },
): Array<(T | z.infer<typeof agentSummarySchema>) & { matched_on?: string[] }> {
  const query = options.query?.trim() ?? "";
  let kept: Array<{ agent: T; matched: string[] | null }> = agents.flatMap((agent) => {
    const matched = query ? agentQueryMatches(agent, query) : null;
    return query && !matched ? [] : [{ agent, matched }];
  });
  if (query && kept.length === 0) kept = rankAgentsByWords(agents, query);
  return kept.map(({ agent, matched: matchedOn }) => {
    let entry: T | z.infer<typeof agentSummarySchema>;
    if (options.full) {
      const slim = stripDerivedAgentFields({ ...agent });
      // `assessments` (run history + saved test prompts) is per-agent detail —
      // agent_get carries it; multiplied across the roster it's pure bloat.
      delete (slim as Record<string, unknown>).assessments;
      entry = slim;
    } else {
      entry = summarizeAgentEntry(agent);
    }
    return matchedOn ? { ...entry, matched_on: matchedOn } : entry;
  });
}

/**
 * agent_create/agent_update return the saved agent plus non-blocking
 * `auth_warnings`: credentials the agent's attached tools/MCP clients still
 * need to actually run (missing runtime secrets, unconnected OAuth, …). The
 * save has already succeeded — relay each warning's next step to the user.
 */
const agentWithAuthWarningsSchema = ownedAgentSchema.extend({
  auth_warnings: z
    .array(z.string())
    .optional()
    .describe(
      "Non-blocking: credentials this agent's tools still need (with the exact next step). Present only when something is missing — tell the user.",
    ),
});

// ---------------------------------------------------------------------------
// Acting-user scope — who may edit/read which agents
// ---------------------------------------------------------------------------

/**
 * SECURITY: the runtime editor endpoints (`/admin/editor/agents*`) validate
 * ids only — they have no ownership or role data (`owner_user_id` /
 * `run_visibility` / `tenant_members` are control-plane-only columns). Every
 * member's personal assistant carries these admin tools, so without a gate any
 * member could rewrite ANY agent in the tenant — including the workspace
 * 管理者 (a persistent prompt-injection / privilege-escalation path) — or read
 * other members' private agent configs. The tools therefore resolve the
 * acting user's scope from the control plane and enforce it here, exactly the
 * `resolveOwnThreadResourceId` shape the memory tools use:
 *
 *   - tenant owner/admin → read and edit everything EXCEPT another member's
 *                         private agent: never edit it (`uneditable`), and
 *                         never read it unless granted or its blueprint is
 *                         shared (`unreadable`).
 *   - member            → edit own agents + any they hold an 'editor' grant
 *                         on; read own + workspace-public + agents they hold
 *                         any run grant on.
 *   - no authenticated user (system/background lanes) → refuse (fail closed).
 *   - no control plane configured (standalone/dev runtime) → no member model
 *     exists at all → allow.
 *
 * Alongside the slug scopes, the control plane returns per-agent ownership
 * metadata (`meta`) — owner, run visibility, whether the caller owns it — so
 * the read tools can SAY who owns what instead of silently filtering.
 * Optional: absent against a pre-metadata control plane.
 */
export type AgentOwnershipInfo = {
  ownerUserId: string | null;
  ownerName: string | null;
  runVisibility: "public" | "private" | "admins" | null;
  owned: boolean;
  granted: boolean;
  /** agent_members grant list — present only for agents the caller manages. */
  grantedMembers?: Array<{ userId: string; name: string | null }>;
};

export type ActingScope =
  | {
      all: true;
      /**
       * The slugs an owner/admin may read but NOT edit: other members' private
       * agents. Workspace authority is broad, and stops at silently rewriting
       * an agent that holds another member's credentials — see the note in
       * `authorizeAgentAction`. Absent against a pre-carve-out control plane,
       * which is the old blanket behaviour.
       */
      uneditable?: ReadonlySet<string>;
      /**
       * The slugs an owner/admin may not read at all: other members' private
       * agents they hold no grant on and whose blueprint isn't shared. Their
       * prompt and connections belong to that member; an admin role is not a
       * way in. Absent against a control plane older than this carve-out.
       */
      unreadable?: ReadonlySet<string>;
      meta?: ReadonlyMap<string, AgentOwnershipInfo>;
    }
  | {
      all: false;
      editable: ReadonlySet<string>;
      readable: ReadonlySet<string>;
      meta?: ReadonlyMap<string, AgentOwnershipInfo>;
    };

/**
 * Attach the control plane's ownership metadata to an agent payload read from
 * the runtime editor store. No-op (fields absent) when the scope carries no
 * metadata; an agent missing from the metadata (e.g. a draft that never got a
 * control-plane row) gets explicit nulls so the model sees "unknown", not a
 * guess. Pure; pinned by the self-test.
 */
export function decorateAgentOwnership<T extends { slug: string }>(
  agent: T,
  scope: ActingScope,
  options?: { includeGrants?: boolean },
): T & {
  owner_user_id?: string | null;
  owner_name?: string | null;
  run_visibility?: "public" | "private" | "admins" | null;
  is_owner?: boolean;
  can_edit?: boolean;
  can_change_model?: boolean;
  granted_members?: Array<{ user_id: string; name: string | null }>;
} {
  if (!scope.meta) return agent;
  const info = scope.meta.get(agent.slug);
  return {
    ...agent,
    owner_user_id: info?.ownerUserId ?? null,
    owner_name: info?.ownerName ?? null,
    run_visibility: info?.runVisibility ?? null,
    is_owner: info?.owned ?? false,
    can_edit: scope.all
      ? !scope.uneditable?.has(agent.slug)
      : scope.editable.has(agent.slug),
    // Same verdicts as authorizeAgentAction's "model" action.
    can_change_model: scope.all || scope.editable.has(agent.slug),
    // Grant lists ride agent_get only — agent_list stays lean.
    ...(options?.includeGrants && info?.grantedMembers
      ? {
          granted_members: info.grantedMembers.map((m) => ({
            user_id: m.userId,
            name: m.name,
          })),
        }
      : {}),
  };
}

/**
 * Pure gate decision: returns null when allowed, otherwise the denial message
 * to throw. Separated from the IO so the self-test can pin every branch.
 *
 * Workspace owners/admins (`all`) may read everything, and may edit everything
 * EXCEPT another member's private agent. That carve-out is the same rule the
 * agent page has enforced since #205: a private agent can hold its owner's
 * personal OAuth connections and its scheduled runs fire unattended, so
 * rewriting its instructions is a way to act as its owner. It matters more
 * here than in the UI — the holder of an admin's authority in chat is a model
 * reading channels, mail and the feed, so a blanket "admins may edit anything"
 * turned one injected message into fleet-wide rewrite access.
 *
 * Only the current owner may transfer ownership. An admin must ask the owner
 * to make the change or explicitly grant editor access.
 *
 * `"model"` is an edit that changes nothing but the model
 * (`isModelOnlyAgentUpdate`). It is the one change an owner/admin may make to
 * another member's private agent: the model picks which account pays for the
 * agent's turns and which model answers — running the agent computer, not
 * authoring the agent — and can't make it act differently on its owner's
 * behalf. Members get no such widening: for them it is an ordinary edit. The
 * control-plane twin is `canChangeAgentModelSync` (src/lib/agents/edit-access.ts).
 */
export function authorizeAgentAction(
  toolName: string,
  scope: ActingScope,
  slug: string,
  action: "edit" | "model" | "read",
): string | null {
  if (scope.all) {
    if (action !== "model" && scope.unreadable?.has(slug)) {
      return `${toolName}: '${slug}' is another member's private agent. An agent computer admin role doesn't open it — its configuration and connected accounts belong to its owner. The one exception is its model: agent_update with only slug and model changes that. Ask the owner to share it with you if you need more.`;
    }
    if (action !== "edit" || !scope.uneditable?.has(slug)) return null;
    const owner = scope.meta?.get(slug)?.ownerName;
    return `${toolName}: '${slug}' is a private agent belonging to ${
      owner ? `${owner}, ` : "another member, "
    }so it can't be edited from here even with an agent computer admin role — it may hold their own connected accounts. The one exception is its model: call ${toolName} again with only slug and model to change that. For anything else, ask its owner to make the change or grant you editor access. Only the current owner can transfer ownership.`;
  }
  const allowed = action === "read" ? scope.readable : scope.editable;
  if (allowed.has(slug)) return null;
  return action === "read"
    ? `${toolName}: you may only inspect your own agents and public agents. '${slug}' is not visible to you — ask an agent computer admin if you need it changed.`
    : `${toolName}: you may only modify agents you own. '${slug}' belongs to another member or the agent computer — ask an agent computer admin (owner/admin role) to change it.`;
}

/** `agent_update` inputs a model-only change may carry: the model, plus bookkeeping. */
const MODEL_ONLY_UPDATE_KEYS: ReadonlySet<string> = new Set(["slug", "model", "changeMessage"]);

/**
 * True when an `agent_update` call changes nothing but the model — the
 * `"model"` action of `authorizeAgentAction`. Values the tool documents as "no
 * change" don't count as changes: an omitted field, a `false` clear_* flag, and
 * a null profileHtml. Pure; pinned by the self-test.
 */
export function isModelOnlyAgentUpdate(input: Record<string, unknown>): boolean {
  if (typeof input.model !== "string" || input.model.trim().length === 0) return false;
  return Object.entries(input).every(([key, value]) => {
    if (MODEL_ONLY_UPDATE_KEYS.has(key) || value === undefined) return true;
    if (key.startsWith("clear_")) return value === false;
    if (key === "profileHtml") return value === null;
    return false;
  });
}

/**
 * May the acting user hand work to `slug` as a subagent? Delegation is a RUN —
 * an `agent-<slug>` tool passes a sub-task to that agent and returns its output
 * — so attaching one must follow run access, not the (workspace-wide) config
 * visibility. Without this, a member could delegate to the 管理者 and a
 * workspace admin could delegate to a member's private agent, in both cases
 * reading through a delegation tool what neither may chat with directly.
 *
 * Members: `readable` already IS the run set (own + workspace-public +
 * explicitly granted). Owner/admin scope (`all`) carries no such set, so the
 * per-agent metadata decides — falling back to allow only where the control
 * plane gave us nothing to decide with (pre-metadata deployment, or an agent
 * created since the control plane last mirrored), which is where the control
 * plane's own guard on the PATCH path remains the authority.
 *
 * Exported for agent_run (tools/agent-run.ts): dispatching a background run
 * is the same right as attaching a subagent — work goes in, output comes back
 * — so both gates must stay one function.
 */
export function canDelegateTo(
  scope: ActingScope,
  slug: string,
  actingUserId: string | undefined,
): boolean {
  if (!scope.all) return scope.readable.has(slug);
  // Unreadable means another member's private agent with no grant — never
  // runnable. Checked by name: between #976 and 0.193.0 the control plane
  // sent no metadata for these, and "no metadata" below means allow.
  if (scope.unreadable?.has(slug)) return false;
  const info = scope.meta?.get(slug);
  if (!info) return true;
  if (info.owned || info.granted) return true;
  if (actingUserId && info.grantedMembers?.some((m) => m.userId === actingUserId)) return true;
  // 'admins' is runnable by this scope by definition — it IS an owner/admin.
  return info.runVisibility !== "private";
}

/**
 * Pure gate decision for `subagent_slugs`: returns null when allowed, otherwise
 * the denial message to throw. Only slugs being ADDED are checked — a list that
 * already carries a restricted pick stays saveable (the same grandfathering
 * `validateAddedListRefs` applies to unknown ids), so an unrelated edit can't
 * dead-end on an inherited roster. Separated from the IO so the self-test can
 * pin every branch.
 */
export function authorizeSubagentAttachment(
  toolName: string,
  scope: ActingScope,
  actingUserId: string | undefined,
  requested: readonly string[],
  current: readonly string[],
): string | null {
  const held = new Set(current);
  const denied = [
    ...new Set(
      requested.filter((slug) => !held.has(slug) && !canDelegateTo(scope, slug, actingUserId)),
    ),
  ];
  if (denied.length === 0) return null;
  return `${toolName}: you can only delegate to agents you may run. ${denied.join(", ")} ${
    denied.length === 1 ? "is" : "are"
  } private to another member (or admin-only), so ${
    denied.length === 1 ? "it" : "they"
  } cannot be attached as ${denied.length === 1 ? "a subagent" : "subagents"} — ask its owner to share it with you first.`;
}

const ACTING_SCOPE_TTL_MS = 30_000;
const actingScopeCache = new Map<string, { scope: ActingScope; at: number }>();

/**
 * Resolve the acting user's agent scope from the control plane
 * (`POST /api/runtime/agents/acting-scope`), cached briefly so a multi-step
 * admin turn doesn't re-ask per tool call. Fails closed: no authenticated
 * user, an unreachable control plane, or a pre-scope deployment (404) all
 * refuse rather than fall through ungated.
 */
export async function requireActingScope(
  toolName: string,
  env: ReturnType<typeof loadEnv>,
  actingUserId: string | undefined,
): Promise<ActingScope> {
  // No control plane at all (standalone/dev runtime): there is no member
  // model to enforce — every caller is the operator.
  if (!env.agentOsApiUrl) return { all: true };

  const caller = actingUserId?.trim();
  if (!caller) {
    throw new Error(
      `${toolName} requires an authenticated chat user; it cannot run on a system/background lane.`,
    );
  }

  const cached = actingScopeCache.get(caller);
  if (cached && Date.now() - cached.at < ACTING_SCOPE_TTL_MS) return cached.scope;

  const res = await callAgentOsApi(`${env.agentOsApiUrl}/api/runtime/agents/acting-scope`, env.gatewaySecret, {
    tenantId: env.tenantId,
    actingUserId: caller,
  });
  if (res.status === 404) {
    throw new Error(
      `${toolName}: this agent computer's Agent OS deployment is older than the runtime and cannot authorize agent changes — update the deployment.`,
    );
  }
  const body = await readJson(res);
  if (!res.ok || !isRecord(body)) {
    throw new Error(`${toolName}: could not authorize the request (HTTP ${res.status}): ${describeError(body)}`);
  }
  const meta = parseOwnershipMeta(body.agents);
  const uneditable = Array.isArray(body.uneditableSlugs)
    ? new Set(body.uneditableSlugs as string[])
    : undefined;
  const unreadable = Array.isArray(body.unreadableSlugs)
    ? new Set(body.unreadableSlugs as string[])
    : undefined;
  const scope: ActingScope =
    body.all === true
      ? {
          all: true,
          ...(uneditable ? { uneditable } : {}),
          ...(unreadable ? { unreadable } : {}),
          ...(meta ? { meta } : {}),
        }
      : {
          all: false,
          editable: new Set(Array.isArray(body.editableSlugs) ? (body.editableSlugs as string[]) : []),
          readable: new Set(Array.isArray(body.readableSlugs) ? (body.readableSlugs as string[]) : []),
          ...(meta ? { meta } : {}),
        };
  actingScopeCache.set(caller, { scope, at: Date.now() });
  return scope;
}

/** Pre-metadata control planes send no `agents` field → undefined (decoration no-ops). */
function parseOwnershipMeta(value: unknown): Map<string, AgentOwnershipInfo> | undefined {
  if (!Array.isArray(value)) return undefined;
  const meta = new Map<string, AgentOwnershipInfo>();
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.slug !== "string") continue;
    const grantedMembers = Array.isArray(entry.grantedMembers)
      ? entry.grantedMembers.flatMap((m) =>
          isRecord(m) && typeof m.userId === "string"
            ? [{ userId: m.userId, name: typeof m.name === "string" ? m.name : null }]
            : [],
        )
      : undefined;
    meta.set(entry.slug, {
      ownerUserId: typeof entry.ownerUserId === "string" ? entry.ownerUserId : null,
      ownerName: typeof entry.ownerName === "string" ? entry.ownerName : null,
      runVisibility:
        entry.runVisibility === "public" || entry.runVisibility === "private" || entry.runVisibility === "admins"
          ? entry.runVisibility
          : null,
      owned: entry.owned === true,
      granted: entry.granted === true,
      ...(grantedMembers ? { grantedMembers } : {}),
    });
  }
  return meta;
}

/**
 * The agent's current subagent list, for grandfathering in the gate above.
 * A slug that can't be read (new agent, unreadable store) grandfathers
 * nothing — the gate then judges every requested slug on run access alone.
 */
async function loadCurrentSubagentSlugs(
  env: ReturnType<typeof loadEnv>,
  slug: string,
): Promise<string[]> {
  const res = await callRuntimeAdmin(env, "GET", `/admin/editor/agents/${encodeURIComponent(slug)}`);
  if (!res.ok) return [];
  const json = await readJson(res);
  if (!isRecord(json) || !isRecord(json.agent)) return [];
  const list = json.agent.subagent_slugs;
  return Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === "string") : [];
}

/**
 * Drop the caller's cached scope after anything that changes it (a create, a
 * visibility change), so the very next tool call in the same turn sees the new
 * agent / new visibility instead of a stale 30s snapshot.
 */
function invalidateActingScope(actingUserId: string | undefined): void {
  const caller = actingUserId?.trim();
  if (caller) actingScopeCache.delete(caller);
}

/**
 * Best-effort post-save auth check (docs/plans/admin-agent-workspace-management.md
 * Part B): cross-checks the saved agent's tool_names against the shared
 * requirement map + live secret presence (`process.env` — the exact view the
 * tools read after the secret store is applied), and each attached MCP
 * client's OAuth connection via the same control-plane token mint the live MCP
 * path uses. Never throws — an auth check must not fail a successful save.
 */
export async function computeAuthWarnings(
  env: ReturnType<typeof loadEnv>,
  agent: { slug: string; tool_names: string[]; mcp_client_ids: string[] },
  actingUserId: string | undefined,
): Promise<string[]> {
  const warnings: string[] = [];

  try {
    warnings.push(
      // Per-agent first, then the workspace key — the same resolution order
      // the tools use, so an agent with its own key isn't warned about a
      // workspace key it never reads.
      ...authWarningsForToolNames(agent.tool_names, (key) =>
        isSecretSetForAgent(key, agent.slug),
      ),
    );
  } catch (err) {
    console.warn("[agent-admin] tool auth check failed", err);
  }

  // Live per-agent connection checks (every lane with a token-mint path —
  // gbp / freee / gws): the exact control-plane token mint the tools perform
  // at run time, keyed to THIS agent (with the acting member as the legacy
  // fallback — mirroring the run-time resolution). 404 ⇒ no connection
  // anywhere, 409 ⇒ needs reconnect; anything else (control plane
  // unreachable, 5xx) stays silent — an auth check must not cry wolf.
  if (env.agentOsApiUrl) {
    for (const check of connectionChecks(agent.tool_names)) {
      try {
        const res = await callAgentOsApi(`${env.agentOsApiUrl}${check.tokenPath}`, env.gatewaySecret, {
          tenantId: env.tenantId,
          agentSlug: agent.slug,
          ...(actingUserId ? { ownerUserId: actingUserId } : {}),
        });
        if (res.ok) continue;
        if (res.status === 404) {
          // Nothing stored for the agent, but it may be signed in on this
          // agent computer with the tool's own sign-in (cli-signin.ts), which
          // the control plane never holds. Ask the tool before warning.
          if (
            (check.lane === "claude-code" || check.lane === "github") &&
            hasCliSignIn(env, check.lane, agent.slug)
          ) {
            const own = await cliSignIn({ env, kind: check.lane, agentSlug: agent.slug, action: "status" }).catch(
              () => null,
            );
            if (own?.signedIn !== false) continue;
          }
          warnings.push(
            `${check.toolIds.join(", ")}: this agent has no ${check.label} connection yet. ${check.note}`,
          );
        } else if (res.status === 409) {
          warnings.push(
            `${check.toolIds.join(", ")}: this agent's ${check.label} connection needs to be reconnected. ${check.note}`,
          );
        }
      } catch (err) {
        console.warn(`[agent-admin] ${check.lane} connection check failed`, err);
      }
    }
  }

  // Runtime-local lanes (`slack`, `x`, `line`): the credential is in this runtime's own
  // secret store, so the check is a read, not a probe — warn only when the
  // agent has none.
  const localLanes = new Set<ConnectionLaneId>();
  for (const toolId of agent.tool_names) {
    const lane = TOOL_AUTH_REQUIREMENTS[toolId]?.lane;
    if (lane && RUNTIME_LOCAL_LANES.has(lane)) localLanes.add(lane);
  }
  if (localLanes.has("slack")) {
    try {
      if (!(await readSlackAccessCredential(env, agent.slug))) {
        const toolIds = agent.tool_names.filter(
          (id) => TOOL_AUTH_REQUIREMENTS[id]?.lane === "slack",
        );
        warnings.push(
          `${toolIds.join(", ")}: this agent has no Slack connection yet. ${TOOL_AUTH_REQUIREMENTS[toolIds[0]!]!.note}`,
        );
      }
    } catch (err) {
      console.warn("[agent-admin] slack connection check failed", err);
    }
  }
  if (localLanes.has("x") && !pickXCredentials(process.env, agent.slug)) {
    const toolIds = agent.tool_names.filter((id) => TOOL_AUTH_REQUIREMENTS[id]?.lane === "x");
    warnings.push(
      `${toolIds.join(", ")}: this agent has no X connection yet. ${TOOL_AUTH_REQUIREMENTS[toolIds[0]!]!.note}`,
    );
  }
  if (localLanes.has("facebook") && !pickFacebookCredentials(process.env, agent.slug)) {
    const toolIds = agent.tool_names.filter((id) => TOOL_AUTH_REQUIREMENTS[id]?.lane === "facebook");
    warnings.push(
      `${toolIds.join(", ")}: this agent has no Facebook Page connection yet. ${TOOL_AUTH_REQUIREMENTS[toolIds[0]!]!.note}`,
    );
  }
  if (localLanes.has("instagram") && !pickInstagramCredentials(process.env, agent.slug)) {
    const toolIds = agent.tool_names.filter((id) => TOOL_AUTH_REQUIREMENTS[id]?.lane === "instagram");
    warnings.push(
      `${toolIds.join(", ")}: this agent has no Instagram connection yet. ${TOOL_AUTH_REQUIREMENTS[toolIds[0]!]!.note}`,
    );
  }
  if (localLanes.has("meta-ads") && !pickMetaAdsToken(process.env, agent.slug)) {
    const toolIds = agent.tool_names.filter((id) => TOOL_AUTH_REQUIREMENTS[id]?.lane === "meta-ads");
    warnings.push(
      `${toolIds.join(", ")}: this agent has no Meta Ads connection yet. ${TOOL_AUTH_REQUIREMENTS[toolIds[0]!]!.note}`,
    );
  }
  // LINE: the channel's access token, kept by the register route (the same
  // read every line_* tool makes before it acts).
  if (localLanes.has("line") && !process.env[lineSecretKeys(agent.slug).accessToken]) {
    const toolIds = agent.tool_names.filter((id) => TOOL_AUTH_REQUIREMENTS[id]?.lane === "line");
    warnings.push(
      `${toolIds.join(", ")}: this agent has no LINE connection yet. ${TOOL_AUTH_REQUIREMENTS[toolIds[0]!]!.note}`,
    );
  }

  if (agent.mcp_client_ids.length > 0) {
    try {
      const response = await callRuntimeAdmin(env, "GET", "/admin/editor/tools");
      const json = await readJson(response);
      const clients =
        response.ok && isRecord(json) && Array.isArray(json.mcpClients)
          ? (json.mcpClients as McpClientAuthView[])
          : [];
      warnings.push(
        ...(await authWarningsForMcpClients(agent.mcp_client_ids, clients, (ref) =>
          mintMcpTokenForCheck(env, ref, actingUserId, agent.slug),
        )),
      );
    } catch (err) {
      console.warn("[agent-admin] MCP auth check failed", err);
    }
  }

  return warnings;
}

/**
 * Attempt the control-plane MCP token mint for one stored OAuth ref — the
 * exact call the live MCP path performs, so success here means the client's
 * tools can authenticate at run time. Throws (with the server's reason) when
 * the connection is pending/disconnected; the caller turns that into a warning.
 */
async function mintMcpTokenForCheck(
  env: ReturnType<typeof loadEnv>,
  ref: string,
  actingUserId: string | undefined,
  agentSlug: string | undefined,
): Promise<void> {
  if (!env.agentOsApiUrl) {
    throw new Error("this runtime has no APP_URL configured, so OAuth MCP servers cannot reach the control plane");
  }
  const res = await callAgentOsApi(`${env.agentOsApiUrl}/api/runtime/mcp-oauth/token`, env.gatewaySecret, {
    tenantId: env.tenantId,
    ref,
    // Per-agent auth: the check probes THIS agent's connection (its own row
    // first; the acting member only as the legacy fallback).
    ...(agentSlug ? { agentSlug } : {}),
    ...(actingUserId ? { ownerUserId: actingUserId } : {}),
  });
  if (!res.ok) {
    const body = await readJson(res);
    throw new Error(describeError(body) || `token mint failed (HTTP ${res.status})`);
  }
}

/** Attach `auth_warnings` to a saved agent payload (omitted when clean). */
async function withAuthWarnings<
  T extends { slug: string; tool_names: string[]; mcp_client_ids: string[] },
>(
  env: ReturnType<typeof loadEnv>,
  agent: T,
  actingUserId: string | undefined,
): Promise<T & { auth_warnings?: string[] }> {
  const warnings = await computeAuthWarnings(env, agent, actingUserId);
  return warnings.length > 0 ? { ...agent, auth_warnings: warnings } : agent;
}

export const agentUpdateTool = createTool({
  id: AGENT_UPDATE_TOOL_ID,
  description:
    "Update any editable agent configuration by slug, defaulting to the calling agent. Use this to replace instructions/system prompt, model, first-party tool_names, mcp_client_ids, skill_names, subagent_slugs (other agents this one may delegate to), skillsFormat, name, description, status, profileHtml (the HTML profile shown on the agent's chat page), or run_visibility (who may chat with the agent: 'public' shares it with the whole agent computer, 'private' restricts it to its owner plus explicitly granted members — only the agent's owner may change it, or an agent computer owner/admin while the agent is already shared with the agent computer; another member's private agent is refused, ask its owner to change access). Every call that sets a snapshot field creates a new agent_versions row, even if the value is unchanged; status-only and run_visibility-only updates do not. Snapshot changes take effect on the next turn because the current in-flight Agent instance keeps its existing instructions/tools/skills until the turn ends. List fields replace the whole list, so fetch/merge current values first when adding one item; to detach EVERYTHING from a list use the matching clear_* flag (empty lists are rejected). A null profileHtml is ignored as 'no change' — deleting the stored profile requires clear_profile_html: true. Ids being added must exist (unknown tool/MCP/skill/agent ids are rejected). Edits are scoped to the calling user: members may edit agents they own or hold an editor grant on; agent computer owners/admins may edit those plus every agent computer-shared agent, but NOT another member's private agent — that one is refused whoever asks, because it can hold its owner's own connected accounts (ask its owner to make the change or grant editor access). The one exception is the model: an agent computer owner/admin may change ANY agent's model, including another member's private agent, in a call that sets only slug and model (plus an optional changeMessage) — anything else in the same call is refused, and the owner is notified of the change. agent_list shows those agents with config_hidden, and the response for one carries only its name, owner and model. The response may include `auth_warnings`: credentials the agent's tools still need (missing runtime secrets, unconnected OAuth/MCP). The save succeeded — relay each warning's next step to the user.",
  inputSchema: z.object({
    slug: z
      .string()
      .regex(AGENT_SLUG_PATTERN)
      .optional()
      .describe("Target agent slug. Defaults to the calling agent."),
    name: z.string().min(1).optional().describe("Replacement agent display name."),
    description: z.string().nullable().optional().describe("Replacement agent description."),
    instructions: z
      .string()
      .min(1)
      .optional()
      .describe("Replacement persisted instructions. The runtime communication preamble is added automatically."),
    model: z.string().min(1).optional().describe("Replacement model in provider/model-name form."),
    tool_names: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        "Full NON-EMPTY replacement list of first-party runtime tool ids (merge with the current list first). To detach all tools, set clear_tool_names instead.",
      ),
    clear_tool_names: z
      .boolean()
      .optional()
      .describe("Set true to detach ALL first-party tools. Mutually exclusive with tool_names."),
    mcp_client_ids: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        "Full NON-EMPTY replacement list of attached MCP client ids (merge with the current list first). To detach all MCP clients, set clear_mcp_client_ids instead.",
      ),
    clear_mcp_client_ids: z
      .boolean()
      .optional()
      .describe("Set true to detach ALL MCP clients. Mutually exclusive with mcp_client_ids."),
    skill_names: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        "Full NON-EMPTY replacement list of attached skill ids (merge with the current list first). To detach all skills, set clear_skill_names instead.",
      ),
    clear_skill_names: z
      .boolean()
      .optional()
      .describe("Set true to detach ALL skills. Mutually exclusive with skill_names."),
    subagent_slugs: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        "Full NON-EMPTY replacement list of child agent slugs this agent may delegate to as subagents (each becomes an `agent-<slug>` delegation tool). Merge with the current list first. An agent cannot list itself; referenced agents must exist in this agent computer AND be agents the requesting user may run (their own, public, or shared with them) — another member's private agent is refused, since delegating to it would run it on their behalf. To detach all subagents, set clear_subagent_slugs instead.",
      ),
    clear_subagent_slugs: z
      .boolean()
      .optional()
      .describe("Set true to detach ALL subagents. Mutually exclusive with subagent_slugs."),
    skillsFormat: z.enum(["xml", "json", "markdown"]).optional().describe("How attached skills are rendered."),
    status: z
      .enum(["published", "archived"])
      .optional()
      .describe(
        "Lifecycle status. 'archived' unloads the agent from the agent computer (it stops answering chats, channels and dispatches and leaves the team list) until set back to 'published'. There is no draft state: an agent is live as soon as it is saved.",
      ),
    run_visibility: z
      .enum(["public", "private"])
      .optional()
      .describe(
        "Who may chat with this agent: 'public' = any agent computer member (share with the whole agent computer), 'private' = only the owner plus explicitly granted members. Only the agent's owner may change this (an agent computer owner/admin too, while the agent is already shared with the agent computer — never on another member's private agent). Confirm with the user before sharing an agent agent computer-wide.",
      ),
    profileHtml: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe(
        `Replacement agent profile. ${PROFILE_HTML_PARAM_DESCRIPTION} Null is ignored (no change) — to delete the stored profile set clear_profile_html instead.`,
      ),
    clear_profile_html: z
      .boolean()
      .optional()
      .describe("Set true to delete the agent's stored profile page. Mutually exclusive with profileHtml."),
    changeMessage: z
      .string()
      .optional()
      .describe("Why this change is being made. Recorded on the new agent_versions row (shown in version history)."),
  }),
  // A model change on an agent whose config the caller can't read answers
  // with its directory line only — the save must not hand the config back.
  outputSchema: z.union([agentWithAuthWarningsSchema, hiddenAgentEntrySchema]),
  execute: async (input, context) => {
    const env = loadEnv();
    const slug = input.slug?.trim() || currentAgentSlug(context);
    if (!slug) {
      throw new Error("agent_update could not resolve the target agent. Set slug explicitly.");
    }

    // Role/ownership gate — see the ActingScope doc above. Owner/admin actors
    // may edit anything but another member's private agent, whose model alone
    // they may still change; members only their own agents.
    const updateActingUserId = context?.requestContext?.get("user_id") as string | undefined;
    const scope = await requireActingScope(AGENT_UPDATE_TOOL_ID, env, updateActingUserId);
    const denied = authorizeAgentAction(
      AGENT_UPDATE_TOOL_ID,
      scope,
      slug,
      isModelOnlyAgentUpdate(input) ? "model" : "edit",
    );
    if (denied) throw new Error(denied);

    // Editing an agent and running another are different rights: attaching a
    // subagent hands it work, so every ADDED slug must pass run access too.
    if (input.subagent_slugs?.length) {
      const deniedSubagent = authorizeSubagentAttachment(
        AGENT_UPDATE_TOOL_ID,
        scope,
        updateActingUserId,
        input.subagent_slugs,
        await loadCurrentSubagentSlugs(env, slug),
      );
      if (deniedSubagent) throw new Error(deniedSubagent);
    }

    // Wiping a list must be stated intent (clear_*), never an accidental `[]`
    // — the schema rejects empty arrays and this maps each clear flag to the
    // explicit empty replacement the PATCH endpoint expects.
    const listOrClear = (
      field: string,
      list: string[] | undefined,
      clear: boolean | undefined,
    ): string[] | undefined => {
      if (!clear) return list;
      if (list) {
        throw new Error(`agent_update: pass either ${field} or clear_${field}, not both.`);
      }
      return [];
    };

    const body = omitUndefined({
      name: input.name,
      description: input.description,
      instructions: input.instructions,
      model: input.model,
      tool_names: listOrClear("tool_names", input.tool_names, input.clear_tool_names),
      mcp_client_ids: listOrClear("mcp_client_ids", input.mcp_client_ids, input.clear_mcp_client_ids),
      skill_names: listOrClear("skill_names", input.skill_names, input.clear_skill_names),
      subagent_slugs: listOrClear("subagent_slugs", input.subagent_slugs, input.clear_subagent_slugs),
      skillsFormat: input.skillsFormat,
      status: input.status,
      changeMessage: input.changeMessage,
      editor: { kind: "agent", id: currentAgentSlug(context) ?? "unknown-agent" },
    });
    // `profileHtml` and `run_visibility` live on the control plane, not in
    // this runtime's editor store — both are forwarded separately below and
    // never enter the PATCH body.
    const profileChange = resolveProfileHtmlChange(
      AGENT_UPDATE_TOOL_ID,
      input.profileHtml,
      input.clear_profile_html,
    );
    const visibilityProvided = input.run_visibility !== undefined;
    if (profileChange.save && profileChange.value !== null) {
      assertProfileHtmlWithinCap("agent_update", profileChange.value);
    }
    const hasEditorFields = Object.keys(body).filter((key) => key !== "changeMessage" && key !== "editor").length > 0;
    if (!hasEditorFields && !profileChange.save && !visibilityProvided) {
      throw new Error(
        "agent_update requires at least one editable field: instructions, model, tool_names, mcp_client_ids, skill_names, subagent_slugs, skillsFormat, name, description, status, run_visibility, or profileHtml.",
      );
    }

    let agentJson: Record<string, unknown>;
    if (hasEditorFields) {
      const response = await callRuntimeAdmin(env, "PATCH", `/admin/editor/agents/${encodeURIComponent(slug)}`, body);
      const json = await readJson(response);
      if (!response.ok || !isRecord(json) || !isRecord(json.agent)) {
        throw new Error(`agent_update failed (HTTP ${response.status}): ${describeError(json)}`);
      }
      agentJson = json.agent;
    } else {
      // Profile-/visibility-only update: don't PATCH the editor store with an
      // empty body (which would cut a pointless version row) — just confirm
      // the agent exists and return its current config.
      const response = await callRuntimeAdmin(env, "GET", `/admin/editor/agents/${encodeURIComponent(slug)}`);
      const json = await readJson(response);
      if (response.status === 404) {
        throw new Error(`agent_update: no agent with slug '${slug}'.`);
      }
      if (!response.ok || !isRecord(json) || !isRecord(json.agent)) {
        throw new Error(`agent_update failed (HTTP ${response.status}): ${describeError(json)}`);
      }
      agentJson = json.agent;
    }
    const agent = stripDerivedAgentFields(agentOutputSchema.parse(agentJson));
    if (profileChange.save) {
      await saveAgentProfileHtml(env, agent.slug, profileChange.value);
    }
    let effectiveScope = scope;
    if (visibilityProvided && input.run_visibility) {
      await saveAgentRunVisibility(env, agent.slug, input.run_visibility, updateActingUserId);
      // The caller's scope just changed (e.g. an agent went public/private) —
      // drop the cache and re-resolve so the returned config reflects it.
      invalidateActingScope(updateActingUserId);
      effectiveScope = await requireActingScope(AGENT_UPDATE_TOOL_ID, env, updateActingUserId);
    }
    await notifyOwnerOfForeignEdit(env, agent.slug, updateActingUserId, effectiveScope);
    // No auth warnings either: which accounts it still needs is its owner's.
    if (isConfigHiddenFor(effectiveScope, agent.slug)) {
      return decorateAgentOwnership(hiddenAgentEntry(agent), effectiveScope);
    }
    return withAuthWarnings(env, decorateAgentOwnership(agent, effectiveScope), updateActingUserId);
  },
});

/**
 * After a successful edit: if the acting user is not the agent's owner, let the
 * control plane tell the owner somebody else changed their agent. The UI edit
 * routes already do this for edits made on the agent page; this is the same
 * signal for edits made from chat, which is the path an admin's assistant
 * takes.
 *
 * Skipped when the ownership metadata says the caller owns the agent — the
 * common case, and not worth a round trip. When there is no metadata (a
 * pre-metadata control plane) the call still goes out and the control plane
 * decides; it no-ops on self-edits.
 *
 * Never throws. The edit has already been saved, and a notification that
 * failed to send must not turn a successful save into a tool error.
 */
async function notifyOwnerOfForeignEdit(
  env: ReturnType<typeof loadEnv>,
  slug: string,
  actingUserId: string | undefined,
  scope: ActingScope,
): Promise<void> {
  const caller = actingUserId?.trim();
  if (!env.agentOsApiUrl || !caller) return;
  if (scope.meta?.get(slug)?.owned === true) return;
  try {
    await callAgentOsApi(`${env.agentOsApiUrl}/api/runtime/agents/notify-edit`, env.gatewaySecret, {
      tenantId: env.tenantId,
      actingUserId: caller,
      slug,
    });
  } catch (err) {
    console.warn(`[agent-admin] edit notification for '${slug}' failed`, err);
  }
}

/**
 * Forward a `run_visibility` change to the control plane (the tool twin of the
 * Access tab). The control plane re-checks that the ACTING USER may manage the
 * agent's access — its owner, or a workspace owner/admin only while the agent
 * is workspace-shared, never another member's private agent — so this
 * runtime's edit gate is defense in depth, not the authority. Throws on
 * failure: the caller asked for a visibility change that did not happen.
 */
async function saveAgentRunVisibility(
  env: ReturnType<typeof loadEnv>,
  slug: string,
  runVisibility: "public" | "private",
  actingUserId: string | undefined,
): Promise<void> {
  const apiUrl = env.agentOsApiUrl;
  if (!apiUrl) {
    throw new Error(
      `run_visibility for '${slug}' could not be saved: this runtime has no control-plane API URL configured (visibility is an agent computer concept managed there). Any other fields in this call were saved.`,
    );
  }
  if (!actingUserId?.trim()) {
    throw new Error(
      `run_visibility for '${slug}' can only be changed from an authenticated chat (the agent computer checks who is asking). Any other fields in this call were saved.`,
    );
  }
  const res = await callAgentOsApi(`${apiUrl}/api/runtime/agents/set-visibility`, env.gatewaySecret, {
    tenantId: env.tenantId,
    actingUserId: actingUserId.trim(),
    slug,
    runVisibility,
  });
  if (res.status === 404) {
    const body = await readJson(res);
    throw new Error(
      `run_visibility for '${slug}' could not be saved: ${describeError(body) || "this agent computer's Agent OS deployment does not support visibility changes from chat yet — use the agent's Access tab in the UI."} Any other fields in this call were saved.`,
    );
  }
  if (!res.ok) {
    const body = await readJson(res);
    throw new Error(
      `run_visibility for '${slug}' could not be saved (HTTP ${res.status}): ${describeError(body)}. Any other fields in this call were saved — retry with agent_update passing only run_visibility.`,
    );
  }
}

/**
 * The model a created agent starts on when the caller didn't pass one:
 * GPT-6.1 Terra on the CREATING agent's lane. The creator is running proof that
 * its provider route works on this runtime — a fixed default can silently pick
 * a lane the workspace has no credentials for (e.g. `openai/...` on a
 * codex-subscription workspace, which then fails on the agent's first
 * turn). A creator on a lane that doesn't serve Terra (`anthropic/...`) passes
 * on its own model. Best-effort: system/CLI callers (no agent in context) or a
 * failed lookup fall back to DEFAULT_NEW_AGENT_MODEL.
 */
export async function newAgentModelOnCallerLane(env: ReturnType<typeof loadEnv>, context: unknown): Promise<string | null> {
  const callerSlug = currentAgentSlug(context);
  if (!callerSlug) return null;
  try {
    const response = await callRuntimeAdmin(env, "GET", `/admin/editor/agents/${encodeURIComponent(callerSlug)}`);
    if (!response.ok) return null;
    const json = await readJson(response);
    if (!isRecord(json) || !isRecord(json.agent)) return null;
    const model = json.agent.model;
    if (typeof model !== "string" || !model.trim()) return null;
    const lane = model.trim().split("/")[0];
    return lane === "codex" || lane === "openai" ? `${lane}/${NEW_AGENT_MODEL_ID}` : model;
  } catch {
    return null;
  }
}

export const agentCreateTool = createTool({
  id: AGENT_CREATE_TOOL_ID,
  description:
    "Create a NEW runtime agent (worker) in this agent computer. The slug must be unused — this fails if an agent with that slug already exists (use agent_update to modify an existing one). Requires slug, name, and instructions; everything else is optional. When the agent works with a service a pre-built specialist covers (Gmail/Drive, GitHub, freee, Lark, Salesforce, …), configure it from that specialist's recipe (`recipes` in tool_catalog_list: its tools, skills, connection lanes, MCP servers and required integration) rather than guessing ids — or offer the specialist itself from the Talent pool (talent_offer) when it already does the whole job. Every new agent automatically gets the baseline tools write_todos, read_todos, and ask_user in addition to any tool_names you pass — no need to include them yourself. The created agent BELONGS to the calling user (they become its owner) and defaults to run_visibility 'private' — only that user may chat with it; pass run_visibility 'public' (or change it later via agent_update) to share it with the whole agent computer. A new agent is live and answering as soon as it is created — private to the calling user until they share it — and when model is omitted it starts on GPT-6.1 Terra on YOUR provider route (the creating agent's, so it is known to work on this runtime; if your route doesn't serve Terra it takes your own model); pass model explicitly only when the user asked for a specific one, keeping the provider prefix of models that already run here. After creating, attach any needed tool_names/skill_names (call tool_catalog_list / skill_library_list first for valid ids) and run agent_assessment before telling the user it is ready. The response may include `auth_warnings`: credentials the attached tools still need (missing runtime secrets, unconnected OAuth/MCP). Creation succeeded regardless — relay each warning's next step to the user before handing the agent over.",
  inputSchema: z.object({
    slug: z
      .string()
      .regex(AGENT_SLUG_PATTERN)
      .describe("Unique slug for the new agent (lowercase letters, digits, hyphens). Stable identity — cannot be changed later."),
    name: z
      .string()
      .min(1)
      .describe('Display name: a job word plus one given name, like "Inbox brief Hana". Never only the job.'),
    description: z.string().nullable().optional().describe("Short description of what the agent does."),
    instructions: z
      .string()
      .min(1)
      .describe("Persisted system prompt / instructions. The runtime communication preamble is added automatically."),
    model: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Model in provider/model-name form. When omitted the new agent starts on GPT-6.1 Terra on the CREATING agent's provider route — usually the right choice, since that route is proven to work on this runtime. When the user asks for a specific model, reuse the provider prefix of a model already running here (e.g. another agent's) rather than guessing one.",
      ),
    tool_names: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("First-party runtime tool ids to attach (call tool_catalog_list for valid ids). The baseline tools write_todos/read_todos/ask_user/skill_upsert/agent_run/drive_upload/drive_download are attached automatically and need not be listed."),
    mcp_client_ids: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("MCP client ids to attach."),
    skill_names: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("Tenant skill ids to attach (call skill_library_list for valid ids)."),
    subagent_slugs: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("Slugs of existing agents this new agent may delegate to as subagents (each becomes an `agent-<slug>` delegation tool). Only agents the requesting user may run (their own, public, or shared with them) — another member's private agent is refused."),
    skillsFormat: z.enum(["xml", "json", "markdown"]).optional().describe("How attached skills are rendered. Defaults to xml."),
    run_visibility: z
      .enum(["private", "public"])
      .optional()
      .describe(
        "Who may chat with the new agent. Defaults to 'private' (only the creating user; it is THEIR agent). Pass 'public' to share it with every agent computer member from the start — confirm with the user first.",
      ),
    profileHtml: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe(`${PROFILE_HTML_PARAM_DESCRIPTION} Null means no profile.`),
    changeMessage: z
      .string()
      .optional()
      .describe("Why this agent is being created. Recorded on the initial agent_versions row."),
  }),
  outputSchema: agentWithAuthWarningsSchema,
  execute: async (input, context) => {
    const env = loadEnv();
    const slug = input.slug.trim();
    if (!slug) {
      throw new Error("agent_create requires a slug.");
    }
    if (typeof input.profileHtml === "string") {
      assertProfileHtmlWithinCap("agent_create", input.profileHtml);
    }

    const slugProblem = newAgentSlugProblem(slug);
    if (slugProblem) throw new Error(`agent_create: ${slugProblem}`);

    // Create-only: refuse to clobber an existing agent. The underlying editor
    // endpoint upserts by slug, so we guard here — a typo'd slug must error,
    // not silently overwrite/append to a live agent. Use agent_update to edit.
    const existing = await callRuntimeAdmin(env, "GET", `/admin/editor/agents/${encodeURIComponent(slug)}`);
    if (existing.ok) {
      throw new Error(
        `agent_create: an agent with slug '${slug}' already exists. Use agent_update to modify it, or pick a different slug.`,
      );
    }
    if (existing.status !== 404) {
      const json = await readJson(existing);
      throw new Error(`agent_create could not verify slug availability (HTTP ${existing.status}): ${describeError(json)}`);
    }

    const actingUserId = context?.requestContext?.get("user_id") as string | undefined;
    // Creating an agent is ungated (anyone may build their own), but seeding it
    // with subagents is a delegation — same run-access rule as agent_update. The
    // scope is resolved only when subagents are requested, so a plain create
    // still works on a lane with no authenticated user.
    if (input.subagent_slugs?.length) {
      const scope = await requireActingScope(AGENT_CREATE_TOOL_ID, env, actingUserId);
      const deniedSubagent = authorizeSubagentAttachment(
        AGENT_CREATE_TOOL_ID,
        scope,
        actingUserId,
        input.subagent_slugs,
        [],
      );
      if (deniedSubagent) throw new Error(deniedSubagent);
    }

    const body = omitUndefined({
      slug,
      name: input.name,
      description: input.description,
      instructions: input.instructions,
      model: input.model ?? (await newAgentModelOnCallerLane(env, context)) ?? DEFAULT_NEW_AGENT_MODEL,
      tool_names: withDefaultNewAgentTools(input.tool_names),
      mcp_client_ids: input.mcp_client_ids,
      skill_names: input.skill_names,
      subagent_slugs: input.subagent_slugs,
      skillsFormat: input.skillsFormat,
      changeMessage: input.changeMessage,
      editor: { kind: "agent", id: currentAgentSlug(context) ?? "unknown-agent" },
    });

    const response = await callRuntimeAdmin(env, "POST", "/admin/editor/agents", body);
    const json = await readJson(response);
    if (!response.ok || !isRecord(json) || !isRecord(json.agent)) {
      throw new Error(`agent_create failed (HTTP ${response.status}): ${describeError(json)}`);
    }
    const agent = stripDerivedAgentFields(agentOutputSchema.parse(json.agent));

    // The acting member owns the agents their personal assistant builds: stamp
    // `owner_user_id` + the requested visibility (default private) on the
    // control plane. Best-effort and degrades safely — a system/CLI run (no
    // `user_id` in requestContext) or an unconfigured `agentOsApiUrl` simply
    // leaves the agent ownerless/public rather than failing the create.
    const runVisibility = input.run_visibility ?? "private";
    const stamped = await stampCreatedAgentOwnership(env, agent.slug, actingUserId, runVisibility);
    // The caller's cached scope predates this agent — drop it so a follow-up
    // agent_get/agent_update in the same turn isn't denied on a stale snapshot.
    if (stamped) invalidateActingScope(actingUserId);

    // Stored control-plane-side (never in this runtime's editor store). Throws
    // on failure — by now the agent itself exists, and the error tells the
    // model to retry with `agent_update` passing only profileHtml.
    if (typeof input.profileHtml === "string") {
      await saveAgentProfileHtml(env, agent.slug, input.profileHtml);
    }

    // Ownership is known without a scope round-trip: the stamp we just made.
    const decorated = stamped
      ? {
          ...agent,
          owner_user_id: actingUserId ?? null,
          run_visibility: runVisibility,
          is_owner: true,
          can_edit: true,
          can_change_model: true,
        }
      : agent;
    return withAuthWarnings(env, decorated, actingUserId);
  },
});

/** Returns true when the ownership stamp actually landed on the control plane. */
async function stampCreatedAgentOwnership(
  env: ReturnType<typeof loadEnv>,
  slug: string,
  actingUserId: string | undefined,
  runVisibility: "private" | "public",
): Promise<boolean> {
  const apiUrl = env.agentOsApiUrl;
  if (!apiUrl || !actingUserId) return false;

  try {
    const res = await callAgentOsApi(`${apiUrl}/api/runtime/agents/stamp-ownership`, env.gatewaySecret, {
      tenantId: env.tenantId,
      slug,
      ownerUserId: actingUserId,
      runVisibility,
    });
    if (!res.ok) {
      const body = await readJson(res);
      console.warn(
        `[agent_create] ownership stamp for '${slug}' failed (HTTP ${res.status}): ${describeError(body)}`,
      );
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[agent_create] ownership stamp for '${slug}' threw`, err);
    return false;
  }
}

export const agentListTool = createTool({
  id: AGENT_LIST_TOOL_ID,
  description:
    "List the runtime agents visible to the calling user (everyone sees their own agents, public agents, and private agents they were explicitly granted; agent computer owners/admins also see admin-only agents, and another member's private agent that wasn't shared with them only as a directory line marked config_hidden: name, owner and model — its model is the one thing they may change). Each entry is a compact summary — slug, name, description, model, status, tool/skill/subagent counts — plus its ownership: owner_user_id/owner_name (which member the agent belongs to), run_visibility ('public' = whole agent computer may chat, 'private' = owner + granted members, 'admins' = agent computer admins), is_owner (the calling user owns it), can_edit, and can_change_model (an owner/admin may change any agent's model, even where can_edit is false) — use these to tell the user which agents are THEIRS vs shared vs another member's. Pass `query` to filter the roster instead of reading all of it — it also searches each agent's instructions and attached tool/skill ids without returning them (`matched_on` says where it hit), so it answers \"which agent handles X?\" cheaply. A `query` also scouts the Talent pool: `talent_pool` lists the ready-made specialists that match, which anyone can add to their own team — so \"do you know someone who can do X?\" is one call. Summaries carry no instructions: fetch ONE agent's full config with agent_get(slug); pass detail:'full' only when comparing several agents' configs at once — full entries bloat the model context fast. Read-only; never creates a version row.",
  inputSchema: z.object({
    query: z
      .string()
      .nullish()
      .describe(
        "Optional case-insensitive text filter — best as the job in a word or two ('receptionist', 'invoices'). Matches slug, name, description, attached tool/skill/subagent ids, and instructions (instructions are searched but never returned); when no agent holds the whole query, agents matching its separate words come back best first. Also ranks the Talent pool into `talent_pool`. Omit or null to list everything.",
      ),
    detail: z
      .enum(["summary", "full"])
      .nullish()
      .describe(
        "'summary' (default) returns the compact per-agent shape. 'full' returns every listed agent's complete editable config (instructions, tool_names, skill_names, …) — use only when comparing several agents at once; prefer agent_get for a single agent.",
      ),
  }),
  outputSchema: z.object({
    agents: z.array(z.union([ownedAgentSummarySchema, ownedAgentSchema, hiddenAgentEntrySchema])),
    talent_pool: z
      .array(talentPoolMatchSchema)
      .optional()
      .describe(
        "Present when `query` matched ready-made specialists in the Talent pool (best first, at most 3). Not agents on this team yet — offer one with talent_offer rather than building a lookalike.",
      ),
    note: z.string().optional(),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    // Strict-tool-schema models emit null for params they leave alone — read
    // null exactly like omitted, as everywhere else in these tools.
    const query = typeof input?.query === "string" ? input.query.trim() : "";
    const full = input?.detail === "full";

    // Role/ownership gate: members see their own + workspace-public +
    // explicitly granted agents.
    const actingUserId = context?.requestContext?.get("user_id") as string | undefined;
    const scope = await requireActingScope(AGENT_LIST_TOOL_ID, env, actingUserId);

    const response = await callRuntimeAdmin(env, "GET", "/admin/editor/agents");
    const json = await readJson(response);
    if (!response.ok || !isRecord(json) || !Array.isArray(json.agents)) {
      throw new Error(`agent_list failed (HTTP ${response.status}): ${describeError(json)}`);
    }
    const parsed = z.array(agentOutputSchema).parse(json.agents);
    const visible = parsed.filter(
      (agent) => authorizeAgentAction(AGENT_LIST_TOOL_ID, scope, agent.slug, "read") === null,
    );
    // An owner/admin still sees the agents they can't read, as directory lines:
    // their model is theirs to change. The query searches only what the line
    // shows (`full` returns the line as given — it has nothing more).
    const hidden = parsed
      .filter((agent) => isConfigHiddenFor(scope, agent.slug))
      .map(hiddenAgentEntry);
    const agents = [
      ...shapeAgentListEntries(visible, { query, full }),
      ...shapeAgentListEntries(hidden, { query, full: true }),
    ].map((agent) => decorateAgentOwnership(agent, scope));
    const talentPool = query ? await scoutTalentPoolFor(env, query, scope) : [];

    const notes: string[] = [];
    if (query && agents.length === 0) {
      notes.push(
        `No visible agent matched '${query}'. The filter searches slug, name, description, attached tool/skill ids, and instructions — retry with a shorter query or without one to see the whole roster.`,
      );
    } else if (query && ![...visible, ...hidden].some((agent) => agentQueryMatches(agent, query))) {
      notes.push(
        `No agent matched '${query}' as a whole; these match some of its words, best first — check each one's description before calling it a fit.`,
      );
    }
    if (talentPool.length > 0) {
      notes.push(
        `\`talent_pool\` lists ready-made specialists from the Talent pool that match: each arrives configured for that one job and anyone can add one to their own team. When one fits, offer it with \`${TALENT_OFFER_TOOL_ID}\` (outside the web chat, name it and point to Talent → Talent pool) instead of building a lookalike; one with \`on_your_team\` is already theirs.`,
      );
    }
    if (!scope.all) {
      notes.push(
        "Scoped to the calling user: their own agents, public agents, and private agents they were explicitly granted. Other members' ungranted private agents and admin-only agents are not listed.",
      );
    } else if (hidden.length > 0) {
      notes.push(
        "Entries with config_hidden are other members' private agents that weren't shared with the calling user: only their name, owner and model are shown, even to an agent computer owner/admin. Their model is the one thing you may change (agent_update with only slug and model; the owner is notified).",
      );
    }
    return {
      agents,
      ...(talentPool.length > 0 ? { talent_pool: talentPool } : {}),
      ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
    };
  },
});

/**
 * agent_list's Talent pool half. Best-effort: a control plane that can't
 * serve the pool right now costs the scouting, never the roster listing.
 * "Already on your team" reads the calling user's own agents from the
 * acting scope — absent (standalone runtime), nothing is marked.
 */
async function scoutTalentPoolFor(
  env: ReturnType<typeof loadEnv>,
  query: string,
  scope: ActingScope,
): Promise<TalentPoolMatch[]> {
  const { recipes, error } = await loadSpecialistRecipes(env);
  if (error) {
    console.warn(`[agent_list] Talent pool unavailable: ${error}`);
    return [];
  }
  const ownedSlugs = scope.meta
    ? [...scope.meta.entries()].flatMap(([slug, info]) => (info.owned ? [slug] : []))
    : [];
  return scoutTalentPool(recipes, query, { ownedSlugs });
}

export const agentGetTool = createTool({
  id: AGENT_GET_TOOL_ID,
  description:
    "Fetch the current editable configuration for ONE runtime agent by slug. Returns the same per-agent shape as a single agent_list entry — instructions, model, tool_names, mcp_client_ids, skill_names, skillsFormat, status, activeVersionId, version metadata — plus ownership: owner_user_id/owner_name, run_visibility ('public' | 'private' | 'admins'), is_owner, can_edit, can_change_model. Also carries `assessments` when the agent has been tested: recent agent_assessment runs and the saved regression tests replayable via agent_assessment saved_test. Prefer this over agent_list whenever you already know which agent you're working with (e.g. the user @-mentioned `@<slug>`); it avoids pulling every other agent's instructions into the context window. Reads are scoped to the calling user: everyone sees their own agents, public agents, and private agents they were explicitly granted; owners/admins also see admin-only agents, and of another member's private agent that wasn't shared with them only its directory line (config_hidden: name, owner, model — the model is the one thing they may change). Read-only; never creates a version row.",
  inputSchema: z.object({
    slug: z
      .string()
      .regex(AGENT_SLUG_PATTERN)
      .describe("Target agent slug, e.g. 'yara'. Required."),
  }),
  outputSchema: z.union([ownedAgentSchema, hiddenAgentEntrySchema]),
  execute: async (input, context) => {
    const env = loadEnv();
    const slug = input.slug?.trim();
    if (!slug) {
      throw new Error("agent_get requires a slug.");
    }

    // Role/ownership gate: members read only their own + workspace-public
    // agents (other members' private configs are not theirs to inspect).
    const actingUserId = context?.requestContext?.get("user_id") as string | undefined;
    const scope = await requireActingScope(AGENT_GET_TOOL_ID, env, actingUserId);
    const configHidden = isConfigHiddenFor(scope, slug);
    const denied = configHidden ? null : authorizeAgentAction(AGENT_GET_TOOL_ID, scope, slug, "read");
    if (denied) throw new Error(denied);

    const response = await callRuntimeAdmin(
      env,
      "GET",
      `/admin/editor/agents/${encodeURIComponent(slug)}`,
    );
    const json = await readJson(response);
    if (response.status === 404) {
      throw new Error(`agent_get: no agent with slug '${slug}'.`);
    }
    if (!response.ok || !isRecord(json) || !isRecord(json.agent)) {
      throw new Error(`agent_get failed (HTTP ${response.status}): ${describeError(json)}`);
    }
    if (configHidden) {
      return decorateAgentOwnership(hiddenAgentEntry(agentOutputSchema.parse(json.agent)), scope);
    }
    return decorateAgentOwnership(stripDerivedAgentFields(agentOutputSchema.parse(json.agent)), scope, {
      includeGrants: true,
    });
  },
});

export function currentAgentSlug(context: unknown): string | null {
  if (!isRecord(context) || !isRecord(context.agent)) return null;
  return typeof context.agent.agentId === "string" ? context.agent.agentId : null;
}

function omitUndefined(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) out[key] = item;
  }
  return out;
}


// ---------------------------------------------------------------------------
// Workspace members + per-member sharing
// ---------------------------------------------------------------------------

export const MEMBER_LIST_TOOL_ID = "member_list";
export const AGENT_SHARE_TOOL_ID = "agent_share";

const memberSchema = z.object({
  user_id: z.string(),
  name: z.string().nullable().describe("Display name (never an email address)."),
  role: z.enum(["owner", "admin", "member"]).or(z.string()),
  joined_at: z.string().nullable(),
});

/**
 * Resolve the acting user or throw the fail-closed error every member-facing
 * tool shares: these tools only make sense for an authenticated chat.
 */
function requireActingUser(toolName: string, context: unknown): string {
  const fromContext = (context as { requestContext?: { get?: (k: string) => unknown } })
    ?.requestContext?.get?.("user_id");
  const trimmed = typeof fromContext === "string" ? fromContext.trim() : "";
  if (!trimmed) {
    throw new Error(
      `${toolName}: only available from an authenticated chat (the agent computer checks who is asking).`,
    );
  }
  return trimmed;
}

export const memberListTool = createTool({
  id: MEMBER_LIST_TOOL_ID,
  description:
    "List this agent computer's members: user_id, display name, role (owner/admin/member), and joined date. Use it to answer who is on the agent computer, to resolve a person's name to the user_id that agent_share / owner fields use, or to see who the admins are. Emails are never included. Read-only.",
  inputSchema: z.object({}),
  outputSchema: z.object({ members: z.array(memberSchema) }),
  execute: async (_input, context) => {
    const env = loadEnv();
    const actingUserId = requireActingUser(MEMBER_LIST_TOOL_ID, context);
    const apiUrl = env.agentOsApiUrl;
    if (!apiUrl) {
      throw new Error(
        `${MEMBER_LIST_TOOL_ID}: this runtime has no control-plane API URL configured (member data is an agent computer concept managed there).`,
      );
    }
    const res = await callAgentOsApi(`${apiUrl}/api/runtime/members/list`, env.gatewaySecret, {
      tenantId: env.tenantId,
      actingUserId,
    });
    const body = await readJson(res);
    if (!res.ok || !isRecord(body) || !Array.isArray(body.members)) {
      throw new Error(
        `${MEMBER_LIST_TOOL_ID} failed (HTTP ${res.status}): ${describeError(body) || "this agent computer's Agent OS deployment does not support the member list from chat yet."}`,
      );
    }
    const members = body.members.flatMap((m) =>
      isRecord(m) && typeof m.userId === "string"
        ? [
            {
              user_id: m.userId,
              name: typeof m.name === "string" ? m.name : null,
              role: typeof m.role === "string" ? m.role : "member",
              joined_at: typeof m.joinedAt === "string" ? m.joinedAt : null,
            },
          ]
        : [],
    );
    return { members };
  },
});

export const agentShareTool = createTool({
  id: AGENT_SHARE_TOOL_ID,
  description:
    "Grant or revoke specific members' access to a PRIVATE agent (the explicit share list — the chat twin of the agent's Access tab). Pass user_ids from member_list. Only the agent's owner may share (an agent computer owner/admin is refused on another member's private agent — ask its current owner to change access); the owner always keeps access. For sharing with the WHOLE agent computer use agent_update run_visibility 'public' instead — this tool refuses on a public agent (everyone already has access). Newly granted members are notified. A grant made here lets someone CHAT with the agent; it never lets them change its configuration — that is a separate role the owner sets on the agent's Access tab, and it cannot be handed out from chat. Confirm with the user before changing who can access an agent.",
  inputSchema: z.object({
    slug: z
      .string()
      .regex(AGENT_SLUG_PATTERN)
      .describe("Target agent slug. Required; the agent must be private."),
    grant: z
      .array(z.string().min(1))
      .optional()
      .describe("user_ids to grant access to (from member_list)."),
    revoke: z
      .array(z.string().min(1))
      .optional()
      .describe("user_ids whose access to remove. The owner cannot be revoked."),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    granted_user_ids: z.array(z.string()).describe("The full grant list after this change."),
    added: z.array(z.string()),
    removed: z.array(z.string()),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const actingUserId = requireActingUser(AGENT_SHARE_TOOL_ID, context);
    if ((input.grant?.length ?? 0) === 0 && (input.revoke?.length ?? 0) === 0) {
      throw new Error(`${AGENT_SHARE_TOOL_ID}: pass at least one user_id in grant or revoke.`);
    }
    const apiUrl = env.agentOsApiUrl;
    if (!apiUrl) {
      throw new Error(
        `${AGENT_SHARE_TOOL_ID}: this runtime has no control-plane API URL configured (sharing is an agent computer concept managed there).`,
      );
    }
    const res = await callAgentOsApi(`${apiUrl}/api/runtime/agents/share`, env.gatewaySecret, {
      tenantId: env.tenantId,
      actingUserId,
      slug: input.slug.trim(),
      grant: input.grant ?? [],
      revoke: input.revoke ?? [],
    });
    const body = await readJson(res);
    if (!res.ok || !isRecord(body) || body.ok !== true) {
      throw new Error(
        `${AGENT_SHARE_TOOL_ID} failed (HTTP ${res.status}): ${describeError(body) || "this agent computer's Agent OS deployment does not support sharing from chat yet — use the agent's Access tab in the UI."}`,
      );
    }
    // The caller's cached scope may embed this agent's grant list — refresh so
    // an immediate agent_get reflects the change. (Granted members' own caches
    // expire on their 30s TTL.)
    invalidateActingScope(actingUserId);
    return {
      ok: true,
      granted_user_ids: Array.isArray(body.granted_user_ids)
        ? (body.granted_user_ids as string[])
        : [],
      added: Array.isArray(body.added) ? (body.added as string[]) : [],
      removed: Array.isArray(body.removed) ? (body.removed as string[]) : [],
    };
  },
});
