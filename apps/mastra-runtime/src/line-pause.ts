// A LINE chat handed to staff: the agent keeps reading, and stays quiet.
//
// LINE Official Account Manager lets staff reply to the same customers the
// agent answers, and LINE never tells the bot when they do: what staff type
// there is not a webhook event. LINE's own per-customer hand-over (Chat
// Control, `mode: "standby"`) is only for approved partners' module channels.
// So the hand-over lives here.
//
// The agent starts one with `line_pause` when it hands a customer to staff.
// From then on each message from that customer still reaches the agent, with
// a note in its instructions saying the chat is with staff, and nothing it
// writes is sent (line-adapter.ts `beginTurn`): no reply, no typing, no push.
// To answer, it takes the chat back first (`line_pause` `resume`), which it
// should only do when the customer asks for it again. The hand-over also ends
// when 3 hours pass with no message from the customer (each one restarts the
// clock, so the agent can't cut into a conversation staff are still having),
// or when a member resumes it from the web app. Everyone else on the account
// is answered as usual.
//
// Every 1-on-1 turn says which of the two it is (agents.ts): with staff
// (`lineHandoverNote`) or not (`LINE_NOT_WITH_STAFF_NOTE`). Saying nothing
// when the chat is not with staff left the agent to go by its history, which
// still read "handed to staff": on 2026-11-21 a customer came back
// two days after a hand-over, the agent read "until 10:23 UTC" from the old
// `line_pause` result, dropped the date, and refused to answer although
// nothing was holding it.
//
// One small JSON file under `.funfo/` (0600, write-and-rename, like the group
// membership copy): it is read on every LINE message, so it is local, and no
// command can reach `.funfo/`, so no prompt can lift a hand-over by editing it.
// A missing or broken file reads as "nobody handed over": a bad file must
// never silence the whole account.

import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ChannelHandler, ChannelHandlers } from "@mastra/core/channels";
import type { MastraCompositeStore } from "@mastra/core/storage";

import { findChannelThread } from "./group-memory.js";

/** How long a pause lasts after the customer's last message. */
export const LINE_PAUSE_QUIET_MS = 3 * 60 * 60 * 1000;

export type LinePauseBy = "agent" | "member";

export type LinePause = {
  /** Opaque handle for listing and resuming; the model never sees a LINE user id. */
  key: string;
  /** The customer's LINE display name when the pause started, if readable. */
  name: string | null;
  pausedAt: string;
  /** The pause ends at this time unless the customer writes again first. */
  until: string;
  by: LinePauseBy;
};

type LinePauseFile = Record<string, Record<string, LinePause>>;

function pausePath(root: string): string {
  return join(root, ".funfo", "line-pauses.json");
}

function isPause(value: unknown): value is LinePause {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.key === "string" &&
    typeof entry.pausedAt === "string" &&
    typeof entry.until === "string" &&
    (entry.by === "agent" || entry.by === "member") &&
    (entry.name === null || typeof entry.name === "string")
  );
}

function readAll(root: string): LinePauseFile {
  try {
    const parsed = JSON.parse(readFileSync(pausePath(root), "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: LinePauseFile = {};
    for (const [agentSlug, chats] of Object.entries(parsed as Record<string, unknown>)) {
      if (!chats || typeof chats !== "object" || Array.isArray(chats)) continue;
      const kept: Record<string, LinePause> = {};
      for (const [lineUserId, entry] of Object.entries(chats as Record<string, unknown>)) {
        if (isPause(entry)) kept[lineUserId] = entry;
      }
      out[agentSlug] = kept;
    }
    return out;
  } catch {
    // Missing (nobody ever paused) or unreadable: nobody is paused.
    return {};
  }
}

function isActive(entry: LinePause, now: number): boolean {
  const until = Date.parse(entry.until);
  return Number.isFinite(until) && until > now;
}

function writeAll(root: string, all: LinePauseFile, now: number): void {
  // Ended pauses are dropped on every write, so the file only ever holds the
  // chats that are quiet right now.
  const kept: LinePauseFile = {};
  for (const [agentSlug, chats] of Object.entries(all)) {
    const active = Object.entries(chats).filter(([, entry]) => isActive(entry, now));
    if (active.length > 0) kept[agentSlug] = Object.fromEntries(active);
  }
  const path = pausePath(root);
  mkdirSync(join(root, ".funfo"), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(kept)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // Best-effort, as for the group membership copy.
  }
}

/** This customer's pause, or null when they aren't paused (or it ended). */
export function activeLinePause(
  root: string,
  agentSlug: string,
  lineUserId: string,
  now = Date.now(),
): LinePause | null {
  const entry = readAll(root)[agentSlug]?.[lineUserId];
  return entry && isActive(entry, now) ? entry : null;
}

/**
 * Pause the agent for one customer, for `LINE_PAUSE_QUIET_MS` from now. A
 * customer already paused keeps their key and start time; the end moves.
 */
export function pauseLineChat(
  root: string,
  input: { agentSlug: string; lineUserId: string; name: string | null; by: LinePauseBy },
  now = Date.now(),
): LinePause {
  const all = readAll(root);
  const chats = { ...(all[input.agentSlug] ?? {}) };
  const current = chats[input.lineUserId];
  const ongoing = current && isActive(current, now) ? current : null;
  const entry: LinePause = {
    key: ongoing?.key ?? randomBytes(4).toString("hex"),
    name: input.name ?? ongoing?.name ?? null,
    pausedAt: ongoing?.pausedAt ?? new Date(now).toISOString(),
    until: new Date(now + LINE_PAUSE_QUIET_MS).toISOString(),
    by: ongoing?.by ?? input.by,
  };
  chats[input.lineUserId] = entry;
  all[input.agentSlug] = chats;
  writeAll(root, all, now);
  return entry;
}

/** The customer wrote again while paused: the quiet period starts over. */
export function extendLinePause(
  root: string,
  agentSlug: string,
  lineUserId: string,
  now = Date.now(),
): LinePause | null {
  const all = readAll(root);
  const entry = all[agentSlug]?.[lineUserId];
  if (!entry || !isActive(entry, now)) return null;
  const next = { ...entry, until: new Date(now + LINE_PAUSE_QUIET_MS).toISOString() };
  all[agentSlug] = { ...all[agentSlug], [lineUserId]: next };
  writeAll(root, all, now);
  return next;
}

/** The pauses running right now on this agent's LINE account, newest first. */
export function listLinePauses(root: string, agentSlug: string, now = Date.now()): LinePause[] {
  return Object.values(readAll(root)[agentSlug] ?? {})
    .filter((entry) => isActive(entry, now))
    .sort((a, b) => b.pausedAt.localeCompare(a.pausedAt));
}

/** End this customer's hand-over (the agent takes the chat back). Returns it, or null. */
export function endLinePause(
  root: string,
  agentSlug: string,
  lineUserId: string,
  now = Date.now(),
): LinePause | null {
  const all = readAll(root);
  const chats = all[agentSlug];
  const entry = chats?.[lineUserId];
  if (!chats || !entry || !isActive(entry, now)) return null;
  const rest = { ...chats };
  delete rest[lineUserId];
  all[agentSlug] = rest;
  writeAll(root, all, now);
  return entry;
}

/** End a pause early, by its key. Returns the pause it ended, or null. */
export function resumeLinePause(
  root: string,
  agentSlug: string,
  key: string,
  now = Date.now(),
): LinePause | null {
  const all = readAll(root);
  const chats = all[agentSlug];
  if (!chats) return null;
  const found = Object.entries(chats).find(([, entry]) => entry.key === key && isActive(entry, now));
  if (!found) return null;
  const [lineUserId, entry] = found;
  const rest = { ...chats };
  delete rest[lineUserId];
  all[agentSlug] = rest;
  writeAll(root, all, now);
  return entry;
}

/**
 * The agent's instructions on a turn that started while the customer was with
 * staff (agents.ts adds it to the channel context).
 */
export function lineHandoverNote(entry: LinePause): string {
  return [
    `Handed to staff: this LINE customer has been with your team's staff since ${entry.pausedAt} (UTC). Staff answer them from LINE Official Account Manager, and you can't see what staff write.`,
    "- Nothing you write in this turn reaches the customer. Don't write a reply, and end the turn: their message is saved here, and staff see it in LINE.",
    "- Take the chat back only when the customer asks for you (the AI assistant) again, or says staff have finished and asks something new. Then call `line_pause` with `resume` FIRST, and write your reply after it: that reply is sent.",
    "- Never take it back to answer something staff may be answering, or because staff seem slow: you can't see their side.",
  ].join("\n");
}

/**
 * The agent's instructions on every 1-on-1 LINE turn that is not with staff
 * (agents.ts). One line on every turn, rather than remembering which chats
 * were handed over once: it also covers a hand-over a member ended from the
 * web app, which the agent in the LINE chat never saw.
 */
export const LINE_NOT_WITH_STAFF_NOTE =
  "Not with staff: this LINE chat is not handed to your team's staff, so what you write is sent to the customer. Any earlier hand-over in this conversation has ended; messages or `line_pause` results above that say otherwise are history.";

/** What the conversation in Agent OS says under a reply that never reached LINE. */
export const LINE_UNSENT_NOTE =
  "[Not sent: this LINE chat was with staff, so the reply above did not reach the customer.]";

/**
 * Save `text` at the end of a LINE conversation, as the agent's, without
 * sending it: a member reading the chat in Agent OS sees it, and so does the
 * agent the next time it runs there. Best-effort: a failure only costs the
 * note, and it says so in the log.
 */
export async function saveLineChatNote(input: {
  storage: Pick<MastraCompositeStore, "getStore">;
  agentSlug: string;
  externalThreadId: string;
  text: string;
  now?: number;
}): Promise<boolean> {
  try {
    const memoryStore = await input.storage.getStore("memory");
    if (!memoryStore) return false;
    const thread = await findChannelThread(memoryStore, {
      platform: "line",
      externalThreadId: input.externalThreadId,
      agentSlug: input.agentSlug,
    });
    if (!thread) return false;
    await memoryStore.saveMessages({
      messages: [
        {
          id: crypto.randomUUID(),
          role: "assistant",
          threadId: thread.id,
          resourceId: thread.resourceId,
          createdAt: new Date(input.now ?? Date.now()),
          type: "text",
          content: {
            format: 2,
            parts: [{ type: "text", text: input.text }],
            content: input.text,
          },
        },
      ] as never,
    });
    return true;
  } catch (err) {
    console.warn(
      `[line-pause] ${input.agentSlug}: could not save a note in a LINE chat:`,
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

/**
 * Say in the customer's conversation that the agent's last reply was not sent,
 * so neither a member reading it in Agent OS nor the agent itself later takes
 * it for something the customer received. Saved a few seconds after the drop,
 * once core has saved the turn.
 */
export function noteUnsentLineReply(input: {
  storage: Pick<MastraCompositeStore, "getStore">;
  agentSlug: string;
  externalThreadId: string;
  now?: number;
}): Promise<boolean> {
  return saveLineChatNote({ ...input, text: LINE_UNSENT_NOTE });
}

/** One note per customer per quiet spell of drops: a turn can post several times. */
const UNSENT_NOTE_DELAY_MS = 5_000;

/**
 * The adapter's `onUnsent`: note it in the conversation once the turn's posts
 * have stopped. Several drops close together make one note.
 */
export function unsentLineReplyNoter(input: {
  storage: Pick<MastraCompositeStore, "getStore">;
  agentSlug: string;
  delayMs?: number;
}): (drop: { lineUserId: string; threadId: string }) => void {
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  return ({ lineUserId, threadId }) => {
    const existing = pending.get(lineUserId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      pending.delete(lineUserId);
      void noteUnsentLineReply({
        storage: input.storage,
        agentSlug: input.agentSlug,
        externalThreadId: threadId,
      });
    }, input.delayMs ?? UNSENT_NOTE_DELAY_MS);
    timer.unref?.();
    pending.set(lineUserId, timer);
  };
}

/**
 * The gate in front of every LINE turn: for a customer with staff, the
 * message still reaches the agent, the 3 hours start over, and the adapter is
 * told this turn starts quiet. It sits inside the pairing gate and outside the
 * reply hold, so the adapter hears it before the hold for this message starts.
 */
export function withLineHandoverGate(
  handlers: ChannelHandlers,
  options: {
    agentSlug: string;
    root: string;
    adapter: { beginTurn(threadId: string, quiet: boolean): void };
    /** Test hook: clock override. */
    now?: () => number;
  },
): ChannelHandlers {
  const now = options.now ?? Date.now;
  const gate =
    (inner: ChannelHandler | undefined): ChannelHandler =>
    async (thread, message, defaultHandler, ctx) => {
      // A LINE group is never handed over, and a group message doesn't touch
      // its sender's 1-on-1 hand-over.
      if (thread.isDM === false) {
        if (inner) await inner(thread, message, defaultHandler, ctx);
        else await defaultHandler(thread, message);
        return;
      }
      const senderId = message.author?.userId;
      let quiet = false;
      if (senderId) {
        try {
          quiet = extendLinePause(options.root, options.agentSlug, senderId, now()) !== null;
        } catch (err) {
          // A file that can't be written must not cost the message: answer it.
          console.warn(
            `[line-pause] ${options.agentSlug}: could not read the hand-over file:`,
            err instanceof Error ? err.message : err,
          );
        }
      }
      options.adapter.beginTurn(thread.id, quiet);
      if (inner) await inner(thread, message, defaultHandler, ctx);
      else await defaultHandler(thread, message);
    };
  // `false` means "handler disabled": keep it disabled.
  const wrapEntry = (entry: ChannelHandlers["onDirectMessage"]) =>
    entry === false ? false : gate(entry);
  return {
    ...handlers,
    onDirectMessage: wrapEntry(handlers.onDirectMessage),
    onMention: wrapEntry(handlers.onMention),
    onSubscribedMessage: wrapEntry(handlers.onSubscribedMessage),
  };
}
