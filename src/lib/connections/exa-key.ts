import "server-only";

import {
  agentScopedRuntimeSecretKey,
  runtimeSecretNamespaceForKey,
} from "@/lib/api/runtime-secret-keys";
import { normalizeExaApiKey } from "@/lib/connections/exa-key-parse";
import { sharedKeyUsableByAgent } from "@/lib/connections/shared-key-access";
import { tenantRuntimeApi } from "@/lib/runtime/client";

/**
 * Per-agent Exa key (`exa` connection lane) — the key ONE agent's web-research
 * tools run on, overriding the workspace-wide `EXA_API_KEY`.
 *
 * Why per agent: Exa bills per search, and a research agent is the one thing in
 * a workspace that searches all day. A team can hand that agent its own key —
 * its own quota, its own bill, its own rate limit — without every other agent's
 * incidental lookup landing on the same account. Nothing breaks when there is
 * no per-agent key: the tools fall back to the workspace key.
 *
 * Storage: the tenant's encrypted runtime secret store, as
 * `EXA_API_KEY__<SLUG>` (`agentScopedRuntimeSecretKey`), in the same namespace
 * the workspace `EXA_API_KEY` uses. The value never comes back out — the
 * runtime returns a masked hint, which is what status reports. The runtime half
 * that reads it is `pickExaApiKey` in
 * apps/mastra-runtime/src/tools/exa-search.ts.
 *
 * There is deliberately NO server-side verification probe: Exa has no free
 * "whose key is this" endpoint, so validating would mean spending one of the
 * user's searches on every paste. Connect checks the key's SHAPE; a wrong key
 * surfaces as an Exa authentication error on the agent's next search, which the
 * tool reports in those words.
 */

const EXA_KEY = "EXA_API_KEY";

/** One masked secret row as the runtime's `/admin/secrets/runtime` reports it. */
type RuntimeSecretStatusRow = {
  namespace?: string;
  key?: string;
  masked?: string;
  length?: number;
  updatedAt?: string;
  source?: string;
};

export type ExaKeyStatus = {
  /** `active` once this agent has A key to use — its own or the workspace's. */
  status: "active" | "disconnected";
  /** Which key its tools will actually resolve. */
  source: "agent" | "workspace" | null;
  /** Masked hint of the agent's OWN key, when it has one. */
  keyHint: string | null;
  /** True when the workspace-wide key is set and this agent may use it (the fallback). */
  workspaceKeySet: boolean;
  /** When the agent's own key was last written. */
  updatedAt: string | null;
  error: string | null;
};

export async function getExaKeyStatus(
  tenantId: string,
  agentSlug: string,
): Promise<ExaKeyStatus> {
  const rows = await listRuntimeSecrets(tenantId);
  const agentKeyName = agentScopedRuntimeSecretKey(EXA_KEY, agentSlug);
  const agentRow = rows.find((row) => row.key === agentKeyName);
  const workspaceKeySet =
    rows.some((row) => row.key === EXA_KEY) &&
    (Boolean(agentRow) || (await sharedKeyUsableByAgent(tenantId, "exa", agentSlug)));

  return {
    status: agentRow || workspaceKeySet ? "active" : "disconnected",
    source: agentRow ? "agent" : workspaceKeySet ? "workspace" : null,
    keyHint: agentRow?.masked ?? null,
    workspaceKeySet,
    updatedAt: agentRow?.updatedAt ?? null,
    error: null,
  };
}

export type ExaKeyConnectResult = { ok: true } | { ok: false; status: 422; error: string };

export async function connectExaKey(input: {
  tenantId: string;
  agentSlug: string;
  apiKey: string;
  /** Who pasted it — recorded as the secret's `source`, an audit stamp. */
  connectedBy: string;
}): Promise<ExaKeyConnectResult> {
  const apiKey = normalizeExaApiKey(input.apiKey);
  if (!apiKey) {
    return {
      ok: false,
      status: 422,
      error:
        "That doesn't look like an Exa API key. Copy it from dashboard.exa.ai → API keys and paste the key on its own, with no surrounding text.",
    };
  }

  await patchRuntimeSecret(
    input.tenantId,
    agentScopedRuntimeSecretKey(EXA_KEY, input.agentSlug),
    apiKey,
    `exa-lane:${input.connectedBy}`,
  );
  return { ok: true };
}

/** Remove the agent's own key; its tools fall back to the workspace key. */
export async function disconnectExaKey(tenantId: string, agentSlug: string): Promise<void> {
  await patchRuntimeSecret(
    tenantId,
    agentScopedRuntimeSecretKey(EXA_KEY, agentSlug),
    null,
    "exa-lane:disconnect",
  );
}

async function listRuntimeSecrets(tenantId: string): Promise<RuntimeSecretStatusRow[]> {
  // Namespace-agnostic on purpose: the workspace `EXA_API_KEY` sits in
  // whichever namespace `runtimeSecretNamespaceForKey` currently picks, and a
  // key written under the old choice must still be found after that moves.
  const body = await tenantRuntimeApi<{ secrets?: RuntimeSecretStatusRow[] }>(
    tenantId,
    "/admin/secrets/runtime",
  );
  return Array.isArray(body?.secrets) ? body.secrets : [];
}

async function patchRuntimeSecret(
  tenantId: string,
  key: string,
  value: string | null,
  source: string,
): Promise<void> {
  // The per-agent key rides the SAME namespace as the workspace key it
  // overrides, so both are stored and env-mirrored the same way (today
  // `catalog`, which accepts any env-style name — so this also works against a
  // runtime image that predates the `llm` allowlist entry).
  const namespace = runtimeSecretNamespaceForKey(EXA_KEY);
  await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
    method: "PUT",
    body: JSON.stringify({ namespace, patch: { [key]: value }, source }),
  });
}
