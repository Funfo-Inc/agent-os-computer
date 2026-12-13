import { AsyncLocalStorage } from "node:async_hooks";
import { realpathSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

import {
  PermissionError,
  type FileEntry,
  type FileStat,
  type ListOptions,
  type ReadOptions,
} from "@mastra/core/workspace";

import { noteFileRead } from "./file-ref.js";
import { AttributedFilesystem } from "./projects/attributed-filesystem.js";
import { landingPath } from "./tools/common.js";
import { scopeAllowsPath, type WorkspaceScope } from "./workspace-scope.js";

/**
 * The agent's file tools for one request scope (workspace-scope.ts): the same
 * contained, attributed filesystem, minus the parts of `users/` (and the
 * per-scope HOME dirs) this request may not see. Every operation passes
 * Mastra's `assertPathContained`, which is checked here against both the path
 * as given and where its links lead. Listings drop what the scope can't see,
 * so another person's folder doesn't even show up.
 *
 * The folders leading to a visible one (`users/`, `users/<x>/workspace` for a
 * conversation) may be listed and stat'ed, nothing more: deleting, copying or
 * moving one of them would reach everything under it.
 */
export class ScopedFilesystem extends AttributedFilesystem {
  private readonly agentRoot: string;
  private readonly agentRootReal: string;
  /** Set while a listing or stat runs: parents of visible folders are fine there. */
  private readonly lookingOnly = new AsyncLocalStorage<boolean>();

  constructor(
    options: ConstructorParameters<typeof AttributedFilesystem>[0],
    attribution: ConstructorParameters<typeof AttributedFilesystem>[1],
    private readonly scope: WorkspaceScope | null,
  ) {
    super(options, attribution);
    this.agentRoot = resolve(options.basePath);
    this.agentRootReal = realOrSelf(this.agentRoot);
    if (!scope) return;
    // `assertPathContained` is private in Mastra's typings but an ordinary
    // method at runtime, and the writing operations (write, delete, move,
    // copy, mkdir, rmdir) call it through `this`, so an instance property in
    // front of it covers them. Reads no longer do: from @mastra/core 1.8x they
    // open the file through a separate private path, which is why readFile,
    // stat and exists check the scope themselves below. A core that drops
    // the method fails closed here instead of quietly skipping the check.
    const self = this as unknown as { assertPathContained?: (abs: string) => Promise<void> };
    if (typeof self.assertPathContained !== "function") {
      throw new Error("ScopedFilesystem: LocalFilesystem.assertPathContained is gone; the scope check needs a new hook");
    }
    const contained = self.assertPathContained.bind(this);
    self.assertPathContained = async (absolutePath: string) => {
      await contained(absolutePath);
      if (!this.visible(absolutePath, { ancestor: this.lookingOnly.getStore() === true, followLinks: true })) {
        throw new PermissionError(absolutePath, "access (not part of this conversation)");
      }
    };
  }

  override async readdir(inputPath: string, options?: ListOptions): Promise<FileEntry[]> {
    if (!this.scope) return super.readdir(inputPath, options);
    const dir = this.resolveAbsolutePath(inputPath) ?? resolve(this.agentRoot, inputPath);
    // Return nothing rather than throw: Mastra's recursive listing calls back
    // into readdir for every subfolder, and one hidden folder must not fail it.
    if (!this.visible(dir, { ancestor: true, followLinks: true })) return [];
    const entries = await this.lookingOnly.run(true, () => super.readdir(inputPath, options));
    // A plain entry lands where its name says (its folder was checked above);
    // a link is followed.
    return entries.filter((entry) =>
      this.visible(resolve(dir, entry.name), { ancestor: true, followLinks: entry.isSymlink === true }),
    );
  }

  override async stat(inputPath: string): Promise<FileStat> {
    this.assertVisible(inputPath, { ancestor: true });
    return this.lookingOnly.run(true, () => super.stat(inputPath));
  }

  override async exists(inputPath: string): Promise<boolean> {
    // Someone else's file doesn't exist as far as this request can tell.
    if (!this.visibleInput(inputPath, { ancestor: true })) return false;
    return this.lookingOnly.run(true, () => super.exists(inputPath));
  }

  override async readFile(inputPath: string, options?: ReadOptions): Promise<string | Buffer> {
    this.assertVisible(inputPath, { ancestor: false });
    const content = await super.readFile(inputPath, options);
    // The file tool reads a picture or a PDF as base64 to hand it to the model.
    // Noting where those bytes came from lets the saved chat point at the file
    // instead of keeping two more copies of it (file-ref.ts).
    if (typeof content === "string" && options?.encoding === "base64") {
      await noteFileRead(this.resolveAbsolutePath(inputPath) ?? resolve(this.agentRoot, inputPath), content);
    }
    return content;
  }

  /** `visible` for a path as a tool gives it, links followed. */
  private visibleInput(inputPath: string, options: { ancestor: boolean }): boolean {
    if (!this.scope) return true;
    const absolutePath = this.resolveAbsolutePath(inputPath) ?? resolve(this.agentRoot, inputPath);
    return this.visible(absolutePath, { ancestor: options.ancestor, followLinks: true });
  }

  private assertVisible(inputPath: string, options: { ancestor: boolean }): void {
    if (this.visibleInput(inputPath, options)) return;
    const absolutePath = this.resolveAbsolutePath(inputPath) ?? resolve(this.agentRoot, inputPath);
    throw new PermissionError(absolutePath, "access (not part of this conversation)");
  }

  /** In scope lexically and, with `followLinks`, once links are followed. */
  private visible(absolutePath: string, options: { ancestor: boolean; followLinks: boolean }): boolean {
    const scope = this.scope;
    if (!scope) return true;
    const allows = (rel: string) =>
      !insideRoot(rel) || scopeAllowsPath(scope, this.agentRoot, rel, { ancestor: options.ancestor });
    if (!allows(relative(this.agentRoot, absolutePath))) return false;
    if (!options.followLinks) return true;
    try {
      return allows(relative(this.agentRootReal, landingPath(absolutePath)));
    } catch {
      // A link loop or unreadable link: not something to show or open.
      return false;
    }
  }
}

function insideRoot(rel: string): boolean {
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !rel.startsWith(sep));
}

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
