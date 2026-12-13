/**
 * Verify by-reference Project materialization (docs/architecture/projects.md §5;
 * spike 2026-07-02-symlink-materialization). Exercises the symlink create/sweep,
 * the never-delete-through-a-link safety, and the actual allowedPaths grant
 * through Mastra's LocalFilesystem realpath containment. No key/DB/runtime.
 *
 *   cd apps/mastra-runtime
 *   pnpm exec tsx scripts/test-project-materialize.ts
 */

import { lstat, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { LocalFilesystem } from "@mastra/core/workspace";

import { materializeMemberProjects } from "../src/projects/materialize.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", ".tmp-materialize");
const SLUG = "leader";
const agentRoot = join(ROOT, "agents", SLUG);
const linkP1 = join(agentRoot, "projects", "p1");
const linkP2 = join(agentRoot, "projects", "p2");

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "  ok  " : " FAIL "} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

async function isSymlink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch {
    return false;
  }
}
async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  await rm(ROOT, { recursive: true, force: true });
  for (const id of ["p1", "p2", "secret"]) {
    await mkdir(join(ROOT, "projects", id), { recursive: true });
    await writeFile(join(ROOT, "projects", id, "index.md"), id.toUpperCase(), "utf8");
  }
  await mkdir(agentRoot, { recursive: true });

  // 1. materialize two member projects
  const grants = await materializeMemberProjects(ROOT, SLUG, ["p1", "p2"]);
  check("grants both member bundle paths", grants.length === 2 && grants.every((g) => g.includes("/projects/")));
  check("creates symlink for p1", await isSymlink(linkP1));
  check("creates symlink for p2", await isSymlink(linkP2));

  // 2. the allowedPaths grant actually lets LocalFilesystem read through
  const fs = new LocalFilesystem({
    id: `${SLUG}-fs`,
    basePath: agentRoot,
    contained: true,
    allowedPaths: grants,
  });
  const throughLink = await fs.readFile("projects/p1/index.md", { encoding: "utf8" });
  check("reads through the symlink via allowedPaths", throughLink === "P1", String(throughLink));
  const abs = await fs.readFile(join(ROOT, "projects", "p2", "index.md"), { encoding: "utf8" });
  check("reads the canonical bundle path", abs === "P2");

  // A sibling project NOT granted must be rejected by containment.
  let rejected = false;
  try {
    await fs.readFile(join(ROOT, "projects", "secret", "index.md"), { encoding: "utf8" });
  } catch {
    rejected = true;
  }
  check("rejects a non-member bundle (containment holds)", rejected);

  // 3. SAFETY: sweeping a dropped membership unlinks the LINK, never the bundle
  await materializeMemberProjects(ROOT, SLUG, ["p1"]);
  check("sweeps the p2 symlink", !(await isSymlink(linkP2)) && !(await exists(linkP2)));
  check("canonical p2 bundle survives the sweep", await exists(join(ROOT, "projects", "p2", "index.md")));
  check("p1 symlink still present", await isSymlink(linkP1));
  const stillP2 = await readFile(join(ROOT, "projects", "p2", "index.md"), "utf8");
  check("p2 content intact after sweep", stillP2 === "P2");

  // 4. granting a project whose bundle does not exist yet: grant, but no link, no crash
  const grants2 = await materializeMemberProjects(ROOT, SLUG, ["p1", "p3"]);
  check("grants a not-yet-created bundle path", grants2.some((g) => g.endsWith("/projects/p3")));
  check("no symlink for a missing bundle", !(await isSymlink(join(agentRoot, "projects", "p3"))));

  // 5. SAFETY: a non-symlink entry in projects/ is never swept
  await writeFile(join(agentRoot, "projects", "decoy.txt"), "keep me", "utf8");
  await materializeMemberProjects(ROOT, SLUG, []);
  check("non-symlink entry survives a full sweep", await exists(join(agentRoot, "projects", "decoy.txt")));
  check("last member symlink swept", !(await isSymlink(linkP1)));

  await rm(ROOT, { recursive: true, force: true });
  console.log(`\n${failures === 0 ? "ALL PASS" : `${failures} FAILED`}`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
