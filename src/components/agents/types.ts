import type { NavItem } from "@/components/shell/navigation";

import type { AgentPublishStatus } from "@/components/shell/types";

/**
 * A partial agent edit: **send only the fields this surface edits.**
 *
 * The list fields replace rather than merge — but only when they are present.
 * The runtime resolves each as `input.tool_names ?? <stored>`
 * (`upsertEditorAgent`), and both the API route and `saveRuntimeAgent` forward
 * this body verbatim, so an ABSENT list keeps what is stored while a sent one
 * overwrites it.
 *
 * Every tab used to echo the lists it did not edit, guarding a real failure: a
 * drifted `activeVersionId` made the runtime resolve an EMPTY snapshot, and an
 * omitted list would then persist that emptiness. Two things make the echo the
 * worse trade today:
 *
 *   - The runtime heals that drift up front — `upsertEditorAgent` repoints a
 *     stale `activeVersionId` at the latest version BEFORE reading the
 *     snapshot it is about to rewrite.
 *   - An echo can only replay what the runtime already reported to this
 *     client, so it cannot restore anything the snapshot had already lost —
 *     while it CAN overwrite state that changed after the page loaded. An
 *     `agent_update` attaching a skill mid-turn, then any unrelated edit here,
 *     and the skill is gone with no error anywhere.
 *
 * So: name the fields you changed, and leave the rest out.
 */
export type AgentEditorPatch = {
  name?: string;
  description?: string;
  instructions?: string;
  model?: string;
  status?: AgentPublishStatus;
  tool_names?: string[];
  mcp_client_ids?: string[];
  skill_names?: string[];
  subagent_slugs?: string[];
  skillsFormat?: "xml" | "json" | "markdown";
};

export type AgentEditorSave = (patch: AgentEditorPatch) => Promise<void>;

export type SkillFormatId = "xml" | "json" | "markdown";

export type SharedSkillEntry = {
  id: string;
  name: string;
  description?: string;
  path: string;
  skillFile: string;
  modifiedAt: string | null;
  size: number | null;
  /** Skill version metadata. Optional because legacy runtimes that
   *  haven't been upgraded to editor.skill won't return these fields. */
  activeVersionId?: string | null;
  activeVersionNumber?: number | null;
  versionCount?: number;
};

export type SharedSkillWithContent = SharedSkillEntry & {
  content?: string;
  /** Mirror of `content` from the new editor.skill-backed runtime.
   *  Prefer this when both are present. */
  instructions?: string;
};

export type ViewableSkillEntry = Omit<SharedSkillEntry, "skillFile"> & {
  skillFile: string | null;
};

/**
 * Provenance row from the control-plane `workspace_skills` index, served as
 * `meta[skillId]` by GET /api/agents/skills (see src/lib/api/workspace-skills.ts).
 * Absent for tenants whose index hasn't reconciled yet.
 */
export type WorkspaceSkillMetaEntry = {
  skillId: string;
  name: string;
  description: string | null;
  source: "chat" | "upload" | "default" | "import" | "unknown";
  createdByUserId: string | null;
  createdByAgentSlug: string | null;
  /** Who last changed the skill — null while it is still as first authored. */
  updatedByUserId: string | null;
  updatedByAgentSlug: string | null;
  activeVersionNumber: number | null;
  versionCount: number | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
};

export type WorkspaceToolGroup = {
  title: string;
  icon: NavItem["icon"];
  /**
   * When set, this group is NOT unconditionally available: the string says
   * when it is (rendered under the group title, and the group is left out of
   * the "always available" count on the Tools screen). Absent = always on.
   */
  availability?: string;
  /**
   * `approval` reflects a tool's own `requireApproval`. No built-in currently
   * declares one — the runtime removed the workspace gates deliberately (see
   * the note in `tool-data.ts`) — so it is unset on every entry today. Kept
   * because the approval machinery is live for other tools (e.g. phone_call).
   */
  tools: { id: string; label: string; approval?: "always" | "sensitive" }[];
};

export type CatalogTool = {
  id: string;
  label: string;
  description: string;
  category: string;
  /** The bundle it travels in (see `ToolBundleInfo`); absent for standalone tools. */
  bundle?: string;
};

/**
 * Tools and skills that travel together, as the agent computer reports them.
 * Holding any one gives the agent all of it, so the Tools screen offers and
 * removes a bundle as one item. `tools` / `skills` are everything it brings.
 */
export type ToolBundleInfo = {
  id: string;
  label: string;
  description: string;
  tools: string[];
  skills: string[];
  includes: string[];
};

export type RuntimeMcpClient = {
  id: string;
  name: string;
  description?: string;
  status?: string;
  servers: Record<
    string,
    {
      type: "stdio" | "http";
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      url?: string;
      timeout?: number;
      headers?: Record<string, string>;
      auth?: { kind: "oauth"; ref: string };
    }
  >;
  /** Control-plane OAuth overlay (set by GET /api/agents/tools). */
  oauth?: {
    ref: string;
    serverKey: string | null;
    status: string | null;
    error: string | null;
    toolCount: number | null;
    /** Cached tool list snapshotted at connect (OAuth servers only). */
    tools: { name: string; description: string | null }[] | null;
  };
};

/**
 * One always-on tool as the agent computer reports it (its `builtin-tools.ts`).
 * The runtime owns WHAT exists; `tool-data.ts` owns how to name and group it
 * for display, so an id this app has never heard of still renders.
 */
export type BuiltinTool = {
  id: string;
  group: string;
  description: string;
  requiresApproval: boolean;
};

export type ToolSourcesResponse = {
  firstPartyTools?: CatalogTool[];
  /** Absent on agent computers older than bundles: the screen lists tools one by one. */
  bundles?: ToolBundleInfo[];
  /** Absent on runtimes older than the endpoint — render the static fallback. */
  builtinTools?: BuiltinTool[] | null;
  mcpClients?: RuntimeMcpClient[];
  toolProviders?: string[];
  capabilities?: { mcpHttpAuth?: boolean } & Record<string, unknown>;
  runtimeOutdated?: boolean;
};
