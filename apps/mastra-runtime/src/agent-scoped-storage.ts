import type { MastraCompositeStore } from "@mastra/core/storage";

/**
 * Per-agent working memory (2026-08-15).
 *
 * Mastra's working memory has exactly two scopes — `thread` and `resource` —
 * and this runtime uses `resource` with `resourceId` = the user id, so ONE
 * profile was shared by every agent the user talks to. That is wrong for a
 * workspace whose default roster is already three agents: an agent's notes
 * about its own work ("Ongoing tasks") are not the Leader's, and markdown
 * working memory has REPLACE semantics, so two agents active in the same
 * window silently drop each other's edits (each rewrites the whole document
 * from a copy it read before the other's write landed).
 *
 * Rather than add a second memory layer with its own tool — two write targets
 * with overlapping purposes is how a model ends up writing to the wrong one —
 * we keep Mastra's built-in `updateWorkingMemory` tool as the ONE writer and
 * simply change which row it lands on, by handing each agent's `Memory` a
 * storage wrapper that suffixes the working-memory key with the agent slug.
 *
 * Everything above the store is untouched: auto-injection, the tool, the
 * update mutex, `readOnly` mode, templates. Threads and messages are untouched
 * too — they carry `resourceId` as a column value through `saveThread` /
 * `listThreads` / `listMessagesByResourceId`, never as the resource-row key.
 *
 * THE INVARIANT THIS RESTS ON: in `@mastra/memory` 1.36.0, `getResourceById`
 * and `updateResource` are called from working-memory code paths only (six
 * call sites — 1.19.0's four plus `copyThread` / `rollbackCopiedThread` — every
 * one inside a `scope === "resource"` branch). That is true
 * but not promised — a future version could route resource metadata through
 * the same methods and start partitioning it per agent. Two guards:
 *
 *   - a rename fails loudly here (`scopeMemoryStore` asserts both methods
 *     exist) rather than silently un-scoping everyone's memory;
 *   - `testAgentScopedWorkingMemory` in self-test.ts drives a REAL `Memory`
 *     against a real LibSQL store and asserts one agent cannot read another's
 *     document, so a reroute goes red at deploy time instead of in the fleet.
 */

/**
 * Separator between the resource id (the user, or a channel sender like
 * `lark:ou_abc`) and the agent slug. `#` cannot appear in either half — slugs
 * match `AGENT_SLUG_PATTERN` and resource ids are uuids or `platform:id` — so
 * the composite key is unambiguous and a legacy (unsuffixed) row can never be
 * mistaken for a scoped one.
 */
export const AGENT_MEMORY_SCOPE_SEPARATOR = "#agent:";

/** The working-memory row key for one agent's notes about one user. */
export function agentScopedResourceId(resourceId: string, agentSlug: string): string {
  return `${resourceId}${AGENT_MEMORY_SCOPE_SEPARATOR}${agentSlug}`;
}

type ResourceRow = { id?: string; workingMemory?: string | null };

type MemoryStoreLike = {
  getResourceById: (args: { resourceId: string }) => Promise<ResourceRow | null>;
  updateResource: (args: { resourceId: string; workingMemory?: string | null }) => Promise<unknown>;
};

/**
 * Delegate every property to `target` except the explicit overrides, binding
 * methods to the real object so class private fields keep working (passing the
 * proxy as `this` would break them). `hasOwnProperty` rather than `in` — `in`
 * would match inherited keys like `toString` and swallow them.
 */
export function delegate<T extends object>(target: T, overrides: Record<string, unknown>): T {
  return new Proxy(target, {
    get(current, prop) {
      if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(overrides, prop)) {
        return overrides[prop];
      }
      // No `receiver` argument on purpose: it only affects accessor properties,
      // and handing a getter the proxy as `this` throws on any class that reads
      // a #private field. Resolving against the real object is always correct
      // here, since the overrides are the only thing we mean to change.
      const value = Reflect.get(current, prop);
      return typeof value === "function" ? value.bind(current) : value;
    },
  });
}

function scopeMemoryStore(store: MemoryStoreLike, agentSlug: string): MemoryStoreLike {
  // Fail loudly if Mastra renames the resource-row accessors. Silently losing
  // the rewrite would merge every agent's memory back into one document with
  // no error anywhere — the exact regression this module exists to prevent.
  if (
    typeof store.getResourceById !== "function" ||
    typeof store.updateResource !== "function"
  ) {
    throw new Error(
      "agent-scoped working memory: the memory store no longer exposes getResourceById/updateResource — @mastra/memory changed its resource-row API and per-agent scoping is not being applied",
    );
  }

  return delegate(store, {
    getResourceById: async (args: { resourceId: string }): Promise<ResourceRow | null> => {
      const scopedId = agentScopedResourceId(args.resourceId, agentSlug);
      const own = await store.getResourceById({ ...args, resourceId: scopedId });
      if (own) return own;
      // One-time inheritance: before this change every agent shared the row at
      // the bare resource id. Without a fallback, deploying would blank working
      // memory fleet-wide. Read through to the legacy row until this agent
      // writes its own (`updateResource` upserts, so the row's ABSENCE — not
      // its emptiness — is what means "never written"; an agent that
      // deliberately clears its memory must not have the old text resurrected).
      const legacy = await store.getResourceById({ ...args, resourceId: args.resourceId });
      if (!legacy) return null;
      return { ...legacy, id: scopedId };
    },
    updateResource: async (args: { resourceId: string; workingMemory?: string | null }) =>
      store.updateResource({
        ...args,
        resourceId: agentScopedResourceId(args.resourceId, agentSlug),
      }),
  });
}

/**
 * Wrap the tenant's composite store so that ONE agent's `Memory` reads and
 * writes its own working-memory document. Every other domain and every other
 * memory operation passes straight through to the real store.
 *
 * `Memory` touches its storage through exactly one accessor
 * (`this.storage.getStore(domain)`), which is why overriding it is sufficient;
 * the surrounding proxy delegates the rest so a future version calling
 * something else on the store still works.
 */
export function agentScopedStorage(
  storage: MastraCompositeStore,
  agentSlug: string,
): MastraCompositeStore {
  return delegate(storage, {
    getStore: async (domain: string): Promise<unknown> => {
      const store = await storage.getStore(domain as Parameters<typeof storage.getStore>[0]);
      if (domain !== "memory" || !store) return store;
      return scopeMemoryStore(store as unknown as MemoryStoreLike, agentSlug);
    },
  });
}
