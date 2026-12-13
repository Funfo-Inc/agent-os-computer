import { existsSync } from "node:fs";
import { copyFile, lstat, mkdir, readdir, stat, utimes } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";

import { landingPath } from "./tools/common.js";
import { resolveWorkspaceIdentity } from "./workspace.js";

/**
 * File handoff across a delegation boundary.
 *
 * An agent's workspace is a *contained* sandbox rooted at `<root>/agents/<slug>`
 * (workspace.ts), and a subagent runs as itself — so it gets its own root. The
 * per-user/per-thread partition *inside* that root, though, is derived from the
 * request context, and the delegation tool hands the child the SAME request
 * context as the parent. The two agents therefore compute the *identical
 * relative path* and write it into different roots.
 *
 * On 2026-08-14 that ate an invoice: a Google Workspace agent delegated a
 * download to its browser subagent, the child saved
 * `users/<u>/workspace/<thread>/outputs/<invoice>.pdf` and reported that path
 * truthfully, and the parent's `ls` on the very same string hit its own empty
 * directory. Twice. From the outside it read as the subagent lying about work
 * it had in fact done.
 *
 * These hooks close the gap at the two delegation edges, so a path either agent
 * reports is a path the other can open:
 *
 *  - **inbound** (`onDelegationStart`) — workspace files the parent NAMED in the
 *    delegation prompt are copied into the child's identical path, so "read
 *    `outputs/invoice.pdf` and pull the total" works.
 *  - **outbound** (`onDelegationComplete`) — every file the child wrote inside
 *    this user+thread partition while the delegation ran is copied back to the
 *    parent's identical path, and the paths are appended to the result text the
 *    parent's model reads.
 *
 * Scoping is by (workspaceUser, threadId) resolved from the request context, and
 * never by wall-clock alone: the same child agent can be serving its own chat
 * with a different user at the same moment it is delegated to here, and that
 * user's files must never be swept into this parent's workspace.
 *
 * The copies run in the server, outside the command sandbox, so they never go
 * through a link: a source must be a regular file, and both ends must land
 * inside their partition once links are followed (dangling ones included). A
 * sandboxed command can plant `outputs/x.pdf -> /home/mastra/data/mastra.db`;
 * without this, naming it in a delegation prompt would copy the database into
 * the child's folder, and a dangling link would steer a copy anywhere.
 *
 * Everything here is best-effort. A handoff that fails must never fail the
 * delegation — the child's answer is still worth having without the bytes.
 */

/**
 * Per-delegation ceilings. Generous enough for a batch of downloads or a
 * recorded clip, low enough that a runaway child cannot fill the volume by
 * duplicating a tree into every parent that talks to it.
 */
export const MAX_HANDOFF_FILES = 25;
export const MAX_HANDOFF_BYTES = 512 * 1024 * 1024;
/** Ceiling on files pulled *in* from a prompt — an explicit list, so it is short. */
export const MAX_INBOUND_FILES = 10;

/**
 * Absorbs filesystem mtime granularity (1s on some backing stores) and the hook
 * overhead between `Date.now() - duration` and the child's first write.
 */
const MTIME_SLACK_MS = 1_000;

type Identity = { workspaceUser: string; threadId: string };

type RequestContextLike = { get: (key: string) => unknown } | undefined;

/** Mastra's `DelegationStartContext`, narrowed to what the handoff reads. */
export type DelegationStartLike = {
  primitiveId: string;
  primitiveType?: string;
  prompt: string;
  params?: { instructions?: string };
};

/** Mastra's `DelegationCompleteContext`, narrowed to what the handoff reads. */
export type DelegationCompleteLike = {
  primitiveId: string;
  primitiveType?: string;
  /** Mutated in place — see `appendHandoffNote`. */
  result: { text: string };
  duration: number;
};

/** `<root>/agents/<slug>` — the containment root of one agent's workspace. */
function agentRoot(root: string, slug: string): string {
  return join(root, "agents", slug);
}

/**
 * The workspace subtree this run owns, relative to an agent root. Identical for
 * parent and child — that sameness is the whole reason the mirror can be a
 * straight path-for-path copy.
 */
export function partitionRel(identity: Identity): string {
  const base = join("users", identity.workspaceUser, "workspace");
  return identity.threadId ? join(base, identity.threadId) : base;
}

/**
 * The partition's real location, or null when any part of the path to it is a
 * link (then it could lead anywhere, and nothing is handed across).
 */
function realPartition(agentAbs: string, partition: string): string | null {
  try {
    const expected = join(landingPath(agentAbs), partition);
    return landingPath(join(agentAbs, partition)) === expected ? expected : null;
  } catch {
    return null;
  }
}

/** Does `path`, links followed, land inside `realRoot` (a real path)? */
function landsIn(path: string, realRoot: string): boolean {
  try {
    const real = landingPath(path);
    return real === realRoot || real.startsWith(`${realRoot}${sep}`);
  } catch {
    // A link loop or an unreadable link: not something to copy.
    return false;
  }
}

/** Is `candidate` inside `parent` (or `parent` itself)? Lexical, post-resolve. */
function isInside(parent: string, candidate: string): boolean {
  const rel = relative(resolve(parent), resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(`..${sep}`) && !rel.includes(`..${sep}`));
}

/** `foo.pdf` -> `foo-2.pdf` until nothing is in the way. */
function unclaimed(absPath: string): string {
  if (!existsSync(absPath)) return absPath;
  const dir = dirname(absPath);
  const name = absPath.slice(dir.length + 1);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; ; n += 1) {
    const candidate = join(dir, `${stem}-${n}${ext}`);
    if (!existsSync(candidate)) return candidate;
  }
}

/**
 * Whole seconds, which is the only mtime resolution worth comparing across a
 * copy: `utimes` rounds sub-millisecond timestamps (a source at `…548.942ms`
 * comes back as `…549ms`), so a finer-grained equality test reports every file
 * as new and re-copies it as `-2`, `-3`, … on each delegation in a long thread.
 * A second is also the granularity of the coarsest filesystem this may land on.
 */
function mtimeSeconds(mtimeMs: number): number {
  return Math.floor(mtimeMs / 1000);
}

/**
 * Copy one file across roots, preserving mtime.
 *
 * The mtime is not cosmetic: it is what makes a repeat handoff idempotent. A
 * destination with the same size AND mtime is a file this mirror already wrote,
 * so it is left alone. A destination that differs is somebody else's file and
 * keeps its name; the incoming copy steps aside.
 */
async function mirrorFile(
  absSrc: string,
  absDst: string,
  /** Real path of the destination partition; the copy must land inside it. */
  dstPartition: string,
): Promise<{ path: string; bytes: number } | null> {
  // lstat: a link is never copied through, whatever it points at.
  const src = await lstat(absSrc);
  if (!src.isFile()) return null;
  const stamp = mtimeSeconds(src.mtimeMs);
  if (existsSync(absDst)) {
    const dst = await stat(absDst).catch(() => null);
    if (dst && dst.size === src.size && mtimeSeconds(dst.mtimeMs) === stamp) {
      return { path: absDst, bytes: 0 };
    }
  }
  const target = unclaimed(absDst);
  if (!landsIn(target, dstPartition)) return null;
  await mkdir(dirname(target), { recursive: true });
  await copyFile(absSrc, target);
  await utimes(target, stamp, stamp).catch(() => undefined);
  return { path: target, bytes: src.size };
}

/**
 * Files under `dir` modified at or after `since`, newest-first callers be
 * damned — order is directory order, which is stable enough for a note.
 *
 * Symlinks are never followed and never collected: a project bundle is mounted
 * into an agent root by symlink, and a link is shared state already — copying
 * *through* one would duplicate a Project's canonical file into a private
 * workspace. `readdir(withFileTypes)` reports links as neither file nor
 * directory, so both filters fall out of the type check for free.
 *
 * Dotfiles are skipped wholesale. The one that matters is `.todos.json`: the
 * child keeps its own todo list in the same partition, and mirroring it back
 * would overwrite the parent's in-flight plan with the subagent's.
 */
async function filesModifiedSince(dir: string, since: number, budget: number): Promise<string[]> {
  const found: string[] = [];
  const walk = async (current: string): Promise<void> => {
    if (found.length >= budget) return;
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (found.length >= budget) return;
      if (entry.name.startsWith(".")) continue;
      const abs = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(abs);
      } else if (entry.isFile()) {
        const info = await stat(abs).catch(() => null);
        if (info?.isFile() && info.mtimeMs >= since) found.push(abs);
      }
    }
  };
  await walk(dir);
  return found;
}

/**
 * Workspace paths the delegation prompt names.
 *
 * Deliberately loose — it collects any slash-bearing run of non-whitespace and
 * lets the filesystem adjudicate. Filenames here are routinely Japanese with
 * `¥` and `,` in them (`260731_株式会社草深堂_¥33,255_7月分.pdf`), so an
 * ASCII-only path pattern would miss exactly the files that matter. A candidate
 * that does not resolve inside the partition, or does not exist, is dropped.
 */
export function pathsNamedIn(prompt: string): string[] {
  const out = new Set<string>();
  for (const raw of prompt.match(/[^\s"'`<>|]*\/[^\s"'`<>|]+/gu) ?? []) {
    const trimmed = raw.replace(/[.,;:)\]）」』】。、]+$/u, "");
    if (trimmed.includes("/")) out.add(trimmed);
  }
  return [...out];
}

/**
 * Resolve a prompt-named path against the partition. Accepts both the full
 * `users/<u>/workspace/<t>/outputs/x.pdf` an agent quotes back and the
 * `outputs/x.pdf` it shortens to, and refuses anything that lands outside the
 * partition — a prompt must not be able to reach another user's files by
 * writing `../`.
 */
function resolveInPartition(root: string, partition: string, named: string): string | null {
  const partitionAbs = join(root, partition);
  for (const candidate of [join(root, named), join(partitionAbs, named)]) {
    if (!isInside(partitionAbs, candidate)) continue;
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Tell the parent's model where the bytes actually are.
 *
 * Mutating `result.text` looks impolite, but it is the supported seam: the
 * delegation tool hands this exact object to the hook and then `return result`s
 * it as the tool output, so the append is what the parent reads. If a future
 * version stops sharing the object the note is silently lost and the files are
 * still mirrored — the child's own reported path is true by then either way.
 */
function appendHandoffNote(result: { text: string }, childSlug: string, paths: string[]): void {
  if (paths.length === 0) return;
  const list = paths.map((path) => `- ${path}`).join("\n");
  result.text = `${result.text}

[files handed over] ${paths.length} file(s) ${childSlug} saved are now in your own workspace at these paths:
${list}`;
}

/**
 * Build the `delegation` hooks for one parent agent and one request.
 *
 * Called from the parent's `defaultOptions` — which the runtime resolves per
 * request, so `requestContext` here is the live one and the identity it yields
 * is the same one both agents' workspace tools resolve.
 */
export function delegationFileHandoff(
  root: string,
  parentSlug: string,
  requestContext: RequestContextLike,
): {
  onDelegationStart: (
    context: DelegationStartLike,
  ) => Promise<{ modifiedInstructions?: string } | void>;
  onDelegationComplete: (context: DelegationCompleteLike) => Promise<void>;
} {
  const identity = resolveWorkspaceIdentity(requestContext);

  const onDelegationStart = async (
    context: DelegationStartLike,
  ): Promise<{ modifiedInstructions?: string } | void> => {
    if (!identity || context.primitiveType === "workflow") return;
    const partition = partitionRel(identity);
    // Awaited, not fire-and-forget: the child starts reading the moment this
    // hook returns, and a file that lands after it has already looked is a file
    // it reports as missing.
    try {
      const parentAbs = agentRoot(root, parentSlug);
      const childAbs = agentRoot(root, context.primitiveId);
      const parentPartition = realPartition(parentAbs, partition);
      const childPartition = realPartition(childAbs, partition);
      let copied = 0;
      for (const named of parentPartition && childPartition ? pathsNamedIn(context.prompt) : []) {
        if (copied >= MAX_INBOUND_FILES) break;
        const src = resolveInPartition(parentAbs, partition, named);
        if (!src || !landsIn(src, parentPartition!)) continue;
        const rel = relative(parentAbs, src);
        const done = await mirrorFile(src, join(childAbs, rel), childPartition!);
        if (done) copied += 1;
      }
    } catch (error) {
      console.warn(
        `[delegation-files] inbound_failed parent=${parentSlug} child=${context.primitiveId} reason=${(error as Error).message}`,
      );
    }
    // Appended, never replacing: `params.instructions` is the guidance the
    // parent's model wrote for this specific hand-off, and Mastra takes whatever
    // we return here as the whole string.
    const note = `Files you save under \`${partition}/\` are handed back to the agent that asked you for this work, at that same path. Save anything they need to open — downloads, exports, generated documents — there, and name the path in your answer.`;
    const existing = context.params?.instructions?.trim();
    return { modifiedInstructions: existing ? `${existing}\n\n${note}` : note };
  };

  const onDelegationComplete = async (context: DelegationCompleteLike): Promise<void> => {
    if (!identity || context.primitiveType === "workflow") return;
    try {
      const partition = partitionRel(identity);
      const childAbs = agentRoot(root, context.primitiveId);
      const parentAbs = agentRoot(root, parentSlug);
      const childPartition = join(childAbs, partition);
      const childReal = realPartition(childAbs, partition);
      const parentReal = realPartition(parentAbs, partition);
      if (!childReal || !parentReal || !existsSync(childPartition)) return;
      const since = Date.now() - context.duration - MTIME_SLACK_MS;
      const candidates = await filesModifiedSince(childPartition, since, MAX_HANDOFF_FILES);
      const handed: string[] = [];
      let bytes = 0;
      for (const src of candidates) {
        if (!landsIn(src, childReal)) continue;
        const rel = relative(childAbs, src);
        const info = await stat(src).catch(() => null);
        if (!info) continue;
        if (bytes + info.size > MAX_HANDOFF_BYTES) break;
        const done = await mirrorFile(src, join(parentAbs, rel), parentReal);
        if (!done) continue;
        bytes += done.bytes;
        handed.push(relative(parentAbs, done.path));
      }
      appendHandoffNote(context.result, context.primitiveId, handed);
    } catch (error) {
      console.warn(
        `[delegation-files] outbound_failed parent=${parentSlug} child=${context.primitiveId} reason=${(error as Error).message}`,
      );
    }
  };

  return { onDelegationStart, onDelegationComplete };
}
