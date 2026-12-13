// Where a path really lands, with every symbolic link followed.
//
// A leaf module (node built-ins only) so the stores and the tools can share
// one implementation of the question every containment check asks. Anything
// that runs in the server and takes a path an agent could have made a link at
// must compare THIS, not the path's text, with the folder it means to stay in.

import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/** Where a path really lands, every link followed (see `followedPath`). */
export function landingPath(abs: string): string {
  return followedPath(abs, 0);
}

/**
 * Where a path really lands: every symlink followed, dangling ones too (a
 * write through one would create its target), and a missing tail kept as is.
 */
function followedPath(abs: string, depth: number): string {
  if (depth > 40) throw new Error("Too many levels of symbolic links.");
  try {
    return realpathSync(abs);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
  }
  let link: string | null = null;
  try {
    if (lstatSync(abs).isSymbolicLink()) link = readlinkSync(abs);
  } catch {
    // Missing: resolve the parent and keep this name.
  }
  if (link !== null) return followedPath(resolve(dirname(abs), link), depth + 1);
  const parent = dirname(abs);
  if (parent === abs) return abs;
  return join(followedPath(parent, depth + 1), basename(abs));
}

/** A directory's real path, or its resolved text when it does not exist yet. */
export function realOrResolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}
