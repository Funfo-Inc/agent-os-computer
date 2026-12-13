"use client";

import * as React from "react";

import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { isLocalEdition } from "@/lib/local-edition";

export type CodexMigrationResult = {
  migrated: number;
  total: number;
  failed: { slug: string; error: string }[];
};

/**
 * What the connect did about the Codex specialist (the coding agent that runs
 * on the subscription) — mirrors `CodexSpecialistAutoEnable` on the server.
 * `installing` means it is being added in the background and will show up in
 * Agents shortly; everything else leaves the hub's "Hire" as the way to add it.
 */
export type CodexSpecialistResult =
  | { status: "installing"; slug: string }
  | { status: "already"; slug: string }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string };

/**
 * A local edition only: the Codex CLI on the same computer, signed in to a
 * ChatGPT plan. The cloud never reports one.
 */
export type CodexCliSignIn = { email: string | null; planType: string | null };

/**
 * `idle` — nothing started. `paste` — consent is open in another tab and we're
 * waiting for the callback to come back. `connected` — tokens are stored.
 */
export type CodexConnectStage = "idle" | "paste" | "connected";

/**
 * The workspace's BYO ChatGPT (Codex) connect flow, minus any layout — the
 * POST (start) / PUT (finish) / roster-migration retry behind the inline card
 * in the onboarding tour and Settings → Keychain.
 *
 * `submit` takes the pasted text explicitly instead of reading state, because
 * its automatic caller (the paste handler that submits on Cmd-V) has the value
 * in hand a render before `pasted` would hold it.
 */
export function useCodexConnect({
  tenantId,
  onConnected,
  detectCli = isLocalEdition(),
}: {
  tenantId: string;
  /**
   * Whether to look for the Codex CLI's sign-in. On by default in a local
   * edition only: the cloud has no CLI on the machine, so it never asks. A
   * page that already knows what is installed passes false, so the CLI is
   * asked once.
   */
  detectCli?: boolean;
  /**
   * Fires after a successful connect with the roster-migration result and
   * what happened to the Codex specialist.
   */
  onConnected?: (
    migration: CodexMigrationResult | null,
    specialist: CodexSpecialistResult | null,
  ) => void;
}) {
  const apiFetch = useWorkspaceApi();
  const [stage, setStage] = React.useState<CodexConnectStage>("idle");
  const [busy, setBusy] = React.useState(false);
  const [pasted, setPasted] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  // The roster is auto-migrated the moment the subscription connects (the PUT
  // returns the result). `retryMigration` re-runs it only when some agents
  // failed the first pass (e.g. the agent computer was still waking).
  const [migration, setMigration] = React.useState<CodexMigrationResult | null>(null);
  // Set by the connect alone: whether the Codex specialist is on its way.
  const [specialist, setSpecialist] = React.useState<CodexSpecialistResult | null>(null);
  // Guard re-entrancy from a ref, not `busy`: the callbacks below are stable
  // across renders, so reading the state variable would close over a stale one.
  const inFlight = React.useRef(false);

  const endpoint = `/api/admin/tenants/${tenantId}/codex-oauth`;

  // A local edition answers `?cli=1` with the Codex CLI's sign-in on the same
  // computer. Elsewhere the field is absent and this stays null.
  const [cli, setCli] = React.useState<CodexCliSignIn | null>(null);
  React.useEffect(() => {
    if (!detectCli) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch(`${endpoint}?cli=1`, { method: "GET" });
        if (!res.ok) return;
        const body = (await res.json()) as {
          codexCli?: { available?: boolean; email?: string | null; planType?: string | null };
        };
        if (!cancelled && body.codexCli?.available) {
          setCli({ email: body.codexCli.email ?? null, planType: body.codexCli.planType ?? null });
        }
      } catch {
        // No sign-in to offer; the usual flow below still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, detectCli, endpoint]);

  const call = React.useCallback(
    async <T,>(path: string, init: RequestInit): Promise<T> => {
      const res = await apiFetch(path, init);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    },
    [apiFetch],
  );

  const run = React.useCallback(async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);

  /** Mint the sign-in URL, open ChatGPT's consent in a new tab, and wait. */
  const start = React.useCallback(
    () =>
      run(async () => {
        const { authUrl } = await call<{ authUrl: string }>(endpoint, { method: "POST" });
        window.open(authUrl, "_blank", "noopener,noreferrer");
        setStage("paste");
      }),
    [call, endpoint, run],
  );

  /** Finish with a callback URL (or bare code) — the server parses either. */
  const submit = React.useCallback(
    (value: string) =>
      run(async () => {
        if (!value.trim()) return;
        const body = await call<{
          migration?: CodexMigrationResult | null;
          specialist?: CodexSpecialistResult | null;
        }>(endpoint, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pasted: value }),
        });
        setMigration(body.migration ?? null);
        setSpecialist(body.specialist ?? null);
        setPasted("");
        setStage("connected");
        onConnected?.(body.migration ?? null, body.specialist ?? null);
      }),
    [call, endpoint, onConnected, run],
  );

  const finish = React.useCallback(() => submit(pasted), [pasted, submit]);

  /** Local edition: use the Codex CLI's own sign-in. Nothing to approve or paste. */
  const connectWithCli = React.useCallback(
    () =>
      run(async () => {
        const body = await call<{
          migration?: CodexMigrationResult | null;
          specialist?: CodexSpecialistResult | null;
        }>(endpoint, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source: "codex-cli" }),
        });
        setMigration(body.migration ?? null);
        setSpecialist(body.specialist ?? null);
        setStage("connected");
        onConnected?.(body.migration ?? null, body.specialist ?? null);
      }),
    [call, endpoint, onConnected, run],
  );

  const retryMigration = React.useCallback(
    () =>
      run(async () => {
        setMigration(
          await call<CodexMigrationResult>(
            `/api/admin/tenants/${tenantId}/agents/switch-to-codex`,
            { method: "POST" },
          ),
        );
      }),
    [call, run, tenantId],
  );

  const reset = React.useCallback(() => {
    setStage("idle");
    setPasted("");
    setError(null);
  }, []);

  return {
    stage,
    busy,
    error,
    pasted,
    setPasted,
    migration,
    specialist,
    start,
    submit,
    finish,
    retryMigration,
    reset,
    cli,
    connectWithCli,
  };
}
