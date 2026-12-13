import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const DEFAULT_SKILLS_DIR = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "..",
  "default-skills",
);

/** `references/foo.md`, `references/zengin-code/` — as written inside prose. */
const REFERENCE_PATH = /references\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]*)*/g;

async function skillIds(): Promise<string[]> {
  const entries = await readdir(DEFAULT_SKILLS_DIR, { withFileTypes: true });
  const ids: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillFile = resolve(DEFAULT_SKILLS_DIR, entry.name, "SKILL.md");
    if ((await stat(skillFile).catch(() => null))?.isFile()) ids.push(entry.name);
  }
  return ids;
}

/** Every `.md` under a skill's `references/`, one level deep. */
async function referenceFiles(skillDir: string): Promise<string[]> {
  const dir = resolve(skillDir, "references");
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile() && e.name.endsWith(".md")).map((e) => resolve(dir, e.name));
}

describe("baked default skills: bundled references", () => {
  // A skill splits its body across files to keep the always-loaded half small,
  // and the agent reaches the other half through the path the prose gives it.
  // A path that does not resolve fails the way missing knowledge fails — the
  // agent proceeds on what little it has — so it must break the build instead.
  // An absolute path into the image (`/opt/archify/references/…`) names a baked
  // package, not this bundle; the package's install script checks those.
  it("every references/ path a SKILL.md names actually exists", async () => {
    const ids = await skillIds();
    assert.ok(ids.length > 0, "no default skills found to check");
    for (const id of ids) {
      const dir = resolve(DEFAULT_SKILLS_DIR, id);
      const body = (await readFile(resolve(dir, "SKILL.md"), "utf8")).replace(/\/opt\/\S*/g, "");
      for (const match of new Set(body.match(REFERENCE_PATH) ?? [])) {
        const target = match.replace(/\/$/, "");
        assert.ok(
          await stat(resolve(dir, target)).catch(() => null),
          `${id}/SKILL.md points at ${target}, which is not in the bundle`,
        );
      }
    }
  });

  it("project-authoring routes dashboard-building to its reference file", async () => {
    const dir = resolve(DEFAULT_SKILLS_DIR, "project-authoring");
    const skill = await readFile(resolve(dir, "SKILL.md"), "utf8");
    assert.match(skill, /references\/live-dashboards\.md/, "SKILL.md must name the reference");
    assert.ok(
      await stat(resolve(dir, "references/live-dashboards.md")).catch(() => null),
      "the live-dashboards reference must ship in the bundle",
    );
    // The dashboard mechanisms belong in the reference, not inlined back into the
    // always-loaded half — that inlining is what made this skill 380 lines.
    for (const inlined of ["funfo:embed-query", "funfo:embed-data"]) {
      assert.ok(
        !skill.includes(inlined),
        `SKILL.md inlines ${inlined}; it belongs in references/live-dashboards.md`,
      );
    }
  });

  it("no default skill teaches the retired app actions", async () => {
    // App actions were removed from the control plane: a dashboard cannot start
    // an agent run, and the Page no longer answers `funfo:embed-action`. A
    // skill that still teaches the manifest would have agents build buttons
    // that silently do nothing.
    for (const id of await skillIds()) {
      const dir = resolve(DEFAULT_SKILLS_DIR, id);
      for (const file of [resolve(dir, "SKILL.md"), ...(await referenceFiles(dir))]) {
        const text = await readFile(file, "utf8").catch(() => null);
        if (text == null) continue;
        for (const retired of ["funfo:embed-action", "funfo:embed-host", ".actions.json"]) {
          assert.ok(
            !text.includes(retired),
            `${id}: ${file.split("default-skills/")[1]} still teaches ${retired}`,
          );
        }
      }
    }
  });
});
