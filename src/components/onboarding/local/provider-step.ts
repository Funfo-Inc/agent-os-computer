import type { LocalProvider } from "@/lib/local/providers";

/**
 * The plain rules of the welcome's second step (docs/plans/mac-first-launch.md,
 * section 4): what the step offers for each state Codex can be in on this Mac,
 * and when the person may continue. No I/O here, so the tests run them
 * directly; `model-step.tsx` does the asking and the drawing.
 */

/**
 * OpenAI's own installer, the first way its documentation gives. It needs no
 * Node and no Homebrew, which a person without Codex often lacks too, and it
 * puts `codex` in `~/.local/bin`, one of the places the app looks.
 */
export const CODEX_INSTALL_COMMAND = "curl -fsSL https://chatgpt.com/codex/install.sh | sh";
export const CODEX_SIGN_IN_COMMAND = "codex login";

export type CodexChoice =
  /** Signed in to a ChatGPT plan: one click runs the agents on it. */
  | { kind: "plan" }
  /** Signed in with an API key: the step says so and opens the key box. */
  | { kind: "api-key"; commands: string[] }
  /** Installed, signed out: the command to sign in, then "Check again". */
  | { kind: "sign-in"; commands: string[] }
  /** Not installed: how to install it and sign in, then "Check again". */
  | { kind: "install"; commands: string[] }
  /** It was found and did not answer: the reason, then "Check again". */
  | { kind: "error"; detail: string | null };

export function codexChoice(provider: Pick<LocalProvider, "state" | "detail">): CodexChoice {
  switch (provider.state) {
    case "plan":
      return { kind: "plan" };
    case "other-sign-in":
      return { kind: "api-key", commands: [CODEX_SIGN_IN_COMMAND] };
    case "signed-out":
      return { kind: "sign-in", commands: [CODEX_SIGN_IN_COMMAND] };
    case "error":
      return { kind: "error", detail: provider.detail?.trim() || null };
    default:
      return { kind: "install", commands: [CODEX_INSTALL_COMMAND, CODEX_SIGN_IN_COMMAND] };
  }
}

/** "ChatGPT Pro" for a plan type of "pro"; the brand alone when the plan has no name. */
export function planName(brand: string, planType: string | null | undefined): string {
  const plan = planType?.trim();
  return plan ? `${brand} ${plan.charAt(0).toUpperCase()}${plan.slice(1)}` : brand;
}

/** The two keys this step takes: OpenAI's, which the seeded agents' models use, and Anthropic's. */
export const OPENAI_API_KEY = "OPENAI_API_KEY";
export const ANTHROPIC_API_KEY = "ANTHROPIC_API_KEY";

/**
 * What the agents will run on, from what is set on this step. One answer even
 * when several are set, in this order:
 *
 * - `plan`: the ChatGPT plan. Choosing it moves the agents onto it at once.
 * - `openai-key`: the seeded agents name OpenAI models, so this key runs them
 *   as they are.
 * - `anthropic-key`: only an Anthropic key. The agents cannot run on it as
 *   seeded, so leaving the step moves them onto the Claude model of the same
 *   tier (`switch-to-anthropic` route). With an OpenAI key or the plan as
 *   well, the Anthropic key is one more key in Keychain and nothing moves.
 * - `null`: nothing is set. "Set up later" is the only way on.
 */
export type ModelSource = "plan" | "openai-key" | "anthropic-key";

export function modelSource({
  planOn,
  openaiKeySaved,
  anthropicKeySaved,
}: {
  planOn: boolean;
  openaiKeySaved: boolean;
  anthropicKeySaved: boolean;
}): ModelSource | null {
  if (planOn) return "plan";
  if (openaiKeySaved) return "openai-key";
  return anthropicKeySaved ? "anthropic-key" : null;
}

/** Continue needs a model. "Set up later" is always there for everything else. */
export function canContinue(source: ModelSource | null): boolean {
  return source !== null;
}

/**
 * A person who saved a key and quit comes back to this step with the key
 * already there. It counts only once the saved keys are known (`ready`): an
 * unanswered or failed read is not a key.
 */
export function keyAlreadySaved(keys: ReadonlySet<string> | null, ready: boolean, key: string): boolean {
  return ready && Boolean(keys?.has(key));
}

// Claude Code is not on this step: no agent runs on its sign-in, so showing it
// next to the choices read as a third choice. Settings → Providers lists it.
