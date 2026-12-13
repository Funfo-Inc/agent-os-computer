// What was said in a LINE group since the agent last answered there.
//
// LINE sends a bot every message posted in a group it's in, and has no API to
// read a group's messages afterwards ("There is no API available to get the
// text again after receiving the webhook"). The agent answers only when it is
// @-mentioned, so without a record of its own it would answer a mention with
// no idea what the group had been talking about. Lark groups get that context
// by reading the chat's history (lark-group-thread.ts); a LINE group has to
// keep it as the messages arrive.
//
// One small JSON file per group on the agent computer's volume,
// `config/line-group-log/<agent>/<group id>.json`, next to Lark's markers.
// It never goes to the control plane or to memory by itself:
//
//   * Each entry is the message id, when it was sent, who sent it (LINE's user
//     id, or null when LINE didn't say) and its text. A photo, file or sticker
//     is a short note ("[photo]"); nothing is downloaded.
//   * Entries older than a day are dropped, and at most 200 are kept, on every
//     write. Messages that never lead to a mention are gone within a day.
//   * A mention gets the entries since the agent's previous turn
//     (line-group-thread.ts), and once that turn is saved to memory they're
//     removed: they live on in the group's memory thread as part of the turn.
//     So the file only holds what was said since the agent last answered.
//   * An unsent message is removed. Leaving the group deletes the group's
//     file, and turning group replies off (or disconnecting LINE, or deleting
//     the agent) deletes the agent's folder.
//
// Writes to one group are serialized in-process, each one an atomic replace,
// so a crash never leaves half a file.

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export type LineGroupLogEntry = {
  /** LINE's message id. */
  id: string;
  /** When it was sent (ms; the webhook event's timestamp). */
  at: number;
  /** LINE user id of the sender; null when LINE didn't include one. */
  senderId: string | null;
  text: string;
};

export type LineGroupLog = {
  append(chatId: string, entry: LineGroupLogEntry): Promise<void>;
  /**
   * Entries sent after `after` (all of them when null) and no later than
   * `upTo`, oldest first, leaving out `excludeId` (the mention itself).
   */
  since(chatId: string, after: number | null, upTo: number, excludeId: string): Promise<LineGroupLogEntry[]>;
  /** Drop the entries sent at or before `upTo`: a saved turn carries them now. */
  consume(chatId: string, upTo: number): Promise<void>;
  /** Drop one message (LINE's unsend). True when it was there. */
  remove(chatId: string, messageId: string): Promise<boolean>;
  /** Delete the group's file (the bot left the group). */
  forget(chatId: string): Promise<void>;
};

export type LineGroupLogLimits = {
  maxAgeMs: number;
  maxEntries: number;
  /** Per entry; LINE allows 5,000 characters in one message. */
  maxTextChars: number;
};

export const DEFAULT_LINE_GROUP_LOG_LIMITS: LineGroupLogLimits = {
  maxAgeMs: 24 * 60 * 60 * 1000,
  maxEntries: 200,
  maxTextChars: 2_000,
};

/** LINE ids are a letter and 32 hex digits; anything else never names a file. */
const CHAT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** `<root>/config/line-group-log/<agent>/` — every group log of one agent. */
export function lineGroupLogDir(rootDir: string, agentSlug: string): string {
  return path.join(rootDir, "config", "line-group-log", encodeURIComponent(agentSlug));
}

export function lineGroupLogFile(rootDir: string, agentSlug: string, chatId: string): string | null {
  if (!CHAT_ID_RE.test(chatId)) return null;
  return path.join(lineGroupLogDir(rootDir, agentSlug), `${chatId}.json`);
}

/** Delete every group log of an agent: group replies are off, or LINE is gone. */
export async function removeLineGroupLogs(rootDir: string, agentSlug: string): Promise<void> {
  await rm(lineGroupLogDir(rootDir, agentSlug), { recursive: true, force: true });
}

export function createFileLineGroupLog(options: {
  rootDir: string;
  agentSlug: string;
  limits?: Partial<LineGroupLogLimits>;
  now?: () => number;
}): LineGroupLog {
  const limits: LineGroupLogLimits = { ...DEFAULT_LINE_GROUP_LOG_LIMITS, ...options.limits };
  const now = options.now ?? (() => Date.now());
  const chains = new Map<string, Promise<unknown>>();

  /** Run `task` after every earlier one for this group, whatever they did. */
  const serialized = <T>(chatId: string, task: () => Promise<T>): Promise<T> => {
    const previous = chains.get(chatId) ?? Promise.resolve();
    const next = previous.then(task, task);
    const settled = next.catch(() => undefined);
    chains.set(chatId, settled);
    void settled.then(() => {
      if (chains.get(chatId) === settled) chains.delete(chatId);
    });
    return next;
  };

  const read = async (file: string): Promise<LineGroupLogEntry[]> => {
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    const parsed = JSON.parse(raw) as { entries?: unknown };
    return Array.isArray(parsed.entries) ? parsed.entries.filter(isEntry) : [];
  };

  /** What survives a write: a day at most, the newest `maxEntries`. */
  const pruned = (entries: LineGroupLogEntry[]): LineGroupLogEntry[] => {
    const oldest = now() - limits.maxAgeMs;
    const kept = entries.filter((entry) => entry.at >= oldest);
    return kept.length > limits.maxEntries ? kept.slice(kept.length - limits.maxEntries) : kept;
  };

  const write = async (file: string, entries: LineGroupLogEntry[]): Promise<void> => {
    if (entries.length === 0) {
      await rm(file, { force: true });
      return;
    }
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify({ entries }), "utf8");
    await rename(tmp, file);
  };

  const fileFor = (chatId: string): string | null => lineGroupLogFile(options.rootDir, options.agentSlug, chatId);

  return {
    append(chatId, entry) {
      const file = fileFor(chatId);
      if (!file) return Promise.resolve();
      const text = entry.text.length > limits.maxTextChars ? `${entry.text.slice(0, limits.maxTextChars)}…` : entry.text;
      return serialized(chatId, async () => {
        const entries = (await read(file)).filter((existing) => existing.id !== entry.id);
        entries.push({ ...entry, text });
        // LINE delivers in order, but a redelivered event can arrive late.
        entries.sort((a, b) => a.at - b.at);
        await write(file, pruned(entries));
      });
    },
    since(chatId, after, upTo, excludeId) {
      const file = fileFor(chatId);
      if (!file) return Promise.resolve([]);
      return serialized(chatId, async () =>
        pruned(await read(file)).filter(
          (entry) => entry.id !== excludeId && entry.at <= upTo && (after === null || entry.at > after),
        ),
      );
    },
    consume(chatId, upTo) {
      const file = fileFor(chatId);
      if (!file) return Promise.resolve();
      return serialized(chatId, async () => {
        await write(file, pruned((await read(file)).filter((entry) => entry.at > upTo)));
      });
    },
    remove(chatId, messageId) {
      const file = fileFor(chatId);
      if (!file) return Promise.resolve(false);
      return serialized(chatId, async () => {
        const entries = await read(file);
        const kept = entries.filter((entry) => entry.id !== messageId);
        if (kept.length === entries.length) return false;
        await write(file, pruned(kept));
        return true;
      });
    },
    forget(chatId) {
      const file = fileFor(chatId);
      if (!file) return Promise.resolve();
      return serialized(chatId, () => rm(file, { force: true }));
    },
  };
}

function isEntry(value: unknown): value is LineGroupLogEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "string" &&
    typeof entry.at === "number" &&
    Number.isFinite(entry.at) &&
    (entry.senderId === null || typeof entry.senderId === "string") &&
    typeof entry.text === "string"
  );
}
