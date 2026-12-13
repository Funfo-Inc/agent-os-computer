import "server-only";

import { constants as fsConstants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

/**
 * Find a command-line tool on this machine: an explicit path first, then
 * PATH, then the places installers put it. An app opened from the Finder has
 * a bare PATH, so PATH alone misses most installs.
 */
export async function findCliBinary(name: string, explicit?: string | null): Promise<string | null> {
  const home = homedir();
  const candidates = [
    ...(explicit?.trim() ? [explicit.trim()] : []),
    ...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, name)),
    path.join(home, ".local", "bin", name),
    "/opt/homebrew/bin/" + name,
    "/usr/local/bin/" + name,
    path.join(home, ".npm-global", "bin", name),
    path.join(home, ".bun", "bin", name),
  ];
  for (const candidate of candidates) {
    try {
      await access(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // not here
    }
  }
  return null;
}

/** A path as a person writes it: the home folder becomes `~`. */
export function displayPath(file: string): string {
  const home = homedir();
  return file === home || file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file;
}
