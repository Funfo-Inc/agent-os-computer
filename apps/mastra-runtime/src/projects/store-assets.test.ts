/**
 * Project asset CRUD (docs/architecture/projects.md §4.3): the bytes behind a
 * Page's `[Label](html:<path>)` embed, plus the list/write/delete surface the
 * Assets tab uses. These are the Project routes that hand raw files to (and
 * take them from) a browser, so the containment and extension gates are the
 * whole point — a path that escapes the bundle, or a type we do not serve,
 * must fail before anything touches the volume.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  MAX_PROJECT_ASSET_BYTES,
  getProjectIndexStore,
  projectBundleDir,
  type ProjectIndexStore,
} from "./store.js";

describe("readAssetIn", () => {
  const PROJECT = "proj-assets";
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-assets-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
    const bundle = projectBundleDir(root, PROJECT);
    await mkdir(join(bundle, "reports"), { recursive: true });
    await writeFile(join(bundle, "reports", "cohorts.html"), "<h1>cohorts</h1>", "utf8");
    await writeFile(join(bundle, "reports", "chart.js"), "console.log(1)", "utf8");
    await writeFile(join(bundle, "pages", "..", "secret.md"), "# private", "utf8");
    // A sibling bundle, to prove one project cannot read another's files.
    const other = projectBundleDir(root, "proj-other");
    await mkdir(other, { recursive: true });
    await writeFile(join(other, "leak.html"), "<h1>other</h1>", "utf8");
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("serves a file inside the bundle", async () => {
    const result = await index.readAssetIn(PROJECT, "reports/cohorts.html");
    assert.equal(result.ok, true);
    assert.equal(result.ok && result.bytes.toString("utf8"), "<h1>cohorts</h1>");
  });

  it("serves the static files a report references", async () => {
    const result = await index.readAssetIn(PROJECT, "reports/chart.js");
    assert.equal(result.ok, true);
  });

  it("refuses to leave the bundle", async () => {
    for (const path of [
      "../proj-other/leak.html",
      "reports/../../proj-other/leak.html",
      "/etc/hosts.html",
    ]) {
      const result = await index.readAssetIn(PROJECT, path);
      assert.equal(result.ok, false, `expected ${path} to be refused`);
    }
  });

  it("refuses types the route does not serve, Pages included", async () => {
    assert.deepEqual(await index.readAssetIn(PROJECT, "secret.md"), {
      ok: false,
      reason: "unsupported-type",
    });
    assert.deepEqual(await index.readAssetIn(PROJECT, "reports"), {
      ok: false,
      reason: "unsupported-type",
    });
  });

  it("reports a missing file as not found", async () => {
    assert.deepEqual(await index.readAssetIn(PROJECT, "reports/nope.html"), {
      ok: false,
      reason: "not-found",
    });
  });

  it("refuses a file past the size ceiling", async () => {
    const bundle = projectBundleDir(root, PROJECT);
    await writeFile(join(bundle, "huge.html"), "x".repeat(MAX_PROJECT_ASSET_BYTES + 1), "utf8");
    assert.deepEqual(await index.readAssetIn(PROJECT, "huge.html"), {
      ok: false,
      reason: "too-large",
    });
  });
});

describe("listAssetsIn", () => {
  const PROJECT = "proj-asset-list";
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-asset-list-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
    const bundle = projectBundleDir(root, PROJECT);
    await mkdir(join(bundle, "assets", "img"), { recursive: true });
    await mkdir(join(bundle, "pages"), { recursive: true });
    await mkdir(join(bundle, ".editor"), { recursive: true });
    await writeFile(join(bundle, "assets", "dash.html"), "<h1>dash</h1>", "utf8");
    await writeFile(join(bundle, "assets", "img", "logo.png"), "png-bytes", "utf8");
    await writeFile(join(bundle, "pages", "intro.md"), "# intro", "utf8");
    await writeFile(join(bundle, "log.md"), "# Change history", "utf8");
    await writeFile(join(bundle, ".hidden.css"), "dot", "utf8");
    await writeFile(join(bundle, ".editor", "state.json"), "{}", "utf8");
    await writeFile(join(bundle, "notes.txt"), "not servable", "utf8");
    // Deterministic mtimes so newest-first is testable.
    await utimes(join(bundle, "assets", "dash.html"), new Date(), new Date("2026-01-02T00:00:00Z"));
    await utimes(join(bundle, "assets", "img", "logo.png"), new Date(), new Date("2026-01-01T00:00:00Z"));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("keeps servable files only — every .md and dotted entry drops out", async () => {
    const { assets, truncated } = await index.listAssetsIn(PROJECT);
    assert.deepEqual(
      assets.map((a) => a.path),
      ["assets/dash.html", "assets/img/logo.png"],
    );
    assert.equal(truncated, false);
    const dash = assets[0];
    assert.equal(dash?.size, "<h1>dash</h1>".length);
    assert.equal(dash?.updated_at, "2026-01-02T00:00:00.000Z");
  });

  it("returns an empty list for a Project with no bundle yet", async () => {
    assert.deepEqual(await index.listAssetsIn("proj-nonexistent"), {
      assets: [],
      truncated: false,
    });
  });

  it("lists every asset — there is no cap", async () => {
    // 600 is deliberate: it is past the old 500-entry cut, so a ceiling
    // creeping back in fails here rather than silently hiding files from a
    // tab that pages perfectly well without one.
    const bundle = projectBundleDir(root, "proj-asset-many");
    await mkdir(bundle, { recursive: true });
    await Promise.all(
      Array.from({ length: 600 }, (_, i) => writeFile(join(bundle, `a${i}.css`), "x", "utf8")),
    );
    const { assets, truncated } = await index.listAssetsIn("proj-asset-many");
    assert.equal(assets.length, 600);
    assert.equal(truncated, false);
  });
});

describe("writeAssetIn", () => {
  const PROJECT = "proj-asset-write";
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-asset-write-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("creates a file (and its directories), then overwrites it in place", async () => {
    const created = await index.writeAssetIn(PROJECT, "assets/reports/q3.html", Buffer.from("v1"));
    assert.deepEqual(created, { ok: true, path: "assets/reports/q3.html", size: 2, created: true });
    const overwritten = await index.writeAssetIn(
      PROJECT,
      "assets/reports/q3.html",
      Buffer.from("v2!"),
    );
    assert.deepEqual(overwritten, {
      ok: true,
      path: "assets/reports/q3.html",
      size: 3,
      created: false,
    });
    const abs = join(projectBundleDir(root, PROJECT), "assets", "reports", "q3.html");
    assert.equal(await readFile(abs, "utf8"), "v2!");
  });

  it("refuses to leave the bundle", async () => {
    const result = await index.writeAssetIn(PROJECT, "../proj-other/evil.html", Buffer.from("x"));
    assert.deepEqual(result, { ok: false, reason: "invalid-path" });
  });

  it("refuses dotfile segments — they would be invisible to the list", async () => {
    for (const path of [".sneaky.css", "assets/.hidden/logo.png"]) {
      assert.deepEqual(await index.writeAssetIn(PROJECT, path, Buffer.from("x")), {
        ok: false,
        reason: "invalid-path",
      });
    }
  });

  it("refuses types the asset route does not serve, Pages included", async () => {
    for (const path of ["pages/intro.md", "run.sh", "no-extension"]) {
      assert.deepEqual(await index.writeAssetIn(PROJECT, path, Buffer.from("x")), {
        ok: false,
        reason: "unsupported-type",
      });
    }
  });

  it("refuses a body past the size ceiling", async () => {
    const result = await index.writeAssetIn(
      PROJECT,
      "big.html",
      Buffer.alloc(MAX_PROJECT_ASSET_BYTES + 1),
    );
    assert.deepEqual(result, { ok: false, reason: "too-large" });
  });
});

describe("deleteAssetIn", () => {
  const PROJECT = "proj-asset-delete";
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-asset-delete-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
    const bundle = projectBundleDir(root, PROJECT);
    await mkdir(join(bundle, "pages"), { recursive: true });
    await writeFile(join(bundle, "orphan.html"), "<h1>orphan</h1>", "utf8");
    await writeFile(join(bundle, "pages", "intro.md"), "# intro", "utf8");
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("deletes an asset", async () => {
    assert.deepEqual(await index.deleteAssetIn(PROJECT, "orphan.html"), {
      ok: true,
      path: "orphan.html",
    });
    await assert.rejects(stat(join(projectBundleDir(root, PROJECT), "orphan.html")));
  });

  it("reports a missing file as not found, not an error", async () => {
    assert.deepEqual(await index.deleteAssetIn(PROJECT, "orphan.html"), {
      ok: false,
      reason: "not-found",
    });
  });

  it("refuses to delete a Page — that lane has index cleanup this one lacks", async () => {
    assert.deepEqual(await index.deleteAssetIn(PROJECT, "pages/intro.md"), {
      ok: false,
      reason: "unsupported-type",
    });
    assert.equal(
      await readFile(join(projectBundleDir(root, PROJECT), "pages", "intro.md"), "utf8"),
      "# intro",
    );
  });

  it("refuses to leave the bundle", async () => {
    assert.deepEqual(await index.deleteAssetIn(PROJECT, "../proj-other/leak.html"), {
      ok: false,
      reason: "invalid-path",
    });
  });
});
