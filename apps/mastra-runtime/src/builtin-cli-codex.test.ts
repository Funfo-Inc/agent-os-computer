import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { codexVersionAt, compareCodexReleases, retireOlderVolumeCodex } from "./builtin-cli-codex.js";

const base = mkdtempSync(join(tmpdir(), "agent-os-builtin-cli-codex-"));
after(() => rmSync(base, { recursive: true, force: true }));

const WRAPPER = '#!/bin/sh\nexec "$SELF_DIR/../opt/codex/node_modules/.bin/codex" "$@"\n';

/** A Codex install with the layout the install script writes: bin/codex + opt/codex. */
function install(root: string, version: string, options: { wrapper?: string | null; dir?: string } = {}): void {
  const dir = join(root, "opt", options.dir ?? "codex");
  mkdirSync(join(dir, "node_modules", "@openai", "codex"), { recursive: true });
  mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "@openai", "codex", "package.json"), JSON.stringify({ version }));
  writeFileSync(join(dir, "node_modules", ".bin", "codex"), "binary");
  if (options.dir) return;
  if (options.wrapper === null) return;
  mkdirSync(join(root, "bin"), { recursive: true });
  writeFileSync(join(root, "bin", "codex"), options.wrapper ?? WRAPPER);
}

let n = 0;
function roots(): { root: string; builtInRoot: string } {
  n += 1;
  return { root: join(base, `volume-${n}`), builtInRoot: join(base, `image-${n}`) };
}

test("releases compare by number, not by text", () => {
  assert.ok((compareCodexReleases("0.9.0", "0.10.0") ?? 0) < 0);
  assert.ok((compareCodexReleases("0.167.1", "0.167.0") ?? 0) > 0);
  assert.equal(compareCodexReleases("0.167.0", "0.167.0"), 0);
  assert.equal(compareCodexReleases("latest", "0.167.0"), null);
});

test("an older volume copy is removed, so codex resolves to the built-in one", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.153.4");

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.deepEqual(result, { action: "retired", builtIn: "0.167.0", volume: "0.153.4", spaceFreed: true });
  assert.equal(existsSync(join(root, "bin", "codex")), false);
  assert.equal(existsSync(join(root, "opt", "codex")), false);
  assert.equal(existsSync(join(root, "opt", "codex.retired")), false);
  // The image's copy is never touched.
  assert.equal(await codexVersionAt(builtInRoot), "0.167.0");
  assert.equal(existsSync(join(builtInRoot, "bin", "codex")), true);
});

test("a volume copy of the same release is removed too: it only costs space", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.167.0");

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.equal(result.action, "retired");
  assert.equal(existsSync(join(root, "opt", "codex")), false);
});

test("a volume copy ahead of the image stays until an image catches up", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.168.0");

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.deepEqual(result, { action: "kept", reason: "volume-newer", builtIn: "0.167.0", volume: "0.168.0" });
  assert.equal(existsSync(join(root, "bin", "codex")), true);
  assert.equal(await codexVersionAt(root), "0.168.0");
});

test("nothing is removed on an image with no built-in copy", async () => {
  const { root, builtInRoot } = roots();
  install(root, "0.153.4");

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.equal(result.action, "kept");
  assert.equal(result.action === "kept" && result.reason, "no-built-in-copy");
  assert.equal(await codexVersionAt(root), "0.153.4");
  assert.equal(existsSync(join(root, "bin", "codex")), true);
});

test("a computer that never installed Codex on the volume is left as it is", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  mkdirSync(join(root, "bin"), { recursive: true });

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.deepEqual(result, { action: "kept", reason: "no-volume-copy", builtIn: "0.167.0", volume: null });
});

test("a volume copy whose release can't be read is left alone", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.153.4");
  writeFileSync(join(root, "opt", "codex", "node_modules", "@openai", "codex", "package.json"), "{ not json");

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.equal(result.action === "kept" && result.reason, "volume-unreadable");
  assert.equal(existsSync(join(root, "bin", "codex")), true);
  assert.equal(existsSync(join(root, "opt", "codex")), true);
});

test("an install that may still be running keeps the volume to itself", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.160.0");
  install(root, "0.153.4", { dir: "codex.prev" });
  // The old copy keeps the modified time of the day it was installed; only the
  // move aside is recent.
  const monthsAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
  utimesSync(join(root, "opt", "codex.prev"), monthsAgo, monthsAgo);

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.equal(result.action === "kept" && result.reason, "install-in-flight");
  assert.equal(existsSync(join(root, "opt", "codex")), true);
  assert.equal(existsSync(join(root, "opt", "codex.prev")), true);
});

test("what a killed install left behind goes with the old copy", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.160.0");
  install(root, "0.153.4", { dir: "codex.prev" });

  const result = await retireOlderVolumeCodex({ root, builtInRoot, now: () => Date.now() + 2 * 60 * 60 * 1000 });

  assert.equal(result.action, "retired");
  assert.equal(existsSync(join(root, "opt", "codex")), false);
  assert.equal(existsSync(join(root, "opt", "codex.prev")), false);
});

test("a codex wrapper the platform didn't write is not removed", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.153.4", { wrapper: "#!/bin/sh\nexec /somewhere/else/codex\n" });

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.equal(result.action === "kept" && result.reason, "foreign-wrapper");
  assert.equal(existsSync(join(root, "bin", "codex")), true);
  assert.equal(existsSync(join(root, "opt", "codex")), true);
});

test("an old copy with no wrapper left is still removed", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.153.4", { wrapper: null });

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.equal(result.action, "retired");
  assert.equal(existsSync(join(root, "opt", "codex")), false);
});

test("a removal the last boot didn't finish is finished", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.153.4", { dir: "codex.retired" });

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.equal(result.action === "kept" && result.reason, "no-volume-copy");
  assert.equal(existsSync(join(root, "opt", "codex.retired")), false);
});

test("files it may not delete yet are taken out of use now and deleted on a later start", { skip: process.getuid?.() === 0 }, async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.153.4");
  // What an Update run as root leaves until the entrypoint re-owns the volume.
  const locked = join(root, "opt", "codex", "node_modules");
  chmodSync(locked, 0o555);

  const result = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.deepEqual(result, { action: "retired", builtIn: "0.167.0", volume: "0.153.4", spaceFreed: false });
  assert.equal(existsSync(join(root, "bin", "codex")), false);
  assert.equal(existsSync(join(root, "opt", "codex")), false);
  assert.equal(existsSync(join(root, "opt", "codex.retired")), true);

  chmodSync(join(root, "opt", "codex.retired", "node_modules"), 0o755);
  const later = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.equal(later.action === "kept" && later.reason, "no-volume-copy");
  assert.equal(existsSync(join(root, "opt", "codex.retired")), false);
});

test("running it again changes nothing", async () => {
  const { root, builtInRoot } = roots();
  install(builtInRoot, "0.167.0");
  install(root, "0.153.4");

  await retireOlderVolumeCodex({ root, builtInRoot });
  const again = await retireOlderVolumeCodex({ root, builtInRoot });

  assert.deepEqual(again, { action: "kept", reason: "no-volume-copy", builtIn: "0.167.0", volume: null });
});
