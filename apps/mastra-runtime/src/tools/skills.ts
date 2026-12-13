import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callRuntimeAdmin } from "../tool-http.js";
import { describeError, isRecord, readJson } from "./common.js";

export const SKILL_UPSERT_TOOL_ID = "skill_upsert";
export const SKILL_LIBRARY_LIST_TOOL_ID = "skill_library_list";
export const SKILL_HISTORY_TOOL_ID = "skill_history";

const SKILL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
const VERSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export const skillOutputSchema = z
  .object({
    id: z.string(),
    name: z.string().optional(),
    description: z.string().optional(),
    instructions: z.string().optional(),
    path: z.string().optional(),
    skillFile: z.string().optional(),
    modifiedAt: z.string().nullable().optional(),
    size: z.number().nullable().optional(),
    activeVersionId: z.string().nullable().optional(),
    activeVersionNumber: z.number().nullable().optional(),
    versionCount: z.number().optional(),
  })
  .passthrough();

/**
 * Model-facing skill summary: everything from the full record EXCEPT the
 * instruction body. skill_library_list once echoed every skill's full SKILL.md
 * — with CLI-generated skill packs that was ~800 KB per call, which blew the
 * caller's context window (and its memory compaction) in one tool result.
 * Bodies are still reachable one at a time via `skill_history`.
 */
const skillSummarySchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  description: z.string().optional(),
  modifiedAt: z.string().nullable().optional(),
  size: z.number().nullable().optional(),
  activeVersionId: z.string().nullable().optional(),
  activeVersionNumber: z.number().nullable().optional(),
  versionCount: z.number().optional(),
});

function toSkillSummary(skill: z.infer<typeof skillOutputSchema>): z.infer<typeof skillSummarySchema> {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    modifiedAt: skill.modifiedAt,
    size: skill.size,
    activeVersionId: skill.activeVersionId,
    activeVersionNumber: skill.activeVersionNumber,
    versionCount: skill.versionCount,
  };
}

export const skillUpsertTool = createTool({
  id: SKILL_UPSERT_TOOL_ID,
  description:
    "Create or revise a tenant-shared SKILL.md in the agent computer skill library. Every upsert creates a new versioned snapshot in `skill_versions` and bumps the skill's `activeVersionId`; previous versions remain available via `skill_history`. Saving does NOT attach the skill to any agent, not even you: agents find only the skills attached to them (`skill_names`), so a new skill does nothing until it is attached — to yourself with `self_update` (`attach_skills`), to another agent with `agent_update`. When no agent carries the skill, the result's `next_step` says so and what to do. Agents that already carry a skill pick up each new version on their next chat turn, so a revision needs no re-attach. This saves SKILL.md only: a script the skill runs or a reference it reads is added afterwards with `skill_file_edit`, from a chat in the Agent OS web app.",
  inputSchema: z.object({
    skillId: z
      .string()
      .regex(SKILL_ID_PATTERN)
      .describe(
        "Skill id. Use lowercase letters/numbers/underscores/hyphens, starting with a letter. Reused across the tenant — same id = same skill.",
      ),
    description: z
      .string()
      .optional()
      .describe(
        "Short (1-1024 char) description of what the skill does and when to use it. Surfaced in the agent's system prompt skill catalog. Omit it when revising only the body — the current description is kept.",
      ),
    instructions: z
      .string()
      .min(1)
      .describe("Full markdown instruction body for the skill (becomes the SKILL.md body)."),
  }),
  outputSchema: z.object({
    skill: skillSummarySchema,
    versionId: z.string().nullable(),
    versionNumber: z.number().nullable(),
    propagatedToAgents: z.array(z.string()),
    next_step: z
      .string()
      .optional()
      .describe("Present when no agent carries the skill yet: who should get it and how to attach it."),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    // Provenance for the control-plane workspace_skills index: the chat
    // handler stamps the acting user + agent into requestContext; system/CLI
    // runs may carry neither, and the index treats those as unattributed.
    const rc = (context as { requestContext?: { get?: (k: string) => unknown } } | undefined)
      ?.requestContext;
    const actingUserId = rc?.get?.("user_id");
    const actingAgentSlug = rc?.get?.("agent_slug");
    const response = await callRuntimeAdmin(env, "POST", "/admin/skills", {
      skillId: input.skillId,
      description: input.description,
      instructions: input.instructions,
      actor: {
        ...(typeof actingUserId === "string" ? { userId: actingUserId } : {}),
        ...(typeof actingAgentSlug === "string" ? { agentSlug: actingAgentSlug } : {}),
      },
    });
    const json = await readJson(response);
    if (!response.ok || !isRecord(json) || !isRecord(json.skill)) {
      throw new Error(
        `skill_upsert failed (HTTP ${response.status}): ${describeError(json)}`,
      );
    }
    const skill = skillOutputSchema.parse(json.skill);
    const propagatedToAgents = Array.isArray(json.propagatedToAgents)
      ? json.propagatedToAgents.filter((value): value is string => typeof value === "string")
      : [];
    const nextStep = unattachedSkillNextStep(
      skill.id,
      propagatedToAgents,
      json.autoAttached === true,
    );
    return {
      // The caller just authored the body — echo only the summary back.
      skill: toSkillSummary(skill),
      versionId: typeof skill.activeVersionId === "string" ? skill.activeVersionId : null,
      versionNumber:
        typeof skill.activeVersionNumber === "number" ? skill.activeVersionNumber : null,
      propagatedToAgents,
      ...(nextStep ? { next_step: nextStep } : {}),
    };
  },
});

/**
 * What to do with a skill no agent carries. Agents discover only the skills
 * attached to them (`workspace.ts` materializes `skill_names` into the
 * per-agent skills dir), and saving attaches nothing — so a skill fresh from
 * `skill_upsert` reached no agent, not even its author, while the agent told
 * the person "saved". Undefined when some agent has it: a `skill_names`
 * holder, or an auto-attached base/role skill (`autoAttached` from the
 * runtime; older servers omit it, which only risks a spurious note).
 */
export function unattachedSkillNextStep(
  skillId: string,
  propagatedToAgents: readonly string[],
  autoAttached: boolean,
): string | undefined {
  if (propagatedToAgents.length > 0 || autoAttached) return undefined;
  return `No agent carries \`${skillId}\` yet. A skill reaches only the agents it is attached to, so until it is attached no agent will find it, you included. Unless the person already said which agents it is for, ask them, then attach it: to yourself with \`self_update\` (\`attach_skills\`), which works in the web app chat for someone who may edit you; to another agent with \`agent_update\` (add the id to its current \`skill_names\`), which an Agent Manager can do. A person can also add it from that agent's Skills tab. Then tell the person which agents have the skill, or that none does yet and how to add it.`;
}

export const skillLibraryListTool = createTool({
  id: SKILL_LIBRARY_LIST_TOOL_ID,
  description:
    "List every tenant-shared skill available in this agent computer's skill library, backed by editor.skill. Each entry's `id` is exactly what goes into an agent's `skill_names` via `agent_update`. Call this BEFORE attaching skills so you only reference ids that exist. Returns summaries only (id, name, description, version info) — never full instruction bodies. To read one skill's SKILL.md, use `skill_history` (list its versions, then fetch the active version by id).",
  inputSchema: z.object({}),
  outputSchema: z.object({
    skills: z.array(skillSummarySchema),
  }),
  execute: async () => {
    const env = loadEnv();
    const response = await callRuntimeAdmin(env, "GET", "/admin/skills");
    const json = await readJson(response);
    if (!response.ok || !isRecord(json) || !Array.isArray(json.skills)) {
      throw new Error(
        `skill_library_list failed (HTTP ${response.status}): ${describeError(json)}`,
      );
    }
    const skills = z.array(skillOutputSchema).parse(json.skills);
    return { skills: skills.map(toSkillSummary) };
  },
});

const skillVersionSummarySchema = z.object({
  versionId: z.string(),
  versionNumber: z.number(),
  createdAt: z.string().nullable(),
  changeMessage: z.string().nullable(),
  changedFields: z.array(z.string()),
  isActive: z.boolean(),
});

const skillVersionFullSchema = skillVersionSummarySchema.extend({
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  license: z.string().nullable(),
});

export const skillHistoryTool = createTool({
  id: SKILL_HISTORY_TOOL_ID,
  description:
    "Read prior versions of a tenant-shared skill. Without `versionId`, lists every version (newest first) with metadata. With `versionId`, returns that snapshot's full SKILL.md content. To roll back the active version, fetch the body with this tool and call `skill_upsert` with the old content — that creates a new version that matches an old one. (Direct activeVersionId rollback is admin-only via the runtime API.)",
  inputSchema: z.object({
    skillId: z
      .string()
      .regex(SKILL_ID_PATTERN)
      .describe("Skill id to inspect."),
    versionId: z
      .string()
      .regex(VERSION_ID_PATTERN)
      .optional()
      .describe("Specific version id (returned by an earlier `skill_history` listing). Omit to list all versions."),
  }),
  outputSchema: z.union([
    z.object({
      versions: z.array(skillVersionSummarySchema),
    }),
    z.object({
      version: skillVersionFullSchema,
    }),
  ]),
  execute: async (input) => {
    const env = loadEnv();
    const basePath = `/admin/skills/${encodeURIComponent(input.skillId)}/versions`;
    const path = input.versionId
      ? `${basePath}/${encodeURIComponent(input.versionId)}`
      : basePath;
    const response = await callRuntimeAdmin(env, "GET", path);
    const json = await readJson(response);
    if (!response.ok || !isRecord(json)) {
      throw new Error(
        `skill_history failed (HTTP ${response.status}): ${describeError(json)}`,
      );
    }
    if (input.versionId) {
      if (!isRecord(json.version)) {
        throw new Error(`skill_history returned no version payload: ${describeError(json)}`);
      }
      return { version: skillVersionFullSchema.parse(json.version) };
    }
    if (!Array.isArray(json.versions)) {
      throw new Error(`skill_history returned no version list: ${describeError(json)}`);
    }
    return { versions: z.array(skillVersionSummarySchema).parse(json.versions) };
  },
});
