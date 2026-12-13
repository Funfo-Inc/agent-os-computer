/**
 * Server-free helpers for the `aws` connection lane (no `server-only`), so the
 * connect card and the unit tests can import them alongside the server handler
 * (`aws-auth.ts`) — the same split as `salesforce-auth-parse.ts`.
 *
 * The shape rules mirror the runtime's `invalidAwsCredentialField`
 * (apps/mastra-runtime/src/tools/aws-cli.ts): connect rejects what the tool
 * would later refuse to stage.
 */

export type AwsCredentialInput = {
  accessKeyId: string;
  secretAccessKey: string;
  region: string | null;
};

export type AwsCredentialParse =
  | { ok: true; value: AwsCredentialInput }
  | { ok: false; field: "accessKeyId" | "secretAccessKey" | "region" };

/**
 * Trim and shape-check a pasted access key. AWS documents key ids as 16–128
 * uppercase alphanumerics (`AKIA…` for an IAM user); the secret is base64-ish.
 * The region is optional — blank means "no default, pass `--region`".
 */
export function parseAwsCredentialInput(raw: {
  accessKeyId: string;
  secretAccessKey: string;
  region?: string | null;
}): AwsCredentialParse {
  const accessKeyId = raw.accessKeyId.trim();
  const secretAccessKey = raw.secretAccessKey.trim();
  const region = raw.region?.trim() || null;
  if (!/^[A-Z0-9]{16,128}$/.test(accessKeyId)) return { ok: false, field: "accessKeyId" };
  if (!/^[A-Za-z0-9/+=]{16,128}$/.test(secretAccessKey)) {
    return { ok: false, field: "secretAccessKey" };
  }
  if (region !== null && !/^[a-z]{2}(-[a-z]+)+-\d{1,2}$/.test(region)) {
    return { ok: false, field: "region" };
  }
  return { ok: true, value: { accessKeyId, secretAccessKey, region } };
}

/** Printed by the sweep script below on the way out; its absence = failure. */
export const AWS_SWEEP_MARKER = "AWS_DISCONNECT_OK";

/**
 * The disconnect sweep: delete the agent's AWS home (`FUNFO_AWS_HOME` — the
 * staged `credentials`/`config` files and the CLI's own `.aws/` caches).
 *
 * Deleting the stored secret alone revokes nothing: `aws_pull_auth` copies the
 * key onto the volume, and the CLI reads that copy until something removes it.
 * Removing the files is what ends the agent's access, and what the marker
 * attests to. (The key itself stays valid in AWS — deactivating it is the
 * user's call in the IAM console, and the card says so.)
 *
 * Throws on a slug outside the slug alphabet: it is interpolated into a shell
 * script, and the DB resolution upstream is not the place to rely on for that.
 */
export function awsSweepScript(agentSlug: string): string {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(agentSlug)) {
    throw new Error(`invalid agent slug: ${agentSlug}`);
  }
  return `set -u
ROOT="\${MASTRA_ROOT:-/home/mastra}"
AWS_HOME_DIR="$ROOT/agents/${agentSlug}/.config/aws"
rm -rf "$AWS_HOME_DIR" 2>/dev/null || true
if [ -e "$AWS_HOME_DIR" ]; then
  echo "AWS_DISCONNECT_RESIDUE" >&2
  exit 1
fi
echo ${AWS_SWEEP_MARKER}`;
}
