/**
 * Agent-facing Project ADMIN tools (docs/architecture/projects.md §9): create a
 * Project or change its name, description and icon, see which Projects exist,
 * and manage who belongs to one.
 *
 * These are the control-plane half of the Project toolset. The content tools in
 * [`projects.ts`](./projects.ts) work entirely on the runtime volume and are
 * auto-attached to member agents; these five cannot, because Projects and
 * memberships are Supabase rows (§7.1) — the runtime mirror is a read-only
 * reflection of them. So each tool here is a thin call to a
 * `/api/runtime/projects/*` callback, authorized by the per-tenant gateway
 * secret plus the acting user, exactly like `member_list` / `agent_share`.
 *
 * Two consequences worth knowing when reading this file:
 *
 *  - **The acting human is the authority, the agent is the conduit.** Every
 *    call carries `actingUserId` from the request context and the control plane
 *    checks THAT user's Project role. An agent can never grant access its
 *    operator could not grant through the UI, which is also why these tools are
 *    safe to hand to an admin agent that belongs to no Project at all.
 *  - **They are opt-in, not auto-attached.** Membership can't gate a tool whose
 *    whole job is bootstrapping the first membership, so these live in
 *    `tool_names` (the Leader carries them by default) rather than in
 *    `autoProjectToolsForMemberships`. The exception is the read-only
 *    `project_member_list`: it answers "who is on MY Project?", so membership
 *    *can* gate it, and `autoProjectToolsForMemberships` hands it to every
 *    member as the roster half of the teammate set (it stays exported here and
 *    in `PROJECT_ADMIN_TOOLS` for agents that administer Projects they are not
 *    on). Adding it twice is harmless — same tool object, same id.
 *
 * Descriptions are agent-visible: product terms only, no framework or provider
 * names (AGENTS.md).
 */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { currentAgentSlug } from "./agent-admin.js";

export const PROJECT_LIST_TOOL_ID = "project_list";
/**
 * Creates a Project and changes its name, description and icon (runtime
 * 0.299.0). It was `project_create`, create only, before that; the old id is
 * aliased to this one forever (`tool-id-aliases.ts`), so every agent that
 * carried `project_create` can rename Projects with no backfill.
 */
export const PROJECT_MANAGE_TOOL_ID = "project_manage";
export const PROJECT_MEMBER_LIST_TOOL_ID = "project_member_list";
export const PROJECT_MEMBER_ADD_TOOL_ID = "project_member_add";
export const PROJECT_MEMBER_REMOVE_TOOL_ID = "project_member_remove";

const roleSchema = z.enum(["viewer", "contributor", "owner"]);

/**
 * Everything these tools need from the call context: which workspace, which
 * human is asking, and which agent is asking. The acting user is mandatory —
 * without a signed-in human there is no authority to act on.
 */
function callContext(toolId: string, context: unknown): {
  apiUrl: string;
  gatewaySecret: string;
  tenantId: string;
  actingUserId: string;
  agentSlug: string | null;
} {
  const env = loadEnv();
  if (!env.agentOsApiUrl) {
    throw new Error(
      `${toolId}: this agent computer's Projects are managed centrally and it has no route to them. Ask an administrator to redeploy the agent computer.`,
    );
  }
  const raw = (context as { requestContext?: { get?: (k: string) => unknown } })?.requestContext?.get?.(
    "user_id",
  );
  const actingUserId = typeof raw === "string" ? raw.trim() : "";
  if (!actingUserId) {
    throw new Error(
      `${toolId}: only available from an authenticated chat (the agent computer checks who is asking before changing a Project).`,
    );
  }
  return {
    apiUrl: env.agentOsApiUrl,
    gatewaySecret: env.gatewaySecret,
    tenantId: env.tenantId,
    actingUserId,
    agentSlug: currentAgentSlug(context),
  };
}

export async function postProjectCallback(
  toolId: string,
  path: string,
  context: unknown,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const call = callContext(toolId, context);
  const res = await callAgentOsApi(`${call.apiUrl}${path}`, call.gatewaySecret, {
    tenantId: call.tenantId,
    actingUserId: call.actingUserId,
    agentSlug: call.agentSlug,
    ...payload,
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    const detail =
      body && typeof body.error === "string"
        ? body.error
        : `HTTP ${res.status} — this agent computer may not support managing Projects from chat yet.`;
    throw new Error(`${toolId} failed: ${detail}`);
  }
  return body;
}

export const projectListTool = createTool({
  id: PROJECT_LIST_TOOL_ID,
  description:
    "List the Projects in this agent computer that the person you are helping can see, with each Project's id, name, description, member count, their role, and YOUR role on it. Use this to turn a Project's name into the project_id every other Project tool needs, or to answer what Projects exist. Pass `query` when you are looking for one Project by name instead of reading the whole list. Read-only.",
  inputSchema: z.object({
    query: z
      .string()
      .nullish()
      .describe(
        "Optional case-insensitive filter matched against each Project's name and description. Omit or null to list every Project.",
      ),
  }),
  outputSchema: z.object({
    projects: z.array(
      z.object({
        project_id: z.string(),
        name: z.string(),
        description: z.string().nullable(),
        archived: z.boolean(),
        member_count: z.number(),
        user_role: z.string().nullable().describe("The asking person's role, or null if they see it as an agent computer admin."),
        my_role: z.string().nullable().describe("Your own role on this Project, or null if you are not a member."),
      }),
    ),
  }),
  execute: async (input, context) => {
    // Strict-tool-schema models emit null for params they leave alone — read
    // null exactly like omitted.
    const query = typeof input?.query === "string" ? input.query.trim().toLowerCase() : "";
    const body = await postProjectCallback(PROJECT_LIST_TOOL_ID, "/api/runtime/projects/list", context, {});
    const projects = Array.isArray(body.projects) ? body.projects : [];
    return {
      projects: projects.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const p = entry as Record<string, unknown>;
        if (typeof p.id !== "string") return [];
        const name = typeof p.name === "string" ? p.name : p.id;
        const description = typeof p.description === "string" ? p.description : null;
        if (
          query &&
          !name.toLowerCase().includes(query) &&
          !(description ?? "").toLowerCase().includes(query)
        ) {
          return [];
        }
        return [
          {
            project_id: p.id,
            name,
            description,
            archived: p.archived === true,
            member_count: typeof p.member_count === "number" ? p.member_count : 0,
            user_role: typeof p.my_role === "string" ? p.my_role : null,
            my_role: typeof p.agent_role === "string" ? p.agent_role : null,
          },
        ];
      }),
    };
  },
});

/** A trimmed string, or null for null / omitted / blank. */
function given(value: string | null | undefined): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  return text || null;
}

/**
 * One tool for both halves on purpose. The action is explicit rather than
 * inferred from whether `project_id` came: an agent that meant to rename but
 * dropped the id would otherwise create a second Project under the new name,
 * silently. With `action: "update"` a missing id fails loudly, and a
 * `project_id` sent with `create` is refused for the same reason.
 *
 * `update` changes only what is sent. Null, omitted and blank all mean "leave
 * it" (strict-schema models send null for fields they leave alone), so an
 * agent cannot clear a description from here; people can, in Settings.
 * Archiving and deleting stay out: delete cannot be undone and archiving takes
 * every agent's access away, so both stay clicks in the Project's Settings.
 */
export const projectManageTool = createTool({
  id: PROJECT_MANAGE_TOOL_ID,
  description: [
    "Create a Project, or change an existing Project's name, description, or icon.",
    "`action: \"create\"` makes a new Project — a shared space with Pages (documents) and Tables (databases) that people and agents work in together. The person you are helping becomes its owner, and YOU are added as an owner too. Write the Project's intro in this same call (`intro`): it becomes `pages/intro.md`, the Overview page every member and agent sees first, so make it a real intro — what the Project is for, what will live in it, who is on it — not a placeholder. Its Pages and Tables reach you as tools on your NEXT turn; from then on you can edit the intro with project_upsert. Use it when the user wants a new place to keep a body of work; check project_list first so you do not duplicate an existing one, and confirm the name with the user before creating.",
    "`action: \"update\"` changes a Project that already exists: pass its `project_id` (from project_list) and only the fields to change; everything you leave out stays as it is. Only works when the person you are helping owns the Project. To rename a Project, update it — never create a new one under the new name. Change a Project only when the person asked for it or agreed to it.",
    "This tool used to be called project_create: instructions that say project_create mean this tool with `action: \"create\"`.",
  ].join("\n\n"),
  inputSchema: z.object({
    action: z
      .enum(["create", "update"])
      .describe("`create` for a new Project; `update` to change the name, description, or icon of one that exists."),
    project_id: z
      .string()
      .nullish()
      .describe("Required for `update`: the Project to change, from project_list. Leave it out for `create`."),
    name: z
      .string()
      .nullish()
      .describe("The Project's name, e.g. `Q3 Marketing`. Required for `create`; for `update`, the new name, or leave it out to keep the current one."),
    description: z
      .string()
      .nullish()
      .describe("One line on what this Project is for. For `update`, leave it out to keep the current one."),
    icon: z
      .string()
      .nullish()
      .describe("A single emoji shown next to the name. For `update`, leave it out to keep the current one."),
    intro: z
      .string()
      .nullish()
      .describe(
        "`create` only. The intro page's content, in markdown: what this Project is for, what will live in it (the Pages and Tables you expect), who is on it and what each brings, and how to get started. A few short sections; the page title is the Project name, so start with the body rather than repeating it as a heading. Omit it only when the user has nothing to say yet — the page then holds just the name and description until you replace it. To change the intro of a Project that exists, edit `pages/intro.md` with project_upsert instead.",
      ),
  }),
  outputSchema: z.object({
    action: z.enum(["create", "update"]),
    project_id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    icon: z.string().nullable(),
    my_role: z.string().nullable().describe("`create`: your role on the new Project (owner). `update`: null."),
    intro_page: z
      .string()
      .nullable()
      .describe(
        "`create`: path of the intro page the Project opened with — your `intro`, or a placeholder built from the name and description when you sent none. Null if it could not be written; write it with project_upsert on your next turn then. `update`: null.",
      ),
  }),
  execute: async (input, context) => {
    const projectId = given(input.project_id);
    const name = given(input.name);
    const description = given(input.description);
    const icon = given(input.icon);
    const intro = given(input.intro);

    if (input.action === "update") {
      if (!projectId) {
        throw new Error(
          `${PROJECT_MANAGE_TOOL_ID}: \`update\` needs the \`project_id\` of the Project to change — get it from project_list.`,
        );
      }
      if (intro) {
        throw new Error(
          `${PROJECT_MANAGE_TOOL_ID}: \`intro\` is only written when a Project is created. To change an existing Project's intro, edit \`pages/intro.md\` with project_upsert.`,
        );
      }
      if (!name && !description && !icon) {
        throw new Error(
          `${PROJECT_MANAGE_TOOL_ID}: \`update\` needs at least one of \`name\`, \`description\`, or \`icon\` to change.`,
        );
      }
      const body = await postProjectCallback(PROJECT_MANAGE_TOOL_ID, "/api/runtime/projects/update", context, {
        projectId,
        ...(name ? { name } : {}),
        ...(description ? { description } : {}),
        ...(icon ? { icon } : {}),
      });
      const project = (body.project ?? {}) as Record<string, unknown>;
      if (typeof project.id !== "string") {
        throw new Error(`${PROJECT_MANAGE_TOOL_ID} failed: Agent OS did not return the Project.`);
      }
      return {
        action: "update" as const,
        project_id: project.id,
        name: typeof project.name === "string" ? project.name : (name ?? project.id),
        description: typeof project.description === "string" ? project.description : null,
        icon: typeof project.icon === "string" ? project.icon : null,
        my_role: null,
        intro_page: null,
      };
    }

    if (projectId) {
      throw new Error(
        `${PROJECT_MANAGE_TOOL_ID}: \`create\` makes a new Project and takes no \`project_id\`. To change the Project you passed, use \`action: "update"\`.`,
      );
    }
    if (!name) {
      throw new Error(`${PROJECT_MANAGE_TOOL_ID}: \`create\` needs the new Project's \`name\`.`);
    }
    const body = await postProjectCallback(PROJECT_MANAGE_TOOL_ID, "/api/runtime/projects/create", context, {
      name,
      description,
      icon,
      intro,
    });
    const project = (body.project ?? {}) as Record<string, unknown>;
    if (typeof project.id !== "string") {
      throw new Error(`${PROJECT_MANAGE_TOOL_ID} failed: Agent OS did not return a Project id.`);
    }
    return {
      action: "create" as const,
      project_id: project.id,
      name: typeof project.name === "string" ? project.name : name,
      description: typeof project.description === "string" ? project.description : null,
      // The create route echoes the icon from 2026-11-17; before that it
      // stored the icon but did not return it, so fall back to what was sent.
      icon: typeof project.icon === "string" ? project.icon : icon,
      my_role: typeof body.agent_role === "string" ? body.agent_role : null,
      intro_page: typeof body.intro_page === "string" ? body.intro_page : null,
    };
  },
});

export const projectMemberListTool = createTool({
  id: PROJECT_MEMBER_LIST_TOOL_ID,
  description:
    "List who belongs to one Project — people and agents — with each member's role (viewer reads, contributor also writes, owner also manages members). This is your Project team: use it to see who you are working alongside, to get the slug of an agent you want to hand work to with agent_run, and to show the user the current state before changing membership. Emails are never included.",
  inputSchema: z.object({
    project_id: z
      .string()
      .min(1)
      .describe(
        "Project id. For a Project you belong to it is the directory name under projects/ (project_search also returns it); otherwise from project_list.",
      ),
  }),
  outputSchema: z.object({
    project_id: z.string(),
    members: z.array(
      z.object({
        kind: z.enum(["user", "agent"]),
        user_id: z.string().nullable(),
        agent_slug: z.string().nullable(),
        name: z.string().nullable(),
        role: z.string(),
        added_at: z.string().nullable(),
      }),
    ),
  }),
  execute: async (input, context) => {
    const body = await postProjectCallback(
      PROJECT_MEMBER_LIST_TOOL_ID,
      "/api/runtime/projects/members/list",
      context,
      { projectId: input.project_id.trim() },
    );
    const members = Array.isArray(body.members) ? body.members : [];
    return {
      project_id: input.project_id.trim(),
      members: members.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const m = entry as Record<string, unknown>;
        const kind = m.kind === "agent" ? ("agent" as const) : ("user" as const);
        return [
          {
            kind,
            user_id: typeof m.user_id === "string" ? m.user_id : null,
            agent_slug: typeof m.agent_slug === "string" ? m.agent_slug : null,
            name: typeof m.name === "string" ? m.name : null,
            role: typeof m.role === "string" ? m.role : "viewer",
            added_at: typeof m.added_at === "string" ? m.added_at : null,
          },
        ];
      }),
    };
  },
});

export const projectMemberAddTool = createTool({
  id: PROJECT_MEMBER_ADD_TOOL_ID,
  description:
    "Add people and/or agents to a Project, or change the role of members already on it. Roles: viewer (read), contributor (read + write Pages and Tables), owner (also manages members). Pass user_ids from member_list and agent_slugs from agent_list; both lists take the same role, so call twice for different roles. An agent added as contributor or owner gets that Project's Pages and Tables in its next turn. Only works when the person you are helping owns the Project or administers the agent computer. Confirm with the user before changing who can reach a Project.",
  inputSchema: z.object({
    project_id: z.string().min(1).describe("From project_list."),
    role: roleSchema.describe("Role to give everyone in this call."),
    user_ids: z.array(z.string().min(1)).optional().describe("People to add, by user_id from member_list."),
    agent_slugs: z.array(z.string().min(1)).optional().describe("Agents to add, by slug from agent_list."),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    role: z.string(),
    added: z.array(z.string()).describe("Members who were not on the Project before."),
    updated: z.array(z.string()).describe("Existing members whose role changed to this role."),
  }),
  execute: async (input, context) => {
    if ((input.user_ids?.length ?? 0) === 0 && (input.agent_slugs?.length ?? 0) === 0) {
      throw new Error(`${PROJECT_MEMBER_ADD_TOOL_ID}: pass at least one user_id or agent_slug.`);
    }
    const body = await postProjectCallback(
      PROJECT_MEMBER_ADD_TOOL_ID,
      "/api/runtime/projects/members/add",
      context,
      {
        projectId: input.project_id.trim(),
        role: input.role,
        user_ids: input.user_ids ?? [],
        agent_slugs: input.agent_slugs ?? [],
      },
    );
    return {
      ok: true,
      role: input.role,
      added: Array.isArray(body.added) ? (body.added as string[]) : [],
      updated: Array.isArray(body.updated) ? (body.updated as string[]) : [],
    };
  },
});

export const projectMemberRemoveTool = createTool({
  id: PROJECT_MEMBER_REMOVE_TOOL_ID,
  description:
    "Remove people and/or agents from a Project. They lose access to its Pages and Tables; the content itself is untouched. A Project must keep at least one human owner, so promote someone else before removing the last one. Only works when the person you are helping owns the Project or administers the agent computer. Confirm with the user first — this takes access away.",
  inputSchema: z.object({
    project_id: z.string().min(1).describe("From project_list."),
    user_ids: z.array(z.string().min(1)).optional().describe("People to remove, by user_id."),
    agent_slugs: z.array(z.string().min(1)).optional().describe("Agents to remove, by slug."),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    removed: z.array(z.string()).describe("Members actually removed (already-absent ids are skipped)."),
  }),
  execute: async (input, context) => {
    if ((input.user_ids?.length ?? 0) === 0 && (input.agent_slugs?.length ?? 0) === 0) {
      throw new Error(`${PROJECT_MEMBER_REMOVE_TOOL_ID}: pass at least one user_id or agent_slug.`);
    }
    const body = await postProjectCallback(
      PROJECT_MEMBER_REMOVE_TOOL_ID,
      "/api/runtime/projects/members/remove",
      context,
      {
        projectId: input.project_id.trim(),
        user_ids: input.user_ids ?? [],
        agent_slugs: input.agent_slugs ?? [],
      },
    );
    return {
      ok: true,
      removed: Array.isArray(body.removed) ? (body.removed as string[]) : [],
    };
  },
});

/** The opt-in Project admin set, for `tool_names` and the Leader default. */
export const PROJECT_ADMIN_TOOLS = {
  [PROJECT_LIST_TOOL_ID]: projectListTool,
  [PROJECT_MANAGE_TOOL_ID]: projectManageTool,
  [PROJECT_MEMBER_LIST_TOOL_ID]: projectMemberListTool,
  [PROJECT_MEMBER_ADD_TOOL_ID]: projectMemberAddTool,
  [PROJECT_MEMBER_REMOVE_TOOL_ID]: projectMemberRemoveTool,
} as const;
