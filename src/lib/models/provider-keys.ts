/**
 * Maps workspace runtime secret keys to what consumes them — which model
 * families and which catalog tools — so the UI can tell users why a key
 * matters and warn when an agent depends on a key that isn't set.
 *
 * The key list must stay aligned with RUNTIME_LLM_SECRET_KEYS
 * (src/lib/api/runtime-secret-keys.ts) and the runtime's ALLOWED_KEYS
 * (apps/mastra-runtime/src/secrets.ts). Tool entries mirror the catalog
 * manifests' requiredSecrets (src/lib/api/catalog.ts).
 */

import {
  agentScopedRuntimeSecretKey,
  PER_AGENT_RUNTIME_SECRET_KEYS,
} from "@/lib/api/runtime-secret-keys";

export type RuntimeKeyUsage = {
  key: string;
  /** Display name of the provider the key belongs to. */
  provider: string;
  /** Model id prefixes (`provider/model` shape) that bill against this key. */
  modelPrefixes: string[];
  /** Catalog tools that read this key (id = runtime tool id). */
  tools: Array<{ id: string; label: string }>;
  /** Where to create the key. */
  consoleUrl: string;
  /**
   * The tools above have their OWN credential lane, so an unset workspace key
   * blocks nobody — it is a shared fallback, not a requirement. Such a key never
   * counts as unmet (`unmetKeyRequirements`), so it raises no amber "Needed by"
   * anywhere: not in the keychain, not in the chat missing-keys notice, not on
   * the shell rail. Compare the OPENAI_API_KEY entry, which solves the same
   * problem by omitting the tools entirely — that also hides what the key is
   * for, which is why keys with a real per-agent card say it explicitly instead.
   */
  optional?: boolean;
  /**
   * How to produce the value, for a credential no console hands out. Rendered
   * under "Used for" in the keychain — the only setup guidance that surface has.
   */
  note?: string;
};

export const RUNTIME_KEY_USAGE: RuntimeKeyUsage[] = [
  {
    key: "OPENAI_API_KEY",
    provider: "OpenAI",
    modelPrefixes: ["openai/"],
    // gpt_ocr / zengin_ocr are deliberately NOT listed: they can ride the
    // calling agent's ChatGPT subscription, so an unset key doesn't block
    // them. transcribe_audio / text_to_speech / gpt_image_generate are
    // single-lane — the audio and image endpoints have no subscription route —
    // so the key is a hard requirement.
    tools: [
      { id: "transcribe_audio", label: "Voice transcription" },
      { id: "text_to_speech", label: "Speech synthesis" },
      { id: "gpt_image_generate", label: "Image generation" },
    ],
    consoleUrl: "https://platform.openai.com/api-keys",
  },
  {
    key: "ANTHROPIC_API_KEY",
    provider: "Anthropic",
    modelPrefixes: ["anthropic/"],
    tools: [],
    consoleUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    key: "GEMINI_API_KEY",
    provider: "Google Gemini",
    modelPrefixes: ["google/", "gemini/"],
    tools: [{ id: "gemini_url_context", label: "Gemini URL context" }],
    consoleUrl: "https://aistudio.google.com/apikey",
  },
  {
    key: "BRAVE_SEARCH_API_KEY",
    provider: "Brave Search",
    modelPrefixes: [],
    tools: [{ id: "brave_web_search", label: "Brave web search" }],
    consoleUrl: "https://brave.com/search/api/",
  },
  {
    // Also settable PER AGENT (`EXA_API_KEY__<SLUG>`, the "Exa" card on the
    // agent's page — src/lib/connections/exa-key.ts). These surfaces only see
    // workspace secrets, so an agent running on its own key can still appear
    // here as "needs EXA_API_KEY"; the per-agent card is where the truth is.
    key: "EXA_API_KEY",
    provider: "Exa",
    modelPrefixes: [],
    tools: [
      { id: "exa_web_search", label: "Exa web search" },
      { id: "exa_get_contents", label: "Exa read pages" },
      { id: "exa_agent_run", label: "Exa agent run" },
    ],
    consoleUrl: "https://dashboard.exa.ai/api-keys",
  },
  {
    // An agent's own model when it is `openrouter/<vendor>/<model>` (the
    // runtime's `sharedKeyForModel`, since 0.250.0). A hard requirement: those
    // models have no other lane. Video generation rode this key until runtime
    // 0.275.0 moved it to BytePlus below.
    key: "OPENROUTER_API_KEY",
    provider: "OpenRouter",
    modelPrefixes: ["openrouter/"],
    tools: [],
    consoleUrl: "https://openrouter.ai/settings/keys",
  },
  {
    // Video generation (`video_generate`): Seedance 2.5 on BytePlus ModelArk's
    // own API. A hard requirement: the tool has no other lane. The key alone is
    // not enough — the account has to activate the model, which BytePlus only
    // allows with money on it — so the note carries the whole recipe.
    key: "BYTEPLUS_API_KEY",
    provider: "BytePlus",
    modelPrefixes: [],
    tools: [{ id: "video_generate", label: "Video generation" }],
    note: "Create the key in the BytePlus ModelArk console → API Keys, in region ap-southeast-1, and activate Dreamina Seedance 2.5 under Model activation. BytePlus asks for a balance above USD 30, an AI Savings Plan or a Seedance resource pack before it activates the model, and bills that account about $1.16 for a 5-second 720p clip.",
    consoleUrl: "https://ai.byteplus.com/ark/region:ap-southeast-1/apiKey",
  },
  {
    // Meeting transcription with speaker labels (`transcribe_meeting`, the
    // meeting-minutes bundle) and voicing (`voice_generate` / `voice_list` /
    // `music_generate`, the voice-production bundle). A hard requirement: those tools have no
    // other lane. Voice notes stay on OPENAI_API_KEY (`transcribe_audio`), and
    // so do `text_to_speech`'s demo narrations.
    key: "ELEVENLABS_API_KEY",
    provider: "ElevenLabs",
    modelPrefixes: [],
    tools: [
      { id: "transcribe_meeting", label: "Meeting transcription" },
      { id: "voice_generate", label: "Voice: generate" },
      { id: "voice_list", label: "Voice: find a voice" },
      { id: "music_generate", label: "Music: generate" },
    ],
    note: "Create the key at elevenlabs.io → Developers → API keys. Allow Speech to Text for meeting transcription; Text to Speech, Voices and adding voices from the Voice Library for voicing; and Music for background music, which needs a paid plan. ElevenLabs bills that account: about $0.20 per audio hour transcribed, per character voiced under its plan, and about $0.15 per minute of music.",
    consoleUrl: "https://elevenlabs.io/app/developers/api-keys",
  },
  {
    // Not an API key: the Salesforce auth URL (`force://…`) produced by
    // `sf org auth show-sfdx-auth-url` after a browser login on the
    // operator's own computer. The Salesforce specialist's `sf_pull_auth`
    // tool stages it for the agent's `sf` CLI.
    //
    // OPTIONAL on purpose. An org login is an identity, so the normal path is
    // per agent (`SFDX_AUTH_URL__<SLUG>`, the "Salesforce" card on the agent's
    // page — src/lib/connections/salesforce-auth.ts) and this workspace key is
    // only the shared fallback. Without the flag every Salesforce agent renders
    // an amber "Needed by" here until someone sets a key they are not supposed
    // to need, pointing at the wrong fix: the card is where the org gets
    // connected. consoleUrl points at the CLI's auth docs — there is no key
    // console to visit — so `note` carries the actual recipe.
    key: "SFDX_AUTH_URL",
    provider: "Salesforce",
    modelPrefixes: [],
    tools: [{ id: "sf_pull_auth", label: "Salesforce credential refresh" }],
    optional: true,
    note: "Optional shared fallback — each agent normally connects its own org from the Salesforce card on its page. To produce a value, run `sf org login web --alias agent-os` then `sf org auth show-sfdx-auth-url --target-org agent-os` on your own computer, and paste the line starting with force://.",
    consoleUrl:
      "https://developer.salesforce.com/docs/atlas.en-us.sfdx_cli_reference.meta/sfdx_cli_reference/cli_reference_org_commands_unified.htm",
  },
  // The AWS specialist's IAM access key pair + default region. OPTIONAL for
  // the same reason as SFDX_AUTH_URL: an access key is an identity, so the
  // normal path is per agent (the "AWS" card on the agent's page —
  // src/lib/connections/aws-auth.ts) and these are only the shared fallback.
  {
    key: "AWS_ACCESS_KEY_ID",
    provider: "AWS",
    modelPrefixes: [],
    tools: [{ id: "aws_pull_auth", label: "AWS credential refresh" }],
    optional: true,
    note: "Optional shared fallback — each agent normally connects its own access key from the AWS card on its page. Set together with AWS_SECRET_ACCESS_KEY, from an access key for a dedicated IAM user that has only the permissions the agents need.",
    consoleUrl: "https://console.aws.amazon.com/iam/home#/users",
  },
  {
    key: "AWS_SECRET_ACCESS_KEY",
    provider: "AWS",
    modelPrefixes: [],
    tools: [{ id: "aws_pull_auth", label: "AWS credential refresh" }],
    optional: true,
    note: "Optional shared fallback — the secret half of AWS_ACCESS_KEY_ID. AWS shows it only once, when the access key is created.",
    consoleUrl: "https://console.aws.amazon.com/iam/home#/users",
  },
  {
    key: "AWS_DEFAULT_REGION",
    provider: "AWS",
    modelPrefixes: [],
    tools: [{ id: "aws_pull_auth", label: "AWS credential refresh" }],
    optional: true,
    note: "Optional default region for the AWS CLI, e.g. us-east-1 or ap-northeast-1. Without one, agents pass --region on each command.",
    consoleUrl: "https://docs.aws.amazon.com/general/latest/gr/rande.html",
  },
  // The Supabase / Vercel CLI tokens. OPTIONAL for the same reason as the AWS
  // pair: a token is an identity, so the normal path is per agent (the
  // "Supabase" / "Vercel" card on the agent's page —
  // src/lib/connections/cli-token-auth.ts) and these are the shared fallback.
  {
    key: "SUPABASE_ACCESS_TOKEN",
    provider: "Supabase",
    modelPrefixes: [],
    tools: [{ id: "supabase_pull_auth", label: "Supabase credential refresh" }],
    optional: true,
    note: "Optional shared fallback — each agent normally connects its own token from the Supabase card on its page. A personal access token (sbp_…) reaches every organization and project its owner can.",
    consoleUrl: "https://supabase.com/dashboard/account/tokens",
  },
  {
    key: "VERCEL_TOKEN",
    provider: "Vercel",
    modelPrefixes: [],
    tools: [{ id: "vercel_pull_auth", label: "Vercel credential refresh" }],
    optional: true,
    note: "Optional shared fallback — each agent normally connects its own token from the Vercel card on its page. Scope the token to the teams the agents need and give it an expiry.",
    consoleUrl: "https://vercel.com/account/tokens",
  },
  {
    key: "CLOUDFLARE_API_TOKEN",
    provider: "Cloudflare",
    modelPrefixes: [],
    tools: [{ id: "cloudflare_pull_auth", label: "Cloudflare credential refresh" }],
    optional: true,
    note: "Optional shared fallback — each agent normally connects its own token from the Cloudflare card on its page. Make it from the Edit Cloudflare Workers template, for one account, with an expiry.",
    consoleUrl: "https://dash.cloudflare.com/profile/api-tokens",
  },
];

export const RUNTIME_KEY_USAGE_BY_KEY = new Map(
  RUNTIME_KEY_USAGE.map((usage) => [usage.key, usage]),
);

/** The secret key an agent's model bills against, or null for unknown models. */
export function requiredKeyForModel(model: string | null | undefined): string | null {
  if (!model) return null;
  const normalized = model.toLowerCase();
  for (const usage of RUNTIME_KEY_USAGE) {
    if (usage.modelPrefixes.some((prefix) => normalized.startsWith(prefix))) {
      return usage.key;
    }
  }
  return null;
}

export type ModelKeyStatus = {
  usage: RuntimeKeyUsage;
  state: "set" | "missing" | "unknown";
};

/**
 * The key `model` bills against and whether it is set, or null when there is
 * no key to set (a ChatGPT subscription model, an unrecognized id).
 *
 * `setKeys` and `ready` come from `useRuntimeSecretStatus()`. An asleep computer
 * or a slow read is `unknown`, never `missing`, so a healthy computer isn't told
 * it lacks a key, the same rule as every other missing-key warning.
 */
export function modelKeyStatus(
  model: string | null | undefined,
  setKeys: ReadonlySet<string> | null,
  ready: boolean,
): ModelKeyStatus | null {
  const key = requiredKeyForModel(model);
  const usage = key ? RUNTIME_KEY_USAGE_BY_KEY.get(key) : undefined;
  if (!usage) return null;
  if (!ready || !setKeys) return { usage, state: "unknown" };
  return { usage, state: setKeys.has(usage.key) ? "set" : "missing" };
}

export type KeyDependent = {
  /**
   * Caller-supplied stable identity (the agent slug), passed through so a
   * caller can mark the specific ROW that needs a key. Names are not unique
   * enough for that — two agents may share one.
   */
  id?: string;
  name: string;
  /** Human-readable reasons: the model id and/or tool labels that need the key. */
  via: string[];
};

export type KeyRequirement = {
  usage: RuntimeKeyUsage;
  agents: KeyDependent[];
};

/**
 * Groups a workspace's agents by the secret keys they depend on (through
 * their model and their attached catalog tools), in RUNTIME_KEY_USAGE order.
 */
export function collectKeyRequirements(
  agents: Array<{
    id?: string;
    name: string;
    model: string | null | undefined;
    toolNames?: string[];
  }>,
): KeyRequirement[] {
  const dependents = new Map<string, KeyDependent[]>();
  for (const agent of agents) {
    const viaByKey = new Map<string, string[]>();
    const modelKey = requiredKeyForModel(agent.model);
    if (modelKey && agent.model) viaByKey.set(modelKey, [agent.model]);
    for (const usage of RUNTIME_KEY_USAGE) {
      const attached = usage.tools.filter((tool) => agent.toolNames?.includes(tool.id));
      if (attached.length === 0) continue;
      const via = viaByKey.get(usage.key) ?? [];
      via.push(...attached.map((tool) => tool.label));
      viaByKey.set(usage.key, via);
    }
    for (const [key, via] of viaByKey) {
      const list = dependents.get(key) ?? [];
      list.push({ id: agent.id, name: agent.name, via });
      dependents.set(key, list);
    }
  }
  return RUNTIME_KEY_USAGE.filter((usage) => dependents.has(usage.key)).map((usage) => ({
    usage,
    agents: dependents.get(usage.key)!,
  }));
}

/**
 * Narrow a requirement list to what is actually still missing, given the secret
 * key names currently set on the runtime (`useRuntimeSecretStatus().keys`, which
 * includes per-agent names).
 *
 * Two rules:
 * - a key set workspace-wide satisfies every dependent;
 * - for a key with a per-agent form (`PER_AGENT_RUNTIME_SECRET_KEYS`), an agent
 *   holding its OWN key (`<KEY>__<SLUG>`) is satisfied even when the workspace
 *   has none — the research specialist running on its own Exa key is not
 *   broken, and saying it is would contradict its own connect card.
 *
 * A requirement whose every dependent is satisfied drops out. Dependents with
 * no `id` can't be checked per-agent and so stay unsatisfied — fail closed:
 * better a warning about a key that is actually covered than silence about one
 * that isn't.
 */
export function unmetKeyRequirements(
  requirements: readonly KeyRequirement[],
  setKeys: ReadonlySet<string>,
): KeyRequirement[] {
  const out: KeyRequirement[] = [];
  for (const req of requirements) {
    // A key whose tools carry their own credential lane can't leave anyone
    // stuck, so it never reads as missing — see RuntimeKeyUsage.optional.
    if (req.usage.optional) continue;
    if (setKeys.has(req.usage.key)) continue;
    const perAgent = PER_AGENT_RUNTIME_SECRET_KEYS.has(req.usage.key);
    const agents = perAgent
      ? req.agents.filter(
          (agent) =>
            !agent.id ||
            !setKeys.has(agentScopedRuntimeSecretKey(req.usage.key, agent.id)),
        )
      : req.agents;
    if (agents.length === 0) continue;
    out.push({ usage: req.usage, agents });
  }
  return out;
}
