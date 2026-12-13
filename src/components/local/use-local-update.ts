"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { isLocalEdition } from "@/lib/local-edition";
import { LOCAL_UPDATE_OFF, type LocalUpdateAnswer, type LocalUpdateStatus } from "@/lib/local/update-status";
import { activeWorkTotal, type ActiveWork } from "@/lib/runtime/update-guard";

const KEY = ["local-update"] as const;
/** While something is moving, often enough for a bar to fill. */
const BUSY_MS = 2_000;
/** Otherwise the Mac looks every three hours; this only reads what it found. */
const QUIET_MS = 60_000;

const BUSY: readonly LocalUpdateStatus["phase"][] = ["checking", "downloading", "preparing", "applying"];

/** Refused because agents are working: say how many, and ask again with `force`. */
export class UpdateBlockedError extends Error {
  constructor(
    message: string,
    readonly activeWork: ActiveWork,
  ) {
    super(message);
  }
}

async function read(signal?: AbortSignal): Promise<LocalUpdateAnswer> {
  const response = await fetch("/api/local/update", { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`The update status answered ${response.status}`);
  return (await response.json()) as LocalUpdateAnswer;
}

async function ask(body: Record<string, unknown>): Promise<LocalUpdateAnswer> {
  const response = await fetch("/api/local/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await response.json().catch(() => null)) as
    | (LocalUpdateAnswer & { error?: string; activeWork?: ActiveWork | null })
    | null;
  if (response.status === 409 && answer?.activeWork) {
    throw new UpdateBlockedError(answer.error ?? "Agents are working.", answer.activeWork);
  }
  if (!response.ok || !answer?.update) throw new Error(answer?.error ?? `The update answered ${response.status}`);
  return answer;
}

/**
 * The Mac app's update, for the rail button and Settings → Overview. One
 * read shared by both (they would otherwise disagree for a minute), off in
 * every other edition without a request.
 */
export function useLocalUpdate() {
  const enabled = isLocalEdition();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: KEY,
    enabled,
    queryFn: ({ signal }) => read(signal),
    refetchInterval: (current) => (BUSY.includes(current.state.data?.update.phase ?? "off") ? BUSY_MS : QUIET_MS),
    retry: false,
  });
  const update = query.data?.update ?? LOCAL_UPDATE_OFF;
  const activeWork = query.data?.activeWork ?? null;
  const [pending, setPending] = React.useState<"check" | "apply" | "automatic" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const run = React.useCallback(
    async (kind: "check" | "apply" | "automatic", body: Record<string, unknown>) => {
      setPending(kind);
      setError(null);
      try {
        const answer = await ask(body);
        queryClient.setQueryData<LocalUpdateAnswer>(KEY, answer);
        return answer;
      } catch (caught) {
        if (caught instanceof UpdateBlockedError) {
          // Not a failure: the count is news, and the person decides.
          queryClient.setQueryData<LocalUpdateAnswer>(KEY, (before) =>
            before ? { ...before, activeWork: caught.activeWork } : before,
          );
          throw caught;
        }
        setError(caught instanceof Error ? caught.message : String(caught));
        return null;
      } finally {
        setPending(null);
      }
    },
    [queryClient],
  );

  const check = React.useCallback(() => run("check", { action: "check" }), [run]);
  const setAutomatic = React.useCallback(
    (automatic: boolean) => run("automatic", { action: "automatic", automatic }),
    [run],
  );
  /**
   * Install. A version that was taken back is looked for again first: asking
   * is what makes it eligible. Resolves to false when agents are working and
   * `force` was not given, so the caller can ask the person.
   */
  const install = React.useCallback(
    async (force: boolean): Promise<boolean> => {
      try {
        if (update.phase === "failed") {
          const looked = await run("check", { action: "check" });
          if (!looked || looked.update.phase === "idle") return true;
        }
        await run("apply", { action: "apply", force });
        return true;
      } catch (caught) {
        if (caught instanceof UpdateBlockedError) return false;
        throw caught;
      }
    },
    [run, update.phase],
  );

  return {
    enabled,
    update,
    /** How many runs a restart would end right now. */
    running: activeWork ? activeWorkTotal(activeWork) : 0,
    pending,
    error,
    check,
    install,
    setAutomatic,
  };
}

/**
 * While Agent OS restarts into the new version this page has nothing behind
 * it. Wait for it to come back, then load the new version's page. The Mac app
 * reloads its own window too; this is for a browser tab.
 */
export function useReloadAfterUpdate(restarting: boolean) {
  React.useEffect(() => {
    if (!restarting) return;
    let wentAway = false;
    let stopped = false;
    const timer = window.setInterval(async () => {
      try {
        const answer = await read();
        if (stopped) return;
        if (wentAway || answer.update.phase !== "applying") window.location.reload();
      } catch {
        wentAway = true;
      }
    }, BUSY_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [restarting]);
}
