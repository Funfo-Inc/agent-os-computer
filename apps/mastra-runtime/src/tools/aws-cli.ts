import { join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import {
  agentOwnFolder,
  agentOwnFolderOfConfigHome,
  removeAgentConfigPath,
  writeAgentConfigFile,
} from "../agent-config-file.js";
import { agentAwsHome, loadEnv } from "../config.js";
import { agentScopedSecretKey } from "../secrets.js";
import { sharedKeyDeniedMessage, sharedKeyUsable } from "../shared-key-policy.js";

/**
 * AWS CLI auth bridge — `aws_pull_auth`.
 *
 * The AWS specialist drives the official `aws` CLI (v2) from its shell. The
 * sandbox env deliberately withholds tenant secrets from shell commands, so the
 * credential is staged onto the volume instead, resolved per agent as a PAIR:
 *
 *  1. `AWS_ACCESS_KEY_ID__<SLUG>` + `AWS_SECRET_ACCESS_KEY__<SLUG>` — the IAM
 *     access key connected to THIS agent (the "AWS" card on its page, `aws`
 *     connection lane). An access key is an identity — it decides which AWS
 *     account the agent reaches and with which permissions — so each agent
 *     connects its own.
 *  2. `AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY` — the workspace-wide
 *     fallback from Settings → Keychain.
 *
 * The id and secret are never mixed across the two sources: half an agent pair
 * falls through to the workspace pair whole. The default region follows the
 * same order (`AWS_DEFAULT_REGION__<SLUG>`, then `AWS_DEFAULT_REGION`) and is
 * optional — without one the agent passes `--region` per command.
 *
 * This tool writes the standard `credentials` / `config` files into the calling
 * agent's AWS home (`FUNFO_AWS_HOME`, injected per agent by the sandbox env);
 * the on-volume `aws` wrapper points the CLI at them. Access keys don't expire,
 * so the agent calls this once before its first `aws` use and again only after
 * an auth error (the key was rotated or the agent's connection changed).
 */

export const AWS_PULL_AUTH_TOOL_ID = "aws_pull_auth";

/** AWS documents access key ids as 16–128 uppercase alphanumerics. */
const ACCESS_KEY_ID_RE = /^[A-Z0-9]{16,128}$/;
const SECRET_ACCESS_KEY_RE = /^[A-Za-z0-9/+=]{16,128}$/;
/** `us-east-1`, `ap-southeast-2`, `us-gov-west-1`, `eu-central-2`, … */
const REGION_RE = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/;

export type AwsCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  region: string | null;
  source: "agent" | "workspace";
};

/**
 * The credential an agent uses, per-agent pair first then workspace pair — same
 * suffix convention as the per-agent Exa key (`agentScopedSecretKey` in
 * secrets.ts, kept in sync with the control plane's
 * `agentScopedRuntimeSecretKey`). Pure over the env so the priority rule is
 * testable without a live agent run.
 */
export function pickAwsCredentials(
  env: Record<string, string | undefined>,
  agentSlug: string | null,
): AwsCredentials | null {
  const read = (key: string) => env[key]?.trim() || null;
  const scoped = (key: string) => (agentSlug ? read(agentScopedSecretKey(key, agentSlug)) : null);

  const agentId = scoped("AWS_ACCESS_KEY_ID");
  const agentSecret = scoped("AWS_SECRET_ACCESS_KEY");
  const region = scoped("AWS_DEFAULT_REGION") ?? read("AWS_DEFAULT_REGION");
  if (agentId && agentSecret) {
    return { accessKeyId: agentId, secretAccessKey: agentSecret, region, source: "agent" };
  }
  const workspaceId = read("AWS_ACCESS_KEY_ID");
  const workspaceSecret = read("AWS_SECRET_ACCESS_KEY");
  if (workspaceId && workspaceSecret) {
    return {
      accessKeyId: workspaceId,
      secretAccessKey: workspaceSecret,
      region,
      source: "workspace",
    };
  }
  return null;
}

/** Which part of a resolved credential is malformed, or null when it is all well-formed. */
export function invalidAwsCredentialField(
  creds: AwsCredentials,
): "access key id" | "secret access key" | "region" | null {
  if (!ACCESS_KEY_ID_RE.test(creds.accessKeyId)) return "access key id";
  if (!SECRET_ACCESS_KEY_RE.test(creds.secretAccessKey)) return "secret access key";
  if (creds.region !== null && !REGION_RE.test(creds.region)) return "region";
  return null;
}

/** The two files the `aws` wrapper points the CLI at, in the CLI's own INI format. */
export function renderAwsFiles(creds: AwsCredentials): { credentials: string; config: string } {
  return {
    credentials: [
      "[default]",
      `aws_access_key_id = ${creds.accessKeyId}`,
      `aws_secret_access_key = ${creds.secretAccessKey}`,
      "",
    ].join("\n"),
    config: [
      "[default]",
      ...(creds.region ? [`region = ${creds.region}`] : []),
      "output = json",
      "",
    ].join("\n"),
  };
}

/**
 * Everything a past connection left in the agent's AWS home: the staged files
 * and the CLI's own caches (`.aws/` under the wrapper's HOME — assumed-role
 * and SSO token caches derived from the key). Exported for the test — this is
 * the revocation half of the tool's contract, not an implementation detail.
 */
const STAGED_AUTH_ENTRIES = ["credentials", "config", ".aws"];

export async function clearStagedAwsAuth(home: string): Promise<void> {
  await Promise.all(
    STAGED_AUTH_ENTRIES.map((entry) =>
      // Not through a link the agent's commands planted (agent-config-file.ts).
      removeAgentConfigPath(agentOwnFolderOfConfigHome(home), join(home, entry)).catch(() => undefined),
    ),
  );
}

/** The agent whose turn is calling — null when the caller isn't an agent run. */
function callingAgentSlug(context: unknown): string | null {
  const rc = (context as { requestContext?: { get?: (k: string) => unknown } } | undefined)
    ?.requestContext;
  const slug = rc?.get?.("agent_slug");
  return typeof slug === "string" && slug.trim() ? slug.trim() : null;
}

const pullAuthOutput = z.object({
  status: z.enum(["ok", "no_secret", "not_approved", "invalid_secret", "error"]),
  message: z.string(),
});

export const awsPullAuthTool = createTool({
  id: AWS_PULL_AUTH_TOOL_ID,
  description:
    "Write this agent's AWS credential (the IAM access key connected on its page, falling back to the agent computer-wide AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY secrets if this agent may use them) so `aws` shell commands are authenticated. Call once before the first `aws` use and again after any authentication error, then retry the command. If it reports no credential, show the connect card with `request_connection` (lane 'aws') — never ask for keys in chat and never run `aws configure` or `aws sso login` yourself.",
  inputSchema: z.object({}),
  outputSchema: pullAuthOutput,
  execute: async (_input, context) => {
    const env = loadEnv();
    const slug = callingAgentSlug(context);
    if (!slug) {
      return {
        status: "error" as const,
        message: "Could not resolve the executing agent for the credential write.",
      };
    }

    const home = agentAwsHome(env.root, slug);
    const resolved = pickAwsCredentials(process.env, slug);
    if (!resolved) {
      // No credential to stage means no credential to KEEP: clear whatever an
      // earlier connection left behind. The control plane already sweeps this
      // dir when the connection is removed (aws-auth.ts) — this is the second
      // line of defense for the case that sweep never landed.
      await clearStagedAwsAuth(home);
      return {
        status: "no_secret" as const,
        message:
          "No AWS access key is connected to this agent, and the agent computer has no AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY fallback (any previously stored credential on this agent computer has been cleared). Show the connect card with `request_connection` (lane 'aws'): the user creates an access key for a dedicated IAM user in the AWS console and pastes it into the card, then call this tool again.",
      };
    }
    if (resolved.source === "workspace" && !sharedKeyUsable("aws", slug)) {
      await clearStagedAwsAuth(home);
      return { status: "not_approved" as const, message: sharedKeyDeniedMessage("aws") };
    }
    const invalid = invalidAwsCredentialField(resolved);
    if (invalid) {
      const where =
        resolved.source === "agent"
          ? 'the credential connected on this agent\'s page (the "AWS" card)'
          : "the agent computer-wide AWS secrets (Settings → Keychain)";
      return {
        status: "invalid_secret" as const,
        message: `The ${invalid} in ${where} is not well-formed. Ask the user to re-copy it from the AWS console and save it again.`,
      };
    }

    // Write where the `aws` wrapper looks. Dir 0700 / files 0600 — under uid
    // isolation this keeps the credential private to this agent. Clear first so
    // a cache derived from a previous key never outlives it.
    const files = renderAwsFiles(resolved);
    try {
      await clearStagedAwsAuth(home);
      const base = agentOwnFolder(env.root, slug);
      await writeAgentConfigFile(base, join(home, "credentials"), files.credentials);
      await writeAgentConfigFile(base, join(home, "config"), files.config);
    } catch (err) {
      return {
        status: "error" as const,
        message: `Could not write the credential files: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }

    return {
      status: "ok" as const,
      message: `AWS credential staged (${
        resolved.source === "agent"
          ? "this agent's own access key"
          : "the agent computer-wide access key"
      }) — \`aws\` commands are now authenticated. ${
        resolved.region
          ? `Default region: ${resolved.region}.`
          : "No default region is set, so pass `--region` on every command."
      } Run \`aws sts get-caller-identity\` to confirm which account and identity you act as.`,
    };
  },
});
