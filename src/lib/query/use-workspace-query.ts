"use client";

import * as React from "react";

import { useWorkspaceApi } from "@/lib/api/workspace-fetch";

/**
 * A non-2xx response from a workspace API route.
 *
 * Carries the status and the runtime-asleep marker so callers can tell a
 * *transient* failure (a runtime-proxied route 502s for the seconds its
 * container takes to boot) from a permanent one, and retry only the former.
 * The message is unchanged from the plain `Error` this replaces, so anything
 * rendering `error.message` behaves exactly as before.
 */
export class WorkspaceFetchError extends Error {
  readonly status: number;
  /** The runtime is scaled to zero and the route declined to wake it. */
  readonly asleep: boolean;

  constructor(message: string, status: number, asleep: boolean) {
    super(message);
    this.name = "WorkspaceFetchError";
    this.status = status;
    this.asleep = asleep;
  }
}

export function useWorkspaceJsonFetcher() {
  const apiFetch = useWorkspaceApi();
  return React.useCallback(
    async <T>(path: string, init?: RequestInit): Promise<T> => {
      const res = await apiFetch(path, { cache: "no-store", ...init });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: unknown;
          detail?: unknown;
          asleep?: unknown;
        } | null;
        const message =
          typeof body?.detail === "string" && body.detail
            ? body.detail
            : typeof body?.error === "string" && body.error
              ? body.error
              : `${path} ${res.status}`;
        throw new WorkspaceFetchError(message, res.status, body?.asleep === true);
      }
      return (await res.json()) as T;
    },
    [apiFetch],
  );
}
