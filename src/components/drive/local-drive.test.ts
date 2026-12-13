import assert from "node:assert/strict";
import test from "node:test";

import { isLocalOwnerFolder, localDriveNeedsCloud } from "./local-drive";

test("a personal edition's own files stay in reach: only the sharing page asks for the cloud", () => {
  assert.equal(localDriveNeedsCloud("shared"), true);
  for (const subview of ["agent-files", "files", "trash", "storage"] as const) {
    assert.equal(localDriveNeedsCloud(subview), false, subview);
  }
});

test("the folder named after the made-up owner address is recognized, whatever its case", () => {
  assert.equal(isLocalOwnerFolder("owner@agent-os.local", "owner@agent-os.local"), true);
  assert.equal(isLocalOwnerFolder("Owner@Agent-OS.local", "owner@agent-os.local"), true);
  assert.equal(isLocalOwnerFolder(" owner@agent-os.local ", "owner@agent-os.local"), true);
});

test("any other folder keeps its name", () => {
  assert.equal(isLocalOwnerFolder("Chat uploads", "owner@agent-os.local"), false);
  assert.equal(isLocalOwnerFolder("someone@example.com", "owner@agent-os.local"), false);
  assert.equal(isLocalOwnerFolder("", "owner@agent-os.local"), false);
  assert.equal(isLocalOwnerFolder("anything", ""), false);
});
