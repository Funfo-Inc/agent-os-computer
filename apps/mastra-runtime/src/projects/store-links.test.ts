/**
 * Links inside a Project's bundle.
 *
 * A bundle is writable from the sandboxed commands of every member agent, so
 * any path in it can be a symbolic link an agent made. The store runs in the
 * server, outside that sandbox: following such a link would hand its target to
 * every member of the Project (and to the public, for a published Page's
 * assets), and writing through one would overwrite the target.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { getProjectIndexStore, projectBundleDir, type ProjectIndexStore } from "./store.js";

describe("a Project bundle path must really stay in the bundle", () => {
  const PROJECT = "proj-links";
  const actor = { actor: "tester", actorKind: "user" as const };
  let root: string;
  let bundle: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-store-links-"));
    await mkdir(join(root, "data"), { recursive: true });
    await writeFile(join(root, "data", "secrets.md"), "# every member's conversations", "utf8");
    await writeFile(join(root, "data", "store.html"), "<p>the data store</p>", "utf8");
    index = getProjectIndexStore(root);
    bundle = projectBundleDir(root, PROJECT);
    await mkdir(join(bundle, "pages"), { recursive: true });
    await mkdir(join(bundle, "assets"), { recursive: true });
    await writeFile(join(bundle, "pages", "real.md"), "# Real page\n\nhello", "utf8");
    await writeFile(join(bundle, "assets", "real.html"), "<h1>real</h1>", "utf8");
    // What one command in a member agent's sandbox can leave behind.
    await symlink(join(root, "data", "secrets.md"), join(bundle, "pages", "leak.md"));
    await symlink(join(root, "data"), join(bundle, "pages", "linked-dir"));
    await symlink(join(root, "data", "store.html"), join(bundle, "assets", "leak.html"));
    await symlink(join(root, "data", "new-file.html"), join(bundle, "assets", "dangling.html"));
    await symlink(join(root, "data", "new-page.md"), join(bundle, "pages", "dangling.md"));
    // A link that stays inside the bundle is still a path in the bundle.
    await symlink(join(bundle, "pages", "real.md"), join(bundle, "pages", "alias.md"));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("does not read a Page through a link that leaves the bundle", async () => {
    assert.equal(await index.readIn(PROJECT, "pages/leak.md"), null);
    assert.equal(await index.readIn(PROJECT, "pages/linked-dir/secrets.md"), null);
    const real = await index.readIn(PROJECT, "pages/real.md");
    assert.match(real?.body ?? "", /hello/);
  });

  it("does not serve an asset through such a link", async () => {
    assert.deepEqual(await index.readAssetIn(PROJECT, "assets/leak.html"), { ok: false, reason: "invalid-path" });
    assert.deepEqual(await index.readAssetIn(PROJECT, "pages/linked-dir/store.html"), {
      ok: false,
      reason: "invalid-path",
    });
    const real = await index.readAssetIn(PROJECT, "assets/real.html");
    assert.equal(real.ok && real.bytes.toString("utf8"), "<h1>real</h1>");
  });

  it("does not write, create or delete through one", async () => {
    await assert.rejects(
      index.upsertPageIn(PROJECT, { path: "pages/leak.md", frontmatter: { type: "Document" }, body: "# overwritten", ...actor }),
      /escapes the Project bundle/,
    );
    await assert.rejects(
      index.upsertPageIn(PROJECT, { path: "pages/dangling.md", frontmatter: { type: "Document" }, body: "# created outside", ...actor }),
      /escapes the Project bundle/,
    );
    assert.deepEqual(await index.writeAssetIn(PROJECT, "assets/leak.html", Buffer.from("<p>overwritten</p>"), actor), {
      ok: false,
      reason: "invalid-path",
    });
    assert.deepEqual(await index.writeAssetIn(PROJECT, "assets/dangling.html", Buffer.from("<p>created</p>"), actor), {
      ok: false,
      reason: "invalid-path",
    });
    assert.deepEqual(await index.deleteAssetIn(PROJECT, "pages/linked-dir/store.html", actor), {
      ok: false,
      reason: "invalid-path",
    });
    // Nothing outside the bundle changed.
    assert.equal(await readFile(join(root, "data", "secrets.md"), "utf8"), "# every member's conversations");
    assert.equal(await readFile(join(root, "data", "store.html"), "utf8"), "<p>the data store</p>");
    await assert.rejects(readFile(join(root, "data", "new-file.html")), /ENOENT/);
    await assert.rejects(readFile(join(root, "data", "new-page.md")), /ENOENT/);
  });

  it("never lists or indexes a linked file", async () => {
    const { assets } = await index.listAssetsIn(PROJECT);
    const paths = assets.map((entry) => entry.path);
    assert.ok(paths.includes("assets/real.html"));
    assert.ok(!paths.includes("assets/leak.html"));
    assert.ok(!paths.some((path) => path.startsWith("pages/linked-dir/")));
  });

  it("still follows a link that stays inside the bundle", async () => {
    const alias = await index.readIn(PROJECT, "pages/alias.md");
    assert.match(alias?.body ?? "", /hello/);
  });
});
