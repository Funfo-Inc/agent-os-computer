import "server-only";

import {
  agentScopedRuntimeSecretKey,
  runtimeSecretNamespaceForKey,
} from "@/lib/api/runtime-secret-keys";
import {
  CLI_TOKEN_LANES,
  CLI_TOKEN_SWEEP_MARKER,
  cliTokenSweepScript,
  normalizeCliToken,
  type CliTokenLaneId,
} from "@/lib/connections/cli-token-auth-parse";
import { sharedKeyUsableByAgent } from "@/lib/connections/shared-key-access";
import { runtimeExec, tenantRuntimeApi } from "@/lib/runtime/client";

/**
 * Per-agent CLI token (`supabase`, `vercel` and `cloudflare` connection lanes) —
 * the account ONE agent's `supabase` / `vercel` / `wrangler` CLI acts as,
 * overriding the agent computer-wide `SUPABASE_ACCESS_TOKEN` / `VERCEL_TOKEN` /
 * `CLOUDFLARE_API_TOKEN`.
 *
 * Why per agent: a token is an identity — it decides which organizations,
 * teams and projects the agent reaches. Two agents can hold two tokens (a
 * read-only reporter, a deploy bot), and removing one agent's token never cuts
 * off another. Nothing breaks without one: the pull tool falls back to the
 * agent computer's token.
 *
 * Storage: the tenant's encrypted runtime secret store, as `<KEY>__<SLUG>`
 * (`agentScopedRuntimeSecretKey`), in the same namespace as the workspace key.
 * Values never come back out — status reports the runtime's masked hint. The
 * runtime half that reads them is `pickCliToken` in
 * apps/mastra-runtime/src/tools/cli-token-auth.ts.
 *
 * No server-side verification probe: connect checks the SHAPE; a wrong token
 * surfaces on the agent's first command (`supabase projects list`, `vercel
 * whoami`, `wrangler whoami`), which the skill has it run first.
 */

/** One masked secret row as the runtime's `/admin/secrets/runtime` reports it. */
type RuntimeSecretStatusRow = {
  namespace?: string;
  key?: string;
  masked?: string;
  updatedAt?: string;
};

export type CliTokenStatus = {
  /** `active` once this agent has a token to use — its own or the agent computer's. */
  status: "active" | "disconnected";
  /** Which token the pull tool will actually resolve. */
  source: "agent" | "workspace" | null;
  /** Masked hint of the agent's OWN token, when it has one. */
  keyHint: string | null;
  /** True when the agent computer-wide token is set (the fallback). */
  workspaceKeySet: boolean;
  /** When the agent's own token was last written. */
  updatedAt: string | null;
  error: string | null;
};

export async function getCliTokenStatus(
  tenantId: string,
  lane: CliTokenLaneId,
  agentSlug: string,
): Promise<CliTokenStatus> {
  const { secretKey } = CLI_TOKEN_LANES[lane];
  const rows = await listRuntimeSecrets(tenantId);
  const own = rows.find((row) => row.key === agentScopedRuntimeSecretKey(secretKey, agentSlug));
  const workspaceKeySet =
    rows.some((row) => row.key === secretKey) &&
    (Boolean(own) || (await sharedKeyUsableByAgent(tenantId, lane, agentSlug)));
  return {
    status: own || workspaceKeySet ? "active" : "disconnected",
    source: own ? "agent" : workspaceKeySet ? "workspace" : null,
    keyHint: own?.masked ?? null,
    workspaceKeySet,
    updatedAt: own?.updatedAt ?? null,
    error: null,
  };
}

export type CliTokenConnectResult = { ok: true } | { ok: false; status: 422; error: string };

export async function connectCliToken(input: {
  tenantId: string;
  lane: CliTokenLaneId;
  agentSlug: string;
  token: string;
  /** Who pasted it — recorded as the secret's `source`, an audit stamp. */
  connectedBy: string;
}): Promise<CliTokenConnectResult> {
  const spec = CLI_TOKEN_LANES[input.lane];
  const token = normalizeCliToken(input.lane, input.token);
  if (!token) return { ok: false, status: 422, error: spec.invalidMessage };

  await patchRuntimeSecrets(
    input.tenantId,
    spec.secretKey,
    { [agentScopedRuntimeSecretKey(spec.secretKey, input.agentSlug)]: token },
    `${input.lane}-lane:${input.connectedBy}`,
  );
  // Clear the copy staged from the PREVIOUS token, so a swap (say, an admin
  // token for a read-only one) takes effect on the agent's next command instead
  // of whenever it happens to re-pull. That command finds no token and pulls
  // the new one.
  await sweepStagedCopy(
    input.tenantId,
    input.lane,
    input.agentSlug,
    `The new token was saved, but the copy staged from the previous token could not be cleared, so this agent's ${spec.brand} CLI may keep using the old one`,
    "Save the token again.",
  );
  return { ok: true };
}

/**
 * Remove the agent's own token AND the copy staged on the volume, so "Remove
 * connection" actually ends access. The pull tool then falls back to the agent
 * computer's token, or to none. The secret goes first (the authoritative
 * record — once gone, no turn can re-stage it behind the sweep); a sweep
 * failure throws and a retry is safe because both halves are idempotent.
 */
export async function disconnectCliToken(
  tenantId: string,
  lane: CliTokenLaneId,
  agentSlug: string,
): Promise<void> {
  const spec = CLI_TOKEN_LANES[lane];
  await patchRuntimeSecrets(
    tenantId,
    spec.secretKey,
    { [agentScopedRuntimeSecretKey(spec.secretKey, agentSlug)]: null },
    `${lane}-lane:disconnect`,
  );
  await sweepStagedCopy(
    tenantId,
    lane,
    agentSlug,
    `The stored token was removed, but the copy staged for this agent's ${spec.brand} CLI could not be cleared, so it may still reach ${spec.brand}`,
    "Try removing the connection again.",
  );
}

async function sweepStagedCopy(
  tenantId: string,
  lane: CliTokenLaneId,
  agentSlug: string,
  failure: string,
  retry: string,
): Promise<void> {
  const result = await runtimeExec(tenantId, cliTokenSweepScript(lane, agentSlug), {
    timeoutSeconds: 60,
  });
  if (!result.stdout.includes(CLI_TOKEN_SWEEP_MARKER)) {
    throw new Error(
      `${failure}: ${result.stderr || result.stdout || "no output from the agent computer"}. ${retry}`,
    );
  }
}

async function listRuntimeSecrets(tenantId: string): Promise<RuntimeSecretStatusRow[]> {
  const body = await tenantRuntimeApi<{ secrets?: RuntimeSecretStatusRow[] }>(
    tenantId,
    "/admin/secrets/runtime",
  );
  return Array.isArray(body?.secrets) ? body.secrets : [];
}

async function patchRuntimeSecrets(
  tenantId: string,
  workspaceKey: string,
  patch: Record<string, string | null>,
  source: string,
): Promise<void> {
  // The per-agent key rides the SAME namespace as the workspace key it
  // overrides (`catalog`, which accepts any env-style name).
  await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
    method: "PUT",
    body: JSON.stringify({
      namespace: runtimeSecretNamespaceForKey(workspaceKey),
      patch,
      source,
    }),
  });
}
