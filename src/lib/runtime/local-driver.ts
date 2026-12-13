import "server-only";

import type { RuntimeDriver } from "@/lib/runtime/driver";
import { execLocalRuntime, execLocalRuntimeWithInput } from "@/lib/runtime/local-exec";
import type { RuntimeRecord, RuntimeTransport } from "@/lib/runtime/types";

/**
 * The local edition's agent computer runs next to the web app at a fixed
 * address. There is no provider to ask and nothing to wake, so readiness is
 * the address and the shared secret from the row.
 */
function localRuntimeTransport(record: RuntimeRecord): RuntimeTransport {
  const gatewaySecret = record.runtimeAuthSecret;
  if (!gatewaySecret) {
    throw new Error(`Local runtime auth secret missing for tenant ${record.tenantId}`);
  }
  const url = record.runtimeUrl;
  if (!url) {
    throw new Error(`Local runtime URL missing for tenant ${record.tenantId}`);
  }
  return { url, gatewaySecret, provider: "local", woke: false };
}

async function localRuntimeAnswersHealth(record: RuntimeRecord, timeoutMs: number): Promise<boolean> {
  if (!record.runtimeUrl) return false;
  try {
    const response = await fetch(`${record.runtimeUrl.replace(/\/+$/, "")}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * The Mac app's and the Docker edition's own agent computer. It never sleeps
 * and is not resized, redeployed or destroyed from here: the app that runs it
 * owns its life.
 */
export const localDriver: RuntimeDriver = {
  provider: "local",
  canSleep: false,
  ensureReady: async (record) => localRuntimeTransport(record),
  answersHealth: (record, timeoutMs) => localRuntimeAnswersHealth(record, timeoutMs),
  status: async (record) => {
    // No provider to ask: the agent computer is up exactly when it answers.
    const up = await localRuntimeAnswersHealth(record, 5_000);
    return { status: up ? "running" : "unreachable", region: null, instances: up ? 1 : 0, imageRef: null };
  },
  exec: (_record, script, options) => execLocalRuntime(script, options),
  execWithInput: (_record, argv, input) => execLocalRuntimeWithInput(argv, input),
  restartRefusal: "A local agent computer is restarted from the app that runs it.",
};
