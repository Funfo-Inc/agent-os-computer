import assert from "node:assert/strict";
import { test } from "node:test";
import { isRuntimeImageDowngrade, runtimeImageUpdateAvailable, runtimeImageVersion } from "./runtime-images-shared";

test("release direction uses numeric major, minor and patch versions, ignoring registry and commit", () => {
  for (const [current, target] of [["0.293.0", "0.288.0"], ["1.10.0", "1.9.9"], ["2.0.0", "1.99.99"], ["1.0.10", "1.0.9"]]) {
    const currentRef = `example/computer:${current}-a01b331`;
    const targetRef = `ghcr.io/example/computer:${target}-5ebece5`;
    assert.equal(isRuntimeImageDowngrade(currentRef, targetRef), true);
    assert.equal(runtimeImageUpdateAvailable(currentRef, targetRef), false);
    assert.equal(isRuntimeImageDowngrade(targetRef, currentRef), false);
    assert.equal(runtimeImageUpdateAvailable(targetRef, currentRef), true);
  }
});

test("matching images, same-version replacements and legacy recovery retain their update behavior", () => {
  const current = "example/computer:1.0.0-123abcd";
  assert.equal(runtimeImageUpdateAvailable(current, `ghcr.io/${current}`), false);
  assert.equal(runtimeImageUpdateAvailable(current, "ghcr.io/example/computer:1.0.0-abcdef0"), true);
  for (const unknown of [null, "image:latest", "image:1.0.0-beta.1", "image:1.0.0-local"]) {
    assert.equal(isRuntimeImageDowngrade(unknown, current), false);
    assert.equal(runtimeImageUpdateAvailable(unknown, current), true);
  }
  assert.equal(runtimeImageUpdateAvailable(current, null), false);
});

test("a digest-pinned tag retains its version; a digest alone does not invent one", () => {
  const digest = `sha256:${"a".repeat(64)}`;
  assert.equal(runtimeImageVersion(`localhost:5000/image:0.293.0-a01b331@${digest}`), "0.293.0");
  assert.equal(runtimeImageVersion(`image@${digest}`), null);
  // A local edition's own copy of a release is that release, not a prerelease.
  assert.equal(runtimeImageVersion("agent-os-runtime:0.288.0-local"), "0.288.0");
  assert.equal(runtimeImageVersion("agent-os-runtime:0.288.0-beta"), null);
});
