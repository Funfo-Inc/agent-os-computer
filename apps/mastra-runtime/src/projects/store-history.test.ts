/**
 * Page history through the store (store.ts + history.ts): every way a page
 * changes — a person's save, an agent's tool write, an agent's direct file
 * edit, a shell write, a delete, a restore — lands as a version with the right
 * author, and the reads give the timeline, a version with its predecessor, and
 * who wrote which line.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { getProjectIndexStore, projectBundleDir, type ProjectIndexStore } from "./store.js";

describe("page history through the store", () => {
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-store-history-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const save = (
    projectId: string,
    path: string,
    body: string,
    actor: string,
    actorKind: "user" | "agent" = "user",
  ) =>
    index.upsertPageIn(projectId, {
      path,
      frontmatter: { type: "Page", title: "Plan" },
      body,
      actor,
      actorKind,
    });

  it("starts from what the page was before the first recorded save", async () => {
    const id = "h-baseline";
    await mkdir(projectBundleDir(root, id), { recursive: true });
    await writeFile(
      join(projectBundleDir(root, id), "plan.md"),
      "---\ntype: Page\ntitle: Plan\n---\n\nWritten before history.\n",
    );
    await save(id, "plan.md", "Written before history.\n\nAdded after.", "wei@example.com");

    const versions = await index.pageHistoryIn(id, "plan.md");
    assert.deepEqual(versions.map((v) => v.verb), ["update", "baseline"]);
    const blame = await index.pageBlameIn(id, "plan.md");
    const owner = (text: string) => {
      const line = blame?.lines.find((l) => l.text === text);
      return line ? blame?.versions[line.rev]?.actorKind : undefined;
    };
    assert.equal(owner("Written before history."), "system");
    assert.equal(owner("Added after."), "user");
  });

  it("credits people, agents and the filesystem with what each changed", async () => {
    const id = "h-authors";
    await save(id, "plan.md", "Goal.", "wei@example.com");
    await save(id, "plan.md", "Goal.\n\nResearch notes.", "researcher", "agent");
    // An agent editing the mounted file with its own file tools…
    const abs = join(projectBundleDir(root, id), "plan.md");
    await writeFile(abs, "---\ntype: Page\ntitle: Plan\n---\n\nGoal.\n\nResearch notes.\n\nEdited by file.\n");
    await index.noteAgentFileWrite(id, { path: "plan.md", verb: "update", agentSlug: "writer" });
    // …and something nobody can name (a shell heredoc).
    await writeFile(abs, "---\ntype: Page\ntitle: Plan\n---\n\nGoal.\n\nResearch notes.\n\nEdited by file.\n\nFrom the shell.\n");

    const versions = await index.pageHistoryIn(id, "plan.md");
    assert.deepEqual(
      versions.map((v) => [v.actor, v.verb]),
      [
        ["filesystem", "adopt"],
        ["writer", "update"],
        ["researcher", "update"],
        // A page born after history began starts at its creation; the
        // project's (empty) baseline never touched it.
        ["wei@example.com", "create"],
      ],
    );

    const blame = await index.pageBlameIn(id, "plan.md");
    const byText = new Map(blame?.lines.map((l) => [l.text, blame.versions[l.rev]?.actor]));
    assert.equal(byText.get("Goal."), "wei@example.com");
    assert.equal(byText.get("Research notes."), "researcher");
    assert.equal(byText.get("Edited by file."), "writer");
    assert.equal(byText.get("From the shell."), "filesystem");
  });

  it("opens a version next to the one before it", async () => {
    const id = "h-detail";
    await save(id, "plan.md", "First.", "wei@example.com");
    await save(id, "plan.md", "First, revised.", "researcher", "agent");

    const [latest, first] = await index.pageHistoryIn(id, "plan.md");
    const detail = await index.pageVersionIn(id, "plan.md", latest!.rev);
    assert.equal(detail?.version.actor, "researcher");
    assert.equal(detail?.page?.body.trim(), "First, revised.");
    assert.equal(detail?.previous?.rev, first!.rev);
    assert.equal(detail?.previous?.page?.body.trim(), "First.");
    assert.equal(detail?.page?.frontmatter.title, "Plan");
    assert.equal(await index.pageVersionIn(id, "plan.md", "not-a-sha"), null);
  });

  it("restores an earlier version as a new one, checked like any save", async () => {
    const id = "h-restore";
    await save(id, "plan.md", "Original.", "wei@example.com");
    const overwritten = await save(id, "plan.md", "Overwritten.", "researcher", "agent");
    const [, original] = await index.pageHistoryIn(id, "plan.md");

    await assert.rejects(
      index.restorePageIn(id, {
        path: "plan.md",
        rev: original!.rev,
        expectedHash: "stale",
        actor: "wei@example.com",
        actorKind: "user",
      }),
      /modified since it was read/,
    );
    await index.restorePageIn(id, {
      path: "plan.md",
      rev: original!.rev,
      expectedHash: overwritten.hash,
      actor: "wei@example.com",
      actorKind: "user",
    });

    const page = await index.readIn(id, "plan.md");
    assert.equal(page?.body.trim(), "Original.");
    const [restored] = await index.pageHistoryIn(id, "plan.md");
    assert.equal(restored?.verb, "restore");
    assert.equal(restored?.restoredFrom, original!.rev);
  });

  it("records a delete, and brings a deleted page back", async () => {
    const id = "h-delete";
    await save(id, "gone.md", "Keep me.", "wei@example.com");
    await index.deletePageIn(id, { path: "gone.md", actor: "researcher", actorKind: "agent" });

    const [deleted, created] = await index.pageHistoryIn(id, "gone.md");
    assert.equal(deleted?.verb, "delete");
    assert.equal((await index.pageVersionIn(id, "gone.md", deleted!.rev))?.page, null);

    await index.restorePageIn(id, {
      path: "gone.md",
      rev: created!.rev,
      expectedHash: null,
      actor: "wei@example.com",
      actorKind: "user",
    });
    assert.equal((await index.readIn(id, "gone.md"))?.body.trim(), "Keep me.");
  });

  it("lists a window's versions across the project, newest first, without the baseline", async () => {
    const id = "h-activity";
    await mkdir(projectBundleDir(root, id), { recursive: true });
    await writeFile(join(projectBundleDir(root, id), "old.md"), "---\ntype: Page\n---\n\nBefore history.\n");
    await save(id, "old.md", "Before history.\n\nMorning edit.", "wei@example.com");
    // Git dates are whole seconds: let the window start strictly after it.
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const since = new Date();
    await save(id, "a.md", "A.", "aki@example.com");
    await save(id, "b.md", "B.", "researcher", "agent");
    await index.deletePageIn(id, { path: "a.md", actor: "researcher", actorKind: "agent" });
    const until = new Date(Date.now() + 1_000);

    const all = await index.pageActivityIn(id, { since: new Date(0), until });
    assert.deepEqual(
      all.changes.map((c) => [c.path, c.verb]),
      [["a.md", "delete"], ["b.md", "create"], ["a.md", "create"], ["old.md", "update"]],
    );
    assert.ok(all.historyStartsAt);
    // A delete in a listing carries no diff (it would be the whole page).
    assert.equal(all.changes[0]?.diff, null);
    assert.match(all.changes[3]?.diff ?? "", /\+Morning edit\./);

    const windowed = await index.pageActivityIn(id, { since, until });
    assert.deepEqual(windowed.changes.map((c) => c.path), ["a.md", "b.md", "a.md"]);

    const limited = await index.pageActivityIn(id, { since, until, limit: 2 });
    assert.equal(limited.changes.length, 2);
    assert.equal(limited.more, true);

    const onePage = await index.pageActivityIn(id, { since: new Date(0), until, path: "b.md" });
    assert.deepEqual(onePage.changes.map((c) => c.verb), ["create"]);
    await assert.rejects(index.pageActivityIn(id, { since, until, path: "../escape.md" }), /not a Page path/);
  });

  it("removes the history with the project", async () => {
    const id = "h-destroy";
    await save(id, "plan.md", "Body.", "wei@example.com");
    assert.ok((await index.pageHistoryIn(id, "plan.md")).length > 0);
    await index.deleteProjectIn(id);
    assert.deepEqual(await index.pageHistoryIn(id, "plan.md"), []);
  });
});
