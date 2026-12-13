// Who may use the agent computer's SHARED keys (Settings → Keychain).
//
// Each shared key is either open to every agent ("all") or limited to agents an
// owner or admin approved ("approval"). The two kinds of key differ in what
// approval protects:
//
//   * Staged keys (AWS, Salesforce, Supabase, Vercel, Cloudflare) are written in plain text
//     into the agent's folder for its CLI, so the agent's commands can read
//     them, and so can anyone who can chat with the agent. Approval protects the
//     key itself, which is why they default to "approval".
//   * Server-side keys (the model providers, Exa, Brave Search, OpenRouter,
//     BytePlus, ElevenLabs) are used by this server on the agent's behalf and
//     never reach its commands. Approval only limits who spends on them, so
//     they default to "all".
//
// This module holds the rule and the in-memory policy, with no dependency on the
// secret store, so secrets.ts and the tools can read it without an import cycle.
// Persistence, the staged-copy sweep and the admin routes live in
// shared-key-access.ts. docs/security/shared-key-approval.md is the overview.

export const SHARED_KEY_IDS = [
  "openai",
  "anthropic",
  "gemini",
  "brave",
  "exa",
  "openrouter",
  "byteplus",
  "elevenlabs",
  "salesforce",
  "aws",
  "supabase",
  "vercel",
  "cloudflare",
] as const;

export type SharedKeyId = (typeof SHARED_KEY_IDS)[number];
export type SharedKeyWho = "all" | "approval";
export type SharedKeyAgentState = "approved" | "asked";

export type SharedKeyEntry = {
  who: SharedKeyWho;
  /** By agent slug. Meaningful only while `who` is "approval". */
  access: Record<string, SharedKeyAgentState>;
};

export type SharedKeyPolicy = {
  keys: Partial<Record<SharedKeyId, SharedKeyEntry>>;
  /** Set once the first boot has carried over agents already using a staged key. */
  stagedCopiesMigrated?: boolean;
};

type CatalogEntry = {
  /** The name people know the key by, used in messages to the agent. */
  brand: string;
  /** Every secret name that belongs to this key. */
  envKeys: readonly string[];
  /** Written into the agent's folder, readable by its commands. */
  staged: boolean;
  /** The per-agent form that overrides it (`<KEY>__<SLUG>`), when one exists. */
  ownKeyEnv?: string;
};

export const SHARED_KEY_CATALOG: Record<SharedKeyId, CatalogEntry> = {
  openai: { brand: "OpenAI", envKeys: ["OPENAI_API_KEY"], staged: false },
  anthropic: { brand: "Anthropic", envKeys: ["ANTHROPIC_API_KEY"], staged: false },
  gemini: {
    brand: "Google Gemini",
    envKeys: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"],
    staged: false,
  },
  brave: { brand: "Brave Search", envKeys: ["BRAVE_SEARCH_API_KEY"], staged: false },
  exa: { brand: "Exa", envKeys: ["EXA_API_KEY"], staged: false, ownKeyEnv: "EXA_API_KEY" },
  openrouter: { brand: "OpenRouter", envKeys: ["OPENROUTER_API_KEY"], staged: false },
  // Video generation (`video_generate`, Seedance 2.5 on BytePlus ModelArk).
  byteplus: { brand: "BytePlus", envKeys: ["BYTEPLUS_API_KEY"], staged: false },
  // Meeting transcription (`transcribe_meeting`, ElevenLabs Scribe) and
  // voicing (`voice_generate` / `voice_list`) with its background music
  // (`music_generate`).
  elevenlabs: { brand: "ElevenLabs", envKeys: ["ELEVENLABS_API_KEY"], staged: false },
  salesforce: {
    brand: "Salesforce",
    envKeys: ["SFDX_AUTH_URL"],
    staged: true,
    ownKeyEnv: "SFDX_AUTH_URL",
  },
  aws: {
    brand: "AWS",
    envKeys: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_DEFAULT_REGION"],
    staged: true,
    ownKeyEnv: "AWS_ACCESS_KEY_ID",
  },
  supabase: {
    brand: "Supabase",
    envKeys: ["SUPABASE_ACCESS_TOKEN"],
    staged: true,
    ownKeyEnv: "SUPABASE_ACCESS_TOKEN",
  },
  vercel: { brand: "Vercel", envKeys: ["VERCEL_TOKEN"], staged: true, ownKeyEnv: "VERCEL_TOKEN" },
  cloudflare: {
    brand: "Cloudflare",
    envKeys: ["CLOUDFLARE_API_TOKEN"],
    staged: true,
    ownKeyEnv: "CLOUDFLARE_API_TOKEN",
  },
};

export function isSharedKeyId(value: unknown): value is SharedKeyId {
  return typeof value === "string" && (SHARED_KEY_IDS as readonly string[]).includes(value);
}

/** The default each key starts on, until an owner or admin chooses. */
export function defaultSharedKeyWho(id: SharedKeyId): SharedKeyWho {
  return SHARED_KEY_CATALOG[id].staged ? "approval" : "all";
}

let activePolicy: SharedKeyPolicy = { keys: {} };

export function setActiveSharedKeyPolicy(policy: SharedKeyPolicy): void {
  activePolicy = policy;
}

export function activeSharedKeyPolicy(): SharedKeyPolicy {
  return activePolicy;
}

/** A key's current rule, on its default when nobody has set one. */
export function sharedKeyEntry(id: SharedKeyId): SharedKeyEntry {
  return activePolicy.keys[id] ?? { who: defaultSharedKeyWho(id), access: {} };
}

/**
 * May this agent use the shared key? With no agent identity an approval-only
 * key answers no: a call that can't say who it is for can't be approved.
 */
export function sharedKeyUsable(id: SharedKeyId, agentSlug: string | null | undefined): boolean {
  const entry = sharedKeyEntry(id);
  if (entry.who === "all") return true;
  return Boolean(agentSlug) && entry.access[agentSlug as string] === "approved";
}

const ENV_KEY_TO_SHARED_KEY = new Map<string, SharedKeyId>(
  SHARED_KEY_IDS.flatMap((id) =>
    SHARED_KEY_CATALOG[id].envKeys.map((key): [string, SharedKeyId] => [key, id]),
  ),
);

export function sharedKeyForEnvKey(envKey: string): SharedKeyId | null {
  return ENV_KEY_TO_SHARED_KEY.get(envKey) ?? null;
}

/** The shared key a model bills against, or null when it runs on none (`codex/*`). */
export function sharedKeyForModel(modelId: string | null | undefined): SharedKeyId | null {
  const id = modelId?.trim().toLowerCase() ?? "";
  if (id.startsWith("openai/")) return "openai";
  if (id.startsWith("anthropic/")) return "anthropic";
  if (id.startsWith("google/") || id.startsWith("gemini/")) return "gemini";
  if (id.startsWith("openrouter/")) return "openrouter";
  return null;
}

/** The secret name of an agent's own key. Same transform as `agentScopedSecretKey`. */
function ownKeyName(baseKey: string, agentSlug: string): string {
  const suffix = agentSlug
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `${baseKey}__${suffix}`;
}

/** Does this agent hold a key of its own, so the shared one doesn't apply to it? */
export function agentHasOwnKey(
  id: SharedKeyId,
  agentSlug: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const base = SHARED_KEY_CATALOG[id].ownKeyEnv;
  return Boolean(base && env[ownKeyName(base, agentSlug)]?.trim());
}

/** What the agent, or the person reading its run, is told when it isn't approved. */
export function sharedKeyDeniedMessage(id: SharedKeyId): string {
  const { brand, ownKeyEnv } = SHARED_KEY_CATALOG[id];
  const ownKey = ownKeyEnv ? `, or add a ${brand} key of its own under Private` : "";
  return `This agent isn't approved to use this agent computer's shared ${brand} key. An owner or admin can approve it in Settings → Keychain${ownKey}.`;
}

export class SharedKeyNotApprovedError extends Error {
  constructor(readonly keyId: SharedKeyId) {
    super(sharedKeyDeniedMessage(keyId));
    this.name = "SharedKeyNotApprovedError";
  }
}

export function assertSharedKeyUsable(id: SharedKeyId, agentSlug: string | null | undefined): void {
  if (!sharedKeyUsable(id, agentSlug)) throw new SharedKeyNotApprovedError(id);
}

/**
 * The agent a tool call is running for: the slug the tool was bound to
 * (`bindToolToAgentSlug`), else the agent Mastra says is executing it.
 */
export function callingAgentSlug(context: unknown): string | null {
  const bound = (context as { requestContext?: { get?: (key: string) => unknown } } | undefined)
    ?.requestContext?.get?.("agent_slug");
  if (typeof bound === "string" && bound.trim()) return bound.trim();
  const agentId = (context as { agent?: { agentId?: unknown } } | undefined)?.agent?.agentId;
  return typeof agentId === "string" && agentId.trim() ? agentId.trim() : null;
}

const MODEL_CALLS = new Set(["doStream", "doGenerate"]);

/**
 * Refuse the model call when this agent isn't approved for the key it bills
 * against. The check runs per call, so approving or removing an agent takes
 * effect without rebuilding it. A `Proxy`, so the object stays whatever Mastra
 * expects it to be (see `watchFallbackModel`): every other property passes
 * through and the calls are applied to the target.
 *
 * Wraps a whole lane, not each rung: its fallbacks run on the same credential,
 * so one answer covers them, and the lane never mistakes this for an outage.
 */
export function withSharedKeyGate<M extends object>(
  model: M,
  modelId: string,
  agentSlug: string,
): M {
  const keyId = sharedKeyForModel(modelId);
  if (!keyId) return model;
  return new Proxy(model, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof prop !== "string" || !MODEL_CALLS.has(prop) || typeof value !== "function") {
        return value;
      }
      const call = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => {
        assertSharedKeyUsable(keyId, agentSlug);
        return call.apply(target, args);
      };
    },
  });
}
