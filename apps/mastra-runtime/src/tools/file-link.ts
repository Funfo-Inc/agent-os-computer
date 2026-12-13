/**
 * `file_link`: turn a file the agent wrote (an Excel workbook, CSV, Word
 * document, PowerPoint deck or PDF) into a download link, for the people on
 * Lark, Slack and the other chat channels it is meant for
 * (docs/channels/file-links.md). On a chat turn the link is a button under the
 * reply. A task has no reply to hang it on, so it gets the URL to put in the
 * message it sends.
 *
 * By default only signed-in members of this agent computer can open the link.
 * It can go public by the same rule as a page from `html_link`: the sender asks
 * in their own words, here or later with `html_link_visibility`. A task has no
 * sender to ask, so it can't make a link public, though a member can from the
 * page. Public or not, the link stops working after 30 days, when its stored
 * copy is deleted: these are working files, often with sales or payroll figures
 * in them, so none stays open forever.
 *
 * In a conversation that happens in another app (client-files.ts) nobody can
 * open a link of ours. There the same call puts the file under the reply as a
 * file that app downloads, a picture included, and the link is never made
 * public: nobody is handed it.
 */

import { createTool } from "@mastra/core/tools";
import { basename, join } from "node:path";
import { z } from "zod";

import { isTaskRun } from "../agent-request-context.js";
import {
  attachesReplyFiles,
  CLIENT_FILES_PLATFORM,
  REPLY_FILE_ATTACHED_NOTE,
  REPLY_FILE_NOT_ATTACHED_NOTE,
  REPLY_PICTURE_PATH_RE,
} from "../client-files.js";
import { loadEnv } from "../config.js";
import { attachReplyButtons, channelTurn, normalizeReplyButton } from "../reply-buttons.js";
import { resolveContainedWorkspacePath } from "./common.js";
import {
  agentSlugFrom,
  assertNormalizedPath,
  createFileLink,
  PUBLIC_RULE,
  publicRequestFor,
  publicRequestSchema,
  readBoundedFile,
  visibilitySchema,
} from "./html-link.js";

export const FILE_LINK_TOOL_ID = "file_link";

/** Same list as the control plane (`AGENT_FILE_LINK_FILE_TYPES`), which checks it again. */
const FILE_PATH_RE = /\.(xlsx|xls|csv|docx|pptx|pdf)$/i;

const MEMBERS_ONLY =
  "Only members of this agent computer can open it, after signing in, and it stops working after 30 days.";
const PUBLIC = "Anyone with the link can open it, no sign-in needed, and it stops working after 30 days.";
const SAY_SO = "so people know who can open it and when to ask for a new one.";

export const fileLinkTool = createTool({
  id: FILE_LINK_TOOL_ID,
  description: `Turn a saved Excel, CSV, Word, PowerPoint or PDF file (10 MB at most) into a download link. Use it to hand over a file to people on Lark, Slack or another chat app: write the file in your current workspace, then call this with its agent-root-relative path. In a chat, the link appears as a button under your reply. In a task, you get the URL: put it in the message you send (with \`slack_post_message\`, \`lark-cli\` or another channel tool). By default only members of this agent computer can open it, after signing in, so someone without an account here can't. It stops working after 30 days. The link is a snapshot: if you change the file, call this again for a new link. For a long written answer in a chat, use \`html_link\` instead. In a chat, set \`visibility\` to "public" (anyone with the link, no sign-in) ${PUBLIC_RULE.charAt(0).toLowerCase()}${PUBLIC_RULE.slice(1)} \`html_link_visibility\` does the same for a link you already sent. A task can't make a link public.`,
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .max(1024)
      .describe("Agent-root-relative path of the saved file, e.g. users/<person>/workspace/sales-october.xlsx."),
    buttonLabel: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .optional()
      .describe("In a chat: the button under your reply, in the sender's language, saying what downloads (\"Download the October sales\"). Defaults to the file name. Ignored in a task."),
    visibility: visibilitySchema.optional().describe("Who can open it. Default \"members\". \"public\" only on the sender's own request, in a chat."),
    publicRequest: publicRequestSchema.optional(),
  }),
  outputSchema: z.discriminatedUnion("linked", [
    z.object({
      linked: z.literal(true),
      url: z.string(),
      visibility: visibilitySchema,
      expiresAt: z.string().nullable(),
      buttonAttached: z.boolean(),
      note: z.string(),
    }),
    z.object({ linked: z.literal(false), note: z.string() }),
  ]),
  execute: async ({ path, buttonLabel, visibility = "members", publicRequest }, context) => {
    const requestContext = context?.requestContext;
    const turn = channelTurn(requestContext);
    if (!turn && !isTaskRun(requestContext)) {
      return {
        linked: false as const,
        note: "File links are for chat channels and tasks. Here, mention the file by its path so it appears as a card, or upload it with `drive_upload`.",
      };
    }
    const agentSlug = agentSlugFrom(context);
    // In another app's conversation the file is attached to the reply, and a
    // picture can only leave that way.
    const attaches = Boolean(turn) && attachesReplyFiles(requestContext);
    if (!FILE_PATH_RE.test(path) && !(attaches && REPLY_PICTURE_PATH_RE.test(path))) {
      throw new Error(
        attaches
          ? "Attach a picture (.png, .jpg, .webp, .gif), or an Excel (.xlsx, .xls), CSV, Word (.docx), PowerPoint (.pptx) or PDF file. For an HTML page, use `html_link`."
          : "Link an Excel (.xlsx, .xls), CSV, Word (.docx), PowerPoint (.pptx) or PDF file. For an HTML page, use `html_link`.",
      );
    }
    assertNormalizedPath(path);
    if (attaches) visibility = "members";
    // Before anything is read or uploaded: a refused public request costs nothing.
    if (visibility === "public" && !turn) {
      throw new Error("A task can't make a link public, because nobody asked for it here in their own words. Make it members-only; a member can switch it with the Share button on the page.");
    }
    const request = visibility === "public" && turn ? publicRequestFor(turn, agentSlug, publicRequest) : null;

    const bytes = await readBoundedFile(
      resolveContainedWorkspacePath(join(loadEnv().root, "agents", agentSlug), path),
      "file",
      "Reduce or split it.",
    );
    const { url, expiresAt } = await createFileLink({
      agentSlug, path, bytes, channelPlatform: attaches ? CLIENT_FILES_PLATFORM : (turn?.platform ?? null), visibility, publicRequest: request,
    });

    const who = visibility === "public" ? PUBLIC : MEMBERS_ONLY;
    if (!turn) {
      return {
        linked: true as const,
        url,
        visibility,
        expiresAt,
        buttonAttached: false,
        note: `Put this URL in the message you send to the people it is for. ${who} Say both in that message, ${SAY_SO}`,
      };
    }
    const button = normalizeReplyButton({ label: buttonLabel ?? basename(path), url });
    const attached = "error" in button ? null : attachReplyButtons(requestContext, [button]);
    const buttonAttached = (attached?.attached.length ?? 0) > 0;
    if (attaches) {
      return {
        linked: true as const,
        url,
        visibility,
        expiresAt,
        buttonAttached,
        note: buttonAttached ? REPLY_FILE_ATTACHED_NOTE : REPLY_FILE_NOT_ATTACHED_NOTE,
      };
    }
    return {
      linked: true as const,
      url,
      visibility,
      expiresAt,
      buttonAttached,
      note: `${buttonAttached ? "The link appears as a button under your reply; don't paste the URL." : "Put this URL in your reply as a link."} ${who} Say both in a sentence, ${SAY_SO}`,
    };
  },
});
