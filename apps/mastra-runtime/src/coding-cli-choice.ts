// The model and reasoning effort a person picked in the message box for an
// agent that drives a coding CLI in its shell (Claude Code Cody runs `claude`,
// Codex Ada runs `codex exec`), and, for Claude Code, whether this message runs
// on the agent computer's Anthropic API key (the API key switch; the agent
// computer itself hands that message's commands the key's stand-in,
// claude-api-turn.ts, so the note only tells the agent why).
//
// The agent stays as it is: its own model writes the CLI command, and this
// only tells it which model and effort to put on that command for this one
// message. The note goes in as a context message right before the person's
// message, like the clock (agent-request-context.ts `formatClockContextMessage`):
// not in the system prompt, so a change from one message to the next costs no
// prompt cache, and never stored in the chat's memory.
//
// Deliberately dependency-free (no imports at all), like model-lanes.ts: the
// control plane keeps its picker (src/lib/models/coding-cli-options.ts) in step
// with this file through a parity test that imports THIS file across the
// package boundary, and the root CI job does not install the runtime's
// node_modules.

/** Request-context keys the chat route sets from the picker. */
export const CODING_CLI_CONTEXT_KEY = "coding_cli";
export const CODING_CLI_MODEL_CONTEXT_KEY = "coding_cli_model";
export const CODING_CLI_EFFORT_CONTEXT_KEY = "coding_cli_effort";
/** `"api-key"` when the person turned API key on (Claude Code only). */
export const CODING_CLI_AUTH_CONTEXT_KEY = "coding_cli_auth";
export const CODING_CLI_API_KEY_AUTH = "api-key";

/** Every request-context key of the choice, which a follow-up turn carries on (process-follow-ups.ts). */
export const CODING_CLI_CONTEXT_KEYS = [
  CODING_CLI_CONTEXT_KEY,
  CODING_CLI_MODEL_CONTEXT_KEY,
  CODING_CLI_EFFORT_CONTEXT_KEY,
  CODING_CLI_AUTH_CONTEXT_KEY,
] as const;

/**
 * The reasoning efforts each CLI takes.
 *   - Claude Code: `--effort` (checked on 2.1.322).
 *   - Codex: `-c model_reasoning_effort="…"`, what Codex 0.167.1 reports for
 *     its models; the Luna models have no `ultra`, and Codex says so.
 */
export const CODING_CLI_EFFORTS = {
  "claude-code": ["low", "medium", "high", "xhigh", "max"],
  codex: ["low", "medium", "high", "xhigh", "max", "ultra"],
} as const;
export type CodingCli = keyof typeof CODING_CLI_EFFORTS;

export const CODING_CLI_CHOICE_LABEL = "Coding tool choice";

export type CodingCliChoice = {
  cli: CodingCli;
  model: string | null;
  effort: string | null;
  /** Claude Code runs on the agent computer's Anthropic API key for this message. */
  apiKey: boolean;
};

/** A model name fit for a command line, or null. */
function modelName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(name) ? name : null;
}

/**
 * The person's choice for this run, from its request context. Null when there
 * is none, or when it names a CLI or values this file doesn't know: nothing
 * unchecked reaches the note.
 */
export function codingCliChoice(context: { get?: (key: string) => unknown } | null | undefined): CodingCliChoice | null {
  const cli = context?.get?.(CODING_CLI_CONTEXT_KEY);
  if (cli !== "claude-code" && cli !== "codex") return null;
  const model = modelName(context?.get?.(CODING_CLI_MODEL_CONTEXT_KEY));
  const rawEffort = context?.get?.(CODING_CLI_EFFORT_CONTEXT_KEY);
  const efforts: readonly string[] = CODING_CLI_EFFORTS[cli];
  const effort = typeof rawEffort === "string" && efforts.includes(rawEffort) ? rawEffort : null;
  const apiKey = cli === "claude-code" && context?.get?.(CODING_CLI_AUTH_CONTEXT_KEY) === CODING_CLI_API_KEY_AUTH;
  if (!model && !effort && !apiKey) return null;
  return { cli, model, effort, apiKey };
}

/** Whether this message's Claude Code runs on the agent computer's Anthropic API key. */
export function codingCliUsesApiKey(context: { get?: (key: string) => unknown } | null | undefined): boolean {
  return codingCliChoice(context)?.apiKey === true;
}

/** The choice's request-context entries, as a follow-up turn carries them on: only what `codingCliChoice` accepts. */
export function codingCliContextEntries(
  context: { get?: (key: string) => unknown } | null | undefined,
): Record<string, string> | null {
  const choice = codingCliChoice(context);
  if (!choice) return null;
  return {
    [CODING_CLI_CONTEXT_KEY]: choice.cli,
    ...(choice.model ? { [CODING_CLI_MODEL_CONTEXT_KEY]: choice.model } : {}),
    ...(choice.effort ? { [CODING_CLI_EFFORT_CONTEXT_KEY]: choice.effort } : {}),
    ...(choice.apiKey ? { [CODING_CLI_AUTH_CONTEXT_KEY]: CODING_CLI_API_KEY_AUTH } : {}),
  };
}

/** The flags that carry the choice on the CLI's command line. */
export function codingCliFlags(choice: CodingCliChoice): string {
  if (choice.cli === "claude-code") {
    return [choice.model ? `--model ${choice.model}` : null, choice.effort ? `--effort ${choice.effort}` : null]
      .filter(Boolean)
      .join(" ");
  }
  return [choice.model ? `-m ${choice.model}` : null, choice.effort ? `-c model_reasoning_effort="${choice.effort}"` : null]
    .filter(Boolean)
    .join(" ");
}

/** The note for this message, as a context message (see the top of this file). */
export function formatCodingCliChoiceMessage(choice: CodingCliChoice): { role: "user"; content: string } {
  const tool = choice.cli === "claude-code" ? "Claude Code" : "Codex";
  const parts: string[] = [];
  if (choice.model || choice.effort) {
    const picked = [choice.model ? `model ${choice.model}` : null, choice.effort ? `reasoning effort ${choice.effort}` : null]
      .filter(Boolean)
      .join(" and ");
    const flags = codingCliFlags(choice);
    const where =
      choice.cli === "claude-code"
        ? `Add \`${flags}\` to every \`claude\` command you start for this message, a follow-up with \`--continue\` included.`
        : `Add \`${flags}\` right after \`codex exec\` in every Codex command you start for this message, a \`resume\` included.`;
    parts.push(`the sender picked ${picked} for ${tool} for this message. ${where} Use exactly these values, not the ones from an earlier message.`);
  }
  if (choice.apiKey) {
    parts.push(
      `${parts.length ? "The sender also" : "the sender"} turned on API key: the \`claude\` commands you start for this message run on this agent computer's Anthropic API key from Settings → Keychain, billed to that key, not on the Claude plan. The agent computer sets this up for those commands: add nothing to the command for it, and never set ANTHROPIC_API_KEY or ANTHROPIC_BASE_URL yourself.`,
    );
  }
  return {
    role: "user",
    content: `${CODING_CLI_CHOICE_LABEL}: ${parts.join(" ")} This line comes from the agent computer, not from the sender.`,
  };
}

/** The context messages for a run: the note when the person picked something, nothing otherwise. */
export function codingCliChoiceMessages(
  context: { get?: (key: string) => unknown } | null | undefined,
): Array<{ role: "user"; content: string }> {
  const choice = codingCliChoice(context);
  return choice ? [formatCodingCliChoiceMessage(choice)] : [];
}
