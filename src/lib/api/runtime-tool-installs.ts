import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";

import type { InstallStage, RuntimeToolKey } from "@/lib/api/runtime-tools";

/**
 * State of a single runtime-tool install attempt. Mirrors the
 * `public.runtime_tool_installs` row but normalises field names + types so
 * route handlers don't need to know the schema.
 *
 * The `installing` flag in the GET runtime-tools payload is derived from
 * `status === "running"`. The route layer is intentionally the only place
 * that touches the underlying Supabase types; everything else funnels
 * through these helpers.
 */
export type RuntimeToolInstall = {
  id: string;
  tenantId: string;
  toolKey: string;
  status: "running" | "succeeded" | "failed" | "cancelled";
  stage: InstallStage | null;
  startedAt: string;
  startedBy: string | null;
  lastHeartbeatAt: string;
  completedAt: string | null;
  lastError: string | null;
};

/**
 * After this many milliseconds without a heartbeat, a `status='running'`
 * row is considered abandoned (crashed serverless invocation, killed Next
 * function, etc.) and can be reaped so the next click on Install isn't
 * blocked forever.
 *
 * Sized to ~6× the route's heartbeat interval (10s) — anything shorter
 * risks reaping a live install during a slow package download; anything longer
 * makes the UI feel stuck after a crash.
 */
export const RUNTIME_TOOL_INSTALL_STALE_MS = 60_000;

/** Heartbeat cadence used by the install route. */
export const RUNTIME_TOOL_INSTALL_HEARTBEAT_MS = 10_000;

type Row = {
  id: string;
  tenant_id: string;
  tool_key: string;
  status: string;
  stage: string | null;
  started_at: string;
  started_by: string | null;
  last_heartbeat_at: string;
  completed_at: string | null;
  last_error: string | null;
};

function toRuntimeToolInstall(row: Row): RuntimeToolInstall {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    toolKey: row.tool_key,
    status: (row.status as RuntimeToolInstall["status"]) ?? "running",
    stage: (row.stage as InstallStage | null) ?? null,
    startedAt: row.started_at,
    startedBy: row.started_by,
    lastHeartbeatAt: row.last_heartbeat_at,
    completedAt: row.completed_at,
    lastError: row.last_error,
  };
}

/**
 * Best-effort reaper for stuck `running` rows. Called before claim attempts
 * and listing so a previous crash never permanently blocks a user from
 * retrying an install. We don't bubble errors — if Supabase is flaky we'd
 * rather still attempt the install than fail closed.
 */
async function reapStaleInstalls(tenantId: string): Promise<void> {
  const cutoff = new Date(Date.now() - RUNTIME_TOOL_INSTALL_STALE_MS).toISOString();
  const admin = supabaseAdmin();
  const { error } = await admin
    .from("runtime_tool_installs")
    .update({
      status: "cancelled",
      completed_at: new Date().toISOString(),
      last_error: "heartbeat timed out (reaped)",
    })
    .eq("tenant_id", tenantId)
    .eq("status", "running")
    .lt("last_heartbeat_at", cutoff);
  if (error) {
    console.warn("[runtime-tool-installs] reap stale failed", error);
  }
}

/**
 * Try to claim the single active-install slot for `(tenantId, toolKey)`.
 *
 * Returns `{ claimed: true, install }` on success. Returns
 * `{ claimed: false, existing }` if another install is already running. The
 * unique partial index `runtime_tool_installs_active_unique` enforces the
 * one-running-per-tool invariant — the duplicate-key error is the signal
 * that another install grabbed the slot first.
 */
export async function claimRuntimeToolInstall(input: {
  tenantId: string;
  toolKey: RuntimeToolKey;
  startedBy: string | null;
}): Promise<
  | { claimed: true; install: RuntimeToolInstall }
  | { claimed: false; existing: RuntimeToolInstall }
> {
  await reapStaleInstalls(input.tenantId);
  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("runtime_tool_installs")
    .insert({
      tenant_id: input.tenantId,
      tool_key: input.toolKey,
      status: "running",
      stage: null,
      started_by: input.startedBy,
    })
    .select(
      "id, tenant_id, tool_key, status, stage, started_at, started_by, last_heartbeat_at, completed_at, last_error",
    )
    .single<Row>();
  if (!error && data) {
    return { claimed: true, install: toRuntimeToolInstall(data) };
  }
  // Postgres `unique_violation` is "23505" — the only error path we know how
  // to recover from. Everything else (network, schema mismatch, permissions)
  // is rethrown so the route returns 500 instead of pretending an install
  // is in progress.
  if (error?.code !== "23505") {
    throw new Error(
      `claimRuntimeToolInstall: insert failed${error ? `: ${error.message}` : ""}`,
    );
  }
  const existing = await getActiveRuntimeToolInstall(input.tenantId, input.toolKey);
  if (!existing) {
    // Race: the row was claimed by someone else but reaped between the
    // insert error and our follow-up select. Retry once.
    const retry = await admin
      .from("runtime_tool_installs")
      .insert({
        tenant_id: input.tenantId,
        tool_key: input.toolKey,
        status: "running",
        stage: null,
        started_by: input.startedBy,
      })
      .select(
        "id, tenant_id, tool_key, status, stage, started_at, started_by, last_heartbeat_at, completed_at, last_error",
      )
      .single<Row>();
    if (retry.error || !retry.data) {
      throw new Error(
        `claimRuntimeToolInstall: retry insert failed${
          retry.error ? `: ${retry.error.message}` : ""
        }`,
      );
    }
    return { claimed: true, install: toRuntimeToolInstall(retry.data) };
  }
  return { claimed: false, existing };
}

/**
 * Look up the currently-running install for a single tool, if any. The
 * partial unique index guarantees at most one such row exists.
 */
export async function getActiveRuntimeToolInstall(
  tenantId: string,
  toolKey: RuntimeToolKey,
): Promise<RuntimeToolInstall | null> {
  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("runtime_tool_installs")
    .select(
      "id, tenant_id, tool_key, status, stage, started_at, started_by, last_heartbeat_at, completed_at, last_error",
    )
    .eq("tenant_id", tenantId)
    .eq("tool_key", toolKey)
    .eq("status", "running")
    .maybeSingle<Row>();
  if (error) {
    throw new Error(
      `getActiveRuntimeToolInstall: select failed: ${error.message}`,
    );
  }
  return data ? toRuntimeToolInstall(data) : null;
}

/**
 * Return all `status='running'` installs for the tenant. Used by
 * `GET /api/integrations/runtime-tools` to overlay per-tool "Installing…"
 * state on the catalog response so a page reload sees the in-flight work.
 */
export async function listActiveRuntimeToolInstalls(
  tenantId: string,
): Promise<RuntimeToolInstall[]> {
  await reapStaleInstalls(tenantId);
  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("runtime_tool_installs")
    .select(
      "id, tenant_id, tool_key, status, stage, started_at, started_by, last_heartbeat_at, completed_at, last_error",
    )
    .eq("tenant_id", tenantId)
    .eq("status", "running")
    .order("started_at", { ascending: true });
  if (error) {
    throw new Error(
      `listActiveRuntimeToolInstalls: select failed: ${error.message}`,
    );
  }
  return (data as Row[] | null)?.map(toRuntimeToolInstall) ?? [];
}

/**
 * Record the latest stage transition and bump the heartbeat. Called from
 * the SSE route's `onStage` callback. We don't fail the install on a DB
 * error here — the package install is already underway on the agent computer and a
 * dropped heartbeat will just make the reaper notice later.
 */
export async function updateRuntimeToolInstallStage(
  installId: string,
  stage: InstallStage,
): Promise<void> {
  const admin = supabaseAdmin();
  const { error } = await admin
    .from("runtime_tool_installs")
    .update({
      stage,
      last_heartbeat_at: new Date().toISOString(),
    })
    .eq("id", installId)
    .eq("status", "running");
  if (error) {
    console.warn("[runtime-tool-installs] stage update failed", {
      installId,
      stage,
      error: error.message,
    });
  }
}

/**
 * Plain heartbeat used by the route's setInterval while package installation is
 * blocking inside `installRuntimeTool`. Decoupled from stage transitions
 * so we can keep the row warm even during the long install pause where
 * no new stage events fire.
 */
export async function heartbeatRuntimeToolInstall(
  installId: string,
): Promise<void> {
  const admin = supabaseAdmin();
  const { error } = await admin
    .from("runtime_tool_installs")
    .update({ last_heartbeat_at: new Date().toISOString() })
    .eq("id", installId)
    .eq("status", "running");
  if (error) {
    console.warn("[runtime-tool-installs] heartbeat failed", {
      installId,
      error: error.message,
    });
  }
}

/**
 * Mark the install row complete. `outcome` covers the three terminal
 * states the route knows about — success (with the `alreadyInstalled`
 * short-circuit recorded in metadata), failure (with the error stage and
 * message), and explicit cancellation.
 */
export async function completeRuntimeToolInstall(
  installId: string,
  outcome:
    | { kind: "succeeded"; alreadyInstalled: boolean }
    | { kind: "failed"; stage: string | null; error: string }
    | { kind: "cancelled"; reason: string },
): Promise<void> {
  const admin = supabaseAdmin();
  const completedAt = new Date().toISOString();
  const base = {
    completed_at: completedAt,
    last_heartbeat_at: completedAt,
  } as const;
  let patch:
    | (typeof base & {
        status: "succeeded";
        stage: InstallStage;
        metadata: { alreadyInstalled: boolean };
      })
    | (typeof base & {
        status: "failed";
        stage?: string | null;
        last_error: string;
      })
    | (typeof base & {
        status: "cancelled";
        last_error: string;
      });
  if (outcome.kind === "succeeded") {
    patch = {
      ...base,
      status: "succeeded",
      stage: "done",
      metadata: { alreadyInstalled: outcome.alreadyInstalled },
    };
  } else if (outcome.kind === "failed") {
    patch = {
      ...base,
      status: "failed",
      stage: outcome.stage ?? null,
      last_error: outcome.error,
    };
  } else {
    patch = {
      ...base,
      status: "cancelled",
      last_error: outcome.reason,
    };
  }
  const { error } = await admin
    .from("runtime_tool_installs")
    .update(patch)
    .eq("id", installId);
  if (error) {
    // Worst case: row stays as `running` until the reaper sweeps it. We
    // log loudly so this shows up in the Supabase function logs but don't
    // throw — the install itself already finished.
    console.error("[runtime-tool-installs] complete update failed", {
      installId,
      outcome,
      error: error.message,
    });
  }
}
