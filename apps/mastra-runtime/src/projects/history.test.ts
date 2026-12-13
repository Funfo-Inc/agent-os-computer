/**
 * Page version history (history.ts) against real git in a temp root: the
 * baseline, per-author versions, grouping of a sitting's saves, deletes,
 * restores' subjects, out-of-band sweeps, and line attribution.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  bodyStartLine,
  COALESCE_MS,
  getProjectHistory,
  parseSubject,
  type ProjectHistory,
} from "./history.js";

const WEI = { actor: "wei@example.com", actorKind: "user" as const };
const AIKO = { actor: "aiko@example.com", actorKind: "user" as const };
const RESEARCHER = { actor: "researcher", actorKind: "agent" as const };

function page(title: string, body: string): string {
  return `---\ntype: Page\ntitle: ${title}\n---\n\n${body.trim()}\n`;
}

describe("project page history", () => {
  let root: string;
  let history: ProjectHistory;
  const bundle = (projectId: string) => join(root, "projects", projectId);
  const put = async (projectId: string, path: string, content: string) => {
    const abs = join(bundle(projectId), path);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
  };

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-history-"));
    history = getProjectHistory(root);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("keeps the repository outside the bundle", async () => {
    await put("p-outside", "a.md", page("A", "Hello."));
    assert.equal(await history.ensure("p-outside"), true);
    assert.deepEqual(await readdir(bundle("p-outside")), ["a.md"]);
    assert.ok(history.gitDir("p-outside").startsWith(join(root, "data")));
  });

  it("starts from a baseline of existing pages, without assets or reserved files", async () => {
    const id = "p-baseline";
    await put(id, "notes/old.md", page("Old", "Written before history."));
    await put(id, "log.md", "# Change history\n");
    await put(id, "chart.html", "<html></html>");
    await history.ensure(id);

    const versions = await history.log(id, "notes/old.md", { limit: 10, skip: 0 });
    assert.equal(versions.length, 1);
    assert.equal(versions[0]?.verb, "baseline");
    assert.equal(versions[0]?.actorKind, "system");
    assert.equal(await history.read(id, versions[0]!.rev, "log.md"), null);
    assert.equal(await history.read(id, versions[0]!.rev, "chart.html"), null);
  });

  it("records each author's save as a version", async () => {
    const id = "p-authors";
    await history.ensure(id);
    const t0 = new Date("2026-10-23T09:00:00Z");

    await put(id, "plan.md", page("Plan", "First line."));
    await history.commitPath(id, "plan.md", WEI, "create", { now: t0 });
    await put(id, "plan.md", page("Plan", "First line.\n\nAgent line."));
    await history.commitPath(id, "plan.md", RESEARCHER, "update", {
      now: new Date(t0.getTime() + 60_000),
    });

    const versions = await history.log(id, "plan.md", { limit: 10, skip: 0 });
    assert.deepEqual(
      versions.map((v) => [v.actor, v.actorKind, v.verb]),
      [
        ["researcher", "agent", "update"],
        ["wei@example.com", "user", "create"],
      ],
    );
    assert.equal(versions[0]?.additions, 2);
    assert.equal(versions[0]?.deletions, 0);
  });

  it("groups one author's saves within the window into one version", async () => {
    const id = "p-coalesce";
    await history.ensure(id);
    const t0 = new Date("2026-10-23T09:00:00Z");
    const at = (ms: number) => new Date(t0.getTime() + ms);

    await put(id, "doc.md", page("Doc", "a"));
    await history.commitPath(id, "doc.md", WEI, "create", { now: at(0) });
    await put(id, "doc.md", page("Doc", "ab"));
    await history.commitPath(id, "doc.md", WEI, "update", { now: at(2_000) });
    await put(id, "doc.md", page("Doc", "abc"));
    await history.commitPath(id, "doc.md", WEI, "update", { now: at(4_000) });

    let versions = await history.log(id, "doc.md", { limit: 10, skip: 0 });
    assert.equal(versions.length, 1, "three autosaves are one version");
    assert.equal(versions[0]?.verb, "create");
    assert.equal(versions[0]?.startedAt, at(0).toISOString());
    assert.equal(versions[0]?.at, at(4_000).toISOString());

    // Someone else's save ends the sitting…
    await put(id, "doc.md", page("Doc", "abc\n\nfrom aiko"));
    await history.commitPath(id, "doc.md", AIKO, "update", { now: at(5_000) });
    // …and so does a long enough pause.
    await put(id, "doc.md", page("Doc", "abcd\n\nfrom aiko"));
    await history.commitPath(id, "doc.md", AIKO, "update", { now: at(5_000 + COALESCE_MS + 1) });

    versions = await history.log(id, "doc.md", { limit: 10, skip: 0 });
    assert.deepEqual(
      versions.map((v) => v.actor),
      ["aiko@example.com", "aiko@example.com", "wei@example.com"],
    );
  });

  it("does not group a save into another page's version", async () => {
    const id = "p-two-pages";
    await history.ensure(id);
    const now = new Date("2026-10-23T09:00:00Z");
    await put(id, "one.md", page("One", "1"));
    await history.commitPath(id, "one.md", WEI, "create", { now });
    await put(id, "two.md", page("Two", "2"));
    await history.commitPath(id, "two.md", WEI, "create", { now });
    assert.equal((await history.log(id, "one.md", { limit: 10, skip: 0 })).length, 1);
    assert.equal((await history.log(id, "two.md", { limit: 10, skip: 0 })).length, 1);
  });

  it("skips a save that changed nothing", async () => {
    const id = "p-noop";
    await history.ensure(id);
    await put(id, "same.md", page("Same", "x"));
    assert.ok(await history.commitPath(id, "same.md", WEI, "create"));
    assert.equal(await history.commitPath(id, "same.md", RESEARCHER, "update"), null);
  });

  it("records a delete, and the content before it", async () => {
    const id = "p-delete";
    await history.ensure(id);
    await put(id, "gone.md", page("Gone", "Soon deleted."));
    await history.commitPath(id, "gone.md", WEI, "create");
    await unlink(join(bundle(id), "gone.md"));
    await history.commitPath(id, "gone.md", RESEARCHER, "delete");

    const [deleted, created] = await history.log(id, "gone.md", { limit: 10, skip: 0 });
    assert.equal(deleted?.verb, "delete");
    assert.equal(await history.read(id, deleted!.rev, "gone.md"), null);
    assert.equal(await history.previous(id, deleted!.rev, "gone.md"), created?.rev);
    assert.match((await history.read(id, created!.rev, "gone.md")) ?? "", /Soon deleted\./);
  });

  it("names the version a restore brought back", async () => {
    const id = "p-restore";
    await history.ensure(id);
    await put(id, "r.md", page("R", "v1"));
    const v1 = await history.commitPath(id, "r.md", WEI, "create");
    await put(id, "r.md", page("R", "v2"));
    await history.commitPath(id, "r.md", RESEARCHER, "update");
    await put(id, "r.md", page("R", "v1"));
    await history.commitPath(id, "r.md", WEI, "restore", { restoredFrom: v1! });

    const [restored] = await history.log(id, "r.md", { limit: 10, skip: 0 });
    assert.equal(restored?.verb, "restore");
    assert.equal(restored?.restoredFrom, v1);
  });

  it("adopts edits that bypassed the write path", async () => {
    const id = "p-sweep";
    await history.ensure(id);
    await put(id, "shell.md", page("Shell", "made with cat >"));
    const changed = await history.sweep(id, { actor: "filesystem", actorKind: "agent" });
    assert.deepEqual(changed, ["shell.md"]);
    const [version] = await history.log(id, "shell.md", { limit: 10, skip: 0 });
    assert.equal(version?.verb, "adopt");
    assert.equal(version?.actor, "filesystem");
    assert.deepEqual(await history.sweep(id, { actor: "filesystem", actorKind: "agent" }), []);
  });

  it("attributes each body line to the version that last changed it", async () => {
    const id = "p-blame";
    await history.ensure(id);
    await put(id, "b.md", page("B", "Intro by Wei.\n\nShared paragraph."));
    await history.commitPath(id, "b.md", WEI, "create");
    await put(id, "b.md", page("B", "Intro by Wei.\n\nShared paragraph, sharpened.\n\nAdded by the agent."));
    await history.commitPath(id, "b.md", RESEARCHER, "update");

    const blame = await history.blame(id, "b.md");
    assert.ok(blame);
    const byText = new Map(blame.lines.map((l) => [l.text, blame.versions[l.rev]?.actor]));
    assert.equal(byText.get("Intro by Wei."), "wei@example.com");
    assert.equal(byText.get("Shared paragraph, sharpened."), "researcher");
    assert.equal(byText.get("Added by the agent."), "researcher");
    assert.ok(!blame.lines.some((l) => l.text === "type: Page"), "frontmatter is not body");
  });

  it("credits restored lines to their original authors, not the restorer", async () => {
    const id = "p-blame-restore";
    await history.ensure(id);
    await put(id, "r.md", page("R", "Wei's opening.\n\nWei's plan."));
    const original = await history.commitPath(id, "r.md", WEI, "create");
    await put(id, "r.md", page("R", "Agent rewrote everything."));
    await history.commitPath(id, "r.md", RESEARCHER, "update");
    // Aiko restores Wei's version: Wei still wrote those lines.
    await put(id, "r.md", page("R", "Wei's opening.\n\nWei's plan."));
    const firstRestore = await history.commitPath(id, "r.md", AIKO, "restore", { restoredFrom: original! });

    let blame = await history.blame(id, "r.md");
    let owners = new Map(blame?.lines.map((l) => [l.text, blame?.versions[l.rev]?.actor]));
    assert.equal(owners.get("Wei's opening."), "wei@example.com");
    assert.equal(owners.get("Wei's plan."), "wei@example.com");

    // The agent rewrites again, and Aiko restores her own restore: the chain
    // is followed through both restores back to the writer.
    await put(id, "r.md", page("R", "Agent rewrote everything, again."));
    await history.commitPath(id, "r.md", RESEARCHER, "update");
    await put(id, "r.md", page("R", "Wei's opening.\n\nWei's plan."));
    await history.commitPath(id, "r.md", AIKO, "restore", { restoredFrom: firstRestore! });
    blame = await history.blame(id, "r.md");
    owners = new Map(blame?.lines.map((l) => [l.text, blame?.versions[l.rev]?.actor]));
    assert.equal(owners.get("Wei's opening."), "wei@example.com");
    assert.equal(owners.get("Wei's plan."), "wei@example.com");
  });

  it("handles non-ASCII page paths", async () => {
    const id = "p-unicode";
    await history.ensure(id);
    await put(id, "議事録/週次.md", page("週次", "決定事項"));
    await history.commitPath(id, "議事録/週次.md", AIKO, "create");
    const [version] = await history.log(id, "議事録/週次.md", { limit: 10, skip: 0 });
    assert.equal(version?.actor, "aiko@example.com");
    assert.match((await history.read(id, version!.rev, "議事録/週次.md")) ?? "", /決定事項/);
  });

  it("rejects revs and ids that are not what they claim", async () => {
    assert.equal(await history.ensure("../escape"), false);
    assert.equal(await history.read("p-authors", "--output=/tmp/x", "plan.md"), null);
    assert.equal(await history.read("p-authors", "HEAD", "plan.md"), null);
  });

  it("removes a project's history with the project", async () => {
    const id = "p-destroy";
    await history.ensure(id);
    assert.equal(await history.exists(id), true);
    await history.destroy(id);
    assert.equal(await history.exists(id), false);
  });
});

describe("history helpers", () => {
  it("parses subjects", () => {
    assert.deepEqual(parseSubject("create a.md"), { verb: "create" });
    assert.deepEqual(parseSubject("restore 0123abcd a b.md"), {
      verb: "restore",
      restoredFrom: "0123abcd",
    });
    assert.deepEqual(parseSubject("adopt 2 files"), { verb: "adopt" });
    assert.deepEqual(parseSubject("something else"), { verb: "update" });
  });

  it("finds where the body starts", () => {
    assert.equal(bodyStartLine(["---", "type: Page", "---", "", "Body"]), 3);
    assert.equal(bodyStartLine(["No frontmatter"]), 0);
    assert.equal(bodyStartLine(["---", "unterminated"]), 0);
  });
});
