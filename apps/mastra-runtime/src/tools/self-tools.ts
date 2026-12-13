import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { readRunSurface, type RunSurface } from "../agent-request-context.js";
import {
  bundleContents,
  expandBundles,
  getToolBundle,
  listBundleCatalog,
  TOOL_BUNDLES,
  withoutBundle,
} from "../bundles.js";
import { loadEnv } from "../config.js";
import { callRuntimeAdmin } from "../tool-http.js";
import {
  authorizeAgentAction,
  computeAuthWarnings,
  currentAgentSlug,
  DEFAULT_NEW_AGENT_TOOLS,
  requireActingScope,
} from "./agent-admin.js";
import { ASK_USER_CONTINUE_STEP } from "./ask-user.js";
import { describeError, isRecord, readJson } from "./common.js";
import {
  filterSpecialistRecipes,
  loadSpecialistRecipes,
  specialistRecipeSchema,
  type SpecialistRecipe,
} from "./specialist-recipes.js";

/**
 * `self_capabilities` / `self_update` — the pair that lets an agent
 * reconfigure ITSELF mid-conversation, instead of the user having to break
 * off, open the Agent Manager, and describe the same need a second time.
 * Three axes: the tools it carries, the skills attached to it, and its own
 * stored instructions.
 *
 * Three boundaries define this pair, and each is enforced here rather than
 * left to the prompt:
 *
 * 1. **Itself only.** Neither tool takes a slug. The target is always the
 *    executing agent (`context.agent.agentId`), so there is no argument an
 *    agent could pass to reach a teammate. Reconfiguring *other* agents stays
 *    what it has always been — the Agent Manager's job, through `agent_update`
 *    (which does take a slug and is gated to owners/admins).
 * 2. **Web chat only.** Both refuse on channel, background, dispatch and
 *    assessment lanes (`readRunSurface`). A scheduled run rewriting its own
 *    prompt at 03:00, or a Lark DM from someone who is not the owner doing
 *    it, is a config change nobody asked for and nobody sees. In practice the
 *    tools are not even attached on those lanes — `agents.ts` injects them per
 *    turn — so this check is the second lock, for a runtime where an old
 *    stored `tool_names` still names them.
 * 3. **The owner's own permissions.** The write goes through the same
 *    `requireActingScope` + `authorizeAgentAction(..., "edit")` gate as
 *    `agent_update`, so a member chatting with someone else's shared agent
 *    cannot reconfigure it by asking nicely — only the agent's owner (or a
 *    workspace owner/admin) can.
 *
 * What is deliberately NOT self-editable, and why: `model` (it decides which
 * credential lane — and therefore whose bill — the agent runs on),
 * `run_visibility` (a sharing decision a person makes), `subagent_slugs`
 * (attaching a subagent hands work to ANOTHER agent, which is boundary (1)
 * again) and skill *authoring* (`skill_upsert` writes tenant-shared content
 * every other agent inherits — it is a separate baseline tool with its own
 * blast radius). Those stay with `agent_update`.
 *
 * Auto-attached to every agent in `agents.ts` — no `tool_names` entry, so the
 * whole fleet picks the pair up on the next image rollout and no seed list
 * has to carry it.
 */
export const SELF_CAPABILITIES_TOOL_ID = "self_capabilities";
export const SELF_UPDATE_TOOL_ID = "self_update";

/**
 * Catalog categories an agent may never grant itself. "Agent admin" is the
 * fleet console — `agent_update`, `agent_create`, `agent_share`,
 * `agent_assessment`, `member_list` and friends all act on OTHER agents, so
 * self-attaching one would promote any agent to Agent Manager and dissolve
 * boundary (1) above in a single call. "Workspace ops" is the 管理者-only
 * reporting bucket (`ADMIN_ONLY_TOOL_IDS` in `tools.ts`), refused again by
 * the editor PATCH.
 *
 * Deliberately the same rule the control plane's tool picker applies
 * (`isAdminTool` in `src/components/agents/agent-detail/tools.tsx`): an agent
 * may grant itself exactly what its owner could attach by hand from the
 * agent's Tools screen — never more.
 */
const SELF_MANAGE_DENIED_CATEGORIES: ReadonlySet<string> = new Set([
  "Agent admin",
  "Agent computer ops",
]);

/**
 * Id-level backstop for the category rule, so a catalog entry that is
 * recategorized (or reported by an older runtime under a different bucket)
 * cannot quietly become self-attachable. Mirrors `ADMIN_TOOL_IDS` in the
 * control plane's picker plus the `ADMIN_ONLY_TOOL_IDS` ops tools.
 */
const SELF_MANAGE_DENIED_IDS: ReadonlySet<string> = new Set([
  "agent_list",
  "agent_get",
  "agent_create",
  "agent_update",
  "agent_share",
  "member_list",
  "skill_history",
  "agent_thread_fetch",
  "agent_assessment",
  "agent_eval",
  "agent_chat_list",
  "tool_catalog_list",
  "skill_library_list",
  "agent_report",
  "volume_report",
  "security_report",
  "cli_manage",
]);

/**
 * `skill_upsert` is a baseline tool every agent already carries; newer
 * runtimes categorize it "Skills" but the id exemption keeps it manageable
 * either way — same exemption the picker carries.
 */
const SELF_MANAGE_EXEMPT_IDS: ReadonlySet<string> = new Set(["skill_upsert"]);

export type SelfManageableTool = {
  id: string;
  category?: string | null;
  adminOnly?: boolean;
};

/** Pure gate for what an agent may attach to itself. Exported for the tests. */
export function isSelfManageableTool(tool: SelfManageableTool): boolean {
  if (SELF_MANAGE_EXEMPT_IDS.has(tool.id)) return true;
  if (tool.adminOnly === true) return false;
  if (SELF_MANAGE_DENIED_IDS.has(tool.id)) return false;
  return !SELF_MANAGE_DENIED_CATEGORIES.has(tool.category ?? "");
}

/**
 * Tools an agent may not strip from itself. These are the baseline every
 * agent is created with (`DEFAULT_NEW_AGENT_TOOLS`): the todo list, the
 * question card, the visual block, skill capture, delegation, and the Drive
 * pair. Detaching one mid-conversation is a self-lobotomy with no recovery
 * path inside that same chat — `ask_user` in particular removes the agent's
 * own way of asking whether it should have done that. Attaching is
 * unaffected, and an owner can still strip any of them from the Tools screen
 * or through the Agent Manager.
 */
export const SELF_DETACH_PROTECTED_TOOL_IDS: ReadonlySet<string> = new Set(
  DEFAULT_NEW_AGENT_TOOLS,
);

/**
 * Instruction-length rails. The floor exists because a full replace is the
 * one self-edit with no partial failure mode: an agent that answers "rewrite
 * your prompt" with a sentence has erased its own job description, and the
 * recovery path (version history) is outside the chat it just broke. The
 * ceiling exists because instructions are re-sent on EVERY turn on every
 * surface — an agent that pastes a tool result into its own prompt pays for
 * it forever. Both sit far outside the range real prompts occupy (the seeded
 * Leader prompt is ~2.3k characters).
 */
const MIN_FULL_INSTRUCTIONS_CHARS = 40;
const MAX_INSTRUCTIONS_CHARS = 40_000;
/** One appended rule, not a pasted document. */
const MAX_INSTRUCTIONS_APPEND_CHARS = 2_000;
/**
 * Bounds for one side of a targeted edit. Wider than an appended rule — an
 * edit's legitimate job includes rewriting or deleting a whole grown section
 * — but far under a full prompt: past this, the change IS a rewrite and
 * belongs to `instructions`, where the overwrite is explicit.
 */
const MAX_INSTRUCTIONS_EDIT_CHARS = 4_000;

/** Why each non-web lane refuses, phrased as the agent's next move. */
const SURFACE_REFUSALS: Record<Exclude<RunSurface, "web">, string> = {
  channel:
    "changing your own configuration is an Agent OS web-app action and this message arrived through a messaging channel. Tell the person what you would change and ask them to open your chat page in Agent OS, where you can change it yourself (or an Agent Manager can).",
  background:
    "changing your own configuration needs a person in the conversation, and this is an unattended run (a scheduled Task, a delegated dispatch, or a system lane). Report what you would change in your result instead — your owner can apply it from your chat page.",
  assessment:
    "this run is a hidden agent_assessment test thread, and a config change made here would outlive it. Do not retry. Naming the tool, skill or instruction you would change is valid assessment evidence; the real change belongs on your own chat page.",
};

function requestContextOf(context: unknown): { get?: (key: string) => unknown } | undefined {
  if (!isRecord(context)) return undefined;
  const rc = context.requestContext;
  // Not `isRecord`: Mastra's RequestContext is a Map-like class instance, so
  // a plain-object check would reject the real thing.
  return rc && typeof rc === "object" ? (rc as { get?: (key: string) => unknown }) : undefined;
}

/** Refuse anywhere but a web-app chat turn. See boundary (2) above. */
function requireWebSurface(toolId: string, context: unknown): void {
  const surface = readRunSurface(requestContextOf(context));
  if (surface === "web") return;
  throw new Error(`${toolId}: ${SURFACE_REFUSALS[surface]}`);
}

/**
 * The executing agent, or a message telling the model why there isn't one.
 * `requestContext.agent_slug` is read first: `agents.ts` binds this pair with
 * `bindToolToAgentSlug`, so that key answers with the agent the tool was built
 * for even when it runs as a subagent inside another agent's turn — the one
 * place `context.agent.agentId` can name the wrong agent, and the one place a
 * self-edit must not land on someone else's config.
 */
function requireSelfSlug(toolId: string, context: unknown): string {
  const bound = requestContextOf(context)?.get?.("agent_slug");
  const slug =
    (typeof bound === "string" && bound.trim().length > 0 ? bound.trim() : null) ??
    currentAgentSlug(context);
  if (!slug) {
    throw new Error(
      `${toolId}: could not resolve which agent is running, and this tool only ever edits the agent that calls it. Ask the user to make the change from the agent's settings.`,
    );
  }
  return slug;
}

function actingUserIdOf(context: unknown): string | undefined {
  const value = requestContextOf(context)?.get?.("user_id");
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Confirm the person in this chat may edit THIS agent — the same gate
 * `agent_update` applies, so "the agent asked on its own behalf" never buys
 * more than the human behind the turn already has.
 */
async function requireSelfEditRight(
  toolId: string,
  env: ReturnType<typeof loadEnv>,
  slug: string,
  actingUserId: string | undefined,
): Promise<void> {
  const scope = await requireActingScope(toolId, env, actingUserId);
  const denied = authorizeAgentAction(toolId, scope, slug, "edit");
  if (denied) throw new Error(denied);
}

const catalogItemSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    description: z.string(),
    category: z.string().optional(),
    adminOnly: z.boolean().optional(),
    requiresAuth: z.enum(["secret", "connection"]).optional(),
    lane: z.string().optional(),
    requiredSecrets: z.array(z.array(z.string())).optional(),
    authNote: z.string().optional(),
    bundle: z.string().optional(),
  })
  .passthrough();

type CatalogItem = z.infer<typeof catalogItemSchema>;

/**
 * Skill library entry, trimmed to what a decision needs. `/admin/skills`
 * returns each skill's full SKILL.md; echoing those cost `skill_library_list`
 * ~800 KB in a single tool result before it was capped (see tools/skills.ts),
 * and this pair returns the tool catalog in the same payload — so summaries
 * only, and the body stays one `skill_history` call away.
 */
const skillEntrySchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  description: z.string().optional(),
});

type SkillEntry = z.infer<typeof skillEntrySchema>;

/**
 * Bare skill id from a stored `skill_names` entry. Mirrors `normalizeSkillId`
 * in `skill-editor.ts` (the canonical one, which this file cannot import
 * without pulling the storage layer into a tool module): snapshots written by
 * earlier UI versions hold `skills/<id>` or `skills/<id>/SKILL.md`, and
 * comparing those raw would double-attach a skill the agent already carries.
 */
function normalizeSkillRef(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^shared\/skills\//, "")
    .replace(/^skills\//, "")
    .replace(/\/skill\.md$/i, "");
}

async function loadCatalog(toolId: string, env: ReturnType<typeof loadEnv>): Promise<CatalogItem[]> {
  const response = await callRuntimeAdmin(env, "GET", "/admin/catalog/tools");
  const json = await readJson(response);
  if (!response.ok || !isRecord(json) || !Array.isArray(json.tools)) {
    throw new Error(`${toolId} failed to read the tool catalog (HTTP ${response.status}): ${describeError(json)}`);
  }
  return z.array(catalogItemSchema).parse(json.tools);
}

async function loadSkillLibrary(toolId: string, env: ReturnType<typeof loadEnv>): Promise<SkillEntry[]> {
  const response = await callRuntimeAdmin(env, "GET", "/admin/skills");
  const json = await readJson(response);
  if (!response.ok || !isRecord(json) || !Array.isArray(json.skills)) {
    throw new Error(`${toolId} failed to read the skill library (HTTP ${response.status}): ${describeError(json)}`);
  }
  return json.skills
    .filter(isRecord)
    .map((skill) => ({
      id: typeof skill.id === "string" ? skill.id : "",
      name: typeof skill.name === "string" ? skill.name : undefined,
      description: typeof skill.description === "string" ? skill.description : undefined,
    }))
    .filter((skill) => skill.id.length > 0);
}

/**
 * The self-manageable tools grouped by the account they sign in through (the
 * catalog's `lane`) — "connect my Slack" is one lookup: these ids, then the
 * card for that lane. Website sign-ins are left out: they have their own card.
 * Exported for the tests.
 */
export function connectionsFromCatalog(
  tools: readonly (CatalogItem & { attached?: boolean })[],
): { lane: string; tools: string[]; attached: string[] }[] {
  const byLane = new Map<string, { lane: string; tools: string[]; attached: string[] }>();
  for (const tool of tools) {
    if (!tool.lane || tool.lane === "browser-credential") continue;
    const entry = byLane.get(tool.lane) ?? { lane: tool.lane, tools: [], attached: [] };
    entry.tools.push(tool.id);
    if (tool.attached) entry.attached.push(tool.id);
    byLane.set(tool.lane, entry);
  }
  return [...byLane.values()];
}

type OwnConfig = {
  instructions: string;
  tool_names: string[];
  mcp_client_ids: string[];
  skill_names: string[];
};

/**
 * This agent's stored config, needed to merge lists (never replace) and to
 * append to instructions without losing what is already there.
 */
async function loadOwnConfig(
  toolId: string,
  env: ReturnType<typeof loadEnv>,
  slug: string,
): Promise<OwnConfig> {
  const response = await callRuntimeAdmin(env, "GET", `/admin/editor/agents/${encodeURIComponent(slug)}`);
  const json = await readJson(response);
  if (response.status === 404) {
    throw new Error(`${toolId}: no stored config for '${slug}' — nothing to change.`);
  }
  if (!response.ok || !isRecord(json) || !isRecord(json.agent)) {
    throw new Error(`${toolId} failed to read your own config (HTTP ${response.status}): ${describeError(json)}`);
  }
  const stringList = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  return {
    instructions: typeof json.agent.instructions === "string" ? json.agent.instructions : "",
    tool_names: stringList(json.agent.tool_names),
    mcp_client_ids: stringList(json.agent.mcp_client_ids),
    skill_names: stringList(json.agent.skill_names),
  };
}

/**
 * Outcome of a targeted instruction edit. Pure and exported for the tests:
 * the interesting failure modes (no match, many matches, an edit that guts
 * the prompt) all sit after the config read the unit tests cannot make.
 */
export type InstructionsEditResult =
  | { outcome: "apply"; next: string }
  | { outcome: "already_applied" }
  | { outcome: "refuse"; message: string };

/**
 * Replace exactly one occurrence of `oldText` with `newText`. Exact match
 * only, and exactly once — a near-miss must fail loudly, never guess: a
 * fuzzy match that lands on the wrong span would LOOK targeted while
 * corrupting a rule nobody meant to touch, which is worse than the full
 * replace this mode exists to avoid.
 */
export function applyInstructionsEdit(
  current: string,
  oldText: string,
  newText: string,
): InstructionsEditResult {
  const occurrences = current.split(oldText).length - 1;
  if (occurrences === 0) {
    // The agent re-told the same correction in a later chat: the old text is
    // gone and its replacement already stands. A no-op, not a failure —
    // mirrors the instructions_append dedupe.
    if (newText.length > 0 && current.includes(newText)) {
      return { outcome: "already_applied" };
    }
    return {
      outcome: "refuse",
      message: `instructions_edit.old_text was not found in your stored instructions. Read them with ${SELF_CAPABILITIES_TOOL_ID} and copy the exact text to change, character for character — do not retype it from memory.`,
    };
  }
  if (occurrences > 1) {
    return {
      outcome: "refuse",
      message: `instructions_edit.old_text appears ${occurrences} times in your stored instructions, and a targeted edit must match exactly once. Include more of the surrounding text so the match is unambiguous.`,
    };
  }
  const next = current.replace(oldText, newText);
  if (next.trim().length < MIN_FULL_INSTRUCTIONS_CHARS) {
    return {
      outcome: "refuse",
      message: `that edit would leave your instructions at ${next.trim().length} characters — no longer a prompt. If you mean to rewrite them, pass the full replacement as instructions instead.`,
    };
  }
  if (next.length > MAX_INSTRUCTIONS_CHARS) {
    return {
      outcome: "refuse",
      message: `that edit would take your instructions to ${next.length} characters, past the ${MAX_INSTRUCTIONS_CHARS} cap. Your instructions are re-sent on every turn on every surface — tighten what is already there instead of growing it.`,
    };
  }
  return { outcome: "apply", next };
}

export const SELF_TOOLS_SYSTEM_PROMPT = `You can reconfigure yourself while you work. \`${SELF_CAPABILITIES_TOOL_ID}\` shows what you currently are — your stored instructions, the tools you carry and every tool you could carry, the skills attached to you and the rest of the agent computer library; \`${SELF_UPDATE_TOOL_ID}\` changes any of it ON YOURSELF: attach or detach tools and skills, append a working rule to your instructions, correct one stored rule in place, or replace them outright. Reach for the pair when a request needs a capability you lack (OCR on a PDF, web search, a Drive write) instead of improvising in the shell or telling the user it can't be done, and when someone corrects how you should work in a way that should outlive this conversation ("always quote prices in yen", "check the Lark base before you answer") — offer to write that into your instructions rather than only remembering it here. Four rules that matter. Read \`${SELF_CAPABILITIES_TOOL_ID}\` before you touch instructions: \`instructions\` overwrites the whole stored text, \`instructions_append\` is the additive one, and \`instructions_edit\` corrects one stored rule in place — when someone changes or retracts a rule you already carry, edit that rule; never append a second rule that contradicts it, because both stay in your prompt and every later turn has to re-arbitrate them. A change takes effect on your NEXT turn, not this one, so ${ASK_USER_CONTINUE_STEP}. Instructions travel with you everywhere — a line you add here also governs your scheduled runs and your messaging-channel replies, so keep one person's private preferences and facts in your memory notes, never in your instructions. And you can only change YOURSELF — to change another agent, direct the user to their Agent Manager. Say what you intend to change and get the user's agreement before calling \`${SELF_UPDATE_TOOL_ID}\` — with one exception: when the user explicitly asks you to connect or work with a service ("connect my Slack and Gmail", "hook up GitHub"), that request IS the agreement to attach that service's tools, so attach them and, in the same turn, call \`request_connection\` for each service's lane so the sign-in cards appear right away; each completed card sends a \`[Connected: …]\` message that starts your next turn (the one with the new tools), so no Continue button is needed there. To know what to attach, read \`${SELF_CAPABILITIES_TOOL_ID}\`: \`connections\` groups the tools by the account each one signs in to, and \`recipes\` shows exactly how each pre-built specialist is configured (its tools, skills, connections, and any integration the agent computer must have installed) — copy a recipe with \`attach_recipe\` rather than assembling ids from memory. If a recipe's integration is not installed, say an agent computer owner or admin installs it under Settings → Integrations. When the request is really that specialist's whole job rather than one task of yours, suggest adding the specialist itself from Talent → Talent pool instead of turning yourself into it. These tools work only here in the Agent OS web app and only for whoever owns you; if one refuses, relay its message rather than retrying.`;

export const selfCapabilitiesTool = createTool({
  id: SELF_CAPABILITIES_TOOL_ID,
  description:
    "Read your own configuration and everything you could add to it: your stored `instructions` (the editable layer of your system prompt), the first-party tools you carry plus every tool you could attach, the skills attached to you plus the rest of this agent computer's skill library, `connections` (the tools grouped by the account each signs in to — the lane `request_connection` takes), and `recipes` (how each pre-built specialist is configured: its tools, skills, connection lanes and any integration that must be installed, with whether it is). Use a recipe as the reference when the user wants you to work with a service — `self_update`'s `attach_recipe` copies it. Call this before self_update — the returned `id` values are exactly the strings self_update takes, so never guess an id from memory, and a full `instructions` rewrite is only safe once you have read the current text. Only tools you are allowed to grant yourself are listed: agent-administration tools (agent_update, agent_create, agent_share, agent_assessment, …) and agent computer ops reports are excluded because they act on OTHER agents — those stay with an Agent Manager. Built-in agent computer tools (`mastra_workspace_*`: shell, file read/write) are not listed because you already have them and they cannot be attached or detached. Skill instruction bodies are not included; read one with skill_history.",
  inputSchema: z.object({
    section: z
      .enum(["tools", "skills", "instructions", "recipes"])
      .optional()
      .describe(
        "Return only one part of the answer. Omit to get all of them — do that unless you already know which one you are changing. `tools` includes `connections`.",
      ),
    need: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Optional: what the user wants to work with (\"gmail\", \"github\", \"slack\") — narrows `recipes` to the specialists that match every word.",
      ),
    category: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Optional exact tool-category filter (e.g. 'Document processing', 'Web research', 'Drive'). Ignored when section is 'skills' or 'instructions'.",
      ),
  }),
  outputSchema: z.object({
    agent_slug: z.string(),
    instructions: z.string().optional(),
    instructions_chars: z.number().optional(),
    attached_tools: z.array(z.string()).optional(),
    tools: z.array(catalogItemSchema.extend({ attached: z.boolean() })).optional(),
    attached_skills: z.array(z.string()).optional(),
    skills: z.array(skillEntrySchema.extend({ attached: z.boolean() })).optional(),
    connections: z
      .array(z.object({ lane: z.string(), tools: z.array(z.string()), attached: z.array(z.string()) }))
      .optional(),
    bundles: z
      .array(
        z.object({
          id: z.string(),
          label: z.string(),
          description: z.string(),
          tools: z.array(z.string()),
          skills: z.array(z.string()),
          includes: z.array(z.string()),
          attached: z.boolean(),
        }),
      )
      .optional(),
    recipes: z.array(specialistRecipeSchema).optional(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    // Lane and identity first, then env: a refusal must not depend on the
    // runtime being fully configured (and the tests exercise it without one).
    requireWebSurface(SELF_CAPABILITIES_TOOL_ID, context);
    const slug = requireSelfSlug(SELF_CAPABILITIES_TOOL_ID, context);
    const env = loadEnv();
    const wantTools = input.section === undefined || input.section === "tools";
    const wantSkills = input.section === undefined || input.section === "skills";
    const wantInstructions = input.section === undefined || input.section === "instructions";
    const wantRecipes = input.section === undefined || input.section === "recipes";

    const [own, catalog, library, recipeLoad] = await Promise.all([
      loadOwnConfig(SELF_CAPABILITIES_TOOL_ID, env, slug),
      wantTools ? loadCatalog(SELF_CAPABILITIES_TOOL_ID, env) : Promise.resolve<CatalogItem[]>([]),
      wantSkills ? loadSkillLibrary(SELF_CAPABILITIES_TOOL_ID, env) : Promise.resolve<SkillEntry[]>([]),
      wantRecipes
        ? loadSpecialistRecipes(env)
        : Promise.resolve({ recipes: [] as SpecialistRecipe[], error: null }),
    ]);
    const recipes = filterSpecialistRecipes(recipeLoad.recipes, input.need);

    const heldTools = new Set(own.tool_names);
    const heldBundleIds = new Set(expandBundles({ tools: own.tool_names, skills: own.skill_names }).bundles);
    const wantedCategory = input.category?.trim();
    const tools = catalog
      .filter(isSelfManageableTool)
      .filter((tool) => !wantedCategory || tool.category === wantedCategory)
      .map((tool) => ({ ...tool, attached: heldTools.has(tool.id) }));

    const heldSkills = new Set(own.skill_names.map(normalizeSkillRef).filter(Boolean));
    const skills = library.map((skill) => ({
      ...skill,
      attached: heldSkills.has(normalizeSkillRef(skill.id)),
    }));

    const notes = [
      `Change any of this with ${SELF_UPDATE_TOOL_ID} — it edits YOU only, and a change takes effect on your next turn.`,
    ];
    if (wantTools) {
      notes.push(
        "`attached_tools` is your full current list, including any agent-administration tools an Agent Manager gave you (those are not listed as manageable here — you cannot grant or revoke them yourself).",
      );
      notes.push(
        "`bundles` are tools and skills that travel together (a tool's `bundle` names its own): holding any one of them gives you the whole bundle, so attach a service with attach_bundles (or any one of its tools) and remove one with detach_bundles — never one id at a time.",
      );
      if (tools.length === 0 && wantedCategory) {
        notes.push(
          `No self-manageable tools in category '${wantedCategory}'. Call this again without a category to see every one.`,
        );
      }
    }
    if (wantRecipes) {
      if (recipeLoad.error) {
        notes.push(`Specialist recipes are unavailable right now (${recipeLoad.error}); configure from \`tools\` and \`connections\` instead.`);
      } else if (input.need && recipes.length === 0) {
        notes.push(
          `No pre-built specialist matches '${input.need}'. That is normal for services without one (Slack, for example) — use \`connections\` to find the tools for its lane.`,
        );
      } else {
        notes.push(
          "`recipes` are the pre-built specialists' configurations: `attach_recipe` on self_update copies one's tools and skills onto you (only what you may grant yourself, and only skills already in this agent computer's library). A recipe whose `integration.installed` is false needs that integration installed under Settings → Integrations by an agent computer owner or admin first. Its `lanes` are the connections to request with `request_connection`; its `mcp` servers can only be attached by an Agent Manager.",
        );
      }
    }
    if (wantInstructions) {
      notes.push(
        own.instructions.trim().length > 0
          ? "`instructions` above is the exact stored text — the only part of your prompt you can edit. The communication rules and per-tool guidance you also see are added by the workspace every turn and are not stored on you, so a rewrite cannot remove them."
          : "You have no stored instructions of your own yet; your prompt is entirely the agent computer's per-turn rules. Anything you write becomes the whole stored layer.",
      );
    }
    return {
      agent_slug: slug,
      ...(wantInstructions
        ? { instructions: own.instructions, instructions_chars: own.instructions.length }
        : {}),
      ...(wantTools
        ? {
            attached_tools: own.tool_names,
            tools,
            connections: connectionsFromCatalog(tools),
            bundles: listBundleCatalog().map((bundle) => ({ ...bundle, attached: heldBundleIds.has(bundle.id) })),
          }
        : {}),
      ...(wantSkills ? { attached_skills: own.skill_names, skills } : {}),
      ...(wantRecipes && !recipeLoad.error ? { recipes } : {}),
      note: notes.join(" "),
    };
  },
});

export const selfUpdateTool = createTool({
  id: SELF_UPDATE_TOOL_ID,
  description:
    "Change your OWN configuration — the calling agent. There is no target parameter: this can never change another agent (that is an Agent Manager's job via agent_update). Six things you can change, in any combination: `attach_recipe` (copy a pre-built specialist's tools and skills, by recipe id from self_capabilities — the reliable way to set up a service), `attach_tools`/`detach_tools` (first-party tool ids), `attach_skills`/`detach_skills` (skill ids from this agent computer's library), `attach_bundles`/`detach_bundles` (tools and skills that travel together, by bundle id from self_capabilities — any tool or skill of a bundle brings the whole bundle, and a bundle comes off only whole), `instructions_append` (add one durable working rule to the end of your stored instructions — for a NEW rule nothing there speaks to), `instructions_edit` (correct or remove ONE existing rule in place — pass the exact stored old_text and its replacement; the right mode whenever a correction touches something your instructions already say, because appending a contradiction leaves both rules in force), and `instructions` (replace your stored instructions outright — read them with self_capabilities first, because this overwrites; only for a rewrite the user asked for). Lists merge with your current config, so never resend what you already carry. Confirm with the user before calling, then tell them what changed. Changes take effect on your NEXT turn — the tools and prompt for the turn in progress were fixed when it started — so end your turn and ask them to resend the request. An instruction change applies on every surface, not only this chat: your scheduled runs and messaging-channel replies follow it too, so keep one person's private preferences and facts in your memory notes instead. Every change is recorded as a new version an owner can inspect or restore. Refuses outside the Agent OS web app (messaging channels, scheduled/delegated runs) and unless the person in this chat may edit you (your owner, or an agent computer owner/admin). Agent-administration and agent computer ops tools cannot be self-attached, and the baseline tools every agent carries (write_todos, read_todos, ask_user, skill_upsert, agent_run, drive_upload, drive_download) cannot be self-detached. The response may carry `auth_warnings`: credentials a newly attached tool still needs — relay each one's next step to the user.",
  inputSchema: z.object({
    attach_recipe: z
      .string()
      .min(1)
      .optional()
      .describe(
        "A recipe id from self_capabilities (a pre-built specialist, e.g. 'gws' for Gmail/Calendar/Drive or 'github'): attaches its tools and skills to you — only those you may grant yourself, and only skills already in this agent computer's library. Combines with the other fields.",
      ),
    attach_tools: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("Tool ids to add to yourself (from self_capabilities). Merged with what you already carry."),
    detach_tools: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("Tool ids to remove from yourself. Baseline tools are refused."),
    attach_skills: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("Skill ids to attach to yourself (from self_capabilities). Merged with what you already carry."),
    detach_skills: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("Skill ids to detach from yourself."),
    attach_bundles: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        "Bundle ids from self_capabilities (`bundles`, e.g. 'browser', 'github'): attaches everything the bundle brings — its tools and skills travel together, so this is the same as attaching any one of them, just explicit.",
      ),
    detach_bundles: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        "Bundle ids to remove from yourself: everything the bundle brings goes, except what another bundle you keep still needs. A bundle's tools and skills come off only this way, never one id at a time.",
      ),
    instructions_append: z
      .string()
      .min(1)
      .max(MAX_INSTRUCTIONS_APPEND_CHARS)
      .optional()
      .describe(
        'One working rule to add to the end of your stored instructions, in your own voice and phrased to last ("Always quote prices in yen."). Additive: nothing existing is touched — so only for a rule your instructions say nothing about yet. If they already state a rule on the subject, change that rule with `instructions_edit` instead of appending a contradiction. Mutually exclusive with `instructions_edit` and `instructions`.',
      ),
    instructions_edit: z
      .object({
        old_text: z
          .string()
          .min(1)
          .max(MAX_INSTRUCTIONS_EDIT_CHARS)
          .describe(
            "The exact stored text to change, copied character for character from self_capabilities — never retyped from memory. Must match exactly once; include surrounding text if it appears more than once.",
          ),
        new_text: z
          .string()
          .max(MAX_INSTRUCTIONS_EDIT_CHARS)
          .describe(
            "What to put in its place. An empty string deletes old_text — include the blank line around a deleted rule in old_text so no gap is left behind.",
          ),
      })
      .optional()
      .describe(
        "Correct or remove ONE existing rule in place. The right mode whenever someone changes or retracts something your instructions already say: editing the rule keeps your prompt one coherent text, where appending would leave the old and new rule contradicting each other. Exact-match and refused unless old_text matches exactly once — on a refusal, re-read your instructions and copy the text precisely rather than guessing. Mutually exclusive with `instructions_append` and `instructions`.",
      ),
    instructions: z
      .string()
      .min(1)
      .max(MAX_INSTRUCTIONS_CHARS)
      .optional()
      .describe(
        "Full replacement for your stored instructions. This OVERWRITES — read the current text with self_capabilities first and carry forward everything that still applies. Only for a rewrite the user actually asked for; a correction to one rule is `instructions_edit`, a new rule is `instructions_append`. Mutually exclusive with both.",
      ),
    reason: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Why you are making this change, in one line. Recorded on the new version row (shown in version history).",
      ),
  }),
  outputSchema: z.object({
    agent_slug: z.string(),
    tool_names: z.array(z.string()),
    skill_names: z.array(z.string()),
    attached_tools: z.array(z.string()),
    detached_tools: z.array(z.string()),
    attached_skills: z.array(z.string()),
    detached_skills: z.array(z.string()),
    instructions_changed: z.boolean(),
    instructions_chars: z.number(),
    skipped: z.array(z.string()),
    auth_warnings: z.array(z.string()).optional(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    // Lane, identity and argument sanity first, then env: a refusal must not
    // depend on the runtime being fully configured (and the tests exercise
    // these branches without one).
    requireWebSurface(SELF_UPDATE_TOOL_ID, context);
    const slug = requireSelfSlug(SELF_UPDATE_TOOL_ID, context);

    const attachTools = dedupe(input.attach_tools);
    const detachTools = dedupe(input.detach_tools);
    const attachSkills = dedupeSkills(input.attach_skills);
    const detachSkills = dedupeSkills(input.detach_skills);
    const attachBundles = dedupe(input.attach_bundles);
    const detachBundles = dedupe(input.detach_bundles);
    const appendText = input.instructions_append?.trim() ?? "";
    const replaceText = input.instructions?.trim() ?? "";
    // Not trimmed: old_text must match the stored text exactly, and new_text's
    // whitespace is part of what the agent chose to write.
    const edit = input.instructions_edit;
    const recipeId = input.attach_recipe?.trim() || null;

    if (
      attachTools.length === 0 &&
      detachTools.length === 0 &&
      attachSkills.length === 0 &&
      detachSkills.length === 0 &&
      attachBundles.length === 0 &&
      detachBundles.length === 0 &&
      appendText.length === 0 &&
      replaceText.length === 0 &&
      edit === undefined &&
      recipeId === null
    ) {
      throw new Error(
        `${SELF_UPDATE_TOOL_ID}: nothing to change. Pass at least one of attach_recipe, attach_tools, detach_tools, attach_skills, detach_skills, attach_bundles, detach_bundles, instructions_append, instructions_edit or instructions.`,
      );
    }
    if (appendText.length > 0 && replaceText.length > 0) {
      throw new Error(
        `${SELF_UPDATE_TOOL_ID}: pass either instructions_append (add a rule) or instructions (replace everything), not both — decide which you meant.`,
      );
    }
    if (edit !== undefined) {
      if (appendText.length > 0 || replaceText.length > 0) {
        throw new Error(
          `${SELF_UPDATE_TOOL_ID}: pass only one way of changing instructions per call — instructions_edit (correct a rule), instructions_append (add a rule) or instructions (replace everything). Decide which you meant.`,
        );
      }
      if (edit.old_text.trim().length === 0) {
        throw new Error(
          `${SELF_UPDATE_TOOL_ID}: instructions_edit.old_text is empty — copy the exact stored text you want to change from ${SELF_CAPABILITIES_TOOL_ID}.`,
        );
      }
      if (edit.old_text === edit.new_text) {
        throw new Error(
          `${SELF_UPDATE_TOOL_ID}: instructions_edit changes nothing — old_text and new_text are identical. Decide what the rule should say.`,
        );
      }
    }
    // A full replace has no partial failure mode: too short means the agent
    // answered "rewrite yourself" by erasing its job description, and the
    // recovery path is version history, outside the chat that just broke.
    if (replaceText.length > 0 && replaceText.length < MIN_FULL_INSTRUCTIONS_CHARS) {
      throw new Error(
        `${SELF_UPDATE_TOOL_ID}: instructions replaces your ENTIRE stored prompt, and ${replaceText.length} characters is too short to be one (minimum ${MIN_FULL_INSTRUCTIONS_CHARS}). If you meant to add a rule, pass it as instructions_append instead.`,
      );
    }

    const toolOverlap = attachTools.filter((id) => detachTools.includes(id));
    if (toolOverlap.length > 0) {
      throw new Error(
        `${SELF_UPDATE_TOOL_ID}: ${toolOverlap.join(", ")} appears in both attach_tools and detach_tools — decide which you meant.`,
      );
    }
    const skillOverlap = attachSkills.filter((id) => detachSkills.includes(id));
    if (skillOverlap.length > 0) {
      throw new Error(
        `${SELF_UPDATE_TOOL_ID}: ${skillOverlap.join(", ")} appears in both attach_skills and detach_skills — decide which you meant.`,
      );
    }
    const unknownBundles = [...attachBundles, ...detachBundles].filter((id) => getToolBundle(id) === null);
    if (unknownBundles.length > 0) {
      throw new Error(
        `${SELF_UPDATE_TOOL_ID}: unknown bundle ids: ${unknownBundles.join(", ")}. Bundle ids: ${TOOL_BUNDLES.map((bundle) => bundle.id).join(", ")}.`,
      );
    }
    const bundleOverlap = attachBundles.filter((id) => detachBundles.includes(id));
    if (bundleOverlap.length > 0) {
      throw new Error(
        `${SELF_UPDATE_TOOL_ID}: ${bundleOverlap.join(", ")} appears in both attach_bundles and detach_bundles — decide which you meant.`,
      );
    }
    const protectedDetach = detachTools.filter((id) => SELF_DETACH_PROTECTED_TOOL_IDS.has(id));
    if (protectedDetach.length > 0) {
      throw new Error(
        `${SELF_UPDATE_TOOL_ID}: ${protectedDetach.join(", ")} ${protectedDetach.length === 1 ? "is" : "are"} part of the baseline every agent carries and cannot be removed from yourself — you would lose the ability to ask the user to put it back. An Agent Manager can detach it if the user really wants that.`,
      );
    }

    const env = loadEnv();
    const actingUserId = actingUserIdOf(context);
    await requireSelfEditRight(SELF_UPDATE_TOOL_ID, env, slug, actingUserId);

    const own = await loadOwnConfig(SELF_UPDATE_TOOL_ID, env, slug);
    const heldTools = new Set(own.tool_names);
    const heldSkills = new Set(own.skill_names.map(normalizeSkillRef).filter(Boolean));
    const heldBundles = new Set(expandBundles({ tools: own.tool_names, skills: own.skill_names }).bundles);

    // Loaded at most once: the recipe expansion and the attach validation
    // below both read it, and the post-save note needs each tool's lane.
    let catalogCache: CatalogItem[] | null = null;
    const catalogOnce = async (): Promise<CatalogItem[]> =>
      (catalogCache ??= await loadCatalog(SELF_UPDATE_TOOL_ID, env));

    // A recipe expands into plain attaches, filtered to what this agent may
    // grant itself and what this agent computer actually has — a partial copy
    // is still the right setup, and every left-out id is reported.
    const recipeSkipped: string[] = [];
    const recipeNotes: string[] = [];
    if (recipeId) {
      const { recipes, error } = await loadSpecialistRecipes(env);
      if (error) {
        throw new Error(
          `${SELF_UPDATE_TOOL_ID}: the specialist recipes are unavailable right now (${error}). Attach the tools by id instead — ${SELF_CAPABILITIES_TOOL_ID} lists them under \`connections\` and \`tools\`.`,
        );
      }
      const recipe =
        recipes.find((entry) => entry.id === recipeId) ??
        recipes.find((entry) => entry.name.toLowerCase() === recipeId.toLowerCase());
      if (!recipe) {
        throw new Error(
          `${SELF_UPDATE_TOOL_ID}: no recipe '${recipeId}'. Recipe ids: ${recipes.map((entry) => entry.id).join(", ")}.`,
        );
      }
      const byId = new Map((await catalogOnce()).map((tool) => [tool.id, tool]));
      for (const id of recipe.tools) {
        const tool = byId.get(id);
        if (!tool && !heldTools.has(id)) {
          recipeSkipped.push(`${id} (not in this agent computer's tool catalog — its image is older than the recipe)`);
        } else if (tool && !heldTools.has(id) && !isSelfManageableTool(tool)) {
          recipeSkipped.push(`${id} (only an Agent Manager can attach it)`);
        } else if (!detachTools.includes(id) && !attachTools.includes(id)) {
          attachTools.push(id);
        }
      }
      if (recipe.skills.length > 0) {
        const known = new Set(
          (await loadSkillLibrary(SELF_UPDATE_TOOL_ID, env)).map((skill) => normalizeSkillRef(skill.id)),
        );
        const missing: string[] = [];
        for (const raw of recipe.skills) {
          const id = normalizeSkillRef(raw);
          if (!id) continue;
          if (!known.has(id) && !heldSkills.has(id)) missing.push(id);
          else if (!detachSkills.includes(id) && !attachSkills.includes(id)) attachSkills.push(id);
        }
        if (missing.length > 0) {
          recipeSkipped.push(
            `${missing.length} recipe skill${missing.length === 1 ? "" : "s"} not in this agent computer's library (${missing.slice(0, 4).join(", ")}${missing.length > 4 ? ", …" : ""})${
              recipe.integration ? ` — they arrive with the ${recipe.integration.label} integration` : ""
            }`,
          );
        }
      }
      if (recipe.integration && recipe.integration.installed === false) {
        recipeNotes.push(
          `The ${recipe.integration.label} integration this recipe drives is not installed on this agent computer. Tell the user an agent computer owner or admin installs it under Settings → Integrations; until then its commands are missing.`,
        );
      }
      if (recipe.mcp.length > 0) {
        recipeNotes.push(
          `The recipe also uses the MCP server${recipe.mcp.length === 1 ? "" : "s"} ${recipe.mcp.join(", ")}, which only an Agent Manager can attach.`,
        );
      }
    }

    // A bundle attach is its own tools and skills as plain attaches; saving
    // makes it whole anyway (bundles.ts), this only makes the request explicit.
    // Skills the library lacks are left to that expansion rather than refused.
    if (attachBundles.length > 0) {
      const wantsSkills = attachBundles.some((id) => (getToolBundle(id)?.skills.length ?? 0) > 0);
      const known = wantsSkills
        ? new Set((await loadSkillLibrary(SELF_UPDATE_TOOL_ID, env)).map((skill) => normalizeSkillRef(skill.id)))
        : new Set<string>();
      for (const bundleId of attachBundles) {
        const bundle = getToolBundle(bundleId)!;
        for (const id of bundle.tools) {
          if (!attachTools.includes(id) && !detachTools.includes(id)) attachTools.push(id);
        }
        for (const id of bundle.skills) {
          if (known.has(id) && !attachSkills.includes(id) && !detachSkills.includes(id)) attachSkills.push(id);
        }
      }
    }

    if (attachTools.length > 0) {
      const catalog = await catalogOnce();
      const byId = new Map(catalog.map((tool) => [tool.id, tool]));
      const unknown = attachTools.filter((id) => !byId.has(id) && !heldTools.has(id));
      if (unknown.length > 0) {
        throw new Error(
          `${SELF_UPDATE_TOOL_ID}: unknown tool ids: ${unknown.join(", ")}. Call ${SELF_CAPABILITIES_TOOL_ID} and use the ids exactly as it returns them.`,
        );
      }
      const refused = attachTools.filter((id) => {
        const tool = byId.get(id);
        return tool !== undefined && !heldTools.has(id) && !isSelfManageableTool(tool);
      });
      if (refused.length > 0) {
        throw new Error(
          `${SELF_UPDATE_TOOL_ID}: ${refused.join(", ")} ${refused.length === 1 ? "is" : "are"} an agent-administration or agent computer ops tool, which acts on OTHER agents — no agent may grant that to itself. If the user needs it, they can ask their Agent Manager, who edits agents through agent_update.`,
        );
      }
    }

    if (attachSkills.length > 0) {
      const library = await loadSkillLibrary(SELF_UPDATE_TOOL_ID, env);
      const known = new Set(library.map((skill) => normalizeSkillRef(skill.id)).filter(Boolean));
      const unknown = attachSkills.filter((id) => !known.has(id) && !heldSkills.has(id));
      if (unknown.length > 0) {
        throw new Error(
          `${SELF_UPDATE_TOOL_ID}: unknown skill ids: ${unknown.join(", ")}. Call ${SELF_CAPABILITIES_TOOL_ID} for this agent computer's skill library and use the ids exactly as it returns them — or write the skill first with skill_upsert.`,
        );
      }
    }

    // Merge, never replace: attaches append (keeping existing order stable so
    // a version diff reads as an addition) and detaches filter. Ids that are
    // already on / already off are reported as skipped rather than failing —
    // the agent asked for a state, not a delta.
    const detachToolSet = new Set(detachTools);
    let nextTools = own.tool_names.filter((id) => !detachToolSet.has(id));
    for (const id of attachTools) {
      if (!nextTools.includes(id)) nextTools.push(id);
    }
    const detachSkillSet = new Set(detachSkills);
    let nextSkills = own.skill_names.filter((id) => !detachSkillSet.has(normalizeSkillRef(id)));
    for (const id of attachSkills) {
      if (!nextSkills.some((held) => normalizeSkillRef(held) === id)) nextSkills.push(id);
    }

    // Bundles travel whole (bundles.ts), and the save makes the lists whole
    // again — so do it here first, then the report below is what is saved. A
    // detach of one bundle member would come straight back: refuse it and
    // name the bundle instead of reporting a removal that never happens.
    ({ tools: nextTools, skills: nextSkills } = expandBundles({ tools: nextTools, skills: nextSkills }));
    for (const bundleId of detachBundles) {
      const after = withoutBundle({ tools: nextTools, skills: nextSkills }, bundleId);
      if (after.keptBy.length > 0) {
        throw new Error(
          `${SELF_UPDATE_TOOL_ID}: the '${bundleId}' bundle comes with ${after.keptBy.map((id) => `'${id}'`).join(" and ")}, which you keep. Detach ${after.keptBy.length === 1 ? "that bundle" : "those bundles"} to remove it.`,
        );
      }
      nextTools = after.tools;
      nextSkills = after.skills;
    }
    // Checked on the final lists, after any bundle detach, so a tool listed in
    // both detach_tools and a detached bundle is simply gone.
    const heldAfter = (id: string) => nextTools.includes(id) || nextSkills.some((held) => normalizeSkillRef(held) === id);
    const comesBack = [...detachTools, ...detachSkills].filter(heldAfter);
    if (comesBack.length > 0) {
      const holders = expandBundles({ tools: nextTools, skills: nextSkills }).bundles.filter((bundleId) => {
        const contents = bundleContents(bundleId);
        return comesBack.some((id) => contents.tools.includes(id) || contents.skills.includes(id));
      });
      throw new Error(
        `${SELF_UPDATE_TOOL_ID}: ${comesBack.join(", ")} ${comesBack.length === 1 ? "is" : "are"} part of ${holders.map((id) => `the '${id}' bundle`).join(" and ")}, whose tools and skills travel together. Pass detach_bundles: [${holders.map((id) => `"${id}"`).join(", ")}] to remove the whole bundle, or keep it.`,
      );
    }

    const nextSkillIds = new Set(nextSkills.map(normalizeSkillRef));
    const attachedTools = nextTools.filter((id) => !heldTools.has(id));
    const detachedTools = own.tool_names.filter((id) => !nextTools.includes(id));
    const attachedSkills = nextSkills.map(normalizeSkillRef).filter((id) => id && !heldSkills.has(id));
    const detachedSkills = [...heldSkills].filter((id) => !nextSkillIds.has(id));

    // An appended rule the stored text already carries is a no-op, not a new
    // version: without this, an agent re-told the same correction in a later
    // chat appends the same line again, and again.
    const alreadyStated = appendText.length > 0 && own.instructions.includes(appendText);
    let editAlreadyApplied = false;
    let nextInstructions: string | undefined;
    if (replaceText.length > 0) {
      nextInstructions = replaceText === own.instructions.trim() ? undefined : replaceText;
    } else if (edit !== undefined) {
      const applied = applyInstructionsEdit(own.instructions, edit.old_text, edit.new_text);
      if (applied.outcome === "refuse") {
        throw new Error(`${SELF_UPDATE_TOOL_ID}: ${applied.message}`);
      }
      if (applied.outcome === "already_applied") editAlreadyApplied = true;
      else nextInstructions = applied.next;
    } else if (appendText.length > 0 && !alreadyStated) {
      const base = own.instructions.trimEnd();
      nextInstructions = base.length > 0 ? `${base}\n\n${appendText}` : appendText;
      if (nextInstructions.length > MAX_INSTRUCTIONS_CHARS) {
        throw new Error(
          `${SELF_UPDATE_TOOL_ID}: that would take your instructions to ${nextInstructions.length} characters, past the ${MAX_INSTRUCTIONS_CHARS} cap. Your instructions are re-sent on every turn on every surface — tighten what is already there (replace them with instructions) before adding more.`,
        );
      }
    }

    const skipped = [
      ...recipeSkipped,
      ...attachTools.filter((id) => heldTools.has(id)),
      ...detachTools.filter((id) => !heldTools.has(id)),
      ...attachSkills.filter((id) => heldSkills.has(id)),
      ...detachSkills.filter((id) => !heldSkills.has(id)),
      ...attachBundles.filter((id) => heldBundles.has(id)).map((id) => `bundle ${id} (already whole)`),
      ...detachBundles.filter((id) => !heldBundles.has(id)).map((id) => `bundle ${id} (not held)`),
      ...(alreadyStated ? ["instructions_append (your instructions already say this)"] : []),
      ...(editAlreadyApplied
        ? ["instructions_edit (already applied — the old text is gone and the new text is in place)"]
        : []),
      ...(replaceText.length > 0 && nextInstructions === undefined
        ? ["instructions (identical to what is already stored)"]
        : []),
    ];

    const nothingChanged =
      attachedTools.length === 0 &&
      detachedTools.length === 0 &&
      attachedSkills.length === 0 &&
      detachedSkills.length === 0 &&
      nextInstructions === undefined;
    if (nothingChanged) {
      return {
        agent_slug: slug,
        tool_names: own.tool_names,
        skill_names: own.skill_names,
        attached_tools: [],
        detached_tools: [],
        attached_skills: [],
        detached_skills: [],
        instructions_changed: false,
        instructions_chars: own.instructions.length,
        skipped,
        note: [
          `Nothing changed — you already match that request (${skipped.join("; ")}). No new version was recorded.`,
          ...recipeNotes,
        ].join(" "),
      };
    }
    if (nextTools.length === 0) {
      throw new Error(
        `${SELF_UPDATE_TOOL_ID}: that would leave you with no tools at all. Detach fewer, or ask an Agent Manager if stripping the agent is really the intent.`,
      );
    }

    const changes = [
      attachedTools.length > 0 ? `attached ${attachedTools.join(", ")}` : null,
      detachedTools.length > 0 ? `detached ${detachedTools.join(", ")}` : null,
      attachedSkills.length > 0 ? `attached skill ${attachedSkills.join(", ")}` : null,
      detachedSkills.length > 0 ? `detached skill ${detachedSkills.join(", ")}` : null,
      nextInstructions === undefined
        ? null
        : replaceText.length > 0
          ? "replaced instructions"
          : edit !== undefined
            ? "edited an instruction in place"
            : "appended an instruction",
    ].filter((entry): entry is string => entry !== null);

    const response = await callRuntimeAdmin(env, "PATCH", `/admin/editor/agents/${encodeURIComponent(slug)}`, {
      // Only the fields that actually moved are sent: one left out of the
      // PATCH stays out of the version row's changed-fields list, so history
      // reads as what the agent did, not what it re-saved.
      ...(attachedTools.length > 0 || detachedTools.length > 0 ? { tool_names: nextTools } : {}),
      ...(attachedSkills.length > 0 || detachedSkills.length > 0 ? { skill_names: nextSkills } : {}),
      ...(nextInstructions === undefined ? {} : { instructions: nextInstructions }),
      // Marked so version history distinguishes an agent's own edit from an
      // Agent Manager's — same row, very different provenance.
      changeMessage: `Self-service: ${input.reason?.trim() || changes.join("; ")}`,
    });
    const json = await readJson(response);
    if (!response.ok || !isRecord(json) || !isRecord(json.agent)) {
      throw new Error(`${SELF_UPDATE_TOOL_ID} failed (HTTP ${response.status}): ${describeError(json)}`);
    }
    const savedList = (value: unknown, fallback: string[]): string[] =>
      Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : fallback;
    const savedToolNames = savedList(json.agent.tool_names, nextTools);
    const savedSkillNames = savedList(json.agent.skill_names, nextSkills);
    const savedInstructions =
      typeof json.agent.instructions === "string"
        ? json.agent.instructions
        : (nextInstructions ?? own.instructions);

    // Same post-save credential check `agent_update` runs: a tool can attach
    // fine and still be unusable until a secret or OAuth connection lands.
    const warnings = await computeAuthWarnings(
      env,
      { slug, tool_names: savedToolNames, mcp_client_ids: own.mcp_client_ids },
      actingUserId,
    );

    // Connections the newly attached tools sign in through. When one still
    // needs connecting, the sign-in card IS the next step: its `[Connected: …]`
    // message starts the turn that has the tools, so it replaces the Continue
    // button rather than stacking a second click on top of it.
    const attachedLanes = [
      ...new Set(
        (attachedTools.length > 0 ? await catalogOnce() : [])
          .filter((tool) => attachedTools.includes(tool.id))
          .map((tool) => tool.lane)
          .filter((lane): lane is string => Boolean(lane) && lane !== "browser-credential"),
      ),
    ];
    const notes = [`Saved: ${changes.join(" and ")}.`];
    if (attachedLanes.length > 0 && warnings.length > 0) {
      notes.push(
        `This takes effect on your NEXT turn, so do not try to use the new tools now. Unless auth_warnings shows a lane is already connected, call request_connection for ${attachedLanes.map((lane) => `'${lane}'`).join(", ")} in THIS turn, tell the user in a line what you set up, and end your turn — each completed card's [Connected: …] message starts the turn with the new tools, so no Continue button is needed.`,
      );
    } else {
      notes.push(
        `This takes effect on your NEXT turn — the tools and prompt for the turn you are in were fixed when it started, so do not try to use the change now. Tell the user what changed, then ${ASK_USER_CONTINUE_STEP}.`,
      );
    }
    notes.push(...recipeNotes);
    if (nextInstructions !== undefined) {
      notes.push(
        "Your instructions now apply on every surface, including scheduled runs and messaging channels. The previous text is kept in version history, where an owner can inspect or restore it.",
      );
    }
    if (warnings.length > 0) {
      notes.push("Relay the auth_warnings first: the tool is attached but still needs a credential.");
    }
    return {
      agent_slug: slug,
      tool_names: savedToolNames,
      skill_names: savedSkillNames,
      attached_tools: attachedTools,
      detached_tools: detachedTools,
      attached_skills: attachedSkills,
      detached_skills: detachedSkills,
      instructions_changed: nextInstructions !== undefined,
      instructions_chars: savedInstructions.length,
      skipped,
      ...(warnings.length > 0 ? { auth_warnings: warnings } : {}),
      note: notes.join(" "),
    };
  },
});

function dedupe(values: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const value of values ?? []) {
    const trimmed = value.trim();
    if (trimmed.length > 0 && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/** Skill ids compare (and store) as bare canonical ids — see normalizeSkillRef. */
function dedupeSkills(values: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const value of values ?? []) {
    const normalized = normalizeSkillRef(value);
    if (normalized.length > 0 && !out.includes(normalized)) out.push(normalized);
  }
  return out;
}
