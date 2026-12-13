import "server-only";

import { loadTenantRuntime, tenantRuntimeFetch } from "@/lib/runtime/client";
import { runtimeProviderCan } from "@/lib/runtime/driver-registry";

/**
 * How to reach the agent computer for these reads, which never wake it.
 *
 * A passive read (`tenantRuntimeFetch`, `passive`) of a cloud computer that
 * sleeps when idle first asks the provider whether it is up, because any
 * request to its address would wake it. The cloud host allows the whole team
 * 1000 of those an hour, and a Browser tab that lists servers every few seconds
 * would spend them. So the tab asks only while its live view of the agent's
 * browser is connected (`awake`): that socket is to the agent computer
 * itself, so the computer is up, and the request goes straight there. It
 * still counts as no activity: looking keeps nothing awake.
 */
async function runtimeRequest(
  tenantId: string,
  path: string,
  init: { method?: string; body?: string },
  awake: boolean,
): Promise<Response> {
  if (awake) {
    const record = await loadTenantRuntime(tenantId);
    if (runtimeProviderCan(record.provider, "sleep") && record.runtimeUrl && record.runtimeAuthSecret) {
      const secret = record.runtimeAuthSecret;
      return fetch(`${record.runtimeUrl.replace(/\/+$/, "")}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${secret}`, "X-Mastra-Auth": secret, "Content-Type": "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
    }
  }
  return (await tenantRuntimeFetch(tenantId, path, { ...init, passive: true })).response;
}

/**
 * One program as the agent computer lists it (`GET /preview/ports`,
 * apps/mastra-runtime/src/preview-ports.ts and preview-idle-stop.ts). Fields
 * an older agent computer does not send are absent.
 */
export type RuntimeProgram = {
  port: number;
  name: string;
  command: string;
  cwd: string | null;
  agentSlug: string | null;
  startedAt: number | null;
  /** The memory it holds, in bytes (0.386.0). */
  memoryBytes: number | null;
  /** When it stops by itself if nothing uses it first (0.386.0). */
  idleStopAt: number | null;
};

const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** One row of the agent computer's answer, with nothing taken on trust. Null for a row that is not one. */
export function readRuntimeProgram(row: unknown): RuntimeProgram | null {
  const entry = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
  const port = finite(entry.port);
  if (port === null || !Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return {
    port,
    name: text(entry.name) ?? "",
    command: text(entry.command) ?? "",
    cwd: text(entry.cwd),
    agentSlug: text(entry.agentSlug),
    startedAt: finite(entry.startedAt),
    memoryBytes: finite(entry.memoryBytes),
    idleStopAt: finite(entry.idleStopAt),
  };
}

/**
 * The programs agents are running on the tenant's agent computer, asked of it
 * directly. Never wakes a sleeping one: asleep, it runs nothing. `awake`: the
 * caller knows it is up (`runtimeRequest`). `supported: false` from an agent
 * computer that does not answer the question: a cloud one before 0.386.0.
 */
export async function readRuntimePrograms(
  tenantId: string,
  options: { awake?: boolean } = {},
): Promise<{ supported: boolean; programs: RuntimeProgram[] }> {
  try {
    const response = await runtimeRequest(tenantId, "/preview/ports", {}, options.awake === true);
    if (response.status === 404) return { supported: false, programs: [] };
    if (!response.ok) return { supported: true, programs: [] };
    const answer = (await response.json().catch(() => null)) as { ports?: unknown } | null;
    const rows = Array.isArray(answer?.ports) ? answer.ports : [];
    return { supported: true, programs: rows.flatMap((row) => readRuntimeProgram(row) ?? []) };
  } catch {
    return { supported: true, programs: [] };
  }
}

/**
 * Stop the program an agent runs on `port` in the agent computer. The agent
 * computer works out what ends from what listens there now, and only one of
 * `agentSlug`'s. `supported: false` from one too old to stop it.
 */
export async function stopRuntimeProgram(
  tenantId: string,
  input: { port: number; agentSlug: string | null; awake?: boolean },
): Promise<{ stopped: boolean; supported: boolean }> {
  try {
    // Stopping a server never wakes the computer: asleep, it runs none.
    const response = await runtimeRequest(
      tenantId,
      "/preview/ports/stop",
      {
        method: "POST",
        body: JSON.stringify({ port: input.port, ...(input.agentSlug ? { agentSlug: input.agentSlug } : {}) }),
      },
      input.awake === true,
    );
    const said = response.ok ? ((await response.json().catch(() => null)) as { stopped?: boolean } | null) : null;
    return { stopped: said?.stopped === true, supported: response.status !== 404 };
  } catch {
    return { stopped: false, supported: true };
  }
}
