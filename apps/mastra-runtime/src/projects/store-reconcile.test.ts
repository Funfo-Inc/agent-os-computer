/**
 * The write-path contract (docs/architecture/projects.md §7.2) says every write
 * funnels through `project_upsert`, but agents hold the bundle with read+write
 * `allowedPaths` and an ungated shell, so files DO land in it directly. These
 * cover what happens when they do: the LWW check must see the file rather than
 * the index row, and the read path must adopt what it finds.
 *
 * Each test uses its own project id — `reconcile` is TTL-gated per project, so
 * sharing one id across tests would silently skip later passes.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  getProjectIndexStore,
  ProjectWriteConflictError,
  projectBundleDir,
  type ProjectIndexStore,
} from "./store.js";

const ACTOR = { actor: "tester", actorKind: "user" as const };

describe("bundle writes that bypass the write path", () => {
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-reconcile-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** Write straight into the bundle, the way a `cp` or heredoc from an agent's
   * shell would — no index update, no event. */
  async function writeDirect(projectId: string, path: string, content: string): Promise<string> {
    const abs = join(projectBundleDir(root, projectId), path);
    await mkdir(join(abs, ".."), { recursive: true });
    await writeFile(abs, content, "utf8");
    return abs;
  }

  function flatten(entries: { path: string; kind: string; children?: unknown }[]): string[] {
    const out: string[] = [];
    const walk = (list: typeof entries): void => {
      for (const entry of list) {
        if (entry.kind === "file") out.push(entry.path);
        if (entry.children) walk(entry.children as typeof entries);
      }
    };
    walk(entries);
    return out;
  }

  it("refuses to overwrite a directly-written file as if it were new", async () => {
    const project = "p-lww-create";
    await writeDirect(project, "pages/report.md", "---\ntype: Page\n---\n\nHand-written.\n");

    // `expected_hash: null` means "I expect to create this". The file exists, so
    // the write must conflict — it used to pass, because the check read the
    // index row (absent) instead of the file.
    await assert.rejects(
      index.upsertPageIn(project, {
        path: "pages/report.md",
        frontmatter: { type: "Page" },
        body: "Clobbered.",
        expectedHash: null,
        ...ACTOR,
      }),
      ProjectWriteConflictError,
    );

    const onDisk = await readFile(join(projectBundleDir(root, project), "pages/report.md"), "utf8");
    assert.match(onDisk, /Hand-written/);
  });

  it("conflicts when a tracked file was edited behind the index", async () => {
    const project = "p-lww-update";
    const first = await index.upsertPageIn(project, {
      path: "pages/a.md",
      frontmatter: { type: "Page" },
      body: "Original.",
      ...ACTOR,
    });

    await writeDirect(project, "pages/a.md", "---\ntype: Page\n---\n\nEdited by a shell.\n");

    // The caller still holds the hash from before the direct edit.
    await assert.rejects(
      index.upsertPageIn(project, {
        path: "pages/a.md",
        frontmatter: { type: "Page" },
        body: "Based on stale content.",
        expectedHash: first.hash,
        ...ACTOR,
      }),
      ProjectWriteConflictError,
    );
  });

  it("adopts a directly-written page into the tree and search", async () => {
    const project = "p-adopt";
    await writeDirect(
      project,
      "pages/onboarding.md",
      "---\ntype: Page\ntitle: Onboarding\n---\n\nThe kickoff checklist for zylophone rollout.\n",
    );

    const tree = await index.tree(project);
    assert.deepEqual(flatten(tree.entries), ["pages/onboarding.md"]);

    const { hits } = await index.searchIn([project], { query: "zylophone" });
    assert.deepEqual(
      hits.map((h) => h.path),
      ["pages/onboarding.md"],
    );
    assert.equal(hits[0]?.title, "Onboarding");
  });

  it("re-indexes a tracked page that was edited directly", async () => {
    const project = "p-edit";
    await index.upsertPageIn(project, {
      path: "pages/b.md",
      frontmatter: { type: "Page" },
      body: "Mentions quaffle only.",
      ...ACTOR,
    });

    const abs = await writeDirect(
      project,
      "pages/b.md",
      "---\ntype: Page\n---\n\nNow mentions snitch instead.\n",
    );
    // The write path stamps updated_at after its writeFile, so a same-tick edit
    // can tie. Push mtime forward to make "changed after indexing" unambiguous.
    const now = new Date(Date.now() + 5_000);
    await utimes(abs, now, now);

    const fresh = await index.searchIn([project], { query: "snitch" });
    assert.deepEqual(
      fresh.hits.map((h) => h.path),
      ["pages/b.md"],
    );
    const stale = await index.searchIn([project], { query: "quaffle" });
    assert.deepEqual(stale.hits, []);
  });

  it("drops index rows for files deleted directly", async () => {
    const project = "p-orphan";
    await index.upsertPageIn(project, {
      path: "pages/c.md",
      frontmatter: { type: "Page" },
      body: "Contains bandersnatch.",
      ...ACTOR,
    });
    await rm(join(projectBundleDir(root, project), "pages/c.md"));

    const tree = await index.tree(project);
    assert.deepEqual(flatten(tree.entries), []);
    const { hits } = await index.searchIn([project], { query: "bandersnatch" });
    assert.deepEqual(hits, []);
  });

  it("leaves reserved files out of the index on both the write and repair paths", async () => {
    const project = "p-reserved";
    await index.upsertPageIn(project, {
      path: "pages/d.md",
      frontmatter: { type: "Page" },
      body: "Ordinary page.",
      ...ACTOR,
    });
    // log.md is rendered by the write path; index.md is an OKF directory listing.
    // Both name every page in the Project, so indexing either makes it match
    // almost any query.
    await writeDirect(project, "index.md", "# Contents\n\n- [d](pages/d.md)\n");
    const logPath = join(projectBundleDir(root, project), "log.md");
    assert.ok((await stat(logPath)).isFile(), "the write path renders log.md");

    // The full re-walk is the repair path; it must land on the same index the
    // incremental write path builds.
    await index.reindex(project);

    const tree = await index.tree(project);
    assert.deepEqual(flatten(tree.entries), ["pages/d.md"]);
    const { hits } = await index.searchIn([project], { query: "contents" });
    assert.deepEqual(hits, []);
  });
});
