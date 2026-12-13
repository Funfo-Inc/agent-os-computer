import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  changedSnapshotFields,
  parseVersionEditor,
  readVersionEditor,
  recordVersionEditor,
} from "./agent-version-editor.js";

test("version attribution persists independently by agent and immutable version ID", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-os-version-editor-"));
  try {
    const editor = { kind: "user" as const, id: "user-1", name: "魏" };
    await recordVersionEditor(root, "agent", "v1", editor);
    await recordVersionEditor(root, "agent", "v2", {
      kind: "agent",
      id: "manager",
      name: "Manager",
    });
    assert.deepEqual(await readVersionEditor(root, "agent", "v1"), editor);
    assert.equal((await readVersionEditor(root, "agent", "v2"))?.kind, "agent");
    assert.equal(await readVersionEditor(root, "other", "v1"), null);
    assert.equal(await readVersionEditor(root, "agent", "older"), null);
    await assert.rejects(
      recordVersionEditor(root, "agent", "v1", { kind: "system" }),
      { code: "EEXIST" },
    );
    assert.deepEqual(await readVersionEditor(root, "agent", "v1"), editor);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("invalid identities cannot become a claimed editor", () => {
  assert.equal(parseVersionEditor({ kind: "owner", id: "1" }), null);
  assert.equal(parseVersionEditor({ kind: "user", name: "Spoof" }), null);
  assert.deepEqual(parseVersionEditor({ kind: "system", name: "Spoof" }), {
    kind: "system",
  });
  assert.deepEqual(
    parseVersionEditor({ kind: "agent", id: "manager", name: " Manager " }),
    { kind: "agent", id: "manager", name: "Manager" },
  );
});

test("stored changedFields reflects actual changes rather than all snapshot fields", () => {
  const previous = {
    instructions: "old",
    tools: { read: {}, write: {} },
    model: { provider: "openai", name: "example" },
  };
  const current = {
    instructions: "new",
    tools: { write: {}, read: {} },
    model: { name: "example", provider: "openai" },
  };
  assert.deepEqual(changedSnapshotFields(current, previous), ["instructions"]);
  assert.deepEqual(changedSnapshotFields(current, null), [
    "instructions",
    "tools",
    "model",
  ]);
});
