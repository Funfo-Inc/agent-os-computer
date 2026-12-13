/**
 * `chat_send_file`: send a file from the agent's workspace INTO the chat the
 * turn is answering, as a real file in that app: an Excel workbook or a PDF as
 * a file, a picture as a photo, an MP4 as a video. Or send the page the
 * agent's browser showed, from its latest `browser_screenshot` on this turn.
 *
 * WeChat only (chat-files.ts): the owner decided on 2026-11-16 that a WeChat
 * agent hands over the file itself through WeChat's file transfer. Every other
 * chat app keeps `file_link`, a members-only download link.
 *
 * The file goes only to the person in this conversation, the one whose turn
 * this is, and only from the files that turn may read: the tool runs in the
 * turn's workspace scope (withWorkspaceScope), so another person's or another
 * conversation's files are refused by the same check as the file tools.
 */

import { createTool } from "@mastra/core/tools";
import { open } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { z } from "zod";

import { CHAT_FILE_MAX_BYTES, chatFileAppName, latestTurnScreenshot } from "../chat-files.js";
import { loadEnv } from "../config.js";
import { outboundMimeType } from "../outbound-files.js";
import { channelTurn, channelTurnKey } from "../reply-buttons.js";
import { resolveContainedWorkspacePath } from "./common.js";
import { agentSlugFrom, assertNormalizedPath } from "./html-link.js";

export const CHAT_SEND_FILE_TOOL_ID = "chat_send_file";

/** Core's request-context key for the turn's render context (chatThread, …). */
const RENDER_CONTEXT_KEY = "__mastra_chat_channel_render";

/** Enough for "the workbook, the PDF and three pictures"; not a way to flood a chat. */
export const MAX_FILES_PER_TURN = 10;

const MAX_MB = CHAT_FILE_MAX_BYTES / 1024 / 1024;

type RenderContext = { platform?: string; chatThread?: { post?: (message: unknown) => Promise<unknown> } };
type Kind = "photo" | "video" | "file";

const sentPerTurn = new Map<string, { count: number; at: number }>();
const TURN_TTL_MS = 60 * 60_000;

function takeTurnSlot(turnKey: string, now = Date.now()): boolean {
  for (const [key, entry] of sentPerTurn) if (now - entry.at > TURN_TTL_MS) sentPerTurn.delete(key);
  const entry = sentPerTurn.get(turnKey) ?? { count: 0, at: now };
  if (entry.count >= MAX_FILES_PER_TURN) return false;
  sentPerTurn.set(turnKey, { count: entry.count + 1, at: now });
  return true;
}

/** Tests only. */
export function __resetChatSendFileTurns(): void {
  sentPerTurn.clear();
}

/** Read a whole file of at most CHAT_FILE_MAX_BYTES, or say why not. */
async function readSendableFile(abs: string): Promise<Buffer> {
  const tooLarge = `The file is larger than ${MAX_MB} MB, the most WeChat takes. Make it smaller or split it, or hand it over with \`file_link\` instead.`;
  let file;
  try {
    file = await open(abs, "r");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw new Error(`There is no file at that path. Check the path (it is relative to your agent folder, e.g. users/<person>/workspace/<file>).`);
    }
    throw err;
  }
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error(`${basename(abs)} is not a file.`);
    if (info.size > CHAT_FILE_MAX_BYTES) throw new Error(tooLarge);
    const buffer = Buffer.alloc(CHAT_FILE_MAX_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length === 0) throw new Error("The file is empty.");
    if (length > CHAT_FILE_MAX_BYTES) throw new Error(tooLarge);
    return Buffer.from(buffer.subarray(0, length));
  } finally {
    await file.close();
  }
}

/**
 * The name the person sees: the agent's choice when it gave one (keeping the
 * real extension, since the phone opens the file by it), else the file's own.
 */
export function sendFilename(requested: string | null | undefined, fallback: string): string {
  const clean = (value: string) =>
    basename(value.replace(/\\/g, "/"))
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim();
  const own = clean(fallback) || "file";
  const asked = requested ? clean(requested) : "";
  if (!asked) return own;
  const ext = extname(own);
  return ext && extname(asked).toLowerCase() !== ext.toLowerCase() ? `${asked}${ext}` : asked;
}

function kindOf(mimeType: string): Kind {
  if (mimeType.startsWith("image/")) return "photo";
  if (mimeType === "video/mp4") return "video";
  return "file";
}

const KIND_WORDS: Record<Kind, string> = { photo: "a photo", video: "a video", file: "a file" };

export const chatSendFileTool = createTool({
  id: CHAT_SEND_FILE_TOOL_ID,
  description: `Send a file from your workspace to the person you are answering in WeChat, as a real WeChat file: an Excel workbook, PDF, Word or PowerPoint file arrives as a file, a picture (PNG, JPEG, WebP, GIF) as a photo, an MP4 as a video. ${MAX_MB} MB at most. Write the file first, then pass its agent-root-relative path. To send what your browser shows, call \`browser_screenshot\` first, then call this with \`screenshot: true\`. When someone asks you for a file, send it this way rather than a \`file_link\` link; use \`file_link\` only when sending fails or the file is too large. After it is sent, say in a few words what you sent; don't paste a path or a link to it. Works only while you answer someone in WeChat.`,
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .max(1024)
      .optional()
      .describe("Agent-root-relative path of the file to send, e.g. users/<person>/workspace/11月日历.xlsx. Leave out when screenshot is true."),
    screenshot: z
      .boolean()
      .optional()
      .describe("true sends your latest browser_screenshot from this turn as a photo, instead of a file."),
    filename: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("The name the person sees, in their language (\"2026年11月日历.xlsx\"). Defaults to the file's own name; the real extension is kept."),
  }),
  outputSchema: z.object({
    sent: z.boolean(),
    delivered: z.enum(["photo", "video", "file"]).optional(),
    note: z.string(),
  }),
  execute: async ({ path, screenshot, filename }, context) => {
    const requestContext = context?.requestContext;
    const turn = channelTurn(requestContext);
    const app = chatFileAppName(turn?.platform);
    if (!turn || !app) {
      return {
        sent: false,
        note: "chat_send_file works only while you answer someone in WeChat. Hand the file over the usual way for this chat: `file_link` in another chat app, or its workspace path in the web app.",
      };
    }
    const chat = requestContext?.get?.(RENDER_CONTEXT_KEY) as RenderContext | undefined;
    const post = chat?.chatThread?.post?.bind(chat.chatThread);
    if (typeof post !== "function") {
      return { sent: false, note: `This turn has no ${app} conversation to send into. Use \`file_link\` instead.` };
    }
    if (Boolean(path) === Boolean(screenshot)) {
      throw new Error("Pass either `path` (a file in your workspace) or `screenshot: true` (your latest browser screenshot), not both.");
    }
    const turnKey = channelTurnKey(requestContext)!;

    let bytes: Buffer;
    let name: string;
    if (screenshot) {
      const shot = latestTurnScreenshot(turnKey);
      if (!shot) {
        throw new Error("You have taken no browser screenshot on this turn. Call `browser_screenshot` on the page first, then call this again with `screenshot: true`.");
      }
      bytes = shot.bytes;
      name = sendFilename(filename, `screenshot-${new Date(shot.at).toISOString().slice(0, 10)}.png`);
    } else {
      assertNormalizedPath(path!);
      const agentSlug = agentSlugFrom(context);
      bytes = await readSendableFile(resolveContainedWorkspacePath(join(loadEnv().root, "agents", agentSlug), path!));
      name = sendFilename(filename, basename(path!));
    }

    if (!takeTurnSlot(turnKey)) {
      return {
        sent: false,
        note: `You already sent ${MAX_FILES_PER_TURN} files on this turn, the most one reply may carry. Put the rest in one file (a zip or one PDF), or send them on the next turn.`,
      };
    }
    const mimeType = screenshot ? "image/png" : outboundMimeType({ data: bytes, filename: name });
    const kind = kindOf(mimeType);
    try {
      await post({ markdown: " ", files: [{ data: bytes, filename: name, mimeType }] });
    } catch (err) {
      console.warn(
        `[chat-send-file] post_failed platform=${turn.platform} kind=${kind} bytes=${bytes.byteLength} reason=${err instanceof Error ? err.message : String(err)}`,
      );
      return {
        sent: false,
        note: `${app} did not take the file. Hand it over with \`file_link\` instead, and don't tell the person it was sent.`,
      };
    }
    console.log(`[chat-send-file] sent platform=${turn.platform} kind=${kind} bytes=${bytes.byteLength}`);
    return {
      sent: true,
      delivered: kind,
      note: `The person now has "${name}" in ${app} as ${KIND_WORDS[kind]}. Say in a few words what it is; don't paste its path or a link to it.`,
    };
  },
});
