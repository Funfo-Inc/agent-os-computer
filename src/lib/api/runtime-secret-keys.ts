/** Keys shown in Settings → Keychain under LLM providers. */
export const RUNTIME_LLM_SECRET_KEYS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "BRAVE_SEARCH_API_KEY",
  "EXA_API_KEY",
  "OPENROUTER_API_KEY",
  "BYTEPLUS_API_KEY",
  "ELEVENLABS_API_KEY",
] as const;

/**
 * Non-LLM integration keys settable from Settings → Keychain. Stored under
 * `catalog` (which accepts any env-style key), so no runtime allowlist change
 * is needed; the runtime applies catalog secrets to `process.env`, so tools
 * read the same variable name.
 *
 * SFDX_AUTH_URL is the Salesforce specialist's credential: the `force://…`
 * URL from `sf org auth show-sfdx-auth-url`, run on the operator's own
 * computer (browser login cannot complete on the agent computer). The
 * runtime's `sf_pull_auth` tool reads it from process.env and stages it for
 * the agent's `sf` CLI.
 */
export const RUNTIME_INTEGRATION_SECRET_KEYS = [
  "SFDX_AUTH_URL",
  // The AWS specialist's IAM access key + optional default region. The
  // runtime's `aws_pull_auth` tool reads them from process.env and writes the
  // agent's `aws` CLI credentials/config files.
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_DEFAULT_REGION",
  // The Supabase / Vercel CLI tokens. The runtime's `supabase_pull_auth` /
  // `vercel_pull_auth` tools read them from process.env and stage them for
  // the agent's `supabase` / `vercel` CLI. The same for Cloudflare's
  // `cloudflare_pull_auth` and `wrangler`.
  "SUPABASE_ACCESS_TOKEN",
  "VERCEL_TOKEN",
  "CLOUDFLARE_API_TOKEN",
] as const;

/**
 * Stored under `catalog` so saves work before a runtime build that whitelists
 * the key under `llm`. The runtime still applies catalog secrets to
 * `process.env`, so tools read the same variable name.
 */
export const RUNTIME_SECRET_CATALOG_ONLY_KEYS = new Set<string>([
  "BRAVE_SEARCH_API_KEY",
  // Until the runtime image that whitelists EXA_API_KEY under `llm` ships,
  // store it under `catalog` so saves work against the current runtime.
  "EXA_API_KEY",
  // Same story for OPENROUTER_API_KEY (`openrouter/*` models): catalog-stored,
  // so a key saved before the whitelisting image reaches a tenant still lands.
  "OPENROUTER_API_KEY",
  // Video generation (`video_generate`, Seedance 2.5 on BytePlus). Catalog-stored
  // like the two above, so no agent computer needs a new allowlist to save it.
  "BYTEPLUS_API_KEY",
  // Meeting transcription (`transcribe_meeting`). Catalog-stored like the two
  // above, so no agent computer needs a new allowlist to save it.
  "ELEVENLABS_API_KEY",
  ...RUNTIME_INTEGRATION_SECRET_KEYS,
]);

/**
 * Workspace secret keys that a tool also honors PER AGENT. The per-agent value
 * wins over the workspace one, so an agent whose work is metered (the research
 * specialist's Exa searches) can run on its own key and quota instead of
 * spending the workspace's.
 *
 * Only list a key some runtime tool actually reads in per-agent form (the
 * runtime's `PER_AGENT_OVERRIDE_KEYS` is the other half of this pair) —
 * otherwise the UI offers a key that nothing will ever read.
 */
export const PER_AGENT_RUNTIME_SECRET_KEYS = new Set<string>([
  "EXA_API_KEY",
  // The Salesforce specialist's org credential: `sf_pull_auth` resolves the
  // agent's own `SFDX_AUTH_URL__<SLUG>` (the "Salesforce" card, lane
  // `salesforce`) before the workspace-wide key.
  "SFDX_AUTH_URL",
  // The AWS specialist's access key: `aws_pull_auth` resolves the agent's own
  // `AWS_ACCESS_KEY_ID__<SLUG>` + `AWS_SECRET_ACCESS_KEY__<SLUG>` pair (the
  // "AWS" card, lane `aws`) before the workspace-wide pair.
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  // The Supabase / Vercel CLI tokens: `supabase_pull_auth` / `vercel_pull_auth`
  // resolve the agent's own `<KEY>__<SLUG>` (the "Supabase" / "Vercel" card)
  // before the workspace-wide token. The same for Cloudflare.
  "SUPABASE_ACCESS_TOKEN",
  "VERCEL_TOKEN",
  "CLOUDFLARE_API_TOKEN",
]);

/**
 * The per-agent name for a workspace secret key: `<KEY>__<SLUG>`, the same
 * suffix convention the Lark/LINE/Slack per-agent credentials use.
 *
 * MUST match `agentScopedSecretKey` in the runtime
 * (apps/mastra-runtime/src/secrets.ts): this writes the value, that reads it.
 */
export function agentScopedRuntimeSecretKey(key: string, agentSlug: string): string {
  // The edge-underscore strip mirrors the runtime's normalizeSecretKeySegment;
  // it never fires for real slugs (they start/end alphanumeric).
  return `${key}__${agentSlug
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")}`;
}

/** The part of a key name that names an agent: `VERCEL_TOKEN__CODY_1A2B` → `CODY_1A2B`. Null for a shared key. */
export function agentSegmentOfSecretKey(key: string): string | null {
  const at = key.lastIndexOf("__");
  return at > 0 && at + 2 < key.length ? key.slice(at + 2) : null;
}

/** The segment `agentScopedRuntimeSecretKey` builds for this agent. */
export function secretKeySegmentOfAgent(agentSlug: string): string {
  return agentScopedRuntimeSecretKey("", agentSlug).slice(2);
}

export type RuntimeSecretNamespace = "llm" | "catalog";

type RuntimeSecretListing = {
  secrets?: Array<Record<string, unknown>>;
  namespaces?: Record<string, { secrets?: Array<Record<string, unknown>> } | undefined>;
};

/**
 * What any member may read through the runtime-secrets route: the shared keys' masked
 * status, and only the NAME of an agent's own key, because the Keychain needs to know
 * an agent is covered. Everything else stays out: the masked hint of someone's own key,
 * channel credentials, and the usernames and sites of website sign-ins, which are
 * private to the agent's owner (`canAccessAgentSignIns`). Those are read through the
 * keychain route, which filters by owner.
 */
export function memberVisibleRuntimeSecrets(listing: unknown): RuntimeSecretListing {
  const source = (listing ?? {}) as RuntimeSecretListing;
  const visible = (rows: Array<Record<string, unknown>> | undefined) =>
    (rows ?? [])
      .filter((row) => row.namespace === "llm" || row.namespace === "catalog")
      .map((row) =>
        typeof row.key === "string" && row.key.includes("__")
          ? { namespace: row.namespace, key: row.key, masked: "", length: 0, updatedAt: "" }
          : row,
      );
  return {
    secrets: visible(source.secrets),
    namespaces: {
      llm: { secrets: visible(source.namespaces?.llm?.secrets) },
      catalog: { secrets: visible(source.namespaces?.catalog?.secrets) },
    },
  };
}

export function runtimeSecretNamespaceForKey(key: string): RuntimeSecretNamespace {
  return RUNTIME_SECRET_CATALOG_ONLY_KEYS.has(key) ? "catalog" : "llm";
}

export function runtimeSecretPendingKey(
  key: string,
  namespace?: RuntimeSecretNamespace,
): string {
  const ns = namespace ?? runtimeSecretNamespaceForKey(key);
  return `${ns}:${key}`;
}
