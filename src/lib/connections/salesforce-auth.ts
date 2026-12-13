import "server-only";

import {
  agentScopedRuntimeSecretKey,
  runtimeSecretNamespaceForKey,
} from "@/lib/api/runtime-secret-keys";
import {
  normalizeSfdxAuthUrl,
  SALESFORCE_SWEEP_MARKER,
  salesforceSweepScript,
} from "@/lib/connections/salesforce-auth-parse";
import { sharedKeyUsableByAgent } from "@/lib/connections/shared-key-access";
import { runtimeExec, tenantRuntimeApi } from "@/lib/runtime/client";

/**
 * Per-agent Salesforce auth URL (`salesforce` connection lane) — the org ONE
 * agent's `sf` CLI signs in to, overriding the workspace-wide `SFDX_AUTH_URL`.
 *
 * Why per agent: an org login is an IDENTITY, not a metered key — the credential
 * decides whose Salesforce data the agent exports and as which user. Two agents
 * can connect two different orgs (production and a sandbox, two business
 * units), and removing one agent's connection never signs out another. Nothing
 * breaks when there is no per-agent credential: `sf_pull_auth` falls back to
 * the workspace-wide secret.
 *
 * Storage: the tenant's encrypted runtime secret store, as
 * `SFDX_AUTH_URL__<SLUG>` (`agentScopedRuntimeSecretKey`), in the same
 * namespace the workspace `SFDX_AUTH_URL` uses. The value never comes back out
 * — the runtime returns a masked hint, which is what status reports. The
 * runtime half that reads it is `pickSfAuthUrl` in
 * apps/mastra-runtime/src/tools/sf-cli.ts.
 *
 * There is deliberately NO server-side verification probe: validating an auth
 * URL means performing a real OAuth token refresh against the org, which burns
 * API calls and can lock a throttled org further. Connect checks the URL's
 * SHAPE; a wrong credential surfaces as an `sf` authentication error on the
 * agent's next command, which the tool reports in those words.
 */

const SF_KEY = "SFDX_AUTH_URL";

/** One masked secret row as the runtime's `/admin/secrets/runtime` reports it. */
type RuntimeSecretStatusRow = {
  namespace?: string;
  key?: string;
  masked?: string;
  length?: number;
  updatedAt?: string;
  source?: string;
};

export type SalesforceAuthStatus = {
  /** `active` once this agent has A credential to use — its own or the workspace's. */
  status: "active" | "disconnected";
  /** Which credential `sf_pull_auth` will actually resolve. */
  source: "agent" | "workspace" | null;
  /** Masked hint of the agent's OWN credential, when it has one. */
  keyHint: string | null;
  /** True when the workspace-wide credential is set (the fallback). */
  workspaceKeySet: boolean;
  /** When the agent's own credential was last written. */
  updatedAt: string | null;
  error: string | null;
};

export async function getSalesforceAuthStatus(
  tenantId: string,
  agentSlug: string,
): Promise<SalesforceAuthStatus> {
  const rows = await listRuntimeSecrets(tenantId);
  const agentKeyName = agentScopedRuntimeSecretKey(SF_KEY, agentSlug);
  const agentRow = rows.find((row) => row.key === agentKeyName);
  const workspaceKeySet =
    rows.some((row) => row.key === SF_KEY) &&
    (Boolean(agentRow) || (await sharedKeyUsableByAgent(tenantId, "salesforce", agentSlug)));

  return {
    status: agentRow || workspaceKeySet ? "active" : "disconnected",
    source: agentRow ? "agent" : workspaceKeySet ? "workspace" : null,
    keyHint: agentRow?.masked ?? null,
    workspaceKeySet,
    updatedAt: agentRow?.updatedAt ?? null,
    error: null,
  };
}

export type SalesforceAuthConnectResult =
  | { ok: true }
  | { ok: false; status: 422; error: string };

export async function connectSalesforceAuth(input: {
  tenantId: string;
  agentSlug: string;
  authUrl: string;
  /** Who pasted it — recorded as the secret's `source`, an audit stamp. */
  connectedBy: string;
}): Promise<SalesforceAuthConnectResult> {
  const authUrl = normalizeSfdxAuthUrl(input.authUrl);
  if (!authUrl) {
    return {
      ok: false,
      status: 422,
      error:
        "That doesn't look like a Salesforce auth URL. On your own computer run `sf org login web --alias agent-os`, then `sf org auth show-sfdx-auth-url --target-org agent-os`, and paste the force:// URL it prints on its own, with no surrounding text.",
    };
  }

  await patchRuntimeSecret(
    input.tenantId,
    agentScopedRuntimeSecretKey(SF_KEY, input.agentSlug),
    authUrl,
    `salesforce-lane:${input.connectedBy}`,
  );
  return { ok: true };
}

/**
 * Remove the agent's own credential AND the signed-in CLI session it produced,
 * so "Remove connection" actually revokes access. `sf_pull_auth` then falls
 * back to the workspace-wide credential, or to none at all.
 *
 * Both halves are needed: the stored secret is what `sf_pull_auth` resolves,
 * but the credential the agent USES lives on the volume (see
 * `salesforceSweepScript` — the CLI holds its own copy of the long-lived
 * refresh token). Dropping only the secret leaves the agent exporting from the
 * removed org.
 *
 * The secret goes first: it is the authoritative record, and once it is gone no
 * turn can re-stage the credential behind the sweep. A sweep failure then
 * throws — the route maps it to a 502 the card shows, and a retry is safe
 * because both halves are idempotent.
 */
export async function disconnectSalesforceAuth(
  tenantId: string,
  agentSlug: string,
): Promise<void> {
  await patchRuntimeSecret(
    tenantId,
    agentScopedRuntimeSecretKey(SF_KEY, agentSlug),
    null,
    "salesforce-lane:disconnect",
  );

  // Exec wakes a scaled-to-zero runtime first, so an asleep workspace is not a
  // reason for the session to survive.
  const result = await runtimeExec(tenantId, salesforceSweepScript(agentSlug), {
    timeoutSeconds: 60,
  });
  if (!result.stdout.includes(SALESFORCE_SWEEP_MARKER)) {
    throw new Error(
      `The stored credential was removed, but this agent's signed-in Salesforce CLI session could not be cleared, so it may still reach the org: ${
        result.stderr || result.stdout || "no output from the agent computer"
      }. Try removing the connection again.`,
    );
  }
}

async function listRuntimeSecrets(tenantId: string): Promise<RuntimeSecretStatusRow[]> {
  // Namespace-agnostic on purpose: the workspace `SFDX_AUTH_URL` sits in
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
  // `catalog`, which accepts any env-style name — no runtime allowlist entry
  // needed for either form).
  const namespace = runtimeSecretNamespaceForKey(SF_KEY);
  await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
    method: "PUT",
    body: JSON.stringify({ namespace, patch: { [key]: value }, source }),
  });
}
