/**
 * Reading and changing part of a Page through the store: the hash a read hands
 * back is the one the next write needs, a stale edit is refused, notes never
 * race anyone, and a turn inside a Project gets its pinned Pages and map.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { INTRO_PAGE_PATH } from "./brief.js";
import { getProjectIndexStore, projectBundleDir, ProjectWriteConflictError, type ProjectIndexStore } from "./store.js";

describe("partial Page reads and writes", () => {
  let root: string;
  let store: ProjectIndexStore;
  const P = "p-edits";
  const AGENT = "writer";

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-page-edits-"));
    await mkdir(join(root, "data"), { recursive: true });
    store = getProjectIndexStore(root);
    await store.syncAgentMembership(AGENT, [{ projectId: P, role: "contributor" }]);
    await store.syncAgentMembership("watcher", [{ projectId: P, role: "viewer" }]);
    await store.syncAgentMembership("stranger", [{ projectId: "p-other", role: "owner" }]);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const create = (path: string, body: string, frontmatter: Record<string, unknown> = {}) =>
    store.upsertPageIn(P, {
      path,
      frontmatter: { type: "Page", title: "Policy", ...frontmatter },
      body,
      actor: "wei@example.com",
      actorKind: "user",
    });
  const file = (path: string) => readFile(join(projectBundleDir(root, P), path), "utf8");

  describe("project_upsert over an existing Page", () => {
    it("is refused without the hash, and allowed with it", async () => {
      await create("pages/guarded.md", "Someone else wrote this.");
      await assert.rejects(
        store.upsertPage({
          agentSlug: AGENT,
          path: "pages/guarded.md",
          frontmatter: { type: "Page" },
          body: "Overwritten.",
        }),
        (err: unknown) => {
          assert.ok(err instanceof ProjectWriteConflictError);
          assert.match(err.message, /project_read/);
          return true;
        },
      );
      assert.match(await file("pages/guarded.md"), /Someone else wrote this\./);

      const { hash } = await store.readPage({ agentSlug: AGENT, path: "pages/guarded.md" });
      await store.upsertPage({
        agentSlug: AGENT,
        path: "pages/guarded.md",
        frontmatter: { type: "Page" },
        body: "Replaced on purpose.",
        expectedHash: hash,
      });
      assert.match(await file("pages/guarded.md"), /Replaced on purpose\./);
    });

    it("still creates a new Page with no hash", async () => {
      const result = await store.upsertPage({
        agentSlug: AGENT,
        path: "pages/brand-new.md",
        frontmatter: { type: "Page" },
        body: "Fresh.",
      });
      assert.equal(result.created, true);
    });
  });

  describe("readPage", () => {
    it("refuses a Project the agent isn't on, a Table, and a missing Page", async () => {
      await create("pages/secret.md", "Private.");
      await assert.rejects(
        store.readPage({ agentSlug: "stranger", path: "pages/secret.md", projectId: P }),
        /not a member/,
      );
      await assert.rejects(store.readPage({ agentSlug: AGENT, path: "~t1" }), /table_query/);
      await assert.rejects(store.readPage({ agentSlug: AGENT, path: "pages/absent.md" }), /no Page/);
    });

    it("lets a viewer read", async () => {
      await create("pages/open.md", "Readable.");
      const page = await store.readPage({ agentSlug: "watcher", path: "pages/open.md" });
      assert.match(page.body, /Readable\./);
      assert.ok(page.hash);
    });
  });

  describe("editPage", () => {
    it("changes one passage and leaves the frontmatter's bytes alone", async () => {
      await writeFile(
        join(projectBundleDir(root, P), "pages/hand.md"),
        "---\n# a comment YAML round-trips would lose\ntype: Page\ntitle: Hand\n---\n\nOld line.\n\nKeep me.\n",
      );
      const { hash } = await store.readPage({ agentSlug: AGENT, path: "pages/hand.md" });
      const result = await store.editPage({
        agentSlug: AGENT,
        path: "pages/hand.md",
        expectedHash: hash as string,
        oldText: "Old line.",
        newText: "New line.",
      });
      assert.equal(result.created, false);
      assert.equal(
        await file("pages/hand.md"),
        "---\n# a comment YAML round-trips would lose\ntype: Page\ntitle: Hand\n---\n\nNew line.\n\nKeep me.\n",
      );
    });

    it("replaces a section", async () => {
      const { hash } = await create("pages/sections.md", "## A\n\none\n\n## B\n\ntwo");
      await store.editPage({
        agentSlug: AGENT,
        path: "pages/sections.md",
        expectedHash: hash,
        section: "A",
        newText: "changed",
      });
      const text = await file("pages/sections.md");
      assert.match(text, /## A\n\nchanged\n\n## B\n\ntwo/);
    });

    it("refuses when the Page changed after the read, and writes nothing", async () => {
      const first = await create("pages/stale.md", "Original.");
      await create("pages/stale.md", "Someone edited this meanwhile.");
      await assert.rejects(
        store.editPage({
          agentSlug: AGENT,
          path: "pages/stale.md",
          expectedHash: first.hash,
          oldText: "Original.",
          newText: "Mine.",
        }),
        ProjectWriteConflictError,
      );
      assert.match(await file("pages/stale.md"), /Someone edited this meanwhile\./);
    });

    it("sets and removes properties", async () => {
      const { hash } = await create("pages/props.md", "Body.", { status: "draft" });
      const pinned = await store.editPage({
        agentSlug: AGENT,
        path: "pages/props.md",
        expectedHash: hash,
        frontmatter: { pinned: true, status: null },
      });
      const page = await store.readPage({ agentSlug: AGENT, path: "pages/props.md" });
      assert.equal(page.frontmatter.pinned, true);
      assert.equal(page.frontmatter.status, undefined);
      assert.equal(page.hash, pinned.hash);
      await assert.rejects(
        store.editPage({
          agentSlug: AGENT,
          path: "pages/props.md",
          expectedHash: pinned.hash,
          frontmatter: { type: null },
        }),
        /frontmatter\.type is required/,
      );
    });

    it("makes no new version when nothing changed", async () => {
      const { hash } = await create("pages/same.md", "Same.");
      const before = await store.pageHistoryIn(P, "pages/same.md");
      const result = await store.editPage({
        agentSlug: AGENT,
        path: "pages/same.md",
        expectedHash: hash,
        oldText: "Same.",
        newText: "Same.",
      });
      assert.equal(result.hash, hash);
      assert.equal((await store.pageHistoryIn(P, "pages/same.md")).length, before.length);
    });

    it("needs a contributor", async () => {
      const { hash } = await create("pages/role.md", "Body.");
      await assert.rejects(
        store.editPage({
          agentSlug: "watcher",
          path: "pages/role.md",
          expectedHash: hash,
          oldText: "Body.",
          newText: "x",
        }),
        /not a contributor/,
      );
    });
  });

  describe("addNote", () => {
    it("adds a dated, signed line, credited to the agent in the history", async () => {
      await create("pages/noted.md", "Body.");
      const today = new Date().toISOString().slice(0, 10);
      await store.addNote({ agentSlug: AGENT, path: "pages/noted.md", text: "Vendor changed\nin May." });
      assert.ok((await file("pages/noted.md")).endsWith(`## Notes\n\n- ${today} (${AGENT}): Vendor changed in May.\n`));
      const [latest] = await store.pageHistoryIn(P, "pages/noted.md");
      assert.equal(latest?.actor, AGENT);
    });

    it("keeps both of two notes written at once", async () => {
      await create("pages/race.md", "Body.");
      await Promise.all([
        store.addNote({ agentSlug: AGENT, path: "pages/race.md", text: "first fact" }),
        store.addNote({ agentSlug: AGENT, path: "pages/race.md", text: "second fact" }),
      ]);
      const text = await file("pages/race.md");
      assert.match(text, /first fact/);
      assert.match(text, /second fact/);
      assert.equal(text.match(/## Notes/g)?.length, 1);
    });

    it("refuses a Page that isn't there, and a viewer", async () => {
      await assert.rejects(store.addNote({ agentSlug: AGENT, path: "pages/absent.md", text: "x" }), /no Page/);
      await create("pages/view-only.md", "Body.");
      await assert.rejects(
        store.addNote({ agentSlug: "watcher", path: "pages/view-only.md", text: "x" }),
        /not a contributor/,
      );
    });
  });

  describe("projectBrief and the graph's pin marker", () => {
    const B = "p-brief";

    before(async () => {
      await store.syncAgentMembership("member", [{ projectId: B, role: "viewer" }]);
      const write = (path: string, body: string, frontmatter: Record<string, unknown> = {}) =>
        store.upsertPageIn(B, {
          path,
          frontmatter: { type: "Page", title: path, ...frontmatter },
          body,
          actor: "wei@example.com",
          actorKind: "user",
        });
      await write(INTRO_PAGE_PATH, "What this Project is for.");
      await write("pages/glossary.md", "ARR means annual recurring revenue.", { pinned: true });
      await write("pages/plain.md", "Not pinned text.");
      await store.indexDbTable(B, { id: "t1", title: "Sales", fields: [{ name: "pinned", type: "boolean" }] });
      await store.indexDbRows(B, { id: "t1", title: "Sales", fields: [{ name: "pinned", type: "boolean" }] }, [
        { id: "r1", cells: { pinned: true } },
        { id: "r2", cells: { pinned: true } },
      ]);
    });

    it("gives a member the intro, the pins and the map, but no other Page's text", async () => {
      const brief = await store.projectBrief({ agentSlug: "member", projectId: B });
      assert.ok(brief);
      assert.match(brief, /What this Project is for\./);
      assert.match(brief, /ARR means annual recurring revenue\./);
      assert.ok(!brief.includes("Not pinned text."));
      assert.match(brief, /- pages\/plain\.md: pages\/plain\.md/);
      assert.match(brief, /- Table: Sales \(id: t1, 2 rows\)/);
      assert.ok(brief.indexOf("What this Project is for.") < brief.indexOf("ARR means"));
    });

    it("gives a non-member nothing", async () => {
      assert.equal(await store.projectBrief({ agentSlug: "stranger", projectId: B }), null);
    });

    it("marks pinned Pages in the graph, but not a Table column called pinned", async () => {
      const graph = await store.graphIn(B, { includeRows: true });
      const pinned = graph.nodes.filter((node) => node.pinned).map((node) => node.path).sort();
      assert.deepEqual(pinned, ["pages/glossary.md", INTRO_PAGE_PATH].sort());
    });
  });
});
