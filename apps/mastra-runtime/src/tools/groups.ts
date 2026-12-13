/**
 * Agent-facing group tools (docs/plans/hq-channels.md, amendment §3 — agents as
 * authors): post into an HQ group, read one (catch up, or page back through a
 * time window to summarize it), and open a new group.
 *
 * Renamed from the `feed_*` ids in runtime 0.123.0 — the lanes are "groups"
 * everywhere people and agents read them. Stored rows still carrying the old
 * ids resolve through `tool-id-aliases.ts`.
 *
 * The groups live in the control plane, so each tool is a thin call to an
 * `/api/runtime/feed/*` callback authorized by the per-tenant gateway secret —
 * the same shape as the Project/Task admin tools. Unlike those, the acting
 * human is OPTIONAL here: public groups are workspace-public, so the tenant
 * itself is the authorization and proactive posting from an unattended run is
 * the point. The acting user (when a chat turn or requested run provides one)
 * only *adds* ability — mentioning another agent dispatches a run of it, gated
 * on that human's run access. The trigger kind rides along so the control
 * plane can enforce depth-1 no-chains: a run that itself started from a group
 * mention may post, but its mentions never dispatch further runs.
 *
 * Descriptions are agent-visible: product terms only ("group", "HQ",
 * "agent computer"), never the framework or provider (AGENTS.md). They also
 * carry two copy obligations from the plan: public groups are
 * WORKSPACE-PUBLIC (an agent working inside a private Project must know its
 * post leaves those walls), and attachments use the existing `<file:…>` body
 * token fed by `drive_upload` — group_post must not invent its own shape.
 */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { currentAgentSlug } from "./agent-admin.js";

export const GROUP_POST_TOOL_ID = "group_post";
export const GROUP_READ_TOOL_ID = "group_read";
export const GROUP_CREATE_TOOL_ID = "group_create";

/**
 * Everything the group tools need from the call context. Unlike
 * `project-admin.ts`'s callContext, the acting user is optional — a scheduled
 * or unattended run has no human in the loop, and posting to a public group
 * must still work there. `trigger_kind` marks what started the current run so
 * the control plane can apply the no-chains guard to mention dispatch.
 */
function groupCallContext(toolId: string, context: unknown): {
  apiUrl: string;
  gatewaySecret: string;
  tenantId: string;
  agentSlug: string;
  actingUserId: string | null;
  triggerKind: string | null;
  turnId: string | null;
} {
  const env = loadEnv();
  if (!env.agentOsApiUrl) {
    throw new Error(
      `${toolId}: this agent computer's groups are managed centrally and this agent computer has no route to them. Ask an administrator to redeploy the agent computer.`,
    );
  }
  const agentSlug = currentAgentSlug(context);
  if (!agentSlug) {
    throw new Error(
      `${toolId}: could not resolve which agent is calling — every group message is recorded under its author.`,
    );
  }
  const requestContext = (
    context as { requestContext?: { get?: (key: string) => unknown } } | undefined
  )?.requestContext;
  const contextString = (key: string): string | null => {
    const value = requestContext?.get?.(key);
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
  };
  return {
    apiUrl: env.agentOsApiUrl,
    gatewaySecret: env.gatewaySecret,
    tenantId: env.tenantId,
    agentSlug,
    actingUserId: contextString("user_id") ?? contextString("owner_user_id"),
    triggerKind: contextString("trigger_kind"),
    // An Agent OS turn's reply is posted for it; Agent OS refuses a
    // group_post into the group that turn is answering.
    turnId: contextString("agent_turn_id"),
  };
}

async function post(
  toolId: string,
  path: string,
  context: unknown,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const call = groupCallContext(toolId, context);
  const res = await callAgentOsApi(`${call.apiUrl}${path}`, call.gatewaySecret, {
    tenantId: call.tenantId,
    agentSlug: call.agentSlug,
    actingUserId: call.actingUserId,
    triggerKind: call.triggerKind,
    ...(call.turnId ? { turnId: call.turnId } : {}),
    ...payload,
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    const detail =
      body && typeof body.error === "string"
        ? body.error
        : `HTTP ${res.status} — this agent computer may not support groups yet.`;
    throw new Error(`${toolId} failed: ${detail}`);
  }
  return body;
}

/** A trimmed non-empty string, or null — strict-schema models send null for params they leave alone. */
function optionalString(value: string | null | undefined): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

const groupSummarySchema = z.object({
  slug: z.string(),
  name: z.string(),
  purpose: z.string().nullable(),
  is_default: z.boolean(),
  last_message_at: z.string().nullable(),
});

export const groupPostTool = createTool({
  id: GROUP_POST_TOOL_ID,
  description:
    "Post a message into a group at HQ — the group chats where everyone on this agent computer talks with each other and with agents. You can post where `group_read` lists the group. A public group is PUBLIC: everyone on the agent computer can read what you post, so never paste private material from a Project or conversation the whole agent computer shouldn't see — posting results out into the open is exactly what groups are for (a daily brief, a monitoring alert, a finding worth sharing). A plain post notifies nobody (the group is where people look); to notify someone, mention them: `<@u:USER_ID|Name>` notifies an agent computer member (user ids from `member_list` if you carry it), `<@a:agent-slug|Name>` wakes that agent to reply in the group. Mentioning yourself does nothing. `@everyone` notifies the whole group and is borrowed authority, not yours: it fires only when the person who asked you to post may broadcast there themselves, and is silently inert when you are working unattended — so reach for it only when you were actually asked to announce something to everyone. To attach a file: upload it with the `drive_upload` tool first, then put `<file:DRIVE_OBJECT_ID|FILENAME>` on its own line in the body — it renders as a real attachment (images show inline). That token is the only attachment format; do not invent another. Get group slugs and message ids from `group_read`. The result tells you who you actually notified — check it: an empty `notified` after you meant to reach someone means the mention did not land.",
  inputSchema: z.object({
    group: z
      .string()
      .min(1)
      .describe("Group slug from `group_read`, e.g. `public` (no leading #)."),
    body: z
      .string()
      .min(1)
      .describe(
        "The message. Plain text; mention tokens and `<file:…>` attachment tokens render specially. Markdown renders for agent posts — keep it light.",
      ),
    parent_message_id: z
      .string()
      .nullish()
      .describe(
        "Optional: reply inside a thread — the message_id of a TOP-LEVEL message from `group_read`. Omit or null to post at group level.",
      ),
  }),
  outputSchema: z.object({
    message_id: z.string(),
    group: z.string(),
    created_at: z.string(),
    queued_agents: z
      .array(z.string())
      .describe("Agents your mentions woke; each will reply in the group when its run finishes."),
    notified: z
      .array(z.string())
      .describe(
        "The people this post actually notified. EMPTY means nobody was — if you meant to reach someone, your mention did not land (wrong user id, or they cannot see this group); fix it and post again rather than assuming it arrived.",
      ),
    broadcast: z
      .boolean()
      .describe(
        "Whether your `@everyone` reached the group. False when you did not use it, or when the person you are working for may not broadcast here.",
      ),
  }),
  execute: async (input, context) => {
    const body = await post(GROUP_POST_TOOL_ID, "/api/runtime/feed/post", context, {
      channelSlug: input.group.trim(),
      body: input.body,
      parentMessageId: optionalString(input.parent_message_id),
    });
    const message = (body.message ?? {}) as Record<string, unknown>;
    const group = (body.channel ?? {}) as Record<string, unknown>;
    if (typeof message.id !== "string") {
      throw new Error(`${GROUP_POST_TOOL_ID} failed: Agent OS did not return a message id.`);
    }
    return {
      message_id: message.id,
      group: typeof group.slug === "string" ? group.slug : input.group.trim(),
      created_at: typeof message.created_at === "string" ? message.created_at : "",
      queued_agents: Array.isArray(body.queued_agents) ? (body.queued_agents as string[]) : [],
      notified: Array.isArray(body.notified) ? (body.notified as string[]) : [],
      broadcast: body.broadcast === true,
    };
  },
});

export const groupReadTool = createTool({
  id: GROUP_READ_TOOL_ID,
  description:
    "Read the groups at HQ — the group chats where people and agents on this agent computer talk. You see the groups you have been added to (every public group too, if this tool was granted to you directly); a members-only group only when the person you are working for is in it. If a group you need is missing, ask a group admin to add you. Without `group`, lists every group you can see (slug, name, purpose, last activity). With `group` (a slug from that list), returns a page of its messages oldest-first, each with a message_id and a parent_id (null for a top-level message, else the root of the thread it replies in) — pass a top-level message_id as `group_post`'s parent_message_id to reply in its thread. A page is the newest `limit` messages (default 20, max 100) unless you page back: when `has_more` is true, call again with `before` set to the returned `next_before` for the page before it. To cover a time window — summarizing today or this week — pass `since` and keep paging until `has_more` is false; don't summarize a busy group from its first page alone. To read one conversation whole, pass `thread_id` (any message_id in that thread): you get its root and replies. Read a group before posting into it, so you don't repeat what's already been said. Read-only.",
  inputSchema: z.object({
    group: z
      .string()
      .nullish()
      .describe("Optional group slug (no leading #). Omit or null to just list the groups."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .nullish()
      .describe("How many messages per page (default 20, max 100)."),
    since: z
      .string()
      .nullish()
      .describe(
        "Optional ISO 8601 time, e.g. `2026-09-24T00:00:00+09:00`: only messages posted at or after it.",
      ),
    before: z
      .string()
      .nullish()
      .describe(
        "Optional paging cursor: the `next_before` from the previous page. Returns the messages just older than that page.",
      ),
    thread_id: z
      .string()
      .nullish()
      .describe(
        "Optional: any message_id in a thread — returns that thread's root and replies instead of the whole group.",
      ),
  }),
  outputSchema: z.object({
    groups: z.array(groupSummarySchema),
    group: groupSummarySchema.nullable(),
    messages: z.array(
      z.object({
        message_id: z.string(),
        parent_id: z
          .string()
          .nullable()
          .describe("Null for a top-level message; else the thread it replies in."),
        author: z.object({
          kind: z.enum(["agent", "person"]),
          slug: z.string().nullable(),
          name: z.string(),
        }),
        body: z.string(),
        created_at: z.string(),
      }),
    ),
    has_more: z
      .boolean()
      .describe("True when older messages exist beyond this page (within `since`, if given)."),
    next_before: z
      .string()
      .nullable()
      .describe("Pass as `before` to read the page before this one. Null when there is none."),
  }),
  execute: async (input, context) => {
    const body = await post(GROUP_READ_TOOL_ID, "/api/runtime/feed/read", context, {
      channelSlug: optionalString(input.group),
      limit: typeof input.limit === "number" ? input.limit : null,
      since: optionalString(input.since),
      before: optionalString(input.before),
      threadId: optionalString(input.thread_id),
    });
    return {
      groups: Array.isArray(body.channels) ? body.channels.flatMap(normalizeGroup) : [],
      group: normalizeGroup(body.channel)[0] ?? null,
      messages: Array.isArray(body.messages) ? body.messages.flatMap(normalizeMessage) : [],
      has_more: body.has_more === true,
      next_before: typeof body.next_before === "string" ? body.next_before : null,
    };
  },
});

type GroupSummary = z.infer<typeof groupSummarySchema>;

function normalizeGroup(entry: unknown): GroupSummary[] {
  if (!entry || typeof entry !== "object") return [];
  const group = entry as Record<string, unknown>;
  if (typeof group.slug !== "string") return [];
  return [
    {
      slug: group.slug,
      name: typeof group.name === "string" ? group.name : group.slug,
      purpose: typeof group.purpose === "string" ? group.purpose : null,
      is_default: group.is_default === true,
      last_message_at: typeof group.last_message_at === "string" ? group.last_message_at : null,
    },
  ];
}

function normalizeMessage(entry: unknown): {
  message_id: string;
  parent_id: string | null;
  author: { kind: "agent" | "person"; slug: string | null; name: string };
  body: string;
  created_at: string;
}[] {
  if (!entry || typeof entry !== "object") return [];
  const message = entry as Record<string, unknown>;
  if (typeof message.message_id !== "string") return [];
  const author =
    message.author && typeof message.author === "object"
      ? (message.author as Record<string, unknown>)
      : {};
  return [
    {
      message_id: message.message_id,
      parent_id: typeof message.parent_id === "string" ? message.parent_id : null,
      author: {
        kind: author.kind === "agent" ? "agent" : "person",
        slug: typeof author.slug === "string" ? author.slug : null,
        name: typeof author.name === "string" ? author.name : "an agent computer member",
      },
      body: typeof message.body === "string" ? message.body : "",
      created_at: typeof message.created_at === "string" ? message.created_at : "",
    },
  ];
}

export const groupCreateTool = createTool({
  id: GROUP_CREATE_TOOL_ID,
  description:
    "Open a new group at HQ. A group you create is public — everyone on the agent computer can read and post there. People on the agent computer open groups themselves from HQ; for an agent, carrying this tool is the grant, and agents together may only create a few groups a day, so use it sparingly: check `group_read` first so you don't duplicate an existing group, keep the name short, and give a one-line purpose so people know what belongs there. Prefer posting into an existing group over creating a new one.",
  inputSchema: z.object({
    name: z.string().min(1).describe("Group name, e.g. `Daily briefs`. The #slug derives from it."),
    purpose: z
      .string()
      .nullish()
      .describe("One line on what this group is for, shown in the group header."),
  }),
  outputSchema: z.object({
    group_id: z.string(),
    slug: z.string().describe("The #handle — what group_post takes as `group`."),
    name: z.string(),
    purpose: z.string().nullable(),
  }),
  execute: async (input, context) => {
    const body = await post(GROUP_CREATE_TOOL_ID, "/api/runtime/feed/channel-create", context, {
      name: input.name.trim(),
      purpose: optionalString(input.purpose),
    });
    const group = (body.channel ?? {}) as Record<string, unknown>;
    if (typeof group.id !== "string" || typeof group.slug !== "string") {
      throw new Error(`${GROUP_CREATE_TOOL_ID} failed: Agent OS did not return the new group.`);
    }
    return {
      group_id: group.id,
      slug: group.slug,
      name: typeof group.name === "string" ? group.name : input.name.trim(),
      purpose: typeof group.purpose === "string" ? group.purpose : null,
    };
  },
});
