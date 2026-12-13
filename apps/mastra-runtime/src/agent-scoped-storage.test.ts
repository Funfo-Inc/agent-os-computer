import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { MastraCompositeStore } from "@mastra/core/storage";

import { agentScopedResourceId, agentScopedStorage } from "./agent-scoped-storage.js";

type Row = { id?: string; workingMemory?: string | null };

/**
 * Minimal stand-in for the memory domain. The integration behaviour — that
 * Mastra actually routes working-memory reads and writes through these two
 * methods — is pinned by `testAgentScopedWorkingMemory` in self-test.ts against
 * a real `Memory`; a fake cannot prove that and would survive the upgrade that
 * breaks it. What's covered here is the wrapper's own contract.
 */
function fakeStore(rows: Map<string, Row> = new Map()) {
  const threads: Array<{ id: string; resourceId: string }> = [];
  const store = {
    rows,
    threads,
    getResourceById: async ({ resourceId }: { resourceId: string }) =>
      rows.get(resourceId) ?? null,
    updateResource: async ({
      resourceId,
      workingMemory,
    }: {
      resourceId: string;
      workingMemory?: string | null;
    }) => {
      rows.set(resourceId, { id: resourceId, workingMemory });
      return rows.get(resourceId);
    },
    // A thread op, to prove the rewrite does not leak beyond resource rows.
    saveThread: async ({ thread }: { thread: { id: string; resourceId: string } }) => {
      threads.push(thread);
      return thread;
    },
  };
  return store;
}

function wrap(store: ReturnType<typeof fakeStore>, slug: string) {
  const composite = {
    getStore: async (domain: string) => (domain === "memory" ? store : null),
  } as unknown as MastraCompositeStore;
  return agentScopedStorage(composite, slug);
}

async function memoryDomain(store: ReturnType<typeof fakeStore>, slug: string) {
  const scoped = await wrap(store, slug).getStore("memory");
  assert.ok(scoped, "scoped memory domain missing");
  return scoped as unknown as ReturnType<typeof fakeStore>;
}

describe("agentScopedResourceId", () => {
  it("composes the user and agent halves unambiguously", () => {
    assert.equal(agentScopedResourceId("user-1", "sales"), "user-1#agent:sales");
    // Channel senders are resource ids too and must survive intact.
    assert.equal(agentScopedResourceId("lark:ou_abc", "sales"), "lark:ou_abc#agent:sales");
  });
});

describe("agentScopedStorage", () => {
  it("writes each agent's working memory to its own row", async () => {
    const store = fakeStore();
    const alpha = await memoryDomain(store, "alpha");
    const beta = await memoryDomain(store, "beta");

    await alpha.updateResource({ resourceId: "user-1", workingMemory: "alpha notes" });
    await beta.updateResource({ resourceId: "user-1", workingMemory: "beta notes" });

    assert.equal(store.rows.get("user-1#agent:alpha")?.workingMemory, "alpha notes");
    assert.equal(store.rows.get("user-1#agent:beta")?.workingMemory, "beta notes");
    assert.equal(store.rows.get("user-1"), undefined);
  });

  it("does not let one agent read another's document", async () => {
    const store = fakeStore();
    await (await memoryDomain(store, "alpha")).updateResource({
      resourceId: "user-1",
      workingMemory: "alpha notes",
    });

    const beta = await memoryDomain(store, "beta");
    assert.equal(await beta.getResourceById({ resourceId: "user-1" }), null);
  });

  it("keeps users isolated within one agent", async () => {
    const store = fakeStore();
    const alpha = await memoryDomain(store, "alpha");
    await alpha.updateResource({ resourceId: "user-1", workingMemory: "about user 1" });

    assert.equal(await alpha.getResourceById({ resourceId: "user-2" }), null);
  });

  it("inherits the legacy shared row until the agent writes its own", async () => {
    const store = fakeStore(new Map([["user-1", { id: "user-1", workingMemory: "shared" }]]));
    const alpha = await memoryDomain(store, "alpha");

    const inherited = await alpha.getResourceById({ resourceId: "user-1" });
    assert.equal(inherited?.workingMemory, "shared");
    // Reported under the scoped id so nothing downstream sees a mismatched row.
    assert.equal(inherited?.id, "user-1#agent:alpha");

    await alpha.updateResource({ resourceId: "user-1", workingMemory: "mine now" });
    assert.equal((await alpha.getResourceById({ resourceId: "user-1" }))?.workingMemory, "mine now");
    // The legacy row is a read-through seed, never rewritten — other agents
    // that have not written yet still inherit it.
    assert.equal(store.rows.get("user-1")?.workingMemory, "shared");
  });

  it("does not resurrect legacy text when an agent clears its memory", async () => {
    const store = fakeStore(new Map([["user-1", { id: "user-1", workingMemory: "shared" }]]));
    const alpha = await memoryDomain(store, "alpha");

    await alpha.updateResource({ resourceId: "user-1", workingMemory: "" });
    assert.equal((await alpha.getResourceById({ resourceId: "user-1" }))?.workingMemory, "");
  });

  it("passes non-resource operations through untouched", async () => {
    const store = fakeStore();
    const alpha = await memoryDomain(store, "alpha");

    await alpha.saveThread({ thread: { id: "t1", resourceId: "user-1" } });
    assert.deepEqual(store.threads, [{ id: "t1", resourceId: "user-1" }]);
  });

  it("leaves other storage domains alone", async () => {
    const store = fakeStore();
    const other = await wrap(store, "alpha").getStore("agents");
    assert.equal(other, null);
  });

  it("fails loudly when the resource-row API disappears", async () => {
    const broken = { saveThread: async () => undefined };
    const composite = {
      getStore: async () => broken,
    } as unknown as MastraCompositeStore;

    await assert.rejects(
      () => agentScopedStorage(composite, "alpha").getStore("memory"),
      /no longer exposes getResourceById\/updateResource/,
    );
  });
});
