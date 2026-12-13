/**
 * The agent-side half of content authorship (docs/architecture/projects.md §4.4).
 *
 * An agent reaches a Project through `agents/<slug>/projects/<id>`, a symlink to
 * the one canonical bundle. Files written that way land on the volume with no
 * record of who wrote them: every agent's symlink resolves to the same
 * directory, and the runtime volume reports no birth time, so afterwards there
 * is nothing left to recover a name from. `reconcile` can only say "this
 * appeared".
 *
 * The identity does exist, though — at the moment of the call, in the tool that
 * made it. `LocalFilesystem` is where `mastra_workspace_write_file`,
 * `edit_file` and `delete` all end up (they call `writeFile` / `deleteFile` on
 * it), and it is constructed per agent, so wrapping those methods captures the
 * writer while we still have one.
 *
 * Deliberately narrow:
 *
 * - **Only inside Project bundles.** An agent's own workspace is private and has
 *   no byline to fill in.
 * - **Creations are creations, edits are edits.** An overwrite is reported as an
 *   `update`, never a `create`, so `edit_file` cannot quietly reassign a Page to
 *   whoever touched it last. The activity log ignores updates (who *made*
 *   something doesn't change); page history records them (who *changed* it).
 * - **Never fatal.** Attribution is an annotation on a write that already
 *   succeeded; if recording it fails, the write still stands and the file simply
 *   falls back to being adopted anonymously.
 *
 * The shell is still outside all of this: `execute_command` writes through the
 * kernel, not through here, so files an agent creates with `cat >` or a script
 * remain anonymous adoptions.
 */

import { realpath } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";

import { LocalFilesystem } from "@mastra/core/workspace";

/** Where a write landed, once resolved to the canonical bundle. */
export type ProjectFileTarget = { projectId: string; path: string };

/** Resolved `<root>/projects`, per root. Stable for the life of the process and
 * consulted on every agent write, so it is worth not re-walking. Only successes
 * are cached: the directory may simply not exist yet. */
const projectsRootCache = new Map<string, string>();

async function projectsRootFor(root: string): Promise<string | null> {
  const cached = projectsRootCache.get(root);
  if (cached) return cached;
  try {
    const resolved = await realpath(join(root, "projects"));
    projectsRootCache.set(root, resolved);
    return resolved;
  } catch {
    return null; // no bundles on this volume yet
  }
}

/**
 * Map an absolute path to the Project bundle it belongs to, following symlinks
 * so a write through `agents/<slug>/projects/<id>/…` is recognised as the
 * canonical `<root>/projects/<id>/…` that it actually is.
 *
 * Resolves the *parent* directory: the file itself may not exist yet (we are
 * about to create it) or may already be gone (we just deleted it).
 *
 * Most calls are for an agent's own workspace, which is the hot path for any
 * write-heavy agent, so the cheap textual check comes first — both the canonical
 * bundle and the agent's symlink to it contain a `projects` segment, and
 * anything else cannot possibly resolve into one. A workspace directory that
 * happens to be named `projects` still gets the full check below and still
 * resolves to null; the fast path only decides who pays for `realpath`.
 */
export async function resolveProjectFile(
  root: string,
  absPath: string,
): Promise<ProjectFileTarget | null> {
  if (!absPath.includes(`${sep}projects${sep}`)) return null;

  const projectsRoot = await projectsRootFor(root);
  if (!projectsRoot) return null;

  let realDir: string;
  try {
    realDir = await realpath(dirname(absPath));
  } catch {
    return null; // parent vanished — nothing we can attribute
  }
  const full = join(realDir, basename(absPath));
  if (!full.startsWith(projectsRoot + sep)) return null;

  const [projectId, ...rest] = full.slice(projectsRoot.length + 1).split(sep);
  if (!projectId || rest.length === 0) return null;
  return { projectId, path: rest.join("/") };
}

export type AttributionSink = (
  target: ProjectFileTarget,
  verb: "create" | "update" | "delete",
  agentSlug: string,
) => Promise<void>;

type AttributionConfig = {
  /** `MASTRA_ROOT` — the parent of `projects/`. */
  root: string;
  /** The agent whose tools this filesystem belongs to. */
  agentSlug: string;
  /** Where recorded writes go (the Project store, in production). */
  record: AttributionSink;
};

/** A `LocalFilesystem` that names the agent behind each file it creates, edits
 * or deletes in a Project bundle. Behaviourally identical for everything else. */
export class AttributedFilesystem extends LocalFilesystem {
  constructor(
    options: ConstructorParameters<typeof LocalFilesystem>[0],
    private readonly attribution: AttributionConfig,
  ) {
    super(options);
  }

  override async writeFile(
    ...args: Parameters<LocalFilesystem["writeFile"]>
  ): Promise<void> {
    const [inputPath] = args;
    // Resolve before writing so a write outside any bundle — the common case
    // for a write-heavy agent — costs one string check and nothing else.
    const target = await this.target(inputPath);
    if (!target) {
      await super.writeFile(...args);
      return;
    }
    // Afterwards every path exists, so this is the only chance to tell a
    // creation from an edit.
    const existed = await this.exists(inputPath).catch(() => true);
    await super.writeFile(...args);
    await this.send(target, existed ? "update" : "create");
  }

  override async deleteFile(
    ...args: Parameters<LocalFilesystem["deleteFile"]>
  ): Promise<void> {
    const [inputPath] = args;
    // Resolved before the unlink, while the path still leads somewhere.
    const target = await this.target(inputPath);
    await super.deleteFile(...args);
    if (target) await this.send(target, "delete");
  }

  override async moveFile(
    ...args: Parameters<LocalFilesystem["moveFile"]>
  ): Promise<void> {
    const [src, dest] = args;
    const from = await this.target(src);
    await super.moveFile(...args);
    if (from) await this.send(from, "delete");
    await this.record(dest, "create");
  }

  override async copyFile(
    ...args: Parameters<LocalFilesystem["copyFile"]>
  ): Promise<void> {
    const [, dest] = args;
    const target = await this.target(dest);
    if (!target) {
      await super.copyFile(...args);
      return;
    }
    const existed = await this.exists(dest).catch(() => true);
    await super.copyFile(...args);
    await this.send(target, existed ? "update" : "create");
  }

  private async target(inputPath: string): Promise<ProjectFileTarget | null> {
    try {
      const abs = this.resolveAbsolutePath(inputPath) ?? resolve(inputPath);
      return await resolveProjectFile(this.attribution.root, abs);
    } catch {
      return null;
    }
  }

  private async record(inputPath: string, verb: "create" | "delete"): Promise<void> {
    const target = await this.target(inputPath);
    if (target) await this.send(target, verb);
  }

  private async send(target: ProjectFileTarget, verb: "create" | "update" | "delete"): Promise<void> {
    // The file is already written. A failure here costs the byline, nothing more.
    await this.attribution
      .record(target, verb, this.attribution.agentSlug)
      .catch(() => undefined);
  }
}
