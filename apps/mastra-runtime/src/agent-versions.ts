import { readVersionEditor } from "./agent-version-editor.js";
import { canonicalToolIds } from "./tool-id-aliases.js";
import type {
  StorageAgentSnapshotType,
  StorageConditionalField,
  StorageModelConfig,
  StorageResolvedAgentType,
} from "@mastra/core/storage";

import type { RuntimeAgentVersion, RuntimeState } from "./agents.js";

export type VersionInfo = { number: number; createdAt: string | null };

type ReleaseMetadata = Record<string, unknown> & {
  publishedVersionId?: string;
};

export type AgentVersionHelperOptions = {
  findStoredAgent: (state: Pick<RuntimeState, "storage">, slug: string) => Promise<StorageResolvedAgentType | null>;
  releaseMetadata: (value: unknown) => ReleaseMetadata;
  metadataString: (value: ReleaseMetadata, key: keyof ReleaseMetadata) => string | undefined;
  instructionsToString: (value: StorageAgentSnapshotType["instructions"] | undefined) => string;
  modelStringToConfig: (value: string) => StorageModelConfig;
  modelConfigToString: (value: StorageModelConfig | undefined, fallback: string) => string;
  keysFromConditionalRecord: <T>(value: StorageConditionalField<Record<string, T>> | undefined) => string[];
  normalizeOptionalString: (value: string | null | undefined) => string | undefined;
};

export type AgentVersionInternal = RuntimeAgentVersion & {
  snapshot: StorageAgentSnapshotType;
};

export function publicAgentVersion(version: AgentVersionInternal): RuntimeAgentVersion {
  return {
    id: version.id,
    agentId: version.agentId,
    versionNumber: version.versionNumber,
    name: version.name,
    description: version.description,
    instructions: version.instructions,
    model: version.model,
    tool_names: version.tool_names,
    mcp_client_ids: version.mcp_client_ids,
    skill_names: version.skill_names,
    subagent_slugs: version.subagent_slugs,
    skillsFormat: version.skillsFormat,
    changedFields: version.changedFields,
    changeMessage: version.changeMessage,
    editor: version.editor,
    createdAt: version.createdAt,
    updatedAt: version.updatedAt,
    isPublished: version.isPublished,
    isActive: version.isActive,
  };
}

export async function latestAgentVersionId(state: RuntimeState, slug: string): Promise<string | undefined> {
  const agentsStore = await state.storage.getStore("agents");
  const latest = await agentsStore?.getLatestVersion(slug);
  return latest?.id;
}

/**
 * Read every stored version of an agent through Mastra's own versioned-storage
 * API (`agentsStore.listVersions`). The earlier implementation parsed the
 * SQLite blob by hand with a tiny custom decoder; that decoder only handled
 * 1-byte length prefixes, so once any list field (tools / mcpClients / skills)
 * exceeded ~15 entries (~255 encoded bytes) Mastra would switch to a
 * multi-byte length marker and our decoder silently truncated the result to
 * an empty record. The downstream effect was catastrophic: `upsertEditorAgent`
 * read `base.tools = {}`, fell back to `[]`, and the next save wiped every
 * attached tool. Using Mastra's API gives us properly-decoded snapshot
 * fields and removes the format-coupling bug surface entirely.
 */
export async function listAgentVersionInternals(
  state: RuntimeState,
  slug: string,
  options: AgentVersionHelperOptions,
): Promise<AgentVersionInternal[]> {
  const agentsStore = await state.storage.getStore("agents");
  if (!agentsStore) return [];

  const stored = await options.findStoredAgent(state, slug);
  const metadata = options.releaseMetadata(stored?.metadata);
  const activeVersionId = stored?.activeVersionId ?? null;
  const publishedVersionId = options.metadataString(metadata, "publishedVersionId") ?? null;

  const { versions } = await agentsStore.listVersions({
    agentId: slug,
    perPage: false,
    orderBy: { field: "versionNumber", direction: "DESC" },
  });

  return Promise.all(versions.map(async (version): Promise<AgentVersionInternal> => {
    const snapshot: StorageAgentSnapshotType = {
      name: version.name,
      description: version.description,
      instructions: version.instructions,
      model: version.model,
      tools: version.tools,
      mcpClients: version.mcpClients,
      // Subagent delegations live in the snapshot's `agents` field. Dropping it
      // here made every editor read report zero subagents, so the next
      // save (which echoes lists back) wiped them from storage.
      agents: version.agents,
      skills: version.skills,
      skillsFormat: version.skillsFormat,
    };
    const createdAtIso = toIsoString(version.createdAt);
    return {
      id: version.id,
      agentId: version.agentId,
      versionNumber: version.versionNumber,
      name: snapshot.name,
      description: snapshot.description ?? null,
      instructions: options.instructionsToString(snapshot.instructions),
      model: options.modelConfigToString(
        snapshotModelValue(snapshot.model),
        "custom/unknown",
      ),
      // Canonical, so a version stored before a tool rename doesn't diff
      // against its successors as a removal + an addition.
      tool_names: canonicalToolIds(options.keysFromConditionalRecord(snapshot.tools)),
      mcp_client_ids: options.keysFromConditionalRecord(snapshot.mcpClients),
      skill_names: options.keysFromConditionalRecord(snapshot.skills),
      subagent_slugs: options.keysFromConditionalRecord(snapshot.agents),
      skillsFormat: snapshot.skillsFormat ?? "xml",
      changedFields: Array.isArray(version.changedFields) ? version.changedFields : [],
      changeMessage: version.changeMessage ?? null,
      editor: await readVersionEditor(state.env.root, slug, version.id),
      createdAt: createdAtIso,
      // The version row only carries `createdAt` — there's no per-row updatedAt
      // for versions (they're immutable once written), so we surface null to
      // match the prior contract.
      updatedAt: null,
      isPublished: publishedVersionId === version.id,
      isActive: activeVersionId === version.id,
      snapshot,
    };
  }));
}

export async function getAgentVersionInternal(
  state: RuntimeState,
  slug: string,
  versionId: string,
  options: AgentVersionHelperOptions,
  /**
   * The agent's stored record when the caller already holds it. Only its
   * release metadata is read here, so passing it skips `findStoredAgent` —
   * which lists every agent to find one, per call.
   */
  stored?: StorageResolvedAgentType | null,
): Promise<AgentVersionInternal | null> {
  const agentsStore = await state.storage.getStore("agents");
  if (!agentsStore) return null;
  const version = await agentsStore.getVersion(versionId);
  if (!version || version.agentId !== slug) return null;

  if (stored === undefined) stored = await options.findStoredAgent(state, slug);
  const metadata = options.releaseMetadata(stored?.metadata);
  const activeVersionId = stored?.activeVersionId ?? null;
  const publishedVersionId = options.metadataString(metadata, "publishedVersionId") ?? null;

  const snapshot: StorageAgentSnapshotType = {
    name: version.name,
    description: version.description,
    instructions: version.instructions,
    model: version.model,
    tools: version.tools,
    mcpClients: version.mcpClients,
    // Same as listAgentVersionInternals: `agents` (subagent delegations) must
    // round-trip through the snapshot or editor reads/restores lose them.
    agents: version.agents,
    skills: version.skills,
    skillsFormat: version.skillsFormat,
  };
  return {
    id: version.id,
    agentId: version.agentId,
    versionNumber: version.versionNumber,
    name: snapshot.name,
    description: snapshot.description ?? null,
    instructions: options.instructionsToString(snapshot.instructions),
    model: options.modelConfigToString(snapshotModelValue(snapshot.model), "custom/unknown"),
    tool_names: canonicalToolIds(options.keysFromConditionalRecord(snapshot.tools)),
    mcp_client_ids: options.keysFromConditionalRecord(snapshot.mcpClients),
    skill_names: options.keysFromConditionalRecord(snapshot.skills),
    subagent_slugs: options.keysFromConditionalRecord(snapshot.agents),
    skillsFormat: snapshot.skillsFormat ?? "xml",
    changedFields: Array.isArray(version.changedFields) ? version.changedFields : [],
    changeMessage: version.changeMessage ?? null,
    editor: await readVersionEditor(state.env.root, slug, version.id),
    createdAt: toIsoString(version.createdAt),
    updatedAt: null,
    isPublished: publishedVersionId === version.id,
    isActive: activeVersionId === version.id,
    snapshot,
  };
}

/** One version row's number and timestamp — what a config labels itself with. */
export async function readVersionStamp(
  state: RuntimeState,
  versionId: string,
): Promise<VersionInfo | null> {
  const agentsStore = await state.storage.getStore("agents");
  if (!agentsStore) return null;
  const version = await agentsStore.getVersion(versionId).catch(() => null);
  return version ? { number: version.versionNumber, createdAt: toIsoString(version.createdAt) } : null;
}

function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  if (typeof value === "string") return value || null;
  return null;
}

function snapshotModelValue(
  value: StorageAgentSnapshotType["model"],
): StorageModelConfig | undefined {
  return Array.isArray(value) ? value[0]?.value : value;
}
