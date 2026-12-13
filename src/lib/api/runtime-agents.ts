import "server-only";
import type { VersionEditor } from "./version-editor";

import { validateProfileHtml } from "@/lib/agents/profile-html";
import { stampAgentProfileHtml } from "@/lib/api/agent-profile";
import { agentMirrorRow } from "@/lib/api/agent-mirror";
import { purgeAgentBrowserCredentials } from "@/lib/connections/browser-credentials";
import { forgetAgentSharedKeyAccess } from "@/lib/connections/shared-key-access";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export type RuntimeEditorAgent = {
  id?: string;
  slug: string;
  name: string;
  description?: string | null;
  /**
   * Absent on a summary row (`loadRuntimeAgents` with `view: "summary"`),
   * together with `communicationRules` and `systemPrompt` — the default list
   * leaves the prompt text to the single-agent read.
   */
  instructions?: string;
  communicationRules?: string;
  systemPrompt?: string;
  model: string;
  tool_names?: string[];
  mcp_client_ids?: string[];
  skill_names?: string[];
  /** Child agent slugs this agent may delegate to (Mastra subagents). */
  subagent_slugs?: string[];
  skillsFormat?: "xml" | "json" | "markdown";
  /**
   * `published` = loaded and live; `archived` = unloaded. A runtime image from
   * before the draft state was removed may still report `draft`, which the
   * control plane reads as live (it always was on the runtime).
   */
  status?: "published" | "archived" | string;
  activeVersionId?: string | null;
  publishedVersionId?: string | null;
  activeVersionNumber?: number | null;
  publishedVersionNumber?: number | null;
  activeVersionCreatedAt?: string | null;
  publishedVersionCreatedAt?: string | null;
};

export type RuntimeAgentVersion = {
  editor?: { kind: "user" | "agent" | "system"; id?: string; name?: string } | null;
  id: string;
  agentId: string;
  versionNumber: number;
  name: string;
  description?: string | null;
  instructions: string;
  model: string;
  tool_names: string[];
  mcp_client_ids: string[];
  skill_names: string[];
  /** Absent on runtimes older than the subagent version round-trip fix. */
  subagent_slugs?: string[];
  skillsFormat?: "xml" | "json" | "markdown";
  changedFields: string[];
  changeMessage?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  isPublished: boolean;
  isActive: boolean;
};

export type ApiAgent = RuntimeEditorAgent & {
  id: string;
  status: "provisioning" | "active" | "failed";
  editor_status?: "published" | "archived" | string;
  created_at?: string;
  /**
   * Execution lane. In practice always 'standard' (runtime-backed): the
   * serverless/API lane — off-runtime copies of a workspace agent, published
   * via "Enable API" — was removed in #194, and migration 20260714120000
   * dropped its tables after verifying zero rows. The column and this union
   * member are dormant residue, left on purpose (same call as the legacy
   * provider columns) because dropping them is a separate, riskier change. The
   * `kind !== "serverless"` filters dotted around the app are inert guards
   * kept in step with the column, not live behaviour.
   */
  kind?: "standard" | "serverless";
  /**
   * Dormant alongside `kind`: this pointed a serverless copy at the workspace
   * agent it synced from. Always null now — nothing writes it.
   */
  source_agent_id?: string | null;
  /**
   * Run-access control (control-plane only, like `kind`):
   *   'public'  — any workspace member may run.
   *   'private' — only `owner_user_id` + members in `agent_members` may run.
   * A private agent's config is redacted for members who can't run it, unless
   * its owner shares the blueprint (`cloneable`).
   */
  run_visibility?: "public" | "private" | null;
  /** Creator/owner; always allowed to run. Null for seeded/managed agents. */
  owner_user_id?: string | null;
  /**
   * When set, this agent was cloned (one-time independent snapshot) from this
   * source agent id. Provenance only — a clone never tracks later edits to its
   * source (unlike a subagent reference, which resolves the live agent).
   */
  cloned_from_agent_id?: string | null;
  /**
   * Blueprint sharing (control-plane only): a private agent's owner allows
   * workspace members to CLONE it (config only — auth never copies) without
   * making it public/chattable. Ignored for public agents (always cloneable).
   */
  cloneable?: boolean | null;
  /**
   * "Share chat history" (control-plane only): since when the owner may read
   * other people's chats with this agent; null = off. Sent to every member on
   * purpose, including on a redacted roster row — the chat view shows a notice
   * from it, and the setting is meant to be announced.
   */
  chat_history_shared_at?: string | null;
  /**
   * Specialist provenance (control-plane only): the SpecialistTemplate this
   * agent was provisioned from and the template version it carries. The hub
   * compares `template_version` to the catalog to show "update available".
   */
  template_id?: string | null;
  template_version?: string | null;
  /**
   * Admin-agent-generated HTML presentation rendered (sandboxed) in the chat
   * page's profile card. Control-plane-only column like `kind` — sourced from
   * the Supabase mirror, never from the runtime editor. Null = no profile;
   * the UI falls back to `description`. See docs/plans/agent-profile-html.md.
   */
  profile_html?: string | null;
  /** Computed per caller in GET /api/agents — may the caller run this agent. */
  can_run?: boolean;
  /** Computed per caller in GET /api/agents — is the caller the owner. */
  is_owner?: boolean;
  /**
   * Computed per caller in GET /api/agents — may the caller edit this agent's
   * config (see src/lib/agents/edit-access.ts: owner/collaborators; workspace
   * admins only when the agent is workspace-shared).
   */
  can_edit?: boolean;
  /**
   * Computed per caller in GET /api/agents — may the caller change just this
   * agent's model: `can_edit`, or any agent computer owner/admin.
   */
  can_change_model?: boolean;
  /** Computed per caller in GET /api/agents — may the caller delete this agent (owner or workspace admin). */
  can_delete?: boolean;
};

export type RuntimeAgentsResult = {
  ok: boolean;
  error: string | null;
  agents: RuntimeEditorAgent[];
  capabilities: unknown;
  // The runtime read came back as the synthetic "asleep" 503 (scaled to zero,
  // passive read declined to wake it). Not a sync problem — the Supabase mirror
  // is authoritative, so callers should stay quiet rather than alarm.
  asleep: boolean;
};

export type SupabaseAgent = ApiAgent & {
  tenant_id?: string;
  instructions?: string | null;
  communicationRules?: string | null;
  systemPrompt?: string | null;
  tool_names?: string[] | null;
  mcp_client_ids?: string[] | null;
  skill_names?: string[] | null;
  skillsFormat?: "xml" | "json" | "markdown" | null;
  kind?: "standard" | "serverless" | null;
  source_agent_id?: string | null;
  run_visibility?: "public" | "private" | null;
  owner_user_id?: string | null;
  cloned_from_agent_id?: string | null;
};

export type RuntimeToolCatalogItem = {
  id: string;
  label: string;
  description: string;
  category: string;
  /** The bundle this tool travels in (the runtime's bundles.ts); absent for standalone tools and older images. */
  bundle?: string;
};

/**
 * Tools and skills that travel together, as the agent computer reports them
 * (`/admin/editor/tools` → `bundles`). Holding any tool or skill of one gives
 * an agent all of it; `tools` / `skills` are everything it brings, riders and
 * included bundles too. Absent on images older than bundles.
 */
export type RuntimeToolBundle = {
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
  servers: Record<string, {
    type: "stdio" | "http";
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    timeout?: number;
    headers?: Record<string, string>;
    auth?: { kind: "oauth"; ref: string };
  }>;
  /** Control-plane overlay for OAuth-connected clients (set by GET /api/agents/tools). */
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

export async function loadRuntimeAgents(
  tenantId: string,
  options: {
    timeoutMs?: number;
    /**
     * `summary` asks for rows without the prompt text (runtime 0.138.0+; an
     * older image ignores the query and sends full rows, so callers strip
     * them anyway — see `stripHeavyAgentFields`).
     */
    view?: "full" | "summary";
  } = {},
): Promise<RuntimeAgentsResult> {
  try {
    const signal = options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined;
    const path = options.view === "summary" ? "/admin/editor/agents?view=summary" : "/admin/editor/agents";
    const body = await tenantRuntimeApi<{
      agents?: RuntimeEditorAgent[];
      capabilities?: unknown;
    }>(tenantId, path, signal ? { signal } : undefined);
    return {
      ok: true,
      error: null,
      agents: Array.isArray(body.agents) ? body.agents : [],
      capabilities: body.capabilities ?? null,
      asleep: false,
    };
  } catch (err) {
    return { ...runtimeReadFailure(err), agents: [], capabilities: null };
  }
}

/**
 * One agent's full config from the runtime editor (`GET /admin/editor/agents/:slug`).
 * `agent: null` with `ok: true` means the runtime answered and has no such
 * agent; `ok: false` means it could not be asked (asleep, unreachable).
 */
export async function loadRuntimeAgent(
  tenantId: string,
  agentSlug: string,
  options: { timeoutMs?: number } = {},
): Promise<
  | { ok: true; agent: RuntimeEditorAgent | null; error: null; asleep: false }
  | { ok: false; agent: null; error: string | null; asleep: boolean }
> {
  try {
    const signal = options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined;
    const body = await tenantRuntimeApi<{ agent?: RuntimeEditorAgent }>(
      tenantId,
      `/admin/editor/agents/${encodeURIComponent(agentSlug)}`,
      signal ? { signal } : undefined,
    );
    return { ok: true, agent: body.agent ?? null, error: null, asleep: false };
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return { ok: true, agent: null, error: null, asleep: false };
    }
    return { ...runtimeReadFailure(err), agent: null };
  }
}

function runtimeReadFailure(err: unknown): { ok: false; error: string | null; asleep: boolean } {
  // A scaled-to-zero runtime answers a passive read with the synthetic
  // 503 { asleep: true } (see asleepRuntimeResponse). That's expected, not a
  // sync failure — flag it so the UI stays calm instead of showing a warning.
  const asleep =
    err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep");
  return {
    ok: false,
    error: asleep ? null : err instanceof Error ? err.message : String(err),
    asleep,
  };
}

export async function saveRuntimeAgent(
  tenantId: string,
  body: unknown,
  method: "POST" | "PATCH",
  agentSlug?: string,
  editor: VersionEditor = { kind: "system" },
): Promise<
  | { ok: true; agent: RuntimeEditorAgent }
  | { ok: false; status: number; error: string }
> {
  // `profileHtml` (docs/plans/agent-profile-html.md) is a control-plane-only
  // field like `kind`: strip it from the payload the runtime editor sees,
  // validate the 64 KB cap up front, and stamp the Supabase column after the
  // runtime save succeeds. `null` clears the stored profile; an absent key
  // leaves it untouched.
  let profile: { set: boolean; value: string | null } = { set: false, value: null };
  let payload = body;
  if (body && typeof body === "object" && !Array.isArray(body) && "profileHtml" in body) {
    const record = body as Record<string, unknown>;
    const checked = validateProfileHtml(record.profileHtml);
    if (!checked.ok) return { ok: false, status: 400, error: checked.error };
    profile = { set: true, value: checked.profileHtml };
    const next = { ...record };
    delete next.profileHtml;
    payload = next;
  }

  // An edit is of the agent named in the path. The agent computer takes the
  // slug from the body when there is one, so a body naming another agent was
  // saved to THAT agent, after the caller's access had been checked for the
  // one in the path: any member with one agent of their own could rewrite, and
  // read back, anyone's private agent. The body's slug no longer counts.
  if (method === "PATCH" && agentSlug && payload && typeof payload === "object" && !Array.isArray(payload)) {
    payload = { ...(payload as Record<string, unknown>), slug: agentSlug };
  }

  const path =
    method === "POST"
      ? "/admin/editor/agents"
      : `/admin/editor/agents/${encodeURIComponent(agentSlug ?? "")}`;
  try {
    const response = await tenantRuntimeApi<{ agent?: RuntimeEditorAgent; error?: string }>(tenantId, path, {
      method,
      body: JSON.stringify(payload && typeof payload === "object" && !Array.isArray(payload) ? { ...payload, editor } : payload),
    });
    if (!response.agent) {
      return { ok: false, status: 502, error: response.error ?? "runtime did not return agent" };
    }
    if (profile.set) {
      const stamped = await stampAgentProfileHtml(tenantId, response.agent.slug, profile.value);
      if (!stamped.ok) {
        // The runtime save landed but the profile didn't — surface it so the
        // caller retries (the save is idempotent) instead of silently dropping
        // the profile.
        return {
          ok: false,
          status: 500,
          error: `agent saved but profile update failed: ${stamped.error}`,
        };
      }
    }
    return { ok: true, agent: response.agent };
  } catch (err) {
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Hard-delete an agent from the tenant runtime's editor store
 * (`DELETE /admin/editor/agents/:slug`).
 *
 * The delete route is newer than the rest of the editor API, so an agent computer that
 * hasn't been redeployed yet will 404 it. We surface that as
 * `{ ok: false, notSupported: true }` instead of a hard error so callers (e.g.
 * the Lark uninstall post-hook) can gracefully fall back to archiving the
 * agent on older runtimes. A 404 whose body indicates the *agent* (not the
 * route) was missing is treated as a successful idempotent delete.
 *
 * The agent's saved website sign-ins go FIRST, and a failed purge stops the
 * delete: the store keeps them by slug, not by agent, so leaving them would
 * strand its owner's passwords where nobody may see them and where a later
 * agent reusing the slug would pick them up.
 */
export async function deleteRuntimeAgent(
  tenantId: string,
  agentSlug: string,
): Promise<
  | { ok: true; alreadyGone?: boolean }
  | { ok: false; status: number; error: string; notSupported?: boolean }
> {
  try {
    await purgeAgentBrowserCredentials({ tenantId, agentSlug });
    await forgetAgentSharedKeyAccess({ tenantId, agentSlug });
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: `could not remove the agent's saved sign-ins: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  try {
    await tenantRuntimeApi<{ ok?: boolean; error?: string }>(
      tenantId,
      `/admin/editor/agents/${encodeURIComponent(agentSlug)}`,
      { method: "DELETE" },
    );
    return { ok: true };
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      // The runtime returns `{ "error": "agent not found" }` when the slug is
      // gone but the route exists. Treat that as an idempotent success;
      // anything else 404 means the route itself is missing (old runtime).
      if (/agent not found/i.test(err.bodyText ?? "")) {
        return { ok: true, alreadyGone: true };
      }
      return {
        ok: false,
        status: 501,
        error: "agent delete requires a runtime update",
        notSupported: true,
      };
    }
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Purge a hard-deleted agent's chat transcripts from the runtime's shared
 * Mastra memory store.
 *
 * The Supabase chat rows (`chat_sessions` + the `background_agent_runs` /
 * `pending_approvals` that hang off them) are already removed automatically by
 * `on delete cascade` when the `agents` row is dropped. What that cascade does
 * NOT touch is the runtime-side LibSQL memory (the actual message transcripts
 * on the agent computer), because memory threads are keyed by threadId/resourceId, not
 * by agent. The only place the agent->thread mapping exists is Supabase
 * `chat_sessions`, so we resolve the agent's session ids here and ask the
 * runtime to delete those threads.
 *
 * MUST run BEFORE `deleteSupabaseAgent`, since that delete cascades away the
 * `chat_sessions` rows this reads from. Best-effort: older runtimes without the
 * purge route report `notSupported` so callers can warn-and-continue.
 */
export async function purgeAgentMemoryThreads(
  tenantId: string,
  agentSlug: string,
): Promise<
  | { ok: true; deleted: number }
  | { ok: false; error: string; notSupported?: boolean }
> {
  const admin = supabaseAdmin();
  const { data: agentRow, error: agentError } = await admin
    .from("agents")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle();
  if (agentError) return { ok: false, error: agentError.message };
  const agentId = agentRow?.id;
  if (!agentId) return { ok: true, deleted: 0 };

  const { data: sessions, error: sessionsError } = await admin
    .from("chat_sessions")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("agent_id", agentId);
  if (sessionsError) return { ok: false, error: sessionsError.message };
  const threadIds = (sessions ?? [])
    .map((row) => row.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  if (threadIds.length === 0) return { ok: true, deleted: 0 };

  try {
    const response = await tenantRuntimeApi<{ deleted?: number }>(
      tenantId,
      "/admin/memory/threads/delete",
      { method: "POST", body: JSON.stringify({ threadIds }) },
    );
    return {
      ok: true,
      deleted:
        typeof response.deleted === "number" ? response.deleted : threadIds.length,
    };
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return {
        ok: false,
        error: "memory thread purge requires a runtime update",
        notSupported: true,
      };
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Drop the Supabase index row that mirrors a runtime agent. Best-effort: the
 * runtime editor store is the source of truth, this just keeps the mirror from
 * showing a ghost row after a hard delete.
 */
export async function deleteSupabaseAgent(
  tenantId: string,
  agentSlug: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await supabaseAdmin()
    .from("agents")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function loadRuntimeAgentVersions(
  tenantId: string,
  agentSlug: string,
  options: { timeoutMs?: number } = {},
): Promise<
  | { ok: true; agent: RuntimeEditorAgent; versions: RuntimeAgentVersion[]; capabilities: unknown }
  | { ok: false; status: number; error: string; runtimeOutdated?: boolean }
> {
  try {
    const response = await tenantRuntimeApi<{
      agent?: RuntimeEditorAgent;
      versions?: RuntimeAgentVersion[];
      capabilities?: unknown;
      error?: string;
    }>(tenantId, `/admin/editor/agents/${encodeURIComponent(agentSlug)}/versions`, {
      signal: options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined,
    });
    if (!response.agent) {
      return { ok: false, status: 502, error: response.error ?? "runtime did not return agent" };
    }
    return {
      ok: true,
      agent: response.agent,
      versions: Array.isArray(response.versions) ? response.versions : [],
      capabilities: response.capabilities ?? null,
    };
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      const agents = await loadRuntimeAgents(tenantId, { timeoutMs: 10_000 });
      const agent = agents.agents.find((item) => item.slug === agentSlug);
      if (agents.ok && agent) {
        return {
          ok: true,
          agent,
          versions: [],
          capabilities: {
            ...(typeof agents.capabilities === "object" && agents.capabilities
              ? agents.capabilities
              : {}),
            runtimeOutdated: true,
          },
        };
      }
      return {
        ok: false,
        status: 501,
        error: "version history requires a runtime update",
        runtimeOutdated: true,
      };
    }
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function loadRuntimeAgentVersion(
  tenantId: string,
  agentSlug: string,
  versionId: string,
): Promise<
  | { ok: true; version: RuntimeAgentVersion; capabilities: unknown }
  | { ok: false; status: number; error: string }
> {
  try {
    const response = await tenantRuntimeApi<{
      version?: RuntimeAgentVersion;
      capabilities?: unknown;
      error?: string;
    }>(
      tenantId,
      `/admin/editor/agents/${encodeURIComponent(agentSlug)}/versions/${encodeURIComponent(versionId)}`,
    );
    if (!response.version) {
      return { ok: false, status: 502, error: response.error ?? "runtime did not return version" };
    }
    return { ok: true, version: response.version, capabilities: response.capabilities ?? null };
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return {
        ok: false,
        status: 501,
        error: "version history requires a runtime update",
      };
    }
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function restoreRuntimeAgentVersion(
  tenantId: string,
  agentSlug: string,
  versionId: string,
  editor: VersionEditor = { kind: "system" },
): Promise<
  | { ok: true; agent: RuntimeEditorAgent; capabilities: unknown }
  | { ok: false; status: number; error: string }
> {
  return mutateRuntimeAgentVersionState(
    tenantId,
    `/admin/editor/agents/${encodeURIComponent(agentSlug)}/versions/${encodeURIComponent(versionId)}/restore`,
    { editor },
  );
}

async function mutateRuntimeAgentVersionState(
  tenantId: string,
  path: string,
  options: { fallbackAgentSlug?: string; fallbackBody?: unknown; editor?: VersionEditor } = {},
): Promise<
  | { ok: true; agent: RuntimeEditorAgent; capabilities: unknown }
  | { ok: false; status: number; error: string; runtimeOutdated?: boolean }
> {
  try {
    const response = await tenantRuntimeApi<{
      agent?: RuntimeEditorAgent;
      capabilities?: unknown;
      error?: string;
    }>(tenantId, path, { method: "POST", ...(options.editor ? { body: JSON.stringify({ editor: options.editor }) } : {}) });
    if (!response.agent) {
      return { ok: false, status: 502, error: response.error ?? "runtime did not return agent" };
    }
    return { ok: true, agent: response.agent, capabilities: response.capabilities ?? null };
  } catch (err) {
    if (
      err instanceof RuntimeHttpError &&
      err.status === 404 &&
      options.fallbackAgentSlug &&
      options.fallbackBody
    ) {
      const fallback = await saveRuntimeAgent(
        tenantId,
        options.fallbackBody,
        "PATCH",
        options.fallbackAgentSlug,
      );
      if (!fallback.ok) return { ...fallback, runtimeOutdated: true };
      return { ok: true, agent: fallback.agent, capabilities: { runtimeOutdated: true } };
    }
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return {
        ok: false,
        status: 501,
        error: "version history requires a runtime update",
        runtimeOutdated: true,
      };
    }
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function loadSupabaseAgents(
  tenantId: string,
): Promise<{ ok: true; agents: SupabaseAgent[] } | { ok: false; error: string }> {
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("id, tenant_id, slug, name, description, model, instructions, profile_html, tool_names, mcp_client_ids, skill_names, subagent_slugs, skillsFormat, status, kind, source_agent_id, run_visibility, owner_user_id, cloned_from_agent_id, cloneable, chat_history_shared_at, template_id, template_version, created_at")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });
  if (error) return { ok: false, error: error.message };
  return { ok: true, agents: (data ?? []) as SupabaseAgent[] };
}

/**
 * The Supabase index without the heavy text columns (`instructions`,
 * `profile_html` — together over 1 MB on a 70-agent workspace). Enough to list
 * agents and decide run access; the sidebar paints from this while the full
 * runtime-backed list is still loading.
 */
/** One agent's full index row (every column the list's full read selects). */
export async function loadSupabaseAgent(
  tenantId: string,
  agentSlug: string,
): Promise<{ ok: true; agent: SupabaseAgent | null } | { ok: false; error: string }> {
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("id, tenant_id, slug, name, description, model, instructions, profile_html, tool_names, mcp_client_ids, skill_names, subagent_slugs, skillsFormat, status, kind, source_agent_id, run_visibility, owner_user_id, cloned_from_agent_id, cloneable, chat_history_shared_at, template_id, template_version, created_at")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  return { ok: true, agent: (data as SupabaseAgent | null) ?? null };
}

export async function loadSupabaseAgentSummaries(
  tenantId: string,
): Promise<{ ok: true; agents: SupabaseAgent[] } | { ok: false; error: string }> {
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("id, tenant_id, slug, name, description, model, tool_names, mcp_client_ids, skill_names, subagent_slugs, skillsFormat, status, kind, source_agent_id, run_visibility, owner_user_id, cloned_from_agent_id, cloneable, chat_history_shared_at, template_id, template_version, created_at")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });
  if (error) return { ok: false, error: error.message };
  return { ok: true, agents: (data ?? []) as SupabaseAgent[] };
}

export async function mirrorRuntimeAgents(
  tenantId: string,
  agents: RuntimeEditorAgent[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (agents.length === 0) return { ok: true };
  // Full rows only: `agents.instructions` is NOT NULL, and a summary row
  // (no prompt text) must never be written as an empty prompt. Slim drift
  // goes through `updateMirrorSlimRows`.
  const slim = agents.filter((agent) => agent.instructions === undefined);
  if (slim.length > 0) {
    return {
      ok: false,
      error: `mirror needs full rows, got summary rows for: ${slim.map((agent) => agent.slug).join(", ")}`,
    };
  }
  const rows = agents.map((agent) => ({
    ...agentMirrorRow(tenantId, agent),
    // Guarded above; this only narrows the type for the insert.
    instructions: agent.instructions ?? "",
  }));
  const { error } = await supabaseAdmin()
    .from("agents")
    .upsert(rows, { onConflict: "tenant_id,slug" });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Write a summary row's fields over an EXISTING index row — everything the
 * mirror carries except the prompt text, which the row keeps. The slim list's
 * drift pass uses this; a row that does not exist yet needs `mirrorRuntimeAgents`
 * with the agent's full config instead.
 */
export async function updateMirrorSlimRows(
  tenantId: string,
  agents: RuntimeEditorAgent[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = supabaseAdmin();
  const results = await Promise.all(
    agents.map((agent) => {
      const { tenant_id: _tenant, slug: _slug, instructions: _prompt, ...patch } = agentMirrorRow(tenantId, agent);
      return admin.from("agents").update(patch).eq("tenant_id", tenantId).eq("slug", agent.slug);
    }),
  );
  const failed = results.find((result) => result.error);
  if (failed?.error) return { ok: false, error: failed.error.message };
  return { ok: true };
}

export function toApiAgent(agent: RuntimeEditorAgent, indexed: SupabaseAgent | undefined): ApiAgent {
  return {
    ...agent,
    id: indexed?.id ?? agent.id ?? agent.slug,
    status: "active",
    editor_status: agent.status ?? "published",
    created_at: indexed?.created_at,
    // `kind` is a control-plane-only column (not in the runtime editor); always
    // sourced from the Supabase mirror, defaulting to 'standard'.
    kind: indexed?.kind ?? "standard",
    source_agent_id: indexed?.source_agent_id ?? null,
    // Run-access fields are control-plane only (not in the runtime editor),
    // sourced from the Supabase mirror. Default 'public' = today's behaviour.
    run_visibility: (indexed?.run_visibility as "public" | "private" | null) ?? "public",
    owner_user_id: indexed?.owner_user_id ?? null,
    cloned_from_agent_id: indexed?.cloned_from_agent_id ?? null,
    cloneable: indexed?.cloneable ?? false,
    chat_history_shared_at: indexed?.chat_history_shared_at ?? null,
    template_id: indexed?.template_id ?? null,
    template_version: indexed?.template_version ?? null,
    profile_html: indexed?.profile_html ?? null,
    tool_names: agent.tool_names ?? [],
    skill_names: agent.skill_names ?? [],
    mcp_client_ids: agent.mcp_client_ids ?? [],
    subagent_slugs: agent.subagent_slugs ?? [],
    activeVersionId: agent.activeVersionId ?? null,
    publishedVersionId: agent.publishedVersionId ?? null,
    activeVersionNumber: agent.activeVersionNumber ?? null,
    publishedVersionNumber: agent.publishedVersionNumber ?? null,
    activeVersionCreatedAt: agent.activeVersionCreatedAt ?? null,
    publishedVersionCreatedAt: agent.publishedVersionCreatedAt ?? null,
  };
}

/**
 * The agent computer's always-on tool roster (`builtin-tools.ts` there):
 * workspace + skill tools every agent carries and no `tool_names` can change.
 * Absent on runtimes older than this endpoint — the Tools screen falls back to
 * its static copy, so `null` means "unknown", never "none".
 */
export type RuntimeBuiltinTool = {
  id: string;
  group: string;
  description: string;
  requiresApproval: boolean;
};

export async function loadRuntimeTools(tenantId: string): Promise<
  | {
      ok: true;
      firstPartyTools: RuntimeToolCatalogItem[];
      bundles: RuntimeToolBundle[];
      builtinTools: RuntimeBuiltinTool[] | null;
      mcpClients: RuntimeMcpClient[];
      toolProviders: string[];
      capabilities: unknown;
      runtimeOutdated?: boolean;
    }
  | { ok: false; status: number; error: string }
> {
  try {
    const body = await tenantRuntimeApi<{
      firstPartyTools?: RuntimeToolCatalogItem[];
      bundles?: RuntimeToolBundle[];
      builtinTools?: RuntimeBuiltinTool[];
      mcpClients?: RuntimeMcpClient[];
      toolProviders?: string[];
      capabilities?: unknown;
    }>(tenantId, "/admin/editor/tools");
    return {
      ok: true,
      firstPartyTools: Array.isArray(body.firstPartyTools) ? body.firstPartyTools : [],
      bundles: Array.isArray(body.bundles) ? body.bundles : [],
      // Null, not [], when the runtime doesn't send it: an empty roster would
      // tell the UI every agent has no built-in tools at all.
      builtinTools: Array.isArray(body.builtinTools) ? body.builtinTools : null,
      mcpClients: Array.isArray(body.mcpClients) ? body.mcpClients : [],
      toolProviders: Array.isArray(body.toolProviders) ? body.toolProviders : [],
      capabilities: body.capabilities ?? null,
    };
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return {
        ok: true,
        firstPartyTools: [],
        bundles: [],
        builtinTools: null,
        mcpClients: [],
        toolProviders: [],
        capabilities: null,
        runtimeOutdated: true,
      };
    }
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function deleteRuntimeMcpClient(
  tenantId: string,
  clientId: string,
): Promise<{ ok: true; deleted: boolean } | { ok: false; status: number; error: string }> {
  try {
    const response = await tenantRuntimeApi<{ ok?: boolean; deleted?: boolean; error?: string }>(
      tenantId,
      `/admin/editor/mcp-clients/${encodeURIComponent(clientId)}`,
      { method: "DELETE" },
    );
    if (!response.ok) {
      return { ok: false, status: 502, error: response.error ?? "runtime delete failed" };
    }
    return { ok: true, deleted: Boolean(response.deleted) };
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      // Pre-0.6.0 runtimes have no delete route.
      return {
        ok: false,
        status: 409,
        error: "this agent computer runtime is outdated and cannot delete MCP servers yet",
      };
    }
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function createRuntimeMcpClient(
  tenantId: string,
  body: unknown,
): Promise<
  | { ok: true; mcpClient: RuntimeMcpClient }
  | { ok: false; status: number; error: string }
> {
  try {
    const response = await tenantRuntimeApi<{ mcpClient?: RuntimeMcpClient; error?: string }>(
      tenantId,
      "/admin/editor/mcp-clients",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    if (!response.mcpClient) {
      return { ok: false, status: 502, error: response.error ?? "runtime did not return MCP client" };
    }
    return { ok: true, mcpClient: response.mcpClient };
  } catch (err) {
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
}
