/**
 * `task_manage` — one agent-facing tool for an agent's **tasks**: work it
 * runs by itself, once or on a repeating schedule (list, create, update,
 * pause, resume, delete).
 *
 * A task is a `task_tickets` row assigned to an agent with a `cron` and/or
 * `start_at` (docs/tasks.md), the same rows the Tasks tab in each agent's chat
 * lists. Since 2026-12-10 there is one kind of task: none belongs to a Project
 * any more. This is a focused front for the `/api/runtime/tasks/*` routes —
 * the acting human's authorization, their task visibility, the "may the person
 * in the chat run this agent?" check on create — without the ticket fields an
 * agent's task doesn't need (priority, people assignees), plus **delete**,
 * which the control plane allows only for an agent's scheduled ticket, and only
 * for its creator or an agent computer admin. A task for a person is
 * `task_assign` ([`task-assign.ts`](./task-assign.ts)), on the same rows.
 *
 * Where a run's result goes is part of the instructions, not a setting
 * (`RESULT_PLACE_LINE`): the agent that creates the task writes the place in,
 * and the run posts there with `group_post` or `project_chat_post`.
 *
 * Two scopes, one id:
 *
 *  - **own** (`ownTaskManageTool(slug)`) — auto-attached to every agent at
 *    build (agents.ts → tools.ts `defaultTaskTools`), no `tool_names` entry. It reaches only
 *    tasks that run the agent it was built for: the slug is fixed at build,
 *    and update/pause/resume/delete send `ownTaskOnly` so the control plane
 *    refuses another agent's ticket. Create/update/resume also need the
 *    person behind the turn (`personIsBehind`): their chat, or a mention they
 *    typed in a group or discussion. A task's own run, or a mention another
 *    agent wrote, cannot add or re-arm tasks, so content an agent reads
 *    unattended cannot leave a recurring run behind — in itself or, by
 *    mentioning it, in another agent.
 *  - **any** (`scheduleManageTool`) — the catalog tool. Every member's
 *    Project Manager carries it by slug (`defaultTaskTools`); any other agent
 *    only when attached explicitly. Reaches any agent the person in the chat
 *    may run; replaces the own-scope tool wherever it applies.
 *
 * One tool with an `action` rather than six: the operations share every
 * argument and the model picks the right one more reliably from a single
 * description. The input is a flat object (not a discriminated union) so it
 * serializes to a plain JSON schema every model provider accepts; `execute`
 * enforces the per-action required fields with actionable errors.
 *
 * Descriptions are agent-visible: product terms only (task, group, Project,
 * agent computer), never the framework or provider (AGENTS.md).
 *
 * Named `task_manage` since runtime 0.149.0 (was `schedule_manage`, shipped in
 * 0.148.0 and attached to no agent); the old id resolves through
 * tool-id-aliases.ts.
 */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { readRunSurface } from "../agent-request-context.js";
import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { currentAgentSlug } from "./agent-admin.js";

export const TASK_MANAGE_TOOL_ID = "task_manage";

const actionSchema = z.enum(["list", "create", "update", "pause", "resume", "delete"]);

const taskSchema = z.object({
  task_id: z.string(),
  title: z.string(),
  instructions: z.string().nullable(),
  agent_slug: z.string().nullable(),
  cron: z.string().nullable().describe("5-field repeat schedule in UTC; null for a one-time run."),
  next_run_at: z.string().nullable().describe("ISO-8601 time of the next run, if any."),
  paused: z.boolean().describe("True when the task is paused or stopped and will not run."),
  status: z.string(),
  last_run_at: z.string().nullable(),
  last_run_status: z.string().nullable(),
  last_run_error: z.string().nullable(),
});

type Task = z.infer<typeof taskSchema>;

const TIMES_LINE =
  "Times are ISO-8601; cron is 5-field and evaluated in UTC — convert the user's local time first, e.g. 09:00 in Tokyo (UTC+9) is `0 0 * * *`.";

/**
 * Where a run's result goes. The run starts a fresh thread with only the
 * instructions, so the place has to be written there, by the agent that knows
 * where the task was asked for (docs/tasks.md, "Where a result is posted").
 */
export const RESULT_PLACE_LINE =
  "Where the result goes: every run's result stays with the task (its activity and the run's own chat) and the task's creator is notified. To post it where people meet as well, say so in `instructions`, naming the place and the tool: a group by its slug with `group_post`, or a Project's chat by its project_id with `project_chat_post`. A task asked for in a group or in a Project's chat posts back there unless the person says otherwise, so write that in; asked for in a direct chat, nothing needs adding. The agent that runs the task must be able to post there: added to that group, or a member of that Project.";

async function post(
  path: string,
  context: unknown,
  agentSlug: string | null,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) {
    throw new Error(
      `${TASK_MANAGE_TOOL_ID}: this agent computer's tasks are managed centrally and it has no route to them. Ask an administrator to redeploy the agent computer.`,
    );
  }
  const raw = (context as { requestContext?: { get?: (k: string) => unknown } })?.requestContext?.get?.(
    "user_id",
  );
  const actingUserId = typeof raw === "string" ? raw.trim() : "";
  if (!actingUserId) {
    throw new Error(
      `${TASK_MANAGE_TOOL_ID}: only available from an authenticated chat (the agent computer checks who is asking before changing a task).`,
    );
  }

  const res = await callAgentOsApi(`${env.agentOsApiUrl}${path}`, env.gatewaySecret, {
    tenantId: env.tenantId,
    actingUserId,
    agentSlug,
    ...payload,
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    const detail =
      body && typeof body.error === "string"
        ? body.error
        : `HTTP ${res.status} — this agent computer may not support managing tasks from chat yet.`;
    throw new Error(`${TASK_MANAGE_TOOL_ID} failed: ${detail}`);
  }
  return body;
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function toTask(entry: unknown, fallbackAgentSlug: string | null): Task | null {
  if (!entry || typeof entry !== "object") return null;
  const t = entry as Record<string, unknown>;
  if (typeof t.ticket_id !== "string") return null;
  const status = str(t.status) ?? "backlog";
  return {
    task_id: t.ticket_id,
    title: str(t.title) ?? "",
    instructions: str(t.description),
    agent_slug: str(t.assignee_agent_slug) ?? fallbackAgentSlug,
    cron: str(t.cron),
    next_run_at: str(t.start_at),
    paused: status !== "in_progress",
    status,
    last_run_at: str(t.last_run_at),
    last_run_status: str(t.run_status),
    last_run_error: str(t.last_run_error),
  };
}

function requireId(action: string, id: string | undefined): string {
  const trimmed = id?.trim();
  if (!trimmed) {
    throw new Error(
      `${TASK_MANAGE_TOOL_ID}: \`${action}\` needs task_id — call it with action \`list\` first to find it.`,
    );
  }
  return trimmed;
}

/** Map the ticket the create/update routes return (list-route field names) to the task shape. */
function changed(body: Record<string, unknown>, agentSlug: string | null): Task[] {
  const task = toTask(body.ticket, agentSlug);
  if (!task) {
    throw new Error(`${TASK_MANAGE_TOOL_ID} failed: Agent OS did not return a task id.`);
  }
  return [task];
}

/** Actions that add a run or re-arm one — the own-scope tool needs the person behind the turn for these. */
const ARMING_ACTIONS: ReadonlySet<string> = new Set(["create", "update", "resume"]);

/**
 * Is a person behind this turn? Their own chat (web or a messaging channel),
 * or a mention they typed in a group or discussion — the control plane stamps
 * `mention_author: "person"` on those runs (src/lib/discussion/mention-chain.ts
 * `mentionAuthor`). Not a task's own run, and not a mention another agent
 * wrote; an older control plane stamps nothing, which reads as not a person.
 */
function personIsBehind(context: unknown): boolean {
  const requestContext = (context as { requestContext?: { get?: (key: string) => unknown } } | undefined)
    ?.requestContext;
  const surface = readRunSurface(requestContext);
  if (surface === "web" || surface === "channel") return true;
  return surface === "background" && requestContext?.get?.("mention_author") === "person";
}

const commonFields = {
  action: actionSchema,
  task_id: z
    .string()
    .optional()
    .describe("Required for update / pause / resume / delete. From action `list`."),
  title: z
    .string()
    .optional()
    .describe("Short name for the task, e.g. `Weekly sales summary`. Required for `create`."),
  instructions: z
    .string()
    .optional()
    .describe(
      "What the agent should do on each run — written as a self-contained prompt, since the run starts a fresh thread with no memory of this chat. Required for `create`.",
    ),
  cron: z
    .string()
    .nullable()
    .optional()
    .describe(
      "5-field cron in UTC for a repeating task, e.g. `0 9 * * 1-5` (weekdays 09:00 UTC). On `update`, null makes it a one-time run.",
    ),
  start_at: z
    .string()
    .optional()
    .describe(
      "ISO-8601 time of the (first) run, e.g. `2026-11-01T09:00:00Z`. Omit with a cron to start at the next occurrence. Alone (no cron) it is a one-time run.",
    ),
  limit: z.number().int().positive().optional().describe("For `list`: max tasks (default 50, cap 100)."),
};

const anyAgentFields = {
  agent_slug: z
    .string()
    .optional()
    .describe(
      "For `list` / `create`: the agent to list or give the task to (from agent_list). Defaults to you, the agent running this tool.",
    ),
  all_agents: z
    .boolean()
    .optional()
    .describe("For `list`: every agent's tasks the person you are helping can see."),
};

const outputSchema = z.object({
  action: actionSchema,
  tasks: z
    .array(taskSchema)
    .describe("For `list`: the tasks. Otherwise: the one task that changed (empty after `delete`)."),
  deleted: z.boolean().optional(),
  truncated: z.boolean().optional().describe("For `list`: true when more tasks matched."),
});

type Input = {
  action: z.infer<typeof actionSchema>;
  task_id?: string;
  agent_slug?: string;
  all_agents?: boolean;
  title?: string;
  instructions?: string;
  cron?: string | null;
  start_at?: string;
  limit?: number;
};

/**
 * Shared execute. `ownerSlug` set = own scope: every call is pinned to that
 * agent, the control plane checks single-task actions against it, and arming
 * actions need a live conversation. Unset = any agent the person may run.
 */
async function execute(
  input: Input,
  context: unknown,
  ownerSlug: string | null,
): Promise<z.infer<typeof outputSchema>> {
  const own = ownerSlug !== null;
  const callerSlug = ownerSlug ?? currentAgentSlug(context) ?? null;
  const action = input.action;

  if (own && ARMING_ACTIONS.has(action) && !personIsBehind(context)) {
    throw new Error(
      `${TASK_MANAGE_TOOL_ID}: \`${action}\` needs a person behind the request — their chat with you, or a mention they wrote — and this run has neither (a task's own run, or a mention another agent wrote). Do not retry — ask the person to set it up with you directly.`,
    );
  }

  if (action === "list") {
    const agentSlug = own ? undefined : input.agent_slug?.trim();
    const body = await post("/api/runtime/tasks/list", context, callerSlug, {
      scheduledOnly: true,
      limit: input.limit ?? 50,
      ...(!own && input.all_agents
        ? {}
        : agentSlug
          ? { assigneeAgentSlug: agentSlug }
          : { assignedToMe: true }),
    });
    const tickets = Array.isArray(body.tickets) ? body.tickets : [];
    return {
      action,
      tasks: tickets.flatMap((entry) => {
        const task = toTask(entry, null);
        return task ? [task] : [];
      }),
      truncated: body.truncated === true,
    };
  }

  if (action === "create") {
    const title = input.title?.trim();
    const instructions = input.instructions?.trim();
    const cron = input.cron?.trim() || undefined;
    const startAt = input.start_at?.trim() || undefined;
    if (!title || !instructions) {
      throw new Error(`${TASK_MANAGE_TOOL_ID}: \`create\` needs both title and instructions.`);
    }
    if (!cron && !startAt) {
      throw new Error(
        `${TASK_MANAGE_TOOL_ID}: \`create\` needs a cron (repeating) and/or start_at (one-time or first run).`,
      );
    }
    const agentSlug = (own ? null : input.agent_slug?.trim()) || callerSlug;
    if (!agentSlug) {
      throw new Error(
        `${TASK_MANAGE_TOOL_ID}: could not tell which agent the task is for — pass agent_slug.`,
      );
    }
    const body = await post("/api/runtime/tasks/create", context, callerSlug, {
      title,
      description: instructions,
      status: "in_progress",
      agent_slugs: [agentSlug],
      user_ids: [],
      ...(startAt ? { start_at: startAt } : {}),
      ...(cron ? { cron } : {}),
    });
    return { action, tasks: changed(body, agentSlug) };
  }

  const taskId = requireId(action, input.task_id);
  const scope = own ? { ownTaskOnly: true } : {};

  if (action === "delete") {
    await post("/api/runtime/tasks/delete", context, callerSlug, { ticketId: taskId, ...scope });
    return { action, tasks: [], deleted: true };
  }

  // `in_progress` is the run gate: `backlog` pauses a task and moving it back
  // resumes it. On resume the update route re-seeds a next run that passed
  // while paused, so a repeating task picks up at its next occurrence instead
  // of firing a catch-up run.
  const patch: Record<string, unknown> =
    action === "pause"
      ? { status: "backlog" }
      : action === "resume"
        ? { status: "in_progress" }
        : {};
  if (action === "update") {
    if (input.title !== undefined) patch.title = input.title;
    if (input.instructions !== undefined) patch.description = input.instructions;
    if (input.cron !== undefined) patch.cron = input.cron?.trim() || null;
    if (input.start_at !== undefined) patch.start_at = input.start_at.trim() || null;
    if (Object.keys(patch).length === 0) {
      throw new Error(
        `${TASK_MANAGE_TOOL_ID}: \`update\` needs at least one of title, instructions, cron, start_at.`,
      );
    }
  }
  const body = await post("/api/runtime/tasks/update", context, callerSlug, {
    ...patch,
    ...scope,
    ticketId: taskId,
  });
  return { action, tasks: changed(body, null) };
}

/** The catalog tool: tasks for any agent the person in the chat may run. */
export const scheduleManageTool = createTool({
  id: TASK_MANAGE_TOOL_ID,
  description: [
    "Manage tasks for any agent the person you are helping may run. A task is work an agent does by itself — once at a set time, or on a repeating schedule — each run starting a fresh thread with `instructions` as its prompt. Tasks are listed in the Tasks tab of that agent's chat and in the Tasks tab at HQ.",
    "Actions: `list` (your own tasks by default; pass agent_slug for another agent's, or all_agents: true), `create` (needs title, instructions, and cron and/or start_at; agent_slug picks the agent, default you), `update` (change title, instructions, cron, or start_at of task_id), `pause` / `resume` (stop or restart a task without losing it), `delete` (remove it permanently).",
    TIMES_LINE,
    RESULT_PLACE_LINE,
    "IMPORTANT: a task makes an agent act on its own, unattended. Confirm the instructions, the timing, and the agent with the user before `create` or `update`, and confirm before `delete`. Only agents the person you are helping may run can be given a task; deleting needs that person to have created the task or to administer the agent computer.",
  ].join(" "),
  inputSchema: z.object({ ...commonFields, ...anyAgentFields }),
  outputSchema,
  execute: (input, context) => execute(input, context, null),
});

/**
 * The own-scope tool for one agent — every agent but a Project Manager gets
 * one at build (tools.ts `defaultTaskTools`). Built per agent so the slug is fixed here rather
 * than read from the call: a delegated subagent manages its own tasks, never
 * its caller's.
 */
export function ownTaskManageTool(agentSlug: string) {
  return createTool({
    id: TASK_MANAGE_TOOL_ID,
    description: [
      "Manage your own tasks. A task is work you do by yourself — once at a set time, or on a repeating schedule — each run starting a fresh thread with `instructions` as its prompt. Use it when someone asks you to do something later or regularly (\"every weekday at 9, check …\", \"next Friday, summarize …\"). Your tasks are listed in the Tasks tab of your chat.",
      "Only your own tasks: to give a different agent a task, the person can ask that agent in its own chat, or ask their Project Manager.",
      "Actions: `list`, `create` (needs title, instructions, and cron and/or start_at), `update` (change title, instructions, cron, or start_at of task_id), `pause` / `resume` (stop or restart a task without losing it), `delete` (remove it permanently).",
      TIMES_LINE,
      RESULT_PLACE_LINE,
      "IMPORTANT: a task makes you act on your own, unattended, with nobody there to answer a question. Confirm the instructions and the timing with the person before `create` or `update`, and confirm before `delete`. Creating, changing, or resuming a task needs that person behind the request — their chat with you, or a mention they wrote in a group or discussion; during a task's own run, or when another agent's message woke you, it is refused. Deleting needs that person to have created the task or to administer the agent computer.",
    ].join(" "),
    inputSchema: z.object(commonFields),
    outputSchema,
    execute: (input, context) => execute(input, context, agentSlug),
  });
}

/** The catalog entry — attached per agent from the tool catalog. */
export const SCHEDULE_TOOLS = {
  [TASK_MANAGE_TOOL_ID]: scheduleManageTool,
} as const;
