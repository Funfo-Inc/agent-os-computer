import { cp, mkdir, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

import { tenantSharedSkillsPath } from "./config.js";
import { normalizeSkillId } from "./skill-editor.js";

/**
 * The skill packs of the CLIs built into the image (Dockerfile → builtin-clis:
 * Google Workspace's `gws-*` and Lark's `lark-*`), laid down at build time by
 * the same install scripts Settings → CLI runs on the volume.
 */
export const BUILT_IN_CLI_SKILLS_DIR = process.env.AGENT_OS_BUILTIN_CLI_SKILLS_DIR ?? "/opt/agent-os/cli/skills";

export type BuiltInCliSkillsResult = {
  /** Packs copied onto the volume because it had no copy of them yet. */
  copied: string[];
  imported: string[];
  skipped: string[];
  errors: Array<{ id: string; error: string }>;
};

/**
 * Give this agent computer the built-in CLIs' skills, as if their install had
 * run here: each pack is copied into the volume's skills dir when the volume
 * has none of it (never over a copy there: that is a newer one from Settings →
 * CLI → Update, or the operator's own), then any not yet in the library is
 * published. The CLIs' setup steps (hiring the Lark or Google Workspace
 * specialist) read the volume's skills dir, so the copy matters as much as the
 * import. Nothing is attached to any agent. Idempotent: a reboot copies and
 * publishes nothing new.
 */
export async function seedBuiltInCliSkills(input: {
  root: string;
  /** Publishes skill dirs not yet in the library (`importTenantSkillsFromDisk`). */
  importFromDisk: (dir: string) => Promise<Omit<BuiltInCliSkillsResult, "copied">>;
  sourceDir?: string;
}): Promise<BuiltInCliSkillsResult> {
  const sourceDir = input.sourceDir ?? BUILT_IN_CLI_SKILLS_DIR;
  const empty: BuiltInCliSkillsResult = { copied: [], imported: [], skipped: [], errors: [] };
  const entries = await readdir(sourceDir).catch(() => null);
  if (!entries || entries.length === 0) return empty;

  const target = tenantSharedSkillsPath(input.root);
  await mkdir(target, { recursive: true });
  const copied: string[] = [];
  for (const name of entries.sort()) {
    const id = normalizeSkillId(name);
    if (!id || id !== name) continue;
    const source = resolve(sourceDir, id);
    const skillFile = await stat(join(source, "SKILL.md")).catch(() => null);
    if (!skillFile?.isFile()) continue;
    const dest = resolve(target, id);
    if (await stat(dest).catch(() => null)) continue;
    await cp(source, dest, { recursive: true });
    copied.push(id);
  }

  const result = await input.importFromDisk(sourceDir);
  return { copied, ...result };
}
