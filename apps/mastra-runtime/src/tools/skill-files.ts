/**
 * `skill_file_read` and `skill_file_edit`: the files inside a skill.
 *
 * `skill_upsert` saves a skill's SKILL.md and nothing else. A script the skill
 * runs, or a reference it reads, used to reach the skill one way only: an
 * owner or admin uploading a zip of the whole skill. So the built-in
 * skill-creator skill told agents to "bundle a script" with no tool that could,
 * and one changed line in a script meant a person rebuilding the zip.
 *
 * Who may change a file. A skill's files run on every agent that carries it,
 * with that agent's sign-ins, so the question is never "may this agent" but
 * "may the person in this chat edit each of those agents" — the gate
 * `agent_update` and `self_update` apply (`authorizeAgentAction`). That lets a
 * member build scripts into a skill only their own agents carry, and keeps
 * them out of one another member's agent runs. Reading is open: any member
 * can already attach any library skill to an agent of their own and read it
 * there.
 *
 * Where. Both are added per turn in a web-app chat, wherever `skill_upsert`
 * is offered (`withSkillFileTools`, agents.ts); they are never stored in
 * `tool_names`, so no agent needs a backfill. The edit checks the lane again
 * itself: a channel message, a scheduled run or a dispatched run has no
 * person watching what changed.
 *
 * Not in tools/skills.ts on purpose: tools/agent-admin.ts imports that module
 * for a constant it reads while loading, and this one needs agent-admin.
 */
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { readRunSurface, type RunSurface } from "../agent-request-context.js";
import { loadEnv } from "../config.js";
import { callRuntimeAdmin } from "../tool-http.js";
import {
  authorizeAgentAction,
  currentAgentSlug,
  requireActingScope,
  type ActingScope,
} from "./agent-admin.js";
import { describeError, isRecord, readJson } from "./common.js";
import { SKILL_UPSERT_TOOL_ID } from "./skills.js";

export const SKILL_FILE_READ_TOOL_ID = "skill_file_read";
export const SKILL_FILE_EDIT_TOOL_ID = "skill_file_edit";

const SKILL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * The most of one file a read returns. A skill may hold megabytes (a dataset
 * a script reads), and one tool result must not fill the caller's context.
 * The scripts people edit are far smaller: the largest on the fleet when this
 * was written was 41 KB.
 */
export const SKILL_FILE_READ_MAX_CHARS = 120_000;

/** One side of a change. Above this the change is a new file, not an edit. */
const SKILL_FILE_TEXT_MAX_CHARS = 200_000;

type RequestContextLike = { get?: (key: string) => unknown };

function requestContextOf(context: unknown): RequestContextLike | undefined {
  if (!isRecord(context)) return undefined;
  const rc = context.requestContext;
  // Not `isRecord`: Mastra's RequestContext is a Map-like class instance.
  return rc && typeof rc === "object" ? (rc as RequestContextLike) : undefined;
}

function stringFromContext(context: unknown, key: string): string | undefined {
  const value = requestContextOf(context)?.get?.(key);
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/** Why each lane but the web app refuses, as the agent's next move. */
const SURFACE_REFUSALS: Record<Exclude<RunSurface, "web">, string> = {
  channel:
    "a skill's files are changed from the Agent OS web app, and this message arrived through a messaging channel. Say what you would change and ask the person to open your chat page in Agent OS.",
  background:
    "changing a skill's files needs a person in the conversation, and this is an unattended run (a scheduled Task, a run another agent started, or a system lane). Report what you would change in your result instead.",
  assessment:
    "this run is a hidden test thread, and a file changed here would outlive it. Do not retry. Saying which file you would change, and how, is a valid answer.",
};

const fileEntrySchema = z.object({
  path: z.string(),
  bytes: z.number(),
  text: z.boolean().optional(),
});

type SkillFileListing = {
  id: string;
  versionNumber: number | null;
  files: Array<z.infer<typeof fileEntrySchema>>;
  attachedAgents: string[];
  builtIn: boolean;
};

async function fetchSkillFileListing(
  toolId: string,
  env: ReturnType<typeof loadEnv>,
  skillId: string,
): Promise<SkillFileListing> {
  const response = await callRuntimeAdmin(env, "GET", `/admin/skills/${encodeURIComponent(skillId)}/files`);
  const json = await readJson(response);
  if (response.status === 404) {
    throw new Error(
      `${toolId}: no skill '${skillId}' in this agent computer's library. A skill is created with ${SKILL_UPSERT_TOOL_ID} first; its files are added after.`,
    );
  }
  if (!response.ok || !isRecord(json)) {
    throw new Error(`${toolId} failed (HTTP ${response.status}): ${describeError(json)}`);
  }
  return {
    id: typeof json.id === "string" ? json.id : skillId,
    versionNumber: typeof json.versionNumber === "number" ? json.versionNumber : null,
    files: z.array(fileEntrySchema).parse(json.files ?? []),
    attachedAgents: Array.isArray(json.attachedAgents)
      ? json.attachedAgents.filter((slug): slug is string => typeof slug === "string")
      : [],
    builtIn: json.builtIn === true,
  };
}

/**
 * The carriers the person in the chat may see, and how many more there are.
 * Another member's private agent is counted and never named: its slug alone
 * says who built what. Pure; pinned by the test.
 */
export function carriersSeenBy(
  scope: ActingScope,
  carriers: readonly string[],
): { named: string[]; hidden: number } {
  const named = carriers.filter(
    (slug) => authorizeAgentAction(SKILL_FILE_READ_TOOL_ID, scope, slug, "read") === null,
  );
  return { named, hidden: carriers.length - named.length };
}

/**
 * `carriersSeenBy` for a read. When the person can't be checked (no one in
 * the chat, the control plane unreachable) the list still comes back, with
 * every carrier counted and none named.
 */
async function carriersForReader(
  env: ReturnType<typeof loadEnv>,
  context: unknown,
  carriers: readonly string[],
): Promise<{ named: string[]; hidden: number }> {
  if (carriers.length === 0) return { named: [], hidden: 0 };
  try {
    const scope = await requireActingScope(SKILL_FILE_READ_TOOL_ID, env, stringFromContext(context, "user_id"));
    return carriersSeenBy(scope, carriers);
  } catch {
    return { named: [], hidden: carriers.length };
  }
}

export const skillFileReadTool = createTool({
  id: SKILL_FILE_READ_TOOL_ID,
  description:
    "List the files inside a skill, or read one. A skill is a SKILL.md plus optional scripts it runs and references it reads; skill_upsert and skill_history only ever show SKILL.md. Omit `path` for the file list and the agents that carry the skill. Pass `path` for that file's exact text: read a file before changing it with skill_file_edit. Works on any skill in this agent computer's library, attached to you or not. SKILL.md reads as the instruction body, without the name and description kept above it.",
  inputSchema: z.object({
    skillId: z.string().regex(SKILL_ID_PATTERN).describe("Skill id, as skill_upsert and your skill list give it."),
    path: z
      .string()
      .min(1)
      .nullish()
      .describe("A file inside the skill, like scripts/check.py or SKILL.md. Omit to list the skill's files."),
  }),
  outputSchema: z.object({
    skill_id: z.string(),
    version: z.number().nullable().describe("The skill's current version number."),
    files: z.array(fileEntrySchema).optional().describe("Present when no path was given."),
    carried_by: z
      .array(z.string())
      .optional()
      .describe(
        "Slugs of the agents this skill is attached to, of those the person in this chat can see. Present when no path was given.",
      ),
    carried_by_hidden: z
      .number()
      .optional()
      .describe("How many more agents carry the skill that the person in this chat can't see. They are never named."),
    built_in: z.boolean().optional().describe("True for a skill that ships with Agent OS; its files can't be changed."),
    path: z.string().optional(),
    content: z.string().optional().describe("The file's text. Present when a path was given."),
    bytes: z.number().optional(),
    truncated: z.string().optional().describe("Present when the file was too long to return whole."),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const path = input.path?.trim();
    if (!path) {
      const listing = await fetchSkillFileListing(SKILL_FILE_READ_TOOL_ID, env, input.skillId);
      const carriers = await carriersForReader(env, context, listing.attachedAgents);
      return {
        skill_id: listing.id,
        version: listing.versionNumber,
        files: listing.files,
        carried_by: carriers.named,
        ...(carriers.hidden > 0 ? { carried_by_hidden: carriers.hidden } : {}),
        ...(listing.builtIn ? { built_in: true } : {}),
      };
    }
    const response = await callRuntimeAdmin(
      env,
      "GET",
      `/admin/skills/${encodeURIComponent(input.skillId)}/files/content?path=${encodeURIComponent(path)}`,
    );
    const json = await readJson(response);
    if (!response.ok || !isRecord(json) || typeof json.content !== "string") {
      throw new Error(`${SKILL_FILE_READ_TOOL_ID}: ${describeError(json)}`);
    }
    const whole = json.content;
    const cut = whole.length > SKILL_FILE_READ_MAX_CHARS;
    return {
      skill_id: input.skillId,
      version: typeof json.versionNumber === "number" ? json.versionNumber : null,
      path: typeof json.path === "string" ? json.path : path,
      content: cut ? whole.slice(0, SKILL_FILE_READ_MAX_CHARS) : whole,
      bytes: typeof json.bytes === "number" ? json.bytes : undefined,
      ...(cut
        ? {
            truncated: `Only the first ${SKILL_FILE_READ_MAX_CHARS} of ${whole.length} characters are shown. Parts further down can't be read or edited here.`,
          }
        : {}),
    };
  },
});

/**
 * Why the person in the chat may not change this skill's files, or null when
 * they may: they need edit rights on every agent that carries it. Names only
 * the agents that person can already see; another member's private agent is
 * counted, never named. Pure; pinned by the test.
 */
export function skillFileEditDenial(
  skillId: string,
  scope: ActingScope,
  carriers: readonly string[],
): string | null {
  const blocked = carriers.filter(
    (slug) => authorizeAgentAction(SKILL_FILE_EDIT_TOOL_ID, scope, slug, "edit") !== null,
  );
  if (blocked.length === 0) return null;
  const { named: visible, hidden } = carriersSeenBy(scope, blocked);
  const named = [
    ...visible.map((slug) => `'${slug}'`),
    ...(hidden > 0
      ? [`${hidden} ${visible.length > 0 ? "other " : ""}private agent${hidden === 1 ? "" : "s"}`]
      : []),
  ].join(", ");
  return `${SKILL_FILE_EDIT_TOOL_ID}: '${skillId}' is carried by ${
    blocked.length === 1 ? "an agent" : "agents"
  } the person in this chat may not edit (${named}). A skill's files run on every agent that carries it, so changing them takes edit rights on each one. Do not retry. Tell the person: someone who may edit ${
    blocked.length === 1 ? "that agent" : "those agents"
  } can make the change, or you can save a copy under a new skill id (${SKILL_UPSERT_TOOL_ID}, then add its files) for the person's own agents.`;
}

/**
 * What to do once a file is saved: nothing has run it yet. Says who can run
 * the skill's own check, because the caller often can't (it doesn't carry the
 * skill, or the script needs the carrying agent's sign-ins). Pure.
 */
export function skillFileNextStep(input: {
  skillId: string;
  carriers: readonly string[];
  self: string | null;
}): string {
  const undo =
    "If the check fails, correct the file with another edit; an agent computer owner or admin can also restore the version before from the skill's history.";
  if (input.self && input.carriers.includes(input.self)) {
    return `Not tested yet. You carry '${input.skillId}' and already have this version: run the check its SKILL.md describes now (a self-test or dry run, never a real send or write), then tell the person the result. ${undo}`;
  }
  if (input.carriers.length > 0) {
    return `Not tested yet. ${input.carriers.join(", ")} ${
      input.carriers.length === 1 ? "uses" : "use"
    } this version from the next turn. Ask one of them with agent_run to run the check the skill's SKILL.md describes (a self-test or dry run, never a real send or write), then tell the person the result. ${undo}`;
  }
  return `No agent carries '${input.skillId}' yet, so nothing runs this file. Attach the skill (self_update with attach_skills for yourself, agent_update for another agent), then test it there.`;
}

export const skillFileEditTool = createTool({
  id: SKILL_FILE_EDIT_TOOL_ID,
  description:
    "Create, change or delete ONE file inside a skill: a script the skill runs (scripts/check.py) or a reference it reads (references/fields.md). Change part of a file: `old_text` copied exactly from skill_file_read, matching one place, and `new_text`. Create a file: a new `path` with its whole content as `new_text`. Remove a file: `delete: true`. `overwrite: true` with `new_text` replaces a whole existing file; keep that for a short file or a rewrite the person asked for. Each call saves a new version of the skill with every other file unchanged, and the agents that carry it use it from their next turn, so agree the change with the person first. Then test it: the result's `next_step` says who can run the skill's check. The skill itself is created with skill_upsert, which also changes its description. Refused unless the person in this chat may edit every agent that carries the skill, outside the Agent OS web app, and for skills that ship with Agent OS.",
  inputSchema: z.object({
    skillId: z.string().regex(SKILL_ID_PATTERN).describe("Skill id. The skill must already exist."),
    path: z
      .string()
      .min(1)
      .describe(
        "The file, relative to the skill: scripts/check.py, references/fields.md, or SKILL.md for the instruction body. New files may be .md .txt .json .yaml .yml .csv .sh .py .js .ts.",
      ),
    old_text: z
      .string()
      .max(SKILL_FILE_TEXT_MAX_CHARS)
      .nullish()
      .describe(
        "The exact text to replace, copied from skill_file_read with its spaces and line breaks. It must appear in exactly one place: include a few lines around a short change. Omit to create a file.",
      ),
    new_text: z
      .string()
      .max(SKILL_FILE_TEXT_MAX_CHARS)
      .nullish()
      .describe("What goes in its place; an empty string removes old_text. For a new file, the whole content."),
    overwrite: z
      .boolean()
      .nullish()
      .describe("Replace the whole of an existing file with new_text. Leave out for an edit or a new file."),
    delete: z.boolean().nullish().describe("Remove the file from the skill. Pass nothing else but skillId and path."),
  }),
  outputSchema: z.object({
    skill_id: z.string(),
    path: z.string(),
    action: z.enum(["created", "edited", "replaced", "deleted"]),
    bytes: z.number().describe("Size of the file after the change; 0 when deleted."),
    version: z.number().nullable().describe("The skill's new version number."),
    files: z.array(z.string()).describe("Every file the skill now holds."),
    carried_by: z.array(z.string()).describe("Slugs of the agents that now use this version."),
    next_step: z.string().describe("How to test the change. Follow it before telling the person it is done."),
  }),
  execute: async (input, context) => {
    // Lane and argument sanity first: a refusal must not depend on the agent
    // computer being fully set up.
    const surface = readRunSurface(requestContextOf(context));
    if (surface !== "web") {
      throw new Error(`${SKILL_FILE_EDIT_TOOL_ID}: ${SURFACE_REFUSALS[surface]}`);
    }
    const remove = input.delete === true;
    const oldText = input.old_text ?? "";
    const newText = input.new_text ?? "";
    if (remove && (oldText.length > 0 || newText.length > 0 || input.overwrite === true)) {
      throw new Error(
        `${SKILL_FILE_EDIT_TOOL_ID}: delete removes the whole file, so pass it with skillId and path only. Decide whether you meant to delete the file or change it.`,
      );
    }
    if (oldText.length > 0 && input.overwrite === true) {
      throw new Error(
        `${SKILL_FILE_EDIT_TOOL_ID}: pass old_text to change one part of the file, or overwrite to replace all of it, not both.`,
      );
    }

    const env = loadEnv();
    const actingUserId = stringFromContext(context, "user_id");
    const self = stringFromContext(context, "agent_slug") ?? currentAgentSlug(context);

    const listing = await fetchSkillFileListing(SKILL_FILE_EDIT_TOOL_ID, env, input.skillId);
    if (listing.builtIn) {
      throw new Error(
        `${SKILL_FILE_EDIT_TOOL_ID}: '${listing.id}' ships with Agent OS, and an update would replace a file changed here. Do not retry. To build on it, save a copy under a new skill id with ${SKILL_UPSERT_TOOL_ID}, add the files you need, and attach that instead.`,
      );
    }
    const scope = await requireActingScope(SKILL_FILE_EDIT_TOOL_ID, env, actingUserId);
    const denied = skillFileEditDenial(listing.id, scope, listing.attachedAgents);
    if (denied) throw new Error(denied);

    const response = await callRuntimeAdmin(
      env,
      "POST",
      `/admin/skills/${encodeURIComponent(listing.id)}/files`,
      {
        path: input.path,
        ...(remove ? { delete: true } : { oldText, newText, overwrite: input.overwrite === true }),
        // The agents the person was just checked against (see the route).
        authorizedAgents: listing.attachedAgents,
        actor: {
          ...(actingUserId ? { userId: actingUserId } : {}),
          ...(self ? { agentSlug: self } : {}),
        },
      },
    );
    const json = await readJson(response);
    if (response.status === 409) {
      throw new Error(
        `${SKILL_FILE_EDIT_TOOL_ID}: another agent started carrying '${listing.id}' while this was being checked, so nothing was changed. Call it again.`,
      );
    }
    if (!response.ok || !isRecord(json) || !isRecord(json.skill)) {
      throw new Error(`${SKILL_FILE_EDIT_TOOL_ID}: ${describeError(json)}`);
    }
    const carriers = Array.isArray(json.propagatedToAgents)
      ? json.propagatedToAgents.filter((slug): slug is string => typeof slug === "string")
      : [];
    return {
      skill_id: listing.id,
      path: typeof json.path === "string" ? json.path : input.path,
      action: z.enum(["created", "edited", "replaced", "deleted"]).parse(json.action),
      bytes: typeof json.bytes === "number" ? json.bytes : 0,
      version: typeof json.skill.activeVersionNumber === "number" ? json.skill.activeVersionNumber : null,
      files: Array.isArray(json.skill.files)
        ? json.skill.files.filter((file): file is string => typeof file === "string")
        : [],
      carried_by: carriers,
      next_step: skillFileNextStep({ skillId: listing.id, carriers, self: self ?? null }),
    };
  },
});

/**
 * Adds the pair to a web-app turn that offers `skill_upsert`: an agent whose
 * owner took skill authoring away gets neither, and so does a visitor's turn
 * (the visitor cut removes `skill_upsert` first). Call it after every cut.
 */
export function withSkillFileTools<T>(
  tools: Record<string, T>,
  requestContext: RequestContextLike | null | undefined,
  pair: { read: T; edit: T },
): Record<string, T> {
  if (!(SKILL_UPSERT_TOOL_ID in tools)) return tools;
  if (readRunSurface(requestContext) !== "web") return tools;
  tools[SKILL_FILE_READ_TOOL_ID] = pair.read;
  tools[SKILL_FILE_EDIT_TOOL_ID] = pair.edit;
  return tools;
}
