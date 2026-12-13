/**
 * The preview text a Pages card shows under a page's title. `excerpt.test.ts`
 * covers the Markdown rules; this is about the tree actually carrying them —
 * the store reads the head of each bundle file off the volume, so a page
 * written straight into the bundle gets a preview just like one written
 * through the write path.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  getProjectIndexStore,
  projectBundleDir,
  type ProjectIndexStore,
  type TreeEntry,
} from "./store.js";

function filesOf(entries: TreeEntry[]): Map<string, TreeEntry> {
  const out = new Map<string, TreeEntry>();
  const walk = (nodes: TreeEntry[]): void => {
    for (const node of nodes) {
      if (node.kind === "file") out.set(node.path, node);
      else walk(node.children ?? []);
    }
  };
  walk(entries);
  return out;
}

describe("tree excerpts", () => {
  const PROJECT = "proj-excerpt";
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-excerpt-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const entryFor = async (path: string): Promise<TreeEntry | undefined> =>
    filesOf((await index.tree(PROJECT)).entries).get(path);

  it("carries a page's opening prose, without its Markdown", async () => {
    await index.upsertPageIn(PROJECT, {
      path: "pages/plan.md",
      frontmatter: { type: "Page", title: "Plan" },
      body: "## Goals\n\nShip the **preview** by [Friday](pages/dates.md).",
      actor: "wei@example.com",
      actorKind: "user",
    });
    assert.equal((await entryFor("pages/plan.md"))?.excerpt, "Goals Ship the preview by Friday.");
  });

  it("skips a body that opens by repeating the page's own title", async () => {
    await index.upsertPageIn(PROJECT, {
      path: "pages/notes.md",
      frontmatter: { type: "Page", title: "Notes" },
      body: "# Notes\n\nThe first real sentence.",
      actor: "wei@example.com",
      actorKind: "user",
    });
    assert.equal((await entryFor("pages/notes.md"))?.excerpt, "The first real sentence.");
  });

  it("leaves a page with no prose without an excerpt at all", async () => {
    await index.upsertPageIn(PROJECT, {
      path: "pages/empty.md",
      frontmatter: { type: "Page", title: "Empty" },
      body: "",
      actor: "wei@example.com",
      actorKind: "user",
    });
    const entry = await entryFor("pages/empty.md");
    assert.equal(entry?.excerpt, undefined);
    // The rest of the row still resolves — an absent preview is not an error.
    assert.equal(entry?.title, "Empty");
  });

  it("previews a page an agent wrote straight into the bundle", async () => {
    // No write path, so the excerpt can only come from reading the file. Its
    // own project id, because adoption rides on `reconcile`, which runs at most
    // once per TTL window per project — this project's first tree call is it.
    const adopting = "proj-excerpt-adopted";
    const dir = join(projectBundleDir(root, adopting), "pages");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "adopted.md"),
      "---\ntype: Page\ntitle: Adopted\n---\n\nWritten by hand, indexed later.\n",
      "utf8",
    );
    const entry = filesOf((await index.tree(adopting)).entries).get("pages/adopted.md");
    assert.equal(entry?.excerpt, "Written by hand, indexed later.");
  });

  it("reads past a long frontmatter block to reach the prose", async () => {
    // The read is bounded, so a fat frontmatter must not crowd out the body.
    const filler = Array.from({ length: 40 }, (_, i) => `field_${i}: value ${i}`).join("\n");
    await index.upsertPageIn(PROJECT, {
      path: "pages/heavy.md",
      frontmatter: Object.fromEntries([
        ["type", "Page"],
        ["title", "Heavy"],
        ...filler.split("\n").map((line) => line.split(": ") as [string, string]),
      ]),
      body: "The prose that follows all of that.",
      actor: "wei@example.com",
      actorKind: "user",
    });
    assert.equal((await entryFor("pages/heavy.md"))?.excerpt, "The prose that follows all of that.");
  });

  it("clamps a long page to a preview-sized run", async () => {
    const long = "alpha bravo charlie delta echo foxtrot golf hotel india juliet ".repeat(20);
    await index.upsertPageIn(PROJECT, {
      path: "pages/long.md",
      frontmatter: { type: "Page", title: "Long" },
      body: long,
      actor: "wei@example.com",
      actorKind: "user",
    });
    const excerpt = (await entryFor("pages/long.md"))?.excerpt ?? "";
    assert.ok(excerpt.length > 0 && excerpt.length <= 201, String(excerpt.length));
    assert.ok(excerpt.endsWith("…"), excerpt);
  });

  it("gives a directory no excerpt of its own", async () => {
    const dirs = (await index.tree(PROJECT)).entries.filter((entry) => entry.kind === "dir");
    assert.ok(dirs.length > 0);
    for (const dir of dirs) assert.equal(dir.excerpt, undefined);
  });
});
