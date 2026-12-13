"use client";

import { onlineManager, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { useMemberPresenceScope } from "@/components/presence/member-presence";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import {
  departedMemberIds,
  parseMemberPresenceSnapshot,
  resolveMemberPresenceView,
  type MemberPresenceSnapshot,
  type MemberPresenceView,
} from "@/lib/presence/snapshot";
import {
  PRESENCE_REQUEST_TIMEOUT_MS,
  PRESENCE_SNAPSHOT_FRESH_MS,
  PRESENCE_SNAPSHOT_POLL_MS,
  presenceBackoffMs,
  retryAfterMs,
  withTimeout,
} from "@/lib/presence/timing";
import { memberPresenceKeys, membersKeys } from "@/lib/query/keys";

class PresenceReadError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number,
  ) {
    super(`member presence read failed: HTTP ${status}`);
    this.name = "PresenceReadError";
  }
}

/**
 * Refusals that retrying can't fix: no URL scope, an ineligible account, or
 * not a member here. The read stops until the scope changes.
 *
 * 401 is deliberately NOT one of them. GETs don't refresh the session in the
 * proxy (only mutations do — see src/proxy.ts), so a long-lived tab can briefly
 * present an expired token here until the shell's next heartbeat POST rotates
 * it. That reads as unknown and backs off (≤ 60 s) instead of hiding every dot
 * for the rest of the session.
 */
function isRefusal(error: unknown): boolean {
  return error instanceof PresenceReadError && [400, 403, 404].includes(error.status);
}

function useOnline(): boolean {
  return React.useSyncExternalStore(
    (onChange) => onlineManager.subscribe(onChange),
    () => onlineManager.isOnline(),
    () => true,
  );
}

/**
 * Whether a snapshot read at `updatedAt` is still inside the freshness window.
 * Re-checked when the deadline passes and when the page comes back (a timer
 * set before a laptop slept fires late), so a resumed page shows unknown
 * rather than a stale green dot until the next read lands.
 */
function useFresh(updatedAt: number, windowMs: number): boolean {
  const [expiredAt, setExpiredAt] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!updatedAt) return;
    const check = () => {
      if (Date.now() >= updatedAt + windowMs) setExpiredAt(updatedAt);
    };
    const timer = window.setTimeout(check, Math.max(0, updatedAt + windowMs - Date.now()));
    document.addEventListener("visibilitychange", check);
    document.addEventListener("resume", check);
    window.addEventListener("pageshow", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      document.removeEventListener("resume", check);
      window.removeEventListener("pageshow", check);
    };
  }, [updatedAt, windowMs]);
  return updatedAt > 0 && expiredAt !== updatedAt;
}

const NO_USER_IDS: readonly string[] = [];

/**
 * Online / offline for the org chart's human members, from
 * `GET /api/member-presence`, polled every 15 s while the page is visible.
 *
 * Its own query, never folded into the roster: presence changes constantly and
 * the roster endpoint hydrates every auth user per call. Loading, failures,
 * lost connectivity and stale snapshots all read as "unknown" — never as
 * "everyone offline". Off entirely (no requests) unless the shell enabled
 * presence for this agent computer and account.
 *
 * `rosterUserIds` lets a member who DROPS out of the snapshot (left, or became
 * ineligible) refresh the roster the chart is drawn from.
 */
export function useMemberPresence(rosterUserIds: readonly string[] = NO_USER_IDS): MemberPresenceView {
  const scope = useMemberPresenceScope();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const online = useOnline();

  const queryKey = scope
    ? memberPresenceKeys.snapshot(scope.workspaceSlug, scope.tenantId, scope.userId, scope.authRevision)
    : memberPresenceKeys.all;
  const cached = scope !== null ? queryClient.getQueryState<MemberPresenceSnapshot>(queryKey) : undefined;
  const blocked = isRefusal(cached?.error);
  // Server-side rollback: stop focus refetches too, not just the interval.
  const serverDisabled = cached?.data?.enabled === false;

  const query = useQuery({
    queryKey,
    enabled: scope !== null && !blocked && !serverDisabled,
    queryFn: async ({ signal }) => {
      const res = await apiFetch("/api/member-presence", {
        cache: "no-store",
        credentials: "same-origin",
        signal: withTimeout(signal, PRESENCE_REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) {
        throw new PresenceReadError(res.status, retryAfterMs(res.headers.get("retry-after")));
      }
      return parseMemberPresenceSnapshot(await res.json());
    },
    refetchInterval: (q) =>
      q.state.data?.enabled === false || isRefusal(q.state.error) ? false : PRESENCE_SNAPSHOT_POLL_MS,
    refetchIntervalInBackground: false,
    // Only ever useful fresh; the default 30 s staleTime would skip polls.
    staleTime: 0,
    gcTime: PRESENCE_SNAPSHOT_FRESH_MS,
    // Transient failures retry with bounded backoff (5 s … 60 s); retries also
    // pause while the tab is hidden or offline.
    retry: (_failureCount, error) => !isRefusal(error),
    retryDelay: (failureCount, error) =>
      presenceBackoffMs(
        failureCount + 1,
        error instanceof PresenceReadError ? error.retryAfterMs : 0,
      ),
  });

  const fresh = useFresh(query.dataUpdatedAt, PRESENCE_SNAPSHOT_FRESH_MS);
  const snapshot = query.data;

  // Someone the last snapshot listed is gone from this one: their membership
  // changed, so the roster behind the chart is stale. Only a drop counts —
  // members who were never listed (embed viewers on the roster) don't loop.
  const listedRef = React.useRef<{ tenantId: string | null; ids: ReadonlySet<string> }>({
    tenantId: null,
    ids: new Set(),
  });
  const tenantId = scope?.tenantId ?? null;
  React.useEffect(() => {
    if (!snapshot?.enabled) return;
    const current = new Set(snapshot.members.map((m) => m.userId));
    // A different agent computer's roster is not a departure.
    const previous = listedRef.current.tenantId === tenantId ? listedRef.current.ids : current;
    const departed = departedMemberIds(previous, current);
    listedRef.current = { tenantId, ids: current };
    if (tenantId && departed.some((id) => rosterUserIds.includes(id))) {
      void queryClient.invalidateQueries({ queryKey: membersKeys.roster(tenantId) });
    }
  }, [snapshot, tenantId, rosterUserIds, queryClient]);

  const failing = query.failureCount > 0 || query.isError;
  const offline = !online || query.isPaused;
  return React.useMemo(
    () =>
      resolveMemberPresenceView({
        active: scope !== null,
        blocked,
        snapshot,
        fresh,
        failing,
        offline,
      }),
    [scope, blocked, snapshot, fresh, failing, offline],
  );
}
