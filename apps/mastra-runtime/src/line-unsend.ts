// When someone unsends a LINE message, LINE asks the bot to make it
// "unviewable and unusable". Before this the adapter dropped the `unsend`
// event, so the message stayed in the agent's memory, and a photo or file
// stayed in the agent's files and in Drive, on accounts open to anyone.
//
// Three places hold a copy:
//   * the saved file, `agents/<slug>/line-inbound/<messageId>/` (inbound-files.ts);
//   * its Drive copy, recorded next to it as `.drive-object` when it is made
//     (deleted through the control plane, which checks the row is this agent's
//     LINE media);
//   * the agent's memory: the user message core saved for it, found by the
//     LINE message id core stores with it
//     (`providerOptions.mastra.channels.line.messageId`), and deleted. The web
//     chat view reads the same thread, so it leaves there too.
//
// What the agent already wrote down about it (working memory, a reply that
// quoted it) stays: that's the agent's own record, not the message.
// Everything here is best-effort and logs instead of throwing.

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { MastraCompositeStore } from "@mastra/core/storage";

import { loadEnv } from "./config.js";
import { findChannelThread } from "./group-memory.js";
import { callAgentOsApi } from "./tool-http.js";

/** LINE lets a person unsend a message for 24 hours; a little slack on top. */
const UNSEND_WINDOW_MS = 25 * 60 * 60 * 1000;
const RECENT_MESSAGES = 300;
const DRIVE_SIDECAR = ".drive-object";
/** LINE message ids are digits; anything else never names a folder. */
const MESSAGE_ID_RE = /^[0-9A-Za-z_-]{1,64}$/;

function inboundDir(agentSlug: string, messageId: string): string | null {
  if (!MESSAGE_ID_RE.test(messageId)) return null;
  return join(loadEnv().root, "agents", agentSlug, "line-inbound", messageId);
}

/** Note which Drive object holds the copy of an inbound file, for a later unsend. */
export function rememberDriveCopy(agentSlug: string, messageId: string, objectId: string): void {
  const dir = inboundDir(agentSlug, messageId);
  if (!dir || !existsSync(dir)) return;
  try {
    writeFileSync(join(dir, DRIVE_SIDECAR), objectId);
  } catch (err) {
    console.warn(`[line-unsend] could not note the Drive copy of ${messageId}:`, err);
  }
}

type MemoryMessage = { id: string; role?: string; content?: unknown };

type MemoryStore = Parameters<typeof findChannelThread>[0] & {
  listMessages(args: {
    threadId: string;
    perPage: number;
    page: number;
    orderBy: { field: "createdAt"; direction: "DESC" };
    filter: { dateRange: { start: Date } };
    includeTotal: boolean;
  }): Promise<{ messages: MemoryMessage[] }>;
  deleteMessages(ids: string[]): Promise<void>;
};

/** The user messages core saved for this LINE message. Exported for tests. */
export function messagesForLineId(messages: MemoryMessage[], messageId: string): string[] {
  return messages
    .filter((message) => message.role === "user" && JSON.stringify(message.content ?? "").includes(messageId))
    .map((message) => message.id);
}

export type ForgetResult = { file: boolean; drive: boolean; memory: number };

export type ForgetDeps = {
  /** Deletes the Drive copy; defaults to the control plane. */
  deleteDriveCopy?: (input: { agentSlug: string; objectId: string }) => Promise<boolean>;
};

export async function forgetUnsentLineMessage(
  input: {
    storage: Pick<MastraCompositeStore, "getStore">;
    agentSlug: string;
    /** The chat it was sent in: the person's user id, or a group or room id. */
    chatId: string;
    messageId: string;
    /** When the unsend happened (the event's timestamp). */
    unsentAt: number;
  },
  deps: ForgetDeps = {},
): Promise<ForgetResult> {
  const result: ForgetResult = { file: false, drive: false, memory: 0 };
  const dir = inboundDir(input.agentSlug, input.messageId);
  if (!dir) return result;

  let driveObjectId: string | null = null;
  if (existsSync(dir)) {
    try {
      const sidecar = join(dir, DRIVE_SIDECAR);
      if (existsSync(sidecar)) driveObjectId = readFileSync(sidecar, "utf8").trim() || null;
      rmSync(dir, { recursive: true, force: true });
      result.file = true;
    } catch (err) {
      console.warn(`[line-unsend] could not delete the saved file of ${input.messageId}:`, err);
    }
  }

  if (driveObjectId) {
    const deleteDriveCopy = deps.deleteDriveCopy ?? deleteDriveCopyInControlPlane;
    result.drive = await deleteDriveCopy({ agentSlug: input.agentSlug, objectId: driveObjectId }).catch(
      (err) => {
        console.warn(`[line-unsend] could not delete the Drive copy of ${input.messageId}:`, err);
        return false;
      },
    );
  }

  try {
    const memoryStore = (await input.storage.getStore("memory")) as MemoryStore | undefined;
    if (memoryStore) {
      const thread = await findChannelThread(memoryStore, {
        platform: "line",
        externalThreadId: `line:${input.chatId}`,
        agentSlug: input.agentSlug,
      });
      if (thread) {
        const { messages } = await memoryStore.listMessages({
          threadId: thread.id,
          perPage: RECENT_MESSAGES,
          page: 0,
          orderBy: { field: "createdAt", direction: "DESC" },
          filter: { dateRange: { start: new Date(input.unsentAt - UNSEND_WINDOW_MS) } },
          includeTotal: false,
        });
        const ids = messagesForLineId(messages, input.messageId);
        if (ids.length > 0) {
          await memoryStore.deleteMessages(ids);
          result.memory = ids.length;
        }
      }
    }
  } catch (err) {
    console.warn(`[line-unsend] could not remove ${input.messageId} from memory:`, err);
  }

  console.log(
    `[line-unsend] ${input.agentSlug}: forgot unsent message ${input.messageId} (file ${result.file}, drive ${result.drive}, memory ${result.memory})`,
  );
  return result;
}

async function deleteDriveCopyInControlPlane(input: {
  agentSlug: string;
  objectId: string;
}): Promise<boolean> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) return false;
  const res = await callAgentOsApi(
    `${env.agentOsApiUrl}/api/runtime/line/unsend`,
    env.gatewaySecret,
    { tenantId: env.tenantId, agentSlug: input.agentSlug, objectId: input.objectId },
    { timeoutMs: 10_000 },
  );
  if (!res.ok) {
    console.warn(`[line-unsend] control plane answered HTTP ${res.status}`);
    return false;
  }
  return true;
}
