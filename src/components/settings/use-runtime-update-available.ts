"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { RUNTIME_SLEEP_CHANGED_EVENT } from "@/components/chat/runtime-sleep-context";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { settingsKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

type RuntimeUpdateAvailable = { updateAvailable: boolean };

// New versions land a few times a week, so a dot that turns up within ten
// minutes (or on the next focus after that) is soon enough.
const STALE_MS = 10 * 60_000;

/**
 * Is a newer agent computer version out? Drives the hint dot on the Settings
 * rail icon. Pass `enabled` only for owners and admins — the people who can
 * press Update now; everyone else gets `false` without a request.
 */
export function useRuntimeUpdateAvailable(enabled: boolean): boolean {
  const fetchJson = useWorkspaceJsonFetcher();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const active = enabled && Boolean(workspaceSlug);
  const query = useQuery({
    queryKey: settingsKeys.runtimeUpdate(workspaceSlug),
    enabled: active,
    queryFn: ({ signal }) =>
      fetchJson<RuntimeUpdateAvailable>("/api/runtime/update-available", { signal }),
    staleTime: STALE_MS,
  });

  // An update ends with the computer restarting, and the sleep poll fires this
  // when it comes back — read again then, so the dot clears without a reload.
  React.useEffect(() => {
    if (!active) return;
    const onChange = () =>
      void queryClient.invalidateQueries({ queryKey: settingsKeys.runtimeUpdate(workspaceSlug) });
    window.addEventListener(RUNTIME_SLEEP_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(RUNTIME_SLEEP_CHANGED_EVENT, onChange);
  }, [active, queryClient, workspaceSlug]);

  return active && query.data?.updateAvailable === true;
}

/**
 * Mirror the Overview card's answer into the rail dot. The card reads the
 * image the computer is actually running, so when the two disagree the card
 * is right, and the dot should never point at a page that says "up to date".
 * `null` (still loading, or the read failed) leaves the dot alone.
 */
export function useSyncRuntimeUpdateAvailable(updateAvailable: boolean | null): void {
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  React.useEffect(() => {
    if (updateAvailable === null) return;
    queryClient.setQueryData<RuntimeUpdateAvailable>(settingsKeys.runtimeUpdate(workspaceSlug), {
      updateAvailable,
    });
  }, [queryClient, updateAvailable, workspaceSlug]);
}
