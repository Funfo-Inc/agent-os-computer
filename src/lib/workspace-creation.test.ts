import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { canCreateWorkspace, workspaceCreatorEmails } from "./workspace-creation";

const saved = {
  creators: process.env.WORKSPACE_CREATOR_EMAILS,
  provider: process.env.RUNTIME_VM_PROVIDER,
  edition: process.env.NEXT_PUBLIC_AGENT_OS_EDITION,
};

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe("who may create an agent computer", () => {
  afterEach(() => {
    restore("WORKSPACE_CREATOR_EMAILS", saved.creators);
    restore("RUNTIME_VM_PROVIDER", saved.provider);
    restore("NEXT_PUBLIC_AGENT_OS_EDITION", saved.edition);
  });

  function cloud(creators?: string) {
    delete process.env.NEXT_PUBLIC_AGENT_OS_EDITION;
    delete process.env.RUNTIME_VM_PROVIDER;
    restore("WORKSPACE_CREATOR_EMAILS", creators);
  }

  it("reads the addresses from the setting, whatever their case and spacing", () => {
    assert.deepEqual(
      [...workspaceCreatorEmails(" Ada@Example.com ,grace@example.com,, ")],
      ["ada@example.com", "grace@example.com"],
    );
    assert.equal(workspaceCreatorEmails(undefined).size, 0);
    assert.equal(workspaceCreatorEmails("").size, 0);
  });

  it("lets the listed people create one in the cloud, and nobody else", () => {
    cloud("ada@example.com, grace@example.com");
    assert.equal(canCreateWorkspace("ada@example.com"), true);
    assert.equal(canCreateWorkspace("  GRACE@example.com "), true);
    assert.equal(canCreateWorkspace("someone@example.com"), false);
    assert.equal(canCreateWorkspace(null), false);
    assert.equal(canCreateWorkspace(""), false);
  });

  it("lets nobody create one in the cloud when the setting is missing", () => {
    cloud(undefined);
    assert.equal(canCreateWorkspace("ada@example.com"), false);
    cloud("");
    assert.equal(canCreateWorkspace("ada@example.com"), false);
    // An empty address never matches an empty entry.
    cloud(",");
    assert.equal(canCreateWorkspace(""), false);
  });

  it("lets the one person of a local edition create theirs, with no setting", () => {
    process.env.RUNTIME_VM_PROVIDER = "local";
    delete process.env.WORKSPACE_CREATOR_EMAILS;
    assert.equal(canCreateWorkspace("owner@agent-os.local"), true);
    assert.equal(canCreateWorkspace(null), true);
  });

  it("keeps every address out of the code", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(new URL("./workspace-creation.ts", import.meta.url), "utf8");
    assert.doesNotMatch(source, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/);
  });
});
