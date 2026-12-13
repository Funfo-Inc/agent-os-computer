import type { MastraCompositeStore } from "@mastra/core/storage";

import { delegate } from "./agent-scoped-storage.js";
import { messagesWithFileRefs } from "./file-ref.js";

/**
 * The chat store of one agent's `Memory`, saving a file the agent read as a
 * pointer to the file instead of its bytes (file-ref.ts).
 *
 * This sits at the store for the same reason per-agent working memory does
 * (agent-scoped-storage.ts): `Memory` reaches its storage through one accessor,
 * `getStore(domain)`, so wrapping what that returns covers every save core
 * makes during a turn without touching the turn itself. Only what is written
 * changes. The messages a turn holds in memory keep their bytes, and reads
 * pass straight through: the model gets a pointed file back from
 * `ContextBudget`, and the chat never showed those bytes.
 */

type SaveArgs = { messages: readonly unknown[] } & Record<string, unknown>;
type Save = (args: SaveArgs) => Promise<unknown>;
type MessageStoreLike = { saveMessages?: Save; updateMessages?: Save };

let warnedNoSave = false;

function pointingMemoryStore<T extends object>(store: T, root: string): T {
  const real = store as MessageStoreLike;
  if (typeof real.saveMessages !== "function") {
    // Not worth failing a boot over: messages are then saved with their bytes,
    // as they were before. Said once so a renamed method does not go unseen.
    if (!warnedNoSave) {
      warnedNoSave = true;
      console.warn(
        "[file-ref] the memory store has no saveMessages; files agents read are saved with their bytes",
      );
    }
    return store;
  }
  const pointing =
    (save: Save): Save =>
    async (args) =>
      save.call(store, { ...args, messages: await messagesWithFileRefs(args.messages, root) });
  return delegate(store, {
    saveMessages: pointing(real.saveMessages),
    ...(typeof real.updateMessages === "function"
      ? { updateMessages: pointing(real.updateMessages) }
      : {}),
  });
}

/**
 * Wrap a store so the messages saved through it point at the files an agent
 * read under `root` (the agent computer's data root). Every other domain and
 * every other memory operation passes straight through.
 */
export function fileRefStorage(storage: MastraCompositeStore, root: string): MastraCompositeStore {
  return delegate(storage, {
    getStore: async (domain: string): Promise<unknown> => {
      const store = await storage.getStore(domain as Parameters<typeof storage.getStore>[0]);
      if (domain !== "memory" || !store) return store;
      return pointingMemoryStore(store as object, root);
    },
  });
}
