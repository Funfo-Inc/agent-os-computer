/**
 * One Claude Code or Codex session per chat, so every message goes on in it
 * instead of starting a new one.
 *
 * A coding agent (Claude Code Cody, Codex Ada) works through the CLI, and each
 * run is a session the CLI can continue (`claude -p --resume <id>`,
 * `codex exec resume <id>`), keeping what it already read and found. Its
 * instructions say to continue one, but only with the id in hand, and the id
 * is in a tool result or a follow-up note several turns back. In practice the
 * agent started a new session almost every message: in one Mac app chat
 * (2026-12-03) 16 runs about one worktree audit made 13 sessions, each one
 * reading the repository again from nothing, about $9 in all.
 *
 * So a chat in Agent OS has one session of the CLI, as a chat in the CLI's own
 * app would: one per directory the CLI runs from, since a session belongs to
 * its directory (two folders on a Mac are two projects). When a run the agent
 * computer watches ends (process-follow-ups.ts: every coding run in a chat
 * with a person), its session becomes that directory's session for the chat,
 * in place of any earlier one. Each later turn of the coding agent in that
 * chat starts with a note naming it and the rule to continue it
 * (`codingSessionContextMessages`, from background-runs.ts). A new session
 * starts only when the person asks for a fresh start, while a run of the
 * session is still going, or when the CLI no longer has it; it then takes the
 * old one's place.
 *
 * Kept: the session id, the directory, when its last run ended and how. Not
 * kept: anything the CLI said, which the conversation already holds. A session
 * untouched for `KEEP_MS` is no longer offered: Claude Code deletes its own
 * sessions after 30 days by default.
 *
 * Kept in `<root>/.funfo/coding-sessions.json`, outside every agent's folder,
 * so no command reads another person's sessions. Only the person a session
 * was started for is offered it, in the chat it was started in. Deleting an
 * agent, a chat or a person's data removes their entries
 * (`deleteCodingSessions`, from data-deletion.ts).
 */
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { codingRunIndex, SESSION_ID, type CodingCli } from "./coding-activity.js";
import { fromLegacyRoot } from "./root-move.js";

/** Directories (with their sessions) kept per chat, the most recently used first. */
export const MAX_DIRECTORIES_PER_CHAT = 3;
/** Chats remembered on this agent computer; the least recently used go first. */
export const MAX_CHATS = 2_000;
/** A session untouched this long is not offered again (Claude Code's own default clean-up). */
export const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const DIRECTORY_CHARS = 300;

export type CodingSession = {
  cli: CodingCli;
  id: string;
  /** The directory the run was started from, as the command named it, or null when it did not. */
  directory: string | null;
  endedAt: string;
  exitCode: number | null;
  stopped: boolean;
};

export type CodingSessionOwner = { agentSlug: string; chatId: string; userId: string };

type Chat = CodingSessionOwner & { updatedAt: string; sessions: CodingSession[] };
type SessionFile = { version: 1; chats: Record<string, Chat> };

let loaded: { root: string; file: SessionFile } | null = null;
let writing: Promise<void> = Promise.resolve();

function sessionPath(root: string): string {
  return join(root, ".funfo", "coding-sessions.json");
}

function chatKey(owner: CodingSessionOwner): string {
  return JSON.stringify([owner.agentSlug, owner.chatId, owner.userId]);
}

/** One session per CLI and directory. */
function place(session: Pick<CodingSession, "cli" | "directory">): string {
  return `${session.cli}\u0000${session.directory ?? ""}`;
}

function isSession(value: unknown): value is CodingSession {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    (entry.cli === "claude" || entry.cli === "codex") &&
    typeof entry.id === "string" &&
    SESSION_ID.test(entry.id) &&
    (entry.directory === null || typeof entry.directory === "string") &&
    typeof entry.endedAt === "string" &&
    (entry.exitCode === null || typeof entry.exitCode === "number") &&
    typeof entry.stopped === "boolean"
  );
}

function load(root: string): SessionFile {
  if (loaded?.root === root) return loaded.file;
  const file: SessionFile = { version: 1, chats: {} };
  try {
    const path = sessionPath(root);
    if (existsSync(path)) {
      const raw = JSON.parse(readFileSync(path, "utf8")) as { chats?: unknown };
      if (raw.chats && typeof raw.chats === "object") {
        for (const chat of Object.values(raw.chats as Record<string, unknown>)) {
          const value = chat as Partial<Chat> | null;
          if (
            typeof value?.agentSlug !== "string" ||
            typeof value.chatId !== "string" ||
            typeof value.userId !== "string" ||
            typeof value.updatedAt !== "string"
          ) {
            continue;
          }
          const owner = { agentSlug: value.agentSlug, chatId: value.chatId, userId: value.userId };
          const sessions = Array.isArray(value.sessions)
            ? (value.sessions as unknown[])
                .filter(isSession)
                // A directory saved before the folder moved off /home/mastra
                // (root-move.ts) is named by its new path.
                .map(({ cli, id, directory, endedAt, exitCode, stopped }) => ({
                  cli,
                  id,
                  directory: directory === null ? null : fromLegacyRoot(directory, root),
                  endedAt,
                  exitCode,
                  stopped,
                }))
            : [];
          if (sessions.length) {
            file.chats[chatKey(owner)] = { ...owner, updatedAt: value.updatedAt, sessions: sessions.slice(0, MAX_DIRECTORIES_PER_CHAT) };
          }
        }
      }
    }
  } catch (error) {
    // A damaged file costs the sessions, never a turn.
    console.warn("[coding-sessions] could not read the saved sessions:", error instanceof Error ? error.message : error);
  }
  loaded = { root, file };
  return file;
}

/** Write the file. The returned promise rejects on failure; the queue itself never does. */
function save(root: string, file: SessionFile): Promise<void> {
  const path = sessionPath(root);
  const body = JSON.stringify(file);
  const task = writing.then(async () => {
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, body, { mode: 0o600 });
    await rename(temporary, path);
  });
  writing = task.catch(() => undefined);
  return task;
}

/** The session id in a run's output, for a run whose steps were not read live (`--output-format json`, plain Codex). */
export function sessionIdOfOutput(cli: CodingCli, stdout: string, stderr: string): string | null {
  if (cli === "claude") {
    const ids = [...stdout.matchAll(/"session_id"\s*:\s*"([^"\\]{8,100})"/g)].map((match) => match[1]!);
    const id = ids.at(-1);
    return id && SESSION_ID.test(id) ? id : null;
  }
  const id =
    /"thread_id"\s*:\s*"([^"\\]{8,100})"/.exec(stdout)?.[1] ??
    /^session id:\s*(\S{8,100})\s*$/im.exec(stderr)?.[1] ??
    /^session id:\s*(\S{8,100})\s*$/im.exec(stdout)?.[1];
  return id && SESSION_ID.test(id) ? id : null;
}

/**
 * The directory a command starts its run from: the last `cd` before the run
 * (`cd 'users/…/on-this-mac/x' && claude -p …`), else the command's own
 * working directory. Null when neither names one, or the `cd` takes a variable.
 */
export function directoryOfCommand(command: string, cwd?: string | null): string | null {
  const start = codingRunIndex(command);
  const before = start < 0 ? command : command.slice(0, start);
  const cds = [...before.matchAll(/(?:^|[;&|(]|&&)\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|)]+))/g)];
  const last = cds.at(-1);
  const named = last ? (last[1] ?? last[2] ?? last[3] ?? "") : "";
  if (named) return /[$`]/.test(named) ? null : named.slice(0, DIRECTORY_CHARS);
  return cwd ? cwd.slice(0, DIRECTORY_CHARS) : null;
}

function fresh(session: CodingSession, now: number): boolean {
  const ended = Date.parse(session.endedAt);
  return Number.isFinite(ended) && now - ended < KEEP_MS;
}

/**
 * A finished run's session becomes its directory's session for the chat, in
 * place of any earlier one there. Resolves once saved; never rejects.
 */
export function noteCodingSession(
  root: string,
  owner: CodingSessionOwner,
  run: Omit<CodingSession, "endedAt"> & { endedAt?: string },
): Promise<void> {
  if (!SESSION_ID.test(run.id)) return Promise.resolve();
  const file = load(root);
  const key = chatKey(owner);
  const endedAt = run.endedAt ?? new Date().toISOString();
  const now = Date.parse(endedAt);
  const session: CodingSession = {
    cli: run.cli,
    id: run.id,
    // A run started through the old path (`cd /home/mastra/…`, still a link
    // where the folder moved) is the same place as the new path names.
    directory: run.directory === null ? null : fromLegacyRoot(run.directory, root),
    endedAt,
    exitCode: run.exitCode,
    stopped: run.stopped,
  };
  const earlier = (file.chats[key]?.sessions ?? []).filter(
    // The same session run from elsewhere moves here, so it is offered once.
    (entry) => place(entry) !== place(session) && entry.id !== session.id && fresh(entry, now),
  );
  file.chats[key] = { ...owner, updatedAt: endedAt, sessions: [session, ...earlier].slice(0, MAX_DIRECTORIES_PER_CHAT) };
  const keys = Object.keys(file.chats);
  if (keys.length > MAX_CHATS) {
    keys
      .sort((a, b) => file.chats[a]!.updatedAt.localeCompare(file.chats[b]!.updatedAt))
      .slice(0, keys.length - MAX_CHATS)
      .forEach((old) => delete file.chats[old]);
  }
  return save(root, file).catch((error) => {
    console.warn("[coding-sessions] could not save the sessions:", error instanceof Error ? error.message : error);
  });
}

/** The chat's sessions still worth continuing, the most recently used first. */
export function codingSessionsOf(root: string, owner: CodingSessionOwner, now = Date.now()): CodingSession[] {
  return (load(root).chats[chatKey(owner)]?.sessions ?? []).filter((session) => fresh(session, now));
}

/** What a deletion covers: an agent, conversations, people (data-deletion.ts). */
export type CodingSessionScope = {
  agentSlug: string | null;
  threadIds: readonly string[];
  userIds: readonly string[];
};

/**
 * Count (`purge` false) or remove the chats in scope. Rejects when the file
 * cannot be written, so the deletion job retries.
 */
export async function deleteCodingSessions(
  root: string,
  scope: CodingSessionScope,
  purge: boolean,
): Promise<{ found: number; removed: number }> {
  const path = sessionPath(root);
  if (existsSync(path)) {
    try {
      JSON.parse(readFileSync(path, "utf8"));
    } catch {
      // A file that cannot be read cannot be told apart: all of it is in scope,
      // and it is only the sessions to continue, so it goes whole.
      if (!purge) return { found: 1, removed: 0 };
      await rm(path, { force: true });
      loaded = null;
      return { found: 1, removed: 1 };
    }
  }
  const file = load(root);
  const threads = new Set(scope.threadIds);
  const users = new Set(scope.userIds);
  const matching = Object.entries(file.chats)
    .filter(([, chat]) => chat.agentSlug === scope.agentSlug || threads.has(chat.chatId) || users.has(chat.userId))
    .map(([key]) => key);
  if (!purge || matching.length === 0) return { found: matching.length, removed: 0 };
  for (const key of matching) delete file.chats[key];
  await save(root, file);
  return { found: matching.length, removed: matching.length };
}

const CLI_NAME: Record<CodingCli, string> = { claude: "Claude Code", codex: "Codex" };

function ago(endedAt: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(endedAt)) / 60_000));
  if (!Number.isFinite(minutes)) return "earlier";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** The note a coding agent's turn starts with, naming the chat's session. */
export function formatCodingSessionMessage(sessions: readonly CodingSession[], now = Date.now()): { role: "user"; content: string } {
  const lines = sessions.map((session) => {
    const where = session.directory ? `run from \`${session.directory}\`` : "run without a `cd`, from the shell's own starting directory";
    const how = session.stopped
      ? ", stopped before it finished"
      : session.exitCode !== null && session.exitCode !== 0
        ? `, exit ${session.exitCode}`
        : "";
    return `- ${CLI_NAME[session.cli]} session \`${session.id}\`, ${where}; its last run ended ${ago(session.endedAt, now)}${how}.`;
  });
  return {
    role: "user",
    content: [
      sessions.length === 1
        ? "This chat's coding CLI session (a note from the agent computer, not from the sender):"
        : "This chat's coding CLI sessions, one per directory (a note from the agent computer, not from the sender):",
      ...lines,
      "A chat here has one session per directory, as a chat in the CLI's own app would. Every run in this chat continues the session of the directory it runs from, for a new task or question too: `claude -p --resume <session id> …` or `codex exec resume <session id> …`, from that same directory, with every flag again (a resumed run keeps none). The CLI then keeps what it already read and found.",
      "Start a new session only when the person asks for a fresh start, when the run is from a directory with no session here, while a run of that session is still going, or when the CLI answers that the session no longer exists. The new one then takes its place here.",
    ].join("\n"),
  };
}

type ContextReader = { get?: (key: string) => unknown } | null | undefined;

/** The note for this turn, or nothing when the chat has no session for this person. */
export function codingSessionContextMessages(
  root: string,
  agentSlug: string,
  requestContext: ContextReader,
  now = Date.now(),
): Array<{ role: "user"; content: string }> {
  try {
    const chatId = requestContext?.get?.("session_id");
    const userId = requestContext?.get?.("user_id");
    if (!root || typeof chatId !== "string" || typeof userId !== "string") return [];
    // Not for a visitor or a chat app: no one there drives the CLI's sessions.
    if (requestContext?.get?.("visitor_turn") || requestContext?.get?.("channel")) return [];
    const sessions = codingSessionsOf(root, { agentSlug, chatId, userId }, now);
    return sessions.length ? [formatCodingSessionMessage(sessions, now)] : [];
  } catch (error) {
    // A convenience: it never costs the turn.
    console.warn("[coding-sessions] no session note for this turn:", error instanceof Error ? error.message : error);
    return [];
  }
}

export function resetCodingSessionsForTests(): void {
  loaded = null;
  writing = Promise.resolve();
}
