/**
 * `project_chat_post` — post a message in a Project's chat, as the agent. The
 * Project twin of `group_post` (./groups.ts), and how a task's run puts its
 * result where its instructions say (docs/tasks.md, "Where a result is
 * posted").
 *
 * Attached at build to every agent on at least one Project, like being added
 * to a group attaches `group_post` (agents.ts, tools.ts `projectChatTools`).
 * The runtime's copy of the memberships only decides whether the tool is
 * there: which Project a call reaches is decided by the control plane on every
 * call (`/api/runtime/projects/chat-post`), which needs both the agent and the
 * person it works for to be members of that Project. So, unlike `group_post`,
 * a person must be behind the call: their chat, a mention they wrote, or the
 * task whose run this is (a task's run carries its creator).
 *
 * Descriptions are agent-visible: product terms only, never the framework or
 * provider (AGENTS.md).
 */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { postProjectCallback } from "./project-admin.js";

export const PROJECT_CHAT_POST_TOOL_ID = "project_chat_post";

function turnId(context: unknown): string | null {
  const value = (context as { requestContext?: { get?: (key: string) => unknown } } | undefined)
    ?.requestContext?.get?.("agent_turn_id");
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export const projectChatPostTool = createTool({
  id: PROJECT_CHAT_POST_TOOL_ID,
  description:
    "Post a message in a Project's chat, as yourself — for example the result of a task whose instructions say to post it there. Only Projects you are a member of, and only for a person who is a member too (the person you are helping, or the creator of the task you are running). Every member of the Project can read it and gets it in their Inbox, so write it for the whole team: lead with what matters, keep it to what they need. Mentions in the message stay plain text: it notifies the Project's members as usual and wakes no agent. When you are answering a message IN that Project's chat, your reply is already posted there: do not post it again with this tool. Long results belong on a Page (`project_upsert`); post a short summary with the Page's link.",
  inputSchema: z.object({
    project_id: z
      .string()
      .min(1)
      .describe(
        "The Project's id: from the task's instructions, from the Project context of a turn inside that Project, or from `project_list`.",
      ),
    body: z
      .string()
      .min(1)
      .describe("The message. Markdown renders; keep it light."),
  }),
  outputSchema: z.object({
    message_id: z.string(),
    project_id: z.string(),
    project_name: z.string(),
    created_at: z.string(),
  }),
  execute: async (input, context) => {
    const id = turnId(context);
    const body = await postProjectCallback(
      PROJECT_CHAT_POST_TOOL_ID,
      "/api/runtime/projects/chat-post",
      context,
      {
        projectId: input.project_id.trim(),
        body: input.body,
        ...(id ? { turnId: id } : {}),
      },
    );
    const message = (body.message ?? {}) as Record<string, unknown>;
    const project = (body.project ?? {}) as Record<string, unknown>;
    if (typeof message.id !== "string") {
      throw new Error(`${PROJECT_CHAT_POST_TOOL_ID} failed: Agent OS did not return a message id.`);
    }
    return {
      message_id: message.id,
      project_id: typeof project.id === "string" ? project.id : input.project_id.trim(),
      project_name: typeof project.name === "string" ? project.name : "",
      created_at: typeof message.created_at === "string" ? message.created_at : "",
    };
  },
});
