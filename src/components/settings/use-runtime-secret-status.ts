"use client";

import * as React from "react";

import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { settingsKeys } from "@/lib/query/keys";

type SecretStatus = { namespace: string; key: string };
type SecretStatusResource = {
  secrets?: SecretStatus[];
  namespaces?: Partial<Record<string, { secrets: SecretStatus[] }>>;
};

/**
 * The names of the runtime secret keys currently set (never the values).
 *
 * Returns null while loading or when the status is unknown — the keys live
 * on the tenant runtime, and the proxy GET is a passive read that won't wake
 * a scaled-to-zero runtime, so an asleep/unreachable runtime yields null.
 * Callers must fail closed on null: don't warn about "missing" keys you
 * can't actually see.
 */
export function useRuntimeSecretKeys(): Set<string> | null {
  return useRuntimeSecretStatus().keys;
}

/**
 * The same key names, plus whether the status is actually KNOWN yet.
 *
 * `keys` alone can't distinguish "loaded, nothing set" from "still loading" —
 * both look like an absent key to a caller checking `keys.has(...)`, and a
 * caller that warns on absence would accuse a healthy workspace of missing
 * every key for the length of a slow request. `ready` is true only once the
 * fetch has actually succeeded, so a warning can require positive knowledge
 * rather than inferring it from a null.
 */
export function useRuntimeSecretStatus(): { keys: Set<string> | null; ready: boolean } {
  const apiFetch = useWorkspaceApi();
  // Embed viewers are external visitors — the route 403s workspace config for
  // them by design, so don't fire a fetch that is guaranteed to fail; a null
  // resource keeps the status "unknown" (callers fail closed).
  const embedViewer = useWorkspaceFetchContext()?.embedViewer === true;
  const { data, error, loading } = useRuntimeResource<SecretStatusResource | null>(
    settingsKeys.runtime("secrets-status"),
    async (id, signal) => {
      if (embedViewer) return null;
      const r = await apiFetch(`/api/admin/tenants/${id}/runtime-secrets`, {
        cache: "no-store",
        signal,
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as SecretStatusResource;
    },
  );

  const keys = React.useMemo(() => {
    if (error || !data) return null;
    const fromNamespaces = Object.values(data.namespaces ?? {}).flatMap(
      (group) => group?.secrets ?? [],
    );
    const all = fromNamespaces.length > 0 ? fromNamespaces : (data.secrets ?? []);
    return new Set(all.map((secret) => secret.key));
  }, [data, error]);

  // An embed viewer never fetches, so its status is permanently unknown — not
  // "ready with nothing set", which would warn about every key.
  return { keys, ready: !embedViewer && !loading && !error && data != null };
}
