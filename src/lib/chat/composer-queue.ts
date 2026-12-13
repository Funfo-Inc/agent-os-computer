/**
 * Messages queued behind a running reply, kept in the browser.
 *
 * ⌘/Ctrl-Enter while the agent is still working no longer stops the run: the
 * message parks above the composer and goes out on its own the moment the
 * current reply ends (the runtime serializes runs per thread anyway, so the
 * order is the order it was queued in). Until then the sender can still pull
 * it back into the composer, drop it, or send it now — which stops the reply
 * in flight, the way ⌘-Enter used to.
 *
 * The queue mirrors into `localStorage` the way composer drafts do
 * (`composer-drafts.ts`): the thread view remounts per conversation, and a
 * reload mid-run must not lose a message the user already committed to.
 * Unlike a draft, a queued entry is a COMPLETE message — its composed text,
 * the pinned `/command` it was built from, and the files staged with it — so
 * all of it is kept, the pinned command included (a draft keeps its text and
 * uploaded files, not the command).
 *
 * Storage is best-effort throughout, same as drafts: private mode, a full
 * quota, or a blocked origin all mean "no persistence", never an error.
 */

import type { ChatMessageAttachment } from "@/components/shell/types";
import type { DraftStore } from "@/lib/chat/composer-drafts";
import { composerMessageText } from "@/lib/chat/composer-document";
import { parseImageMarkupRef } from "@/lib/chat/image-markup";

const PREFIX = "agent-os:composer-queue:";

/** A queued message nobody came back to in a month is abandoned, not pending. */
const QUEUE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type QueuedComposerMessage = {
  id: string;
  /**
   * What actually goes out: the draft after `composeMessage` — the pinned
   * command's `<command>` block, any `<agent-mention>` and `<use-skill>`
   * block, the typed text.
   */
  content: string;
  /** The user's own words, put back in the composer by "Edit". */
  typed: string;
  /** The `/command` pinned when this was queued, re-pinned by "Edit". */
  commandId: string | null;
  attachments: ChatMessageAttachment[];
  queuedAt: number;
  /**
   * Set while the message is on its way INTO the reply in progress (a steer:
   * docs/chat-follow-up-steer.md) rather than waiting behind it. It stays in
   * this list, shown as "on its way", until the run says what became of it:
   * read by the agent (it is in the transcript now, so the entry goes) or
   * given back unread (the marker comes off and it is an ordinary queued
   * message, sent when the reply ends).
   *
   * `signalId` is the id the agent computer stores the message under, known
   * once it has accepted it. Null while that request is in flight, and on an
   * entry restored from storage whose answer never reached this browser.
   */
  steer?: { runId: string; signalId: string | null };
};

/**
 * What a queued message can do ahead of its turn, for the thread as it is
 * right now (docs/chat-follow-up-steer.md):
 *
 * - `steer`: a reply is running and takes a message from this person. The
 *   row's Steer hands the message to it.
 * - `restart`: a reply is running that cannot take the message, but this
 *   person may stop it. Steer stops the reply and sends the message, which is
 *   what steering comes to where the reply cannot be joined.
 * - `send`: no reply is running (the queue is held, by a question the agent
 *   asked). The row offers Send now.
 * - `none`: someone else's reply is running. Nothing to offer: the row waits.
 */
export type QueuedAhead = "steer" | "restart" | "send" | "none";

export function queuedAhead(thread: {
  isRunning: boolean;
  /** The running reply is this person's to stop. */
  canStop: boolean;
  /** …and takes a steered message from them (`canSteerChatRun`, a new enough agent computer). */
  canSteer: boolean;
}): QueuedAhead {
  if (!thread.isRunning) return "send";
  if (!thread.canStop) return "none";
  return thread.canSteer ? "steer" : "restart";
}

/**
 * …and what that comes to for one queued message. Only words can join a
 * reply (a turn's files are staged when it starts), so a message with files
 * restarts it.
 */
export function queuedRowAction(
  ahead: QueuedAhead,
  entry: Pick<QueuedComposerMessage, "attachments">,
): QueuedAhead {
  return ahead === "steer" && entry.attachments.length > 0 ? "restart" : ahead;
}

/** An entry without its steer marker: an ordinary queued message. */
export function withoutSteer(entry: QueuedComposerMessage): QueuedComposerMessage {
  const queued = { ...entry };
  delete queued.steer;
  return queued;
}

/**
 * Is a steered entry in the transcript, i.e. did the agent read it?
 *
 * By id once the agent computer has named one: the row the stream drew, and
 * the stored row after a reload, both carry it as `steerId`. An entry with no
 * id yet (the answer to its request was lost to a reload) is matched the way
 * an optimistic bubble is matched to its stored copy: a steered row with the
 * same words, written no earlier than the entry was sent.
 */
export function steeredEntryInTranscript(
  entry: QueuedComposerMessage,
  transcript: ReadonlyArray<{ steerId?: string; body: string; createdAt?: string }>,
): boolean {
  if (!entry.steer) return false;
  const { signalId } = entry.steer;
  if (signalId) return transcript.some((row) => row.steerId === signalId);
  const words = entry.content.trim();
  return transcript.some((row) => {
    if (!row.steerId || row.body.trim() !== words) return false;
    const writtenAt = row.createdAt ? Date.parse(row.createdAt) : Number.NaN;
    // A minute of slack for two clocks; an unreadable time counts as a match.
    return !Number.isFinite(writtenAt) || writtenAt >= entry.queuedAt - 60_000;
  });
}

type StoredQueue = { v: 1; entries: QueuedComposerMessage[]; savedAt: number };

/**
 * The storage key for one thread's queue. Null when the workspace or thread
 * isn't known yet — callers treat that as "persistence off".
 */
export function composerQueueKey(
  workspaceSlug: string | null | undefined,
  threadId: string | null | undefined,
): string | null {
  if (!workspaceSlug || !threadId) return null;
  return `${PREFIX}${workspaceSlug}:${threadId}`;
}

function isAttachment(value: unknown): value is ChatMessageAttachment {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.driveObjectId === "string" &&
    typeof item.filename === "string" &&
    typeof item.mimeType === "string"
  );
}

/** A stored mark-up reference is used only if it still has its whole shape. */
function withCheckedMarkup(attachment: ChatMessageAttachment): ChatMessageAttachment {
  if (!("markup" in attachment)) return attachment;
  const { markup: stored, ...rest } = attachment;
  const markup = parseImageMarkupRef(stored);
  return markup ? { ...rest, markup } : rest;
}

function parseEntry(value: unknown): QueuedComposerMessage | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || item.id.length === 0) return null;
  if (typeof item.content !== "string" || typeof item.typed !== "string") {
    return null;
  }
  if (typeof item.queuedAt !== "number") return null;
  const commandId = typeof item.commandId === "string" ? item.commandId : null;
  const attachments = Array.isArray(item.attachments)
    ? item.attachments.filter(isAttachment).map(withCheckedMarkup)
    : [];
  if (item.content.trim().length === 0 && attachments.length === 0) return null;
  const steer = parseSteer(item.steer);
  return {
    id: item.id,
    content: item.content,
    typed: item.typed,
    commandId,
    attachments,
    queuedAt: item.queuedAt,
    ...(steer ? { steer } : {}),
  };
}

function parseSteer(value: unknown): QueuedComposerMessage["steer"] | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.runId !== "string" || item.runId.length === 0) return null;
  return {
    runId: item.runId,
    signalId: typeof item.signalId === "string" && item.signalId.length > 0 ? item.signalId : null,
  };
}

function parseQueue(raw: string | null): StoredQueue | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      (parsed as StoredQueue).v !== 1
    ) {
      return null;
    }
    const { entries, savedAt } = parsed as StoredQueue;
    if (!Array.isArray(entries) || typeof savedAt !== "number") return null;
    return {
      v: 1,
      entries: entries
        .map(parseEntry)
        .filter((entry): entry is QueuedComposerMessage => entry !== null),
      savedAt,
    };
  } catch {
    return null;
  }
}

export function readComposerQueueFrom(
  store: DraftStore,
  key: string,
  now: number = Date.now(),
): QueuedComposerMessage[] {
  const stored = parseQueue(store.getItem(key));
  if (!stored) return [];
  if (now - stored.savedAt > QUEUE_TTL_MS) {
    store.removeItem(key);
    return [];
  }
  return stored.entries;
}

/**
 * Mirror the queue. An empty queue REMOVES the entry — a message that was
 * sent, edited back, or dropped must never come back as queued.
 */
export function writeComposerQueueTo(
  store: DraftStore,
  key: string,
  entries: QueuedComposerMessage[],
  now: number = Date.now(),
): void {
  if (entries.length === 0) {
    store.removeItem(key);
    return;
  }
  const payload = JSON.stringify({
    v: 1,
    entries,
    savedAt: now,
  } satisfies StoredQueue);
  try {
    store.setItem(key, payload);
  } catch {
    // Out of quota. Unlike drafts there is nothing of ours worth evicting to
    // make room (a thread holds at most a handful of entries), so the queue
    // simply isn't persisted this time.
  }
}

/** `localStorage`, or null wherever it isn't reachable (SSR, private mode). */
function browserStore(): DraftStore | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readComposerQueue(key: string | null): QueuedComposerMessage[] {
  const store = browserStore();
  if (!store || !key) return [];
  try {
    return readComposerQueueFrom(store, key);
  } catch {
    return [];
  }
}

export function writeComposerQueue(
  key: string | null,
  entries: QueuedComposerMessage[],
): void {
  const store = browserStore();
  if (!store || !key) return;
  try {
    writeComposerQueueTo(store, key, entries);
  } catch {
    // Storage went away mid-session; the in-memory queue still works.
  }
}

/**
 * The one-line preview a queued row shows: the user's own words (a pinned
 * command as its `/name`, files as a count elsewhere), whitespace collapsed
 * so a multi-paragraph message reads as one truncated line.
 */
export function queuedMessagePreview(entry: QueuedComposerMessage): string {
  const words = composerMessageText(entry.typed).replace(/\s+/g, " ").trim();
  const command = entry.commandId ? `/${entry.commandId}` : "";
  if (command && words) return `${command} ${words}`;
  if (command) return command;
  if (words) return words;
  return entry.attachments.map((attachment) => attachment.filename).join(", ");
}
