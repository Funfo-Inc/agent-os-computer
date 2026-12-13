"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Workspaces visible to the signed-in user, plus the currently-active one.
 *
 * Backed by:
 *   - `GET /api/admin/tenants` — every workspace the user belongs to (RLS
 *     scoped to memberships).
 *   - `GET /api/me/active-workspace` — which workspace the active-workspace
 *     cookie currently resolves to.
 *
 * Both endpoints are cheap; the Settings sub-pages call this hook so that
 * "active" follows the workspace switcher instead of always picking
 * `tenants[0]`. The hook intentionally keeps a stable identity for
 * `refresh` so callers can put it in a useEffect dep array without loops.
 */

// "absent" mirrors the API: workspace exists but its `workspace_runtimes`
// row does not (post-destroy or pre-first-provision). The switcher renders
// the workspace as "No agent computer" in the dropdown so the owner knows
// they need to spin up one via Settings → System.
export type WorkspaceRuntimeStatus =
  | "provisioning"
  | "active"
  | "failed"
  | "absent";

export type WorkspaceSummary = {
  id: string;
  slug: string;
  name: string;
  status: WorkspaceRuntimeStatus;
  /**
   * `workspace_runtimes.sleeping` — true while the agent computer is scaled to
   * zero (idle sweep / active-run guard); cleared on wake and reconciled
   * against the provider by every sweep tick. False for an absent runtime.
   * Drives the running / asleep dot in the workspace switcher.
   */
  sleeping: boolean;
};

export type WorkspaceMembership = WorkspaceSummary & {
  role: "owner" | "admin" | "member";
};

type TenantsResponse = {
  canCreateWorkspace?: boolean;
  tenants: Array<{
    id: string;
    slug: string;
    name?: string | null;
    status: WorkspaceRuntimeStatus;
    sleeping?: boolean | null;
    role?: "owner" | "admin" | "member" | null;
  }>;
};

type ActiveResponse = {
  tenantId: string | null;
  role: "owner" | "admin" | "member" | null;
  tenant: {
    id: string;
    slug: string;
    name?: string | null;
    status: WorkspaceRuntimeStatus;
  } | null;
};

type ActiveWorkspaceSnapshot = {
  canCreateWorkspace: boolean;
  workspaces: WorkspaceMembership[];
  activeId: string | null;
  activeRole: "owner" | "admin" | "member" | null;
};

const EMPTY_WORKSPACES: WorkspaceSummary[] = [];

async function loadActiveWorkspace(
  workspaceSlug: string | null | undefined,
  signal: AbortSignal,
): Promise<ActiveWorkspaceSnapshot> {
  const tenantsRes = await fetch("/api/admin/tenants", { cache: "no-store", signal });
  if (!tenantsRes.ok) {
    throw new Error(`Failed to load agent computers: HTTP ${tenantsRes.status}`);
  }
  const tenantsBody = (await tenantsRes.json()) as TenantsResponse;
  const workspaces: WorkspaceMembership[] = (tenantsBody.tenants ?? []).map((t) => ({
    id: t.id,
    slug: t.slug,
    name: t.name && t.name.length > 0 ? t.name : t.slug,
    status: t.status,
    sleeping: t.sleeping === true,
    role: t.role ?? "member",
  }));

  const list = { workspaces, canCreateWorkspace: tenantsBody.canCreateWorkspace === true };
  const urlWorkspace = workspaceSlug
    ? workspaces.find((workspace) => workspace.slug === workspaceSlug)
    : null;
  if (urlWorkspace) {
    return { ...list, activeId: urlWorkspace.id, activeRole: urlWorkspace.role };
  }
  const activeRes = await fetch("/api/me/active-workspace", { cache: "no-store", signal });
  if (!activeRes.ok) return { ...list, activeId: null, activeRole: null };
  const body = (await activeRes.json()) as ActiveResponse;
  return { ...list, activeId: body.tenantId, activeRole: body.role };
}

export function useActiveWorkspace(): {
  canCreateWorkspace: boolean;
  activeId: string | null;
  activeRole: "owner" | "admin" | "member" | null;
  active: WorkspaceSummary | null;
  workspaces: WorkspaceSummary[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /**
   * Switch the active workspace cookie + reload local state. The caller
   * is responsible for whatever UI bookkeeping they want next (e.g.
   * `router.refresh()` or `window.location.reload()`).
   */
  switchTo: (tenantId: string) => Promise<void>;
} {
  const workspaceSlug = useWorkspaceSlug();
  // One shared query, not per-caller state: the shell, the switcher and the
  // open settings page each mount this hook, and every mount used to fetch
  // `/api/admin/tenants` again (four parallel requests on an HQ load) — and a
  // settings page's `refresh` after a rename never reached the switcher.
  const query = useQuery({
    queryKey: settingsKeys.activeWorkspace(workspaceSlug ?? undefined),
    queryFn: ({ signal }) => loadActiveWorkspace(workspaceSlug, signal),
  });
  const workspaces = query.data?.workspaces ?? EMPTY_WORKSPACES;
  const activeId = query.data?.activeId ?? null;
  const activeRole = query.data?.activeRole ?? null;
  const loading = query.isPending;
  const error = query.error instanceof Error ? query.error.message : null;

  const { refetch } = query;
  const refresh = React.useCallback(async () => {
    await refetch();
  }, [refetch]);

  const switchTo = React.useCallback(
    async (tenantId: string) => {
      const r = await fetch("/api/me/active-workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId }),
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      await refresh();
    },
    [refresh],
  );

  const active = React.useMemo<WorkspaceSummary | null>(() => {
    if (!activeId) return null;
    return workspaces.find((w) => w.id === activeId) ?? null;
  }, [activeId, workspaces]);

  return {
    canCreateWorkspace: query.data?.canCreateWorkspace === true,
    activeId,
    activeRole,
    active,
    workspaces,
    loading,
    error,
    refresh,
    switchTo,
  };
}
