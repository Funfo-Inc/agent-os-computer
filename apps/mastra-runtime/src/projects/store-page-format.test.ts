/**
 * The shape a Pages card takes: the tree carries each page's declared
 * `page_layout.format` straight from its indexed frontmatter, so a slide deck
 * renders as a 16:9 card without the control plane opening the file.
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

describe("tree page formats", () => {
  const PROJECT = "proj-format";
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-format-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const write = (path: string, frontmatter: Record<string, unknown>) =>
    index.upsertPageIn(PROJECT, {
      path,
      frontmatter: { type: "Page", title: path, ...frontmatter },
      body: "Body.",
      actor: "wei@example.com",
      actorKind: "user",
    });

  const entryFor = async (path: string): Promise<TreeEntry | undefined> =>
    filesOf((await index.tree(PROJECT)).entries).get(path);

  it("carries the declared format, alongside the rest of the layout", async () => {
    await write("pages/deck.md", {
      page_layout: { format: "slides", show_metadata: false, presentation: { theme: "midnight" } },
    });
    assert.equal((await entryFor("pages/deck.md"))?.format, "slides");
  });

  it("follows a format change on the next read", async () => {
    await write("pages/report.md", { page_layout: { format: "a4" } });
    assert.equal((await entryFor("pages/report.md"))?.format, "a4");
    await write("pages/report.md", { page_layout: { format: "a4-landscape" } });
    assert.equal((await entryFor("pages/report.md"))?.format, "a4-landscape");
  });

  it("leaves a page without a declared format without one at all", async () => {
    await write("pages/plain.md", {});
    await write("pages/visibility-only.md", { page_layout: { show_metadata: false } });
    await write("pages/odd.md", { page_layout: { format: 42 } });
    await write("pages/scalar.md", { page_layout: "slides" });
    for (const path of ["pages/plain.md", "pages/visibility-only.md", "pages/odd.md", "pages/scalar.md"]) {
      const entry = await entryFor(path);
      assert.ok(entry, path);
      assert.equal(entry.format, undefined, path);
    }
  });

  it("reads the format of a page an agent wrote straight into the bundle", async () => {
    // Its own project id: adoption rides on `reconcile`, which runs at most
    // once per TTL window per project.
    const adopting = "proj-format-adopted";
    const dir = join(projectBundleDir(root, adopting), "pages");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "pitch.md"),
      "---\ntype: Page\ntitle: Pitch\npage_layout:\n  format: slides\n---\n\n# Pitch\n",
      "utf8",
    );
    const entry = filesOf((await index.tree(adopting)).entries).get("pages/pitch.md");
    assert.equal(entry?.format, "slides");
  });
});
