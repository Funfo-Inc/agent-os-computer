/**
 * `task_assign` — give a task to a person, and follow it up (docs/tasks.md,
 * "Tasks for people"). Since runtime 0.387.0.
 *
 * A task is one kind (`task_tickets`): work an agent runs by itself is
 * `task_manage` (./schedules.ts); a task with a person is this tool. It
 * replaced the four `project_task_*` tools, which reached the same rows with
 * a board's vocabulary (ids, priority, a comment thread to read); their ids,
 * and the pre-0.149.0 `task_*` ones, resolve here through tool-id-aliases.ts.
 *
 * Every member's Project Manager carries it by slug (tools.ts
 * `projectManagerTools`), with no `tool_names` entry, so the managers seeded
 * before it get it with the image. Any other agent only when attached.
 *
 * One tool with an `action`, for the reason `task_manage` has one: the
 * actions share their arguments and a single description picks better. The
 * person is a NAME, as the agent heard it: the control plane matches it to a
 * member (src/lib/tasks/person-match.ts) and answers with the candidates when
 * it is ambiguous, so the model never carries a user id it cannot verify.
 *
 * What a person sees: the task in the Tasks tab at HQ, an Inbox notice and an
 * email when it is given to them, and the thread. Only they and the person
 * who asked can open it (`canAccessTicket`). The due date is the ticket's
 * `start_at`: the scheduler only runs agents' tickets, so on a task for people
 * it is just a date.
 *
 * Authorization is the acting person's, per call, on the control plane — the
 * same `/api/runtime/tasks/*` routes, with `peopleOnly` so an agent's task is
 * never re-assigned through here. Assessment-guarded (tools.ts): a test turn
 * must not give a real colleague a task.
 *
 * Descriptions are agent-visible: product terms only (task, member, agent
 * computer), never the framework or provider (AGENTS.md).
 */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { currentAgentSlug } from "./agent-admin.js";

export const TASK_ASSIGN_TOOL_ID = "task_assign";

const actionSchema = z.enum(["assign", "list", "update", "remind"]);
const statusSchema = z.enum(["open", "in_progress", "done"]);

/** The tool's three words for the board's three statuses. */
const TO_TICKET_STATUS = { open: "backlog", in_progress: "in_progress", done: "done" } as const;
const FROM_TICKET_STATUS: Record<string, z.infer<typeof statusSchema>> = {
  backlog: "open",
  todo: "in_progress",
  blocked: "open",
  in_progress: "in_progress",
  done: "done",
};

const taskSchema = z.object({
  task_id: z.string(),
  title: z.string(),
  details: z.string().nullable(),
  status: statusSchema,
  people: z
    .array(z.string().nullable())
    .describe("Who the task is with, by name. null for a member whose name is unknown."),
  requested_by: z.string().nullable().describe("Who asked for it, by name."),
  requested_by_you: z.boolean().describe("True when the person you are helping asked for it."),
  assigned_to_you: z.boolean().describe("True when it is with the person you are helping."),
  due_at: z.string().nullable().describe("ISO-8601, UTC."),
  updated_at: z.string().nullable(),
});

type Task = z.infer<typeof taskSchema>;

const TIMES_LINE =
  "`due_at` is ISO-8601 in UTC — convert the person's local time first, e.g. 18:00 on 12 December in Tokyo (UTC+9) is `2026-12-12T09:00:00Z`; a date alone means the end of that day where they are.";

const inputSchema = z.object({
  action: actionSchema,
  task_id: z
    .string()
    .optional()
    .describe("For update / remind: from `list`, or from an earlier `assign`."),
  person: z
    .string()
    .optional()
    .describe(
      "For assign / update: who does it — a member's name as they are called (as member_list shows it), or their user_id when two share a name. On assign, leave it out for a to-do of the person you are helping.",
    ),
  title: z.string().optional().describe("For assign (required) / update: a short name, e.g. `Send the November invoices`."),
  details: z
    .string()
    .optional()
    .describe(
      "For assign / update: what is needed, written for the person who will do it — they read it on its own, without this chat.",
    ),
  due_at: z.string().nullable().optional().describe(`For assign / update: when it is due. On update, null clears it. ${TIMES_LINE}`),
  status: statusSchema
    .optional()
    .describe("For update: `done` when it is finished, `in_progress` when work has started, `open` to reopen."),
  message: z
    .string()
    .optional()
    .describe("For remind (required): what to tell them, short, in the language they read."),
  show: z
    .enum(["all", "for_me", "waiting_on_others"])
    .optional()
    .describe(
      "For list: `for_me` = tasks given to the person you are helping, `waiting_on_others` = tasks they gave someone else; default both.",
    ),
  include_done: z.boolean().optional().describe("For list: also the finished ones."),
  limit: z.number().int().positive().optional().describe("For list: max tasks (default 25, cap 100)."),
});

const outputSchema = z.object({
  action: actionSchema,
  tasks: z.array(taskSchema).describe("For list: the tasks. Otherwise: the one task, as it now stands."),
  reminded: z.array(z.string().nullable()).optional().describe("For remind: who the reminder reached."),
  truncated: z.boolean().optional(),
});

type Input = z.infer<typeof inputSchema>;

async function post(
  path: string,
  context: unknown,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) {
    throw new Error(
      `${TASK_ASSIGN_TOOL_ID}: this agent computer's tasks are managed centrally and it has no route to them. Ask an administrator to redeploy the agent computer.`,
    );
  }
  const raw = (context as { requestContext?: { get?: (k: string) => unknown } })?.requestContext?.get?.(
    "user_id",
  );
  const actingUserId = typeof raw === "string" ? raw.trim() : "";
  if (!actingUserId) {
    throw new Error(
      `${TASK_ASSIGN_TOOL_ID}: only available in a chat with a member of this agent computer — the task is given on their behalf.`,
    );
  }
  const res = await callAgentOsApi(`${env.agentOsApiUrl}${path}`, env.gatewaySecret, {
    tenantId: env.tenantId,
    actingUserId,
    agentSlug: currentAgentSlug(context),
    ...payload,
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    const detail =
      body && typeof body.error === "string"
        ? body.error
        : `HTTP ${res.status} — this agent computer may not support tasks for people yet.`;
    throw new Error(`${TASK_ASSIGN_TOOL_ID} failed: ${detail}`);
  }
  return body;
}

const str = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

/** A ticket from any of the routes, in the tool's words. */
function toTask(entry: unknown): Task | null {
  if (!entry || typeof entry !== "object") return null;
  const t = entry as Record<string, unknown>;
  if (typeof t.ticket_id !== "string") return null;
  return {
    task_id: t.ticket_id,
    title: str(t.title) ?? "",
    details: str(t.description),
    status: FROM_TICKET_STATUS[str(t.status) ?? "backlog"] ?? "open",
    people: Array.isArray(t.people) ? t.people.map((name) => str(name)) : [],
    requested_by: str(t.created_by_name),
    requested_by_you: t.created_by_me === true,
    assigned_to_you: t.assigned_to_me === true,
    due_at: str(t.start_at),
    updated_at: str(t.updated_at),
  };
}

function one(body: Record<string, unknown>): Task[] {
  const task = toTask(body.ticket);
  if (!task) throw new Error(`${TASK_ASSIGN_TOOL_ID}: the task was saved, but the answer had no task in it.`);
  return [task];
}

function requireId(action: string, id: string | undefined): string {
  const taskId = id?.trim();
  if (!taskId) {
    throw new Error(`${TASK_ASSIGN_TOOL_ID}: \`${action}\` needs task_id — get it from action \`list\`.`);
  }
  return taskId;
}

export async function executeTaskAssign(input: Input, context: unknown): Promise<z.infer<typeof outputSchema>> {
  const { action } = input;

  if (action === "list") {
    const body = await post("/api/runtime/tasks/list", context, {
      peopleOnly: true,
      openOnly: input.include_done !== true,
      ...(input.show && input.show !== "all" ? { show: input.show } : {}),
      limit: input.limit ?? 25,
    });
    const tickets = Array.isArray(body.tickets) ? body.tickets : [];
    return {
      action,
      tasks: tickets.flatMap((entry) => {
        const task = toTask(entry);
        return task ? [task] : [];
      }),
      truncated: body.truncated === true,
    };
  }

  if (action === "assign") {
    const title = input.title?.trim();
    if (!title) throw new Error(`${TASK_ASSIGN_TOOL_ID}: \`assign\` needs a title.`);
    const person = input.person?.trim();
    const dueAt = input.due_at?.trim();
    const body = await post("/api/runtime/tasks/create", context, {
      title,
      ...(input.details?.trim() ? { description: input.details.trim() } : {}),
      // No person: the route makes it the asking person's own to-do.
      ...(person ? { people: [person] } : {}),
      agent_slugs: [],
      ...(dueAt ? { start_at: dueAt } : {}),
      ...(input.status ? { status: TO_TICKET_STATUS[input.status] } : {}),
    });
    return { action, tasks: one(body) };
  }

  const taskId = requireId(action, input.task_id);

  if (action === "remind") {
    const message = input.message?.trim();
    if (!message) throw new Error(`${TASK_ASSIGN_TOOL_ID}: \`remind\` needs a message.`);
    const body = await post("/api/runtime/tasks/remind", context, { ticketId: taskId, message });
    // The reminder changes nothing on the task itself; list shows it again.
    const reminded = Array.isArray(body.reminded) ? body.reminded.map((name) => str(name)) : [];
    return { action, tasks: [], reminded };
  }

  const patch: Record<string, unknown> = {};
  if (input.title !== undefined) patch.title = input.title;
  if (input.details !== undefined) patch.description = input.details;
  if (input.due_at !== undefined) patch.start_at = input.due_at?.trim() || null;
  if (input.status !== undefined) patch.status = TO_TICKET_STATUS[input.status];
  if (input.person !== undefined) {
    const person = input.person.trim();
    if (!person) throw new Error(`${TASK_ASSIGN_TOOL_ID}: \`person\` cannot be empty — name who does it.`);
    patch.people = [person];
  }
  if (Object.keys(patch).length === 0) {
    throw new Error(
      `${TASK_ASSIGN_TOOL_ID}: \`update\` needs at least one of title, details, due_at, status, person.`,
    );
  }
  const body = await post("/api/runtime/tasks/update", context, {
    ...patch,
    ticketId: taskId,
    peopleOnly: true,
  });
  return { action, tasks: one(body) };
}

export const taskAssignTool = createTool({
  id: TASK_ASSIGN_TOOL_ID,
  description: [
    "Give a task to a person on this agent computer, and follow it up. A task for a person is a to-do between people: it shows in their Tasks tab at HQ, they get an Inbox notice and an email, and only they and the person you are helping (who asked for it) can open it. Work an agent does by itself, once or on a schedule, is `task_manage`, not this.",
    "Actions: `assign` (needs title; `person` is who does it — leave it out for the person's own to-do; add details and due_at), `list` (open tasks the person asked for or was given; `show`: for_me or waiting_on_others), `update` (task_id; change title, details, due_at, person, or status — `done` when it is finished), `remind` (task_id and message: a nudge in the task's thread that reaches the people it is with).",
    "`person` is a member's name as they are called, or their user_id from member_list. If the name matches several members, or nobody, the answer says who the members are: ask the person you are helping which one they mean, never guess.",
    TIMES_LINE,
    "IMPORTANT: assigning, giving a task to someone else, and reminding all notify a real colleague. Confirm who, what, and by when with the person you are helping before `assign` or a change of `person`, and confirm before `remind`. Write the title and details for the person who will do it.",
  ].join(" "),
  inputSchema,
  outputSchema,
  execute: (input, context) => executeTaskAssign(input, context),
});
