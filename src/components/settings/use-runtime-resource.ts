"use client";

import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Shared "find the user's runtime, then run a fetcher against it" hook
 * used by the Settings -> Runtime sub-pages (Power, Secrets, Egress).
 *
 * The first call hits `/api/admin/tenants` to discover the tenant ID,
 * and then loads the per-tenant resource by piping that ID into the
 * provided `fetchByTenantId`. Subsequent refresh calls skip the tenant
 * discovery if we already have an ID cached.
 *
 * `data` is `null` while the resource hasn't loaded yet, so the page
 * can render a Skeleton; `error` is the first failure (membership
 * missing, runtime probe 502, …) surfaced as a string.
 */
export function useRuntimeResource<T>(
  resourceKey: QueryKey,
  fetchByTenantId: (tenantId: string, signal: AbortSignal) => Promise<T>,
): {
  data: T | null;
  tenantId: string | null;
  error: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
} {
  const apiFetch = useWorkspaceApi();
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();

  // Keep the latest fetcher in a ref so refresh doesn't take a new identity
  // every render; otherwise the useEffect below would loop.
  const fetcherRef = React.useRef(fetchByTenantId);
  React.useEffect(() => {
    fetcherRef.current = fetchByTenantId;
  }, [fetchByTenantId]);

  const tenantQuery = useQuery({
    queryKey: settingsKeys.workspace(workspaceSlug),
    enabled: Boolean(workspaceSlug),
    queryFn: async ({ signal }) => {
      const r = await apiFetch("/api/admin/tenants", {
        cache: "no-store",
        signal,
      });
      if (!r.ok) throw new Error(t("Could not load agent computer (HTTP {status}).", { status: r.status }));
      const body = (await r.json()) as {
        tenants: Array<{ id: string; slug: string }>;
      };
      return body.tenants.find((tenant) => tenant.slug === workspaceSlug)?.id ?? null;
    },
  });
  const tenantId = tenantQuery.data ?? null;
  const resourceQuery = useQuery({
    queryKey: [...resourceKey, tenantId],
    enabled: Boolean(tenantId),
    queryFn: ({ signal }) => fetcherRef.current(tenantId as string, signal),
  });

  const refresh = React.useCallback(async () => {
    // `refetch()` bypasses `enabled`, so skip the resource fetch until the
    // tenant id resolved — otherwise it fires `/api/admin/tenants/null/…`.
    const tenant = await tenantQuery.refetch();
    if (tenant.data) await resourceQuery.refetch();
  }, [resourceQuery, tenantQuery]);

  const setData = React.useCallback<React.Dispatch<React.SetStateAction<T | null>>>(
    (updater) => {
      queryClient.setQueryData<T | null>([...resourceKey, tenantId], (current) =>
        typeof updater === "function"
          ? (updater as (prev: T | null) => T | null)(current ?? null)
          : updater,
      );
    },
    [queryClient, resourceKey, tenantId],
  );

  const error = tenantQuery.error ?? resourceQuery.error;
  return {
    data: resourceQuery.data ?? null,
    tenantId,
    error: error instanceof Error ? error.message : null,
    loading: tenantQuery.isLoading || resourceQuery.isLoading,
    refresh,
    setData,
  };
}
