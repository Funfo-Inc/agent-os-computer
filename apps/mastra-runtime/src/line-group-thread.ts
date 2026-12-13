// A LINE group mention, with what the group said since the agent last answered.
//
// The counterpart of lark-group-thread.ts for LINE, and simpler: a LINE group
// is already one thread (`line:<group id>`), so there is no key to rewrite,
// and there is no history to page through, only the group's own log
// (line-group-log.ts), kept as messages arrive because LINE can't be asked
// for them later.
//
// On each mention the agent receives, above the mention text, every message
// the log holds from before it and after the previous turn, oldest first,
// with sender names (the same block a Lark group gets). Once the turn is
// saved to memory those entries leave the log: the turn carries them now. A
// failed dispatch, a failed run or a restart mid-turn leaves them, so the
// next mention gets them again. While a turn is out, an in-memory note stands
// in for it, so a mention arriving meanwhile doesn't get the same messages a
// second time; that note dies with the process, which is the point.
//
// Best-effort: a failure logs and the mention still runs, without the block.

import { onChannelTurnEnd } from "./channel-turn-end.js";
import {
  messageSentAt,
  noteGroupContextStatus,
  renderGroupContext,
  type ContextLine,
  type GroupThreadPreparer,
} from "./lark-group-thread.js";
import type { LineGroupLog, LineGroupLogEntry } from "./line-group-log.js";
import { prependToMessage } from "./message-text.js";

export type LineGroupThreadOptions = {
  agentSlug: string;
  log: LineGroupLog;
  /** A group member's display name; null when LINE won't give it. */
  resolveName: (chatId: string, userId: string) => Promise<string | null>;
  now?: () => number;
};

/** How a sender LINE didn't name (or whose name it won't give) appears. */
export const UNNAMED_SENDER = "someone";

/** The LINE group or room id in a thread or channel id (`line:<id>`). */
export function lineChatIdOf(id: string): string {
  return id.replace(/^line:/, "");
}

const groupLocks = new Map<string, Promise<void>>();
/** The newest mention handed to a run that hasn't ended, per group (see header). */
const turnsInFlight = new Map<string, number>();

/** Test hook; also what a restart does. */
export function resetLineGroupTurnsForTests(): void {
  turnsInFlight.clear();
  groupLocks.clear();
}

/** One mention at a time per group, so two close together don't both take the same messages. */
async function acquireGroupLock(key: string): Promise<() => void> {
  const previous = groupLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => mine);
  groupLocks.set(key, chained);
  await previous;
  return () => {
    release();
    if (groupLocks.get(key) === chained) groupLocks.delete(key);
  };
}

export function createLineGroupThread(options: LineGroupThreadOptions): GroupThreadPreparer {
  const now = options.now ?? (() => Date.now());

  return {
    async prepare(thread, message) {
      if (thread.isDM !== false) return null;
      const chatId = lineChatIdOf(thread.channelId || thread.id);
      const key = `${options.agentSlug}:${chatId}`;
      const release = await acquireGroupLock(key);
      const mentionAt = messageSentAt(message, now());
      let turnEnded = false;
      // Subscribed before the dispatch, which can be overtaken by the run.
      const stopWatching = onChannelTurnEnd(options.agentSlug, "line", message.id, (saved) => {
        turnEnded = true;
        // In this order: a mention being prepared right now must see the note
        // or the shortened log, never neither.
        const cleared = saved
          ? options.log.consume(chatId, mentionAt).catch((err) => {
              console.warn(
                `[line-group-thread] could not clear the log of ${chatId}:`,
                err instanceof Error ? err.message : err,
              );
            })
          : Promise.resolve();
        void cleared.then(() => {
          if (turnsInFlight.get(key) === mentionAt) turnsInFlight.delete(key);
        });
      });
      const finish = async (ok: boolean): Promise<void> => {
        try {
          if (!ok) stopWatching();
          else if (!turnEnded) turnsInFlight.set(key, Math.max(turnsInFlight.get(key) ?? 0, mentionAt));
        } finally {
          release();
        }
      };

      try {
        const entries = await options.log.since(chatId, turnsInFlight.get(key) ?? null, mentionAt, message.id);
        if (entries.length === 0) {
          noteGroupContextStatus(message.id, { kind: "empty", firstWindow: false });
        } else {
          noteGroupContextStatus(message.id, {
            kind: "included",
            count: entries.length,
            firstWindow: false,
            truncated: false,
          });
          const names = await senderNames(options, chatId, entries);
          const lines: ContextLine[] = entries.map((entry) => ({
            at: entry.at,
            sender: (entry.senderId && names.get(entry.senderId)) || UNNAMED_SENDER,
            self: false,
            text: entry.text,
          }));
          prependToMessage(
            message,
            renderGroupContext({ lines, firstWindow: false, windowHours: 24, truncated: false, place: "LINE group" }),
          );
        }
      } catch (err) {
        noteGroupContextStatus(message.id, { kind: "error" });
        console.warn(
          `[line-group-thread] context failed for ${chatId} (message ${message.id}):`,
          err instanceof Error ? err.message : err,
        );
      }
      return { thread, finish };
    },
  };
}

/** Each sender's name, looked up once per turn. A failed lookup just leaves them unnamed. */
async function senderNames(
  options: LineGroupThreadOptions,
  chatId: string,
  entries: LineGroupLogEntry[],
): Promise<Map<string, string>> {
  const ids = [...new Set(entries.map((entry) => entry.senderId).filter((id): id is string => !!id))];
  const names = new Map<string, string>();
  await Promise.all(
    ids.map(async (id) => {
      const name = await options.resolveName(chatId, id).catch(() => null);
      if (name?.trim()) names.set(id, name.trim());
    }),
  );
  return names;
}
