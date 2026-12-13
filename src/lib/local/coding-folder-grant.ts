import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The pass a coding agent's command carries when it asks for a run in a
 * folder on the person's Mac (the Mac app only; docs/mac-coding-folder.md).
 *
 * The agent's `claude` or `codex` command runs inside the agent computer and
 * holds none of its secrets, so it cannot be trusted to say who it works for
 * or where. The web app writes that down once, when the agent's turn asks for
 * the folder (`POST /api/runtime/mac-folder/grant`: a turn the Mac's owner
 * started, a folder they picked for that agent), and signs it. The command
 * hands the signed pass back with every request, and the folder and agent are
 * read from the pass, never from the request.
 *
 * Signed with a key made from the host bridge's secret, which only the web
 * app holds and which changes each time the Mac app starts: a pass does not
 * outlive the app that gave it, and the agent then asks for a new one.
 *
 * No `server-only` here so the tests can run it; `./coding-folder` is the
 * server's side.
 */
export type CodingGrant = {
  tenantId: string;
  agentSlug: string;
  userId: string;
  /** The folder on the Mac, as the Mac app keeps it (absolute, no symlink). */
  folder: string;
  /** When it stops being accepted for a new run, in milliseconds. */
  exp: number;
  /**
   * The chat whose turn asked for it, when the agent computer says (from
   * 0.353.0). Only shown, never decides anything: the Mac app marks the
   * run's servers with it, and the chat list shows a server on its chat.
   */
  threadId?: string;
  /**
   * A git worktree of `folder`, by its folder's name only, that every run
   * with this pass starts in instead of the folder (docs/mac-coding-folder.md,
   * "Worktrees"). The Mac app turns the name into a checkout when a run
   * starts, and refuses it unless git links exactly one worktree of that name
   * to the folder: never a path, and never the folder in its place.
   */
  worktree?: string;
};

/** A turn that asks again gets a new one, so this only has to cover one long chat. */
export const CODING_GRANT_TTL_MS = 12 * 60 * 60_000;

const VERSION = "v1";

function mac(secret: string, purpose: string, text: string): Buffer {
  const key = createHmac("sha256", secret).update(`agent-os:${purpose}`).digest();
  return createHmac("sha256", key).update(text).digest();
}

export function signCodingGrant(grant: CodingGrant, secret: string): string {
  const payload = Buffer.from(JSON.stringify(grant)).toString("base64url");
  return `${VERSION}.${payload}.${mac(secret, "coding-grant", payload).toString("base64url")}`;
}

/**
 * The pass's contents when its signature is ours, or null. `expired` says
 * whether it is past its time: a run that already started is still read and
 * stopped with it, a new one is not started.
 */
export function readCodingGrant(
  token: string,
  secret: string,
  now: number = Date.now(),
): { grant: CodingGrant; expired: boolean } | null {
  const [version, payload, signature, ...rest] = token.split(".");
  if (version !== VERSION || !payload || !signature || rest.length > 0) return null;
  const given = Buffer.from(signature, "base64url");
  const ours = mac(secret, "coding-grant", payload);
  if (given.length !== ours.length || !timingSafeEqual(given, ours)) return null;
  let grant: Partial<CodingGrant>;
  try {
    grant = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<CodingGrant>;
  } catch {
    return null;
  }
  if (
    typeof grant.tenantId !== "string" ||
    typeof grant.agentSlug !== "string" ||
    typeof grant.userId !== "string" ||
    typeof grant.folder !== "string" ||
    typeof grant.exp !== "number"
  ) {
    return null;
  }
  if (grant.threadId !== undefined && !isChatId(grant.threadId)) delete grant.threadId;
  // A worktree that is not a name never becomes "the folder instead".
  if (grant.worktree !== undefined && !isWorktreeName(grant.worktree)) return null;
  return { grant: grant as CodingGrant, expired: now >= grant.exp };
}

const CHAT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A chat's id as the pass may carry it: a UUID. */
export function isChatId(value: unknown): value is string {
  return typeof value === "string" && CHAT_ID_RE.test(value);
}

const WORKTREE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/**
 * A worktree as an agent may name it: the name of its folder (letters,
 * digits, `.`, `_`, `-`, starting with a letter or digit), never a path.
 * The Mac app checks the same (CodingWorktrees.swift `isName`).
 */
export function isWorktreeName(value: unknown): value is string {
  return typeof value === "string" && WORKTREE_NAME_RE.test(value);
}

type RunScope = Pick<CodingGrant, "agentSlug" | "folder" | "worktree">;

/** What ties a run to the pass it was started with: its id alone reads nothing. */
export function codingRunKey(runId: string, grant: RunScope, secret: string): string {
  const scope = `${runId}\n${grant.agentSlug}\n${grant.folder}` + (grant.worktree ? `\nworktree:${grant.worktree}` : "");
  return mac(secret, "coding-run", scope).toString("base64url");
}

export function codingRunKeyMatches(
  key: string,
  runId: string,
  grant: RunScope,
  secret: string,
): boolean {
  const given = Buffer.from(key, "base64url");
  const ours = Buffer.from(codingRunKey(runId, grant, secret), "base64url");
  return given.length === ours.length && timingSafeEqual(given, ours);
}
