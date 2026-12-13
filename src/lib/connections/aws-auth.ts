import "server-only";

import {
  agentScopedRuntimeSecretKey,
  runtimeSecretNamespaceForKey,
} from "@/lib/api/runtime-secret-keys";
import {
  AWS_SWEEP_MARKER,
  awsSweepScript,
  parseAwsCredentialInput,
} from "@/lib/connections/aws-auth-parse";
import { sharedKeyUsableByAgent } from "@/lib/connections/shared-key-access";
import { runtimeExec, tenantRuntimeApi } from "@/lib/runtime/client";

/**
 * Per-agent AWS access key (`aws` connection lane) — the IAM identity ONE
 * agent's `aws` CLI signs requests as, overriding the workspace-wide
 * `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` pair.
 *
 * Why per agent: an access key is an IDENTITY with a permission boundary, not a
 * metered key — it decides which AWS account the agent reaches and what it may
 * do there. Two agents can hold two different keys (a read-only auditor, a
 * deploy bot), and removing one agent's key never cuts off another. Nothing
 * breaks without one: `aws_pull_auth` falls back to the workspace pair.
 *
 * Storage: the tenant's encrypted runtime secret store, as
 * `AWS_ACCESS_KEY_ID__<SLUG>`, `AWS_SECRET_ACCESS_KEY__<SLUG>` and (optional)
 * `AWS_DEFAULT_REGION__<SLUG>` (`agentScopedRuntimeSecretKey`), in the same
 * namespace as the workspace keys. Values never come back out — status reports
 * the runtime's masked hint of the key id. The runtime half that reads them is
 * `pickAwsCredentials` in apps/mastra-runtime/src/tools/aws-cli.ts.
 *
 * No server-side verification probe (`sts get-caller-identity` would need
 * request signing here for a check the agent's first command makes anyway):
 * connect checks the SHAPE; a wrong key surfaces as an `aws` auth error.
 */

const ID_KEY = "AWS_ACCESS_KEY_ID";
const SECRET_KEY = "AWS_SECRET_ACCESS_KEY";
const REGION_KEY = "AWS_DEFAULT_REGION";

/** One masked secret row as the runtime's `/admin/secrets/runtime` reports it. */
type RuntimeSecretStatusRow = {
  namespace?: string;
  key?: string;
  masked?: string;
  updatedAt?: string;
};

export type AwsAuthStatus = {
  /** `active` once this agent has A full key pair to use — its own or the workspace's. */
  status: "active" | "disconnected";
  /** Which pair `aws_pull_auth` will actually resolve. */
  source: "agent" | "workspace" | null;
  /** Masked hint of the agent's OWN access key id, when it has one. */
  keyHint: string | null;
  /** True when the workspace-wide pair is set (the fallback). */
  workspaceKeySet: boolean;
  /** True when the agent has its own default region stored. */
  regionSet: boolean;
  /** When the agent's own key was last written. */
  updatedAt: string | null;
  error: string | null;
};

export async function getAwsAuthStatus(tenantId: string, agentSlug: string): Promise<AwsAuthStatus> {
  const rows = await listRuntimeSecrets(tenantId);
  const has = (key: string) => rows.find((row) => row.key === key);
  const agentId = has(agentScopedRuntimeSecretKey(ID_KEY, agentSlug));
  const agentSecret = has(agentScopedRuntimeSecretKey(SECRET_KEY, agentSlug));
  const agentPair = Boolean(agentId && agentSecret);
  const workspaceKeySet =
    Boolean(has(ID_KEY) && has(SECRET_KEY)) &&
    (agentPair || (await sharedKeyUsableByAgent(tenantId, "aws", agentSlug)));

  return {
    status: agentPair || workspaceKeySet ? "active" : "disconnected",
    source: agentPair ? "agent" : workspaceKeySet ? "workspace" : null,
    keyHint: agentPair ? (agentId?.masked ?? null) : null,
    workspaceKeySet,
    regionSet: Boolean(has(agentScopedRuntimeSecretKey(REGION_KEY, agentSlug))),
    updatedAt: agentPair ? (agentId?.updatedAt ?? null) : null,
    error: null,
  };
}

export type AwsAuthConnectResult = { ok: true } | { ok: false; status: 422; error: string };

const FIELD_ERRORS = {
  accessKeyId:
    "That doesn't look like an AWS access key ID — it is 16+ uppercase letters and digits, usually starting with AKIA. Copy it from the IAM console's access key screen.",
  secretAccessKey:
    "That doesn't look like an AWS secret access key. AWS shows it only once, when the access key is created — if it's lost, create a new access key.",
  region: "That doesn't look like an AWS region code (for example us-east-1 or ap-northeast-1).",
} as const;

export async function connectAwsAuth(input: {
  tenantId: string;
  agentSlug: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string | null;
  /** Who pasted it — recorded as the secret's `source`, an audit stamp. */
  connectedBy: string;
}): Promise<AwsAuthConnectResult> {
  const parsed = parseAwsCredentialInput(input);
  if (!parsed.ok) return { ok: false, status: 422, error: FIELD_ERRORS[parsed.field] };

  const { accessKeyId, secretAccessKey, region } = parsed.value;
  await patchRuntimeSecrets(
    input.tenantId,
    {
      [agentScopedRuntimeSecretKey(ID_KEY, input.agentSlug)]: accessKeyId,
      [agentScopedRuntimeSecretKey(SECRET_KEY, input.agentSlug)]: secretAccessKey,
      // A blank region clears a previously stored one rather than keeping it,
      // so the card's form is the whole truth about this agent's key.
      [agentScopedRuntimeSecretKey(REGION_KEY, input.agentSlug)]: region,
    },
    `aws-lane:${input.connectedBy}`,
  );
  // Clear the copy staged from the PREVIOUS key: the CLI would otherwise keep
  // signing as it — e.g. still as admin after the user swapped in a read-only
  // key — until the agent happened to re-pull. Its next `aws` call finds no
  // credential and pulls the new one.
  await sweepStagedCopy(
    input.tenantId,
    input.agentSlug,
    "The new access key was saved, but the copy staged from the previous key could not be cleared, so this agent's AWS CLI may keep using the old one",
    "Save the key again.",
  );
  return { ok: true };
}

/**
 * Remove the agent's own key AND the copy staged on the volume, so "Remove
 * connection" actually ends access. `aws_pull_auth` then falls back to the
 * workspace pair, or to none at all. The secret goes first (the authoritative
 * record — once gone, no turn can re-stage it behind the sweep); a sweep
 * failure throws and a retry is safe because both halves are idempotent.
 */
export async function disconnectAwsAuth(tenantId: string, agentSlug: string): Promise<void> {
  await patchRuntimeSecrets(
    tenantId,
    {
      [agentScopedRuntimeSecretKey(ID_KEY, agentSlug)]: null,
      [agentScopedRuntimeSecretKey(SECRET_KEY, agentSlug)]: null,
      [agentScopedRuntimeSecretKey(REGION_KEY, agentSlug)]: null,
    },
    "aws-lane:disconnect",
  );

  await sweepStagedCopy(
    tenantId,
    agentSlug,
    "The stored access key was removed, but the copy staged for this agent's AWS CLI could not be cleared, so it may still reach AWS",
    "Try removing the connection again.",
  );
}

async function sweepStagedCopy(tenantId: string, agentSlug: string, failure: string, retry: string): Promise<void> {
  const result = await runtimeExec(tenantId, awsSweepScript(agentSlug), { timeoutSeconds: 60 });
  if (!result.stdout.includes(AWS_SWEEP_MARKER)) {
    throw new Error(`${failure}: ${result.stderr || result.stdout || "no output from the agent computer"}. ${retry}`);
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
  patch: Record<string, string | null>,
  source: string,
): Promise<void> {
  // The per-agent keys ride the SAME namespace as the workspace keys they
  // override (today `catalog`, which accepts any env-style name).
  const namespace = runtimeSecretNamespaceForKey(ID_KEY);
  await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
    method: "PUT",
    body: JSON.stringify({ namespace, patch, source }),
  });
}
