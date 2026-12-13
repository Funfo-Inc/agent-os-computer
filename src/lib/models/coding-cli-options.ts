// The model and reasoning effort a person can choose per message for an agent
// that drives a coding CLI in its shell: Claude Code Cody (`claude`, marked by
// `claude_code_pull_token`) and Codex Ada (`codex exec`, marked by
// `codex_pull_token`). The agent itself is unchanged; the choice only decides
// the `--model` / `--effort` (Claude Code) or `-m` / `model_reasoning_effort`
// (Codex) on the command it runs for that message. For Claude Code there is
// also the API key switch: that message's `claude` runs on the agent
// computer's Anthropic API key (Settings → Keychain) instead of the Claude
// plan (apps/mastra-runtime/src/claude-api-turn.ts).
//
// Client-safe: the composer's picker reads it, and the chat route validates
// what the picker sent against it. The agent computer has its own copy of the
// effort levels and request-context keys
// (apps/mastra-runtime/src/coding-cli-choice.ts); the parity test next to this
// file fails when they drift.

export const CODING_CLI_CONTEXT_KEY = "coding_cli";
export const CODING_CLI_MODEL_CONTEXT_KEY = "coding_cli_model";
export const CODING_CLI_EFFORT_CONTEXT_KEY = "coding_cli_effort";
export const CODING_CLI_AUTH_CONTEXT_KEY = "coding_cli_auth";
/** The one value of `auth`: run on the agent computer's Anthropic API key. */
export const CODING_CLI_API_KEY_AUTH = "api-key";

/** Every effort level some CLI takes, lowest first. */
export const CODING_CLI_EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max", "ultra"] as const;
export type CodingCliEffort = (typeof CODING_CLI_EFFORT_LEVELS)[number];

/** English labels; the picker runs them through `t()`. */
export const CODING_CLI_EFFORT_LABELS: Record<CodingCliEffort, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
};

export type CodingCli = "claude-code" | "codex";

/** The levels each CLI takes. Mirrors the agent computer's table of the same name. */
export const CODING_CLI_EFFORTS: Record<CodingCli, readonly CodingCliEffort[]> = {
  "claude-code": ["low", "medium", "high", "xhigh", "max"],
  codex: ["low", "medium", "high", "xhigh", "max", "ultra"],
};

export type CodingCliModelOption = {
  /** The explicit model version put on the command, matching the visible label. */
  id: string;
  /** A product name, shown as is in every language. */
  label: string;
  /** The effort levels this model takes, when not all of the CLI's. */
  efforts?: readonly CodingCliEffort[];
};

export type CodingCliPicker = {
  cli: CodingCli;
  /** The CLI's product name, shown as is in every language. */
  name: string;
  /** Most capable first. */
  models: readonly CodingCliModelOption[];
  efforts: readonly CodingCliEffort[];
  /** Whether the API key switch is offered (Claude Code only). */
  apiKey: boolean;
};

const PICKERS: Record<CodingCli, CodingCliPicker> = {
  "claude-code": {
    cli: "claude-code",
    name: "Claude Code",
    // Verified 2026-11-12: https://platform.claude.com/docs/en/models/overview
    // Full ids: a version label on a moving alias could promise a model other
    // than the one Claude Code picks. Update ids and labels together.
    models: [
      { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
    ],
    efforts: CODING_CLI_EFFORTS["claude-code"],
    apiKey: true,
  },
  codex: {
    cli: "codex",
    name: "Codex",
    // What Codex lists for a ChatGPT sign-in (`model/list`: 0.167.1 read
    // 2026-11-12; 0.169.0 added GPT-6.2 Astra and Sol with every effort, read
    // 2026-11-18; 0.177.1 added GPT-6.3 Astra, read 2026-12-12), current
    // generation only, most capable first. Labels follow the agent model
    // picker. GPT-6.3 Astra also takes a `persistent` effort that no other
    // model has; it isn't offered here (the agent computer's effort table
    // would have to learn it first).
    models: [
      { id: "gpt-6.3-astra", label: "GPT-6.3 Astra" },
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra" },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
      { id: "gpt-6-astra", label: "GPT-6 Astra" },
      { id: "gpt-6.1-sol", label: "GPT-6.1 Sol" },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
      { id: "gpt-6-sol", label: "GPT-6 Sol" },
      // Luna has no Ultra.
      { id: "gpt-6-luna", label: "GPT-6 Luna", efforts: ["low", "medium", "high", "xhigh", "max"] },
    ],
    efforts: CODING_CLI_EFFORTS.codex,
    apiKey: false,
  },
};

/** The tool that marks an agent as driving each CLI. */
const CLI_TOOLS: Array<[string, CodingCli]> = [
  ["claude_code_pull_token", "claude-code"],
  ["codex_pull_token", "codex"],
];

/**
 * Whether an agent drives a coding CLI in its shell: Claude Code Cody, Codex
 * Ada, or any agent given either tool. These are the agents a person works
 * beside at a command line, so they are the ones whose chat has a Terminal.
 */
export function drivesCodingCli(agent: { tool_names?: readonly string[] | null } | null | undefined): boolean {
  const tools = agent?.tool_names ?? [];
  return CLI_TOOLS.some(([tool]) => tools.includes(tool));
}

/**
 * The picker for an agent, by the CLI it drives: null for an agent that
 * drives neither, or both (nothing says which one a message is for).
 */
export function codingCliPickerForAgent(
  agent: { tool_names?: readonly string[] | null } | null | undefined,
): CodingCliPicker | null {
  const tools = agent?.tool_names ?? [];
  const clis = CLI_TOOLS.filter(([tool]) => tools.includes(tool)).map(([, cli]) => cli);
  return clis.length === 1 ? PICKERS[clis[0]!] : null;
}

/**
 * A person's choice. A field left out means "the CLI's own default", and for
 * `auth` the agent's Claude plan.
 */
export type CodingCliOptions = { model?: string; effort?: CodingCliEffort; auth?: typeof CODING_CLI_API_KEY_AUTH };

/** Whether a choice says anything: one left at every default sends nothing. */
export function codingCliOptionsSet(options: CodingCliOptions): boolean {
  return Boolean(options.model || options.effort || options.auth);
}

/**
 * Read a choice from an untrusted value (a request body, browser storage):
 * only a model `picker` lists and an effort level it takes survive.
 */
export function parseCodingCliOptions(value: unknown, picker: CodingCliPicker): CodingCliOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as { model?: unknown; effort?: unknown; auth?: unknown };
  const options: CodingCliOptions = {};
  const known = picker.models.find((option) => option.id === raw.model);
  if (known) options.model = known.id;
  // An effort the picked model (or, without one, the CLI) doesn't take is dropped.
  const efforts: readonly string[] = codingCliEffortsFor(picker, options.model);
  if (typeof raw.effort === "string" && efforts.includes(raw.effort)) {
    options.effort = raw.effort as CodingCliEffort;
  }
  if (picker.apiKey && raw.auth === CODING_CLI_API_KEY_AUTH) options.auth = CODING_CLI_API_KEY_AUTH;
  return options;
}

/** The effort levels to offer: the picked model's own, or the CLI's when no model is picked. */
export function codingCliEffortsFor(picker: CodingCliPicker, model: string | undefined): readonly CodingCliEffort[] {
  return picker.models.find((option) => option.id === model)?.efforts ?? picker.efforts;
}

/**
 * The request-context entries for a chat request to this agent: nothing for an
 * agent that drives no coding CLI or for a choice left at the defaults, and
 * only what that agent's own CLI lists otherwise.
 */
export function codingCliRequestContext(
  agent: { tool_names?: readonly string[] | null } | null | undefined,
  value: unknown,
): Record<string, string> {
  const picker = codingCliPickerForAgent(agent);
  return picker ? contextEntries(picker, parseCodingCliOptions(value, picker)) : {};
}

/**
 * The same entries carried on from a message's turn to its follow-up turn
 * (the agent computer sends them back with the finished process), checked
 * again against the picker of the CLI they name.
 */
export function codingCliRequestContextFromEntries(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const cli = raw[CODING_CLI_CONTEXT_KEY];
  if (cli !== "claude-code" && cli !== "codex") return {};
  const picker = PICKERS[cli];
  return contextEntries(
    picker,
    parseCodingCliOptions(
      {
        model: raw[CODING_CLI_MODEL_CONTEXT_KEY],
        effort: raw[CODING_CLI_EFFORT_CONTEXT_KEY],
        auth: raw[CODING_CLI_AUTH_CONTEXT_KEY],
      },
      picker,
    ),
  );
}

function contextEntries(picker: CodingCliPicker, options: CodingCliOptions): Record<string, string> {
  if (!codingCliOptionsSet(options)) return {};
  return {
    [CODING_CLI_CONTEXT_KEY]: picker.cli,
    ...(options.model ? { [CODING_CLI_MODEL_CONTEXT_KEY]: options.model } : {}),
    ...(options.effort ? { [CODING_CLI_EFFORT_CONTEXT_KEY]: options.effort } : {}),
    ...(options.auth ? { [CODING_CLI_AUTH_CONTEXT_KEY]: options.auth } : {}),
  };
}

/** Where the browser remembers a person's choice for one agent. */
export function codingCliOptionsStorageKey(workspaceSlug: string | null | undefined, agentSlug: string): string {
  return `agent-os:coding-cli-options:${workspaceSlug ?? ""}:${agentSlug}`;
}
