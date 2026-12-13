/**
 * Content authorship (docs/architecture/projects.md §4.4): who made a Page,
 * Table or asset, and when. The interesting cases are all about honesty —
 * attribution comes from the write path's own event log, the filesystem covers
 * what the write path never saw, and neither one is allowed to put a name on
 * content it cannot actually account for.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  getProjectIndexStore,
  projectBundleDir,
  resolveCreatedAt,
  type ProjectIndexStore,
  type TreeEntry,
} from "./store.js";
import { getProjectTablesStore } from "./tables.js";

/** Flatten the tree to its file entries, keyed by path. */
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

describe("tree authorship", () => {
  const PROJECT = "proj-authorship";
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-authorship-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("names the person who wrote a Page through the write path", async () => {
    await index.upsertPageIn(PROJECT, {
      path: "pages/plan.md",
      frontmatter: { type: "Page", title: "Plan" },
      body: "the plan",
      actor: "wei@example.com",
      actorKind: "user",
    });
    const entry = filesOf((await index.tree(PROJECT)).entries).get("pages/plan.md");
    assert.equal(entry?.created_by, "wei@example.com");
    assert.equal(entry?.created_by_kind, "user");
    assert.ok(entry?.created_at, "created_at is recorded");
    assert.ok(entry?.updated_at, "updated_at is recorded");
  });

  it("keeps the creator when someone else edits the Page", async () => {
    const first = filesOf((await index.tree(PROJECT)).entries).get("pages/plan.md");
    await index.upsertPageIn(PROJECT, {
      path: "pages/plan.md",
      frontmatter: { type: "Page", title: "Plan" },
      body: "the revised plan",
      actor: "project-manager",
      actorKind: "agent",
    });
    const entry = filesOf((await index.tree(PROJECT)).entries).get("pages/plan.md");
    assert.equal(entry?.created_by, "wei@example.com");
    assert.equal(entry?.created_at, first?.created_at);
  });

  it("re-attributes a Page that was deleted and written again", async () => {
    await index.deletePageIn(PROJECT, {
      path: "pages/plan.md",
      actor: "wei@example.com",
      actorKind: "user",
    });
    await index.upsertPageIn(PROJECT, {
      path: "pages/plan.md",
      frontmatter: { type: "Page", title: "Plan" },
      body: "a fresh plan",
      actor: "analyst",
      actorKind: "agent",
    });
    const entry = filesOf((await index.tree(PROJECT)).entries).get("pages/plan.md");
    assert.equal(entry?.created_by, "analyst");
    assert.equal(entry?.created_by_kind, "agent");
  });

  // A Project of their own: adopting a bypassed write needs a reconcile pass,
  // and `tree()` trusts its last one for a few seconds (RECONCILE_TTL_MS).

  it("dates a Page an agent wrote straight into the bundle, without naming one", async () => {
    const project = "proj-adopted-page";
    const bundle = projectBundleDir(root, project);
    await mkdir(join(bundle, "pages"), { recursive: true });
    await writeFile(
      join(bundle, "pages", "digest.md"),
      "---\ntype: Page\ntitle: Digest\n---\n\nwritten by a shell command\n",
      "utf8",
    );
    const entry = filesOf((await index.tree(project)).entries).get("pages/digest.md");
    assert.ok(entry, "the adopted file is in the tree");
    assert.equal(entry?.created_by, undefined);
    assert.ok(entry?.created_at, "the filesystem still dates it");
  });

  it("does not inherit a deleted Page's author when a bare file takes its place", async () => {
    const project = "proj-replaced-page";
    await index.upsertPageIn(project, {
      path: "pages/notes.md",
      frontmatter: { type: "Page", title: "Notes" },
      body: "first",
      actor: "wei@example.com",
      actorKind: "user",
    });
    await index.deletePageIn(project, {
      path: "pages/notes.md",
      actor: "wei@example.com",
      actorKind: "user",
    });
    await writeFile(
      join(projectBundleDir(root, project), "pages", "notes.md"),
      "---\ntype: Page\ntitle: Notes\n---\n\nsomeone else's file\n",
      "utf8",
    );
    const entry = filesOf((await index.tree(project)).entries).get("pages/notes.md");
    assert.ok(entry, "the replacement file is in the tree");
    assert.equal(entry?.created_by, undefined);
  });
});

/**
 * The date precedence, pinned directly. The test filesystem (APFS/ext4) always
 * reports a birth time, so a store-level test can never reach the case that
 * actually matters: the fleet's runtime volume is a FUSE mount where
 * `birthtimeMs` is 0, and an adopted file would otherwise have no date at all.
 */
describe("created-at precedence", () => {
  const AUTHORED = { at: "2026-08-01T00:00:00.000Z", seenAt: null };
  const ADOPTED = { at: null, seenAt: "2026-08-04T00:00:00.000Z" };
  const BIRTH = "2026-08-02T00:00:00.000Z";

  it("prefers the authored event over the file's birth time", () => {
    assert.equal(resolveCreatedAt(AUTHORED, BIRTH), AUTHORED.at);
  });

  it("prefers a birth time over the date an adopted file was noticed", () => {
    assert.equal(resolveCreatedAt(ADOPTED, BIRTH), BIRTH);
  });

  it("dates an adopted file by when it was noticed when there is no birth time", () => {
    assert.equal(resolveCreatedAt(ADOPTED, null), ADOPTED.seenAt);
  });

  it("leaves content undated when nothing knows anything", () => {
    assert.equal(resolveCreatedAt(undefined, null), null);
  });
});

describe("asset authorship", () => {
  const PROJECT = "proj-asset-authorship";
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-asset-authorship-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("names the uploader and dates the file", async () => {
    await index.writeAssetIn(PROJECT, "assets/report.html", Buffer.from("<h1>hi</h1>"), {
      actor: "wei@example.com",
      actorKind: "user",
    });
    const { assets } = await index.listAssetsIn(PROJECT);
    const asset = assets.find((a) => a.path === "assets/report.html");
    assert.equal(asset?.created_by, "wei@example.com");
    assert.equal(asset?.created_by_kind, "user");
    assert.ok(asset?.created_at);
  });

  it("dates an agent-written asset without naming anyone", async () => {
    const bundle = projectBundleDir(root, PROJECT);
    await mkdir(join(bundle, "assets"), { recursive: true });
    await writeFile(join(bundle, "assets", "chart.html"), "<h1>chart</h1>", "utf8");
    const { assets } = await index.listAssetsIn(PROJECT);
    const asset = assets.find((a) => a.path === "assets/chart.html");
    assert.equal(asset?.created_by, undefined);
    assert.ok(asset?.created_at);
  });

  it("forgets the uploader once the asset is deleted and replaced", async () => {
    await index.writeAssetIn(PROJECT, "assets/old.html", Buffer.from("<h1>old</h1>"), {
      actor: "wei@example.com",
      actorKind: "user",
    });
    await index.deleteAssetIn(PROJECT, "assets/old.html", {
      actor: "wei@example.com",
      actorKind: "user",
    });
    const bundle = projectBundleDir(root, PROJECT);
    await writeFile(join(bundle, "assets", "old.html"), "<h1>agent's</h1>", "utf8");
    const { assets } = await index.listAssetsIn(PROJECT);
    const asset = assets.find((a) => a.path === "assets/old.html");
    assert.ok(asset, "the replacement asset is listed");
    assert.equal(asset?.created_by, undefined);
  });
});

/**
 * Assets an agent wrote straight into its bundle have no index to diff against
 * and — on the fleet's FUSE volume — no birth time either, so `reconcile` has
 * to adopt them or they list undated forever. Each test takes its own project
 * id: `reconcile` is TTL-gated per project, so a shared one would silently skip
 * the pass under test.
 */
describe("asset adoption", () => {
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-asset-adoption-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** Drop a file into the bundle the way an agent's shell would. */
  async function writeBypassingStore(project: string, path: string): Promise<void> {
    const abs = join(projectBundleDir(root, project), path);
    await mkdir(join(abs, ".."), { recursive: true });
    await writeFile(abs, "<h1>written by a shell command</h1>", "utf8");
  }

  it("records an asset that appeared outside the write path", async () => {
    const project = "proj-asset-adopted";
    await writeBypassingStore(project, "assets/chart.html");
    const { assets } = await index.listAssetsIn(project);

    const asset = assets.find((a) => a.path === "assets/chart.html");
    assert.ok(asset, "the adopted asset is listed");
    assert.ok(asset?.created_at, "and it is dated");
    assert.equal(asset?.created_by, undefined, "but nobody is named for it");

    // The date survives because the adoption was written down, not because this
    // filesystem happens to report a birth time.
    const log = await readFile(join(projectBundleDir(root, project), "log.md"), "utf8");
    assert.match(log, /assets\/chart\.html/, "the adoption is in the change history");
  });

  it("does not put an adopted asset into the Page tree", async () => {
    const project = "proj-asset-not-a-page";
    await writeBypassingStore(project, "assets/diagram.html");
    await index.listAssetsIn(project);

    const paths = [...filesOf((await index.tree(project)).entries).keys()];
    assert.ok(!paths.includes("assets/diagram.html"), "an asset is not a Page");
  });

  it("keeps an upload's author when the listing adopts its neighbours", async () => {
    const project = "proj-asset-mixed";
    await index.writeAssetIn(project, "assets/mine.html", Buffer.from("<h1>mine</h1>"), {
      actor: "wei@example.com",
      actorKind: "user",
    });
    await writeBypassingStore(project, "assets/theirs.html");
    const { assets } = await index.listAssetsIn(project);

    assert.equal(
      assets.find((a) => a.path === "assets/mine.html")?.created_by,
      "wei@example.com",
    );
    assert.equal(assets.find((a) => a.path === "assets/theirs.html")?.created_by, undefined);
  });
});

describe("table authorship", () => {
  const PROJECT = "proj-table-authorship";
  let root: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-table-authorship-"));
    await mkdir(join(root, "data"), { recursive: true });
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("stamps the creator on a Table and keeps it in the listing", async () => {
    const tables = getProjectTablesStore(root);
    const created = await tables.createTableIn(PROJECT, {
      title: "Customers",
      actor: "wei@example.com",
      actorKind: "user",
    });
    assert.equal(created.createdBy, "wei@example.com");
    const [listed] = await tables.listTablesIn(PROJECT);
    assert.equal(listed?.createdBy, "wei@example.com");
    assert.equal(listed?.createdByKind, "user");
    assert.ok(listed?.createdAt);
  });

  it("leaves the creator empty when nobody claimed the Table", async () => {
    const tables = getProjectTablesStore(root);
    const created = await tables.createTableIn(PROJECT, { title: "Orders" });
    assert.equal(created.createdBy, undefined);
    const listed = (await tables.listTablesIn(PROJECT)).find((t) => t.id === created.id);
    assert.equal(listed?.createdBy, undefined);
    assert.equal(listed?.createdByKind, undefined);
  });

  it("keeps a row's author and replaces only its last editor", async () => {
    const tables = getProjectTablesStore(root);
    const table = await tables.createTableIn(PROJECT, { title: "Leads" });
    const added = await tables.addRowIn(PROJECT, table.id, {
      cells: { name: "ACME" },
      actor: "lark-daily-digest",
      actorKind: "agent",
    });
    // Whoever adds the row is also its last editor until someone else edits.
    assert.equal(added.createdBy, "lark-daily-digest");
    assert.equal(added.updatedBy, "lark-daily-digest");

    const edited = await tables.updateRowIn(PROJECT, table.id, added.id, {
      cells: { name: "ACME Ltd" },
      actor: "wei@example.com",
      actorKind: "user",
    });
    assert.equal(edited.createdBy, "lark-daily-digest", "the author is history and stays put");
    assert.equal(edited.createdByKind, "agent");
    assert.equal(edited.updatedBy, "wei@example.com");
    assert.equal(edited.updatedByKind, "user");

    const listed = (await tables.listRowsIn(PROJECT, table.id)).find((r) => r.id === added.id);
    assert.equal(listed?.createdBy, "lark-daily-digest");
    assert.equal(listed?.updatedBy, "wei@example.com");
  });

  it("does not leave the previous editor's name on an anonymous edit", async () => {
    const tables = getProjectTablesStore(root);
    const table = await tables.createTableIn(PROJECT, { title: "Anonymous edits" });
    const added = await tables.addRowIn(PROJECT, table.id, {
      cells: { name: "first" },
      actor: "wei@example.com",
      actorKind: "user",
    });
    const edited = await tables.updateRowIn(PROJECT, table.id, added.id, { cells: { name: "second" } });
    assert.equal(edited.createdBy, "wei@example.com");
    assert.equal(edited.updatedBy, undefined);
  });

  it("counts a row edit as the Table changing, not just a schema edit", async () => {
    const tables = getProjectTablesStore(root);
    const table = await tables.createTableIn(PROJECT, { title: "Invoices" });
    const listed = () => tables.listTablesIn(PROJECT).then((all) => all.find((t) => t.id === table.id));
    const before = await listed();

    const row = await tables.addRowIn(PROJECT, table.id, { cells: { name: "ACME" } });
    await tables.updateRowIn(PROJECT, table.id, row.id, { cells: { name: "ACME Ltd" } });
    const after = await listed();

    // The schema never moved — reading `updatedAt` alone would report the
    // Table as untouched since creation.
    assert.equal(after?.updatedAt, before?.updatedAt);
    assert.ok(after?.lastChangedAt, "the listing reports a last-changed time");
    assert.ok(
      after.lastChangedAt >= (after.updatedAt ?? ""),
      "last-changed is at least the schema's own timestamp",
    );
    assert.equal(after.lastChangedAt, (await tables.listRowsIn(PROJECT, table.id))[0]?.updatedAt);
  });
});
