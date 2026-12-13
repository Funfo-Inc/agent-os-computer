// The chat models offered in the agent model picker (and the Codex fallback
// picker in Settings). Kept in sync with the runtime's model handling and the
// codex constants in `codex-migration.ts`.

export type ModelOption = {
  id: string;
  provider: string;
  label: string;
  hint: string;
  /**
   * The runtime env key this model bills against. Empty string for the ChatGPT
   * subscription group (no API key — runs on the connected subscription).
   */
  envKey: string;
};

export type ModelGroup = {
  provider: string;
  envKey: string;
  options: ModelOption[];
};

export const MODEL_GROUPS: ModelGroup[] = [
  {
    // First group in the picker: the preferred lane when a subscription is
    // connected (no API key needed). Runs on the workspace's connected ChatGPT
    // subscription rather than an API key — no runtime env var, so `envKey` is
    // empty. Connect it in Settings -> ChatGPT subscription.
    provider: "ChatGPT subscription",
    envKey: "your ChatGPT subscription",
    // Only models the ChatGPT-subscription (codex) backend actually serves.
    // Luna was excluded here as API-only, on the belief that the codex backend
    // 404s it. That is no longer true: probed against a live subscription
    // (scripts/_run-codex-vision-probe.mts <computer> gpt-5.6-luna), it answers
    // text, image, AND pdf. Availability can still differ by ChatGPT plan, same
    // as the tiers above — an unserved model errors on the run, it isn't
    // silently swapped.
    //
    // GPT-6 Astra, Sol/Luna, GPT-6.1 Sol/Terra, GPT-6.2 Astra/Sol and GPT-6.3
    // Astra were verified on a live subscription before listing (6.2:
    // 2026-11-18, 6.3 Astra: 2026-12-12; text, a red image and a PDF code,
    // each right on the first try). On 2026-10-27 Terra read a visible image
    // 3/3 and real PDF content 6/6. Earlier attachment-presence probes used a
    // transparent pixel and NO_FILE escape hatch; their failures did not
    // establish transport loss. The probe now checks actual content.
    options: [
      {
        id: "codex/gpt-6.3-astra",
        provider: "ChatGPT subscription",
        label: "GPT-6.3 Astra (Codex)",
        hint: "Newest-generation frontier model, on your connected ChatGPT subscription.",
        envKey: "",
      },
      {
        id: "codex/gpt-6.2-astra",
        provider: "ChatGPT subscription",
        label: "GPT-6.2 Astra (Codex)",
        hint: "Frontier model, on your connected ChatGPT subscription.",
        envKey: "",
      },
      {
        id: "codex/gpt-6.2-sol",
        provider: "ChatGPT subscription",
        label: "GPT-6.2 Sol (Codex)",
        hint: "Latest workhorse model for coding and everyday work, on your connected ChatGPT subscription.",
        envKey: "",
      },
      {
        id: "codex/gpt-6-astra",
        provider: "ChatGPT subscription",
        label: "GPT-6 Astra (Codex)",
        hint: "Frontier model, on your connected ChatGPT subscription.",
        envKey: "",
      },
      {
        id: "codex/gpt-6.1-sol",
        provider: "ChatGPT subscription",
        label: "GPT-6.1 Sol (Codex)",
        hint: "Workhorse model for coding and everyday work, on your connected ChatGPT subscription.",
        envKey: "",
      },
      {
        id: "codex/gpt-6.1-terra",
        provider: "ChatGPT subscription",
        label: "GPT-6.1 Terra (Codex)",
        hint: "Latest generation, balancing intelligence and cost, on your connected ChatGPT subscription.",
        envKey: "",
      },
      {
        id: "codex/gpt-6-sol",
        provider: "ChatGPT subscription",
        label: "GPT-6 Sol (Codex)",
        hint: "Newest generation, balancing capability and cost, on your connected ChatGPT subscription.",
        envKey: "",
      },
      {
        id: "codex/gpt-6-luna",
        provider: "ChatGPT subscription",
        label: "GPT-6 Luna (Codex)",
        hint: "Newest generation, optimized for fast, cost-sensitive work, on your connected ChatGPT subscription.",
        envKey: "",
      },
      {
        id: "codex/gpt-5.6-sol",
        provider: "ChatGPT subscription",
        label: "GPT-5.6 Sol (Codex)",
        hint: "Frontier model, on your connected ChatGPT subscription. Connect it in Settings → Providers.",
        envKey: "",
      },
      {
        id: "codex/gpt-5.6-terra",
        provider: "ChatGPT subscription",
        label: "GPT-5.6 Terra (Codex)",
        hint: "Balances intelligence and cost, on your connected ChatGPT subscription.",
        envKey: "",
      },
      {
        id: "codex/gpt-5.6-luna",
        provider: "ChatGPT subscription",
        label: "GPT-5.6 Luna (Codex)",
        hint: "Optimized for cost-sensitive workloads, on your connected ChatGPT subscription.",
        envKey: "",
      },
    ],
  },
  {
    provider: "OpenAI",
    envKey: "OPENAI_API_KEY",
    options: [
      {
        // GPT-6 ids the API lists (2026-09-23): `gpt-6-astra`, `gpt-6-sol`
        // and `gpt-6-luna`, all answering on /v1/responses. Astra was alone
        // on 2026-09-05; `gpt-6`, `gpt-6.0-astra` and `-latest` 404.
        // `gpt-6.1-sol` listed and answering since 2026-09-30 (the dashed
        // `gpt-6-1-sol` 404s). `gpt-6.1-terra` listed (created 2026-10-13)
        // and answering on 2026-10-27; `gpt-6-1-terra`, `gpt-6-terra` and
        // `gpt-terra-latest` 404. `gpt-6.2-astra` (created 2026-10-31) and
        // `gpt-6.2-sol` (created 2026-11-02) listed and answering on
        // 2026-11-18, text and a function-call round trip; the dashed
        // `gpt-6-2-astra` / `gpt-6-2-sol` 404. `gpt-6.3-astra` (created
        // 2026-12-06) listed and answering on 2026-12-12, the same checks;
        // the dashed `gpt-6-3-astra` 404s.
        id: "openai/gpt-6.3-astra",
        provider: "OpenAI",
        label: "GPT-6.3 Astra",
        hint: "Newest-generation frontier model for the most demanding work.",
        envKey: "OPENAI_API_KEY",
      },
      {
        id: "openai/gpt-6.2-astra",
        provider: "OpenAI",
        label: "GPT-6.2 Astra",
        hint: "Frontier model for the most demanding work.",
        envKey: "OPENAI_API_KEY",
      },
      {
        id: "openai/gpt-6.2-sol",
        provider: "OpenAI",
        label: "GPT-6.2 Sol",
        hint: "Latest workhorse model for coding and everyday work.",
        envKey: "OPENAI_API_KEY",
      },
      {
        id: "openai/gpt-6-astra",
        provider: "OpenAI",
        label: "GPT-6 Astra",
        hint: "Frontier model for the most demanding work.",
        envKey: "OPENAI_API_KEY",
      },
      {
        id: "openai/gpt-6.1-sol",
        provider: "OpenAI",
        label: "GPT-6.1 Sol",
        hint: "Workhorse model for coding and everyday work.",
        envKey: "OPENAI_API_KEY",
      },
      {
        id: "openai/gpt-6.1-terra",
        provider: "OpenAI",
        label: "GPT-6.1 Terra",
        hint: "Latest generation, balancing intelligence and cost.",
        envKey: "OPENAI_API_KEY",
      },
      {
        id: "openai/gpt-6-sol",
        provider: "OpenAI",
        label: "GPT-6 Sol",
        hint: "Newest generation, balancing capability and cost.",
        envKey: "OPENAI_API_KEY",
      },
      {
        id: "openai/gpt-6-luna",
        provider: "OpenAI",
        label: "GPT-6 Luna",
        hint: "Newest generation, optimized for fast, cost-sensitive work.",
        envKey: "OPENAI_API_KEY",
      },
      {
        id: "openai/gpt-5.6-sol",
        provider: "OpenAI",
        label: "GPT-5.6 Sol",
        hint: "Frontier model for complex professional work.",
        envKey: "OPENAI_API_KEY",
      },
      {
        id: "openai/gpt-5.6-terra",
        provider: "OpenAI",
        label: "GPT-5.6 Terra",
        hint: "Balances intelligence and cost.",
        envKey: "OPENAI_API_KEY",
      },
      {
        id: "openai/gpt-5.6-luna",
        provider: "OpenAI",
        label: "GPT-5.6 Luna",
        hint: "Optimized for cost-sensitive workloads.",
        envKey: "OPENAI_API_KEY",
      },
    ],
  },
  {
    provider: "Anthropic",
    envKey: "ANTHROPIC_API_KEY",
    // The runtime shapes each call per model (anthropic-request.ts). All four
    // think adaptively and bind thinking blocks to the conversation. An agent
    // still stored on a retired id (Sonnet 5, Haiku 4.5) keeps running on it,
    // without a ladder to fall back on.
    options: [
      {
        id: "anthropic/claude-fable-5-1",
        provider: "Anthropic",
        label: "Claude Fable 5.1",
        hint: "Anthropic's most capable model, for the hardest long-running work. Priciest.",
        envKey: "ANTHROPIC_API_KEY",
      },
      {
        id: "anthropic/claude-opus-5-5",
        provider: "Anthropic",
        label: "Claude Opus 5.5",
        hint: "Frontier quality at a lower price than Fable.",
        envKey: "ANTHROPIC_API_KEY",
      },
      {
        id: "anthropic/claude-sonnet-5-5",
        provider: "Anthropic",
        label: "Claude Sonnet 5.5",
        hint: "Balanced default for most agents.",
        envKey: "ANTHROPIC_API_KEY",
      },
      {
        id: "anthropic/claude-haiku-5-5",
        provider: "Anthropic",
        label: "Claude Haiku 5.5",
        hint: "Fast, low cost. Latest haiku in the registry.",
        envKey: "ANTHROPIC_API_KEY",
      },
    ],
  },
];

export const KNOWN_MODEL_OPTIONS: ModelOption[] = MODEL_GROUPS.flatMap((g) => g.options);

/**
 * Whether a group is the OpenAI API-key one (`openai/*`). With a ChatGPT
 * subscription connected, the subscription group above it offers the same
 * models without spending the key, so the pickers fold this group away
 * (`useOpenAiApiFold` in agent-model-picker.tsx). One click opens it again,
 * for an agent that should bill the key.
 */
export function isOpenAiApiGroup(group: ModelGroup): boolean {
  return group.options.some((o) => o.id.startsWith("openai/"));
}

/** Model groups excluding the ChatGPT-subscription (codex) group. Used by the
 *  Codex fallback picker — a codex model can't back up codex (same quota). */
export const API_KEY_MODEL_GROUPS: ModelGroup[] = MODEL_GROUPS.filter(
  (g) => !g.options.some((o) => o.id.startsWith("codex/")),
);
