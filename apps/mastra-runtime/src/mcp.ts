import type {
  StorageMCPClientSnapshotType,
  StorageResolvedMCPClientType,
} from "@mastra/core/storage";
import { randomUUID } from "node:crypto";

import type { RuntimeState } from "./agents.js";

/**
 * Snapshot config for a stored MCP client. Mirrors `StorageMCPClientSnapshotType`
 * so callers can build it without depending on the Mastra package directly.
 */
export type RuntimeMcpClientSnapshot = StorageMCPClientSnapshotType;

/**
 * Persist MCP-client snapshot fields by writing a new `mcp_client_versions`
 * row and pointing `mcp_clients.activeVersionId` at it.
 *
 * The Mastra `editor.mcp.update()` flow only mutates the thin client record
 * (status/activeVersionId/metadata) and silently drops `name`, `description`,
 * and `servers` (see `MCPClientsLibSQL.update()`). Without this version-bump
 * the runtime never sees env updates, server URL changes, etc.
 */
export async function commitMcpClientSnapshot(
  state: RuntimeState,
  id: string,
  snapshot: RuntimeMcpClientSnapshot,
  options: {
    status?: "draft" | "published" | "archived";
    metadata?: Record<string, unknown>;
  } = {},
): Promise<void> {
  const store = await state.storage.getStore("mcpClients");
  if (!store) throw new Error("mcpClients storage domain is unavailable");
  const latest = await store.getLatestVersion(id);
  const versionId = randomUUID();
  await store.createVersion({
    id: versionId,
    mcpClientId: id,
    versionNumber: (latest?.versionNumber ?? 0) + 1,
    changedFields: Object.keys(snapshot),
    changeMessage: "funfo runtime editor",
    ...snapshot,
  });
  await state.editor.mcp.update({
    id,
    activeVersionId: versionId,
    status: options.status ?? "published",
    metadata: options.metadata,
  });
}

/**
 * Heal MCP clients seeded with `activeVersionId === null`. Mastra's resolver
 * falls back to the latest version when no active is set, but `EditorMCPNamespace`
 * still treats them as draft for some operations, so we wire the pointer up.
 */
export async function healMissingActiveMcpClientVersions(
  state: RuntimeState,
): Promise<void> {
  const store = await state.storage.getStore("mcpClients");
  if (!store) return;
  const stored = await listStoredMcpClients(state);
  for (const client of stored) {
    if (client.activeVersionId) continue;
    const latest = await store.getLatestVersion(client.id);
    if (!latest) continue;
    await state.editor.mcp.update({
      id: client.id,
      activeVersionId: latest.id,
      status: client.status,
    });
  }
}

async function listStoredMcpClients(
  state: RuntimeState,
): Promise<StorageResolvedMCPClientType[]> {
  const statuses = ["published", "draft", "archived"] as const;
  const results = await Promise.all(
    statuses.map((status) =>
      state.editor.mcp.listResolved({
        perPage: false,
        status,
        orderBy: { field: "createdAt", direction: "ASC" },
      }),
    ),
  );
  return results.flatMap((result) => result.mcpClients);
}
