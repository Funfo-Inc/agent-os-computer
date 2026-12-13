/**
 * Where a ChatGPT (Codex) access token comes from, for whoever asks the
 * agent computer's token route.
 *
 * Two things ask. A `codex/*` model, which is an agent's own model, and the
 * `codex` CLI a coding agent (Codex Ada) runs, through `codex_pull_token`.
 * Both use the agent computer's ChatGPT connection when it has one.
 *
 * In the Mac app the two part ways when there is no connection, which is the
 * "Run agents on this plan" switch being off: the person's agents run on an
 * API key. Their models then get nothing, which is what the switch says. The
 * `codex` CLI still gets the sign-in of the Codex on that Mac: Codex Ada is
 * Codex, and a person who added Ada and is signed in to Codex has nothing
 * more to connect. Moving every agent onto the plan was the only way to give
 * Ada one before.
 *
 * Pure, so the rule can be tested; `mintCodexAccessToken` acts on it.
 */

/** What the token is for. An agent computer older than 0.313.0 never says, and is taken as a model. */
export type CodexTokenUse = "model" | "codex-cli";

/** The value `codex_pull_token` sends as `use` (apps/mastra-runtime/src/tools/codex-cli.ts). */
export const CODEX_CLI_TOKEN_USE = "codex-cli";

export function parseCodexTokenUse(value: unknown): CodexTokenUse {
  return value === CODEX_CLI_TOKEN_USE ? "codex-cli" : "model";
}

export type CodexTokenSource =
  /** The agent computer's ChatGPT connection (in the Mac app that row may itself point at the Mac's Codex). */
  | "connection"
  /** The Codex signed in on the computer a local edition runs on, read directly. */
  | "this-computer"
  /** Nothing is connected. */
  | "none"
  /** A connection exists and needs to be made again. */
  | "reconnect";

export function codexTokenSource(input: {
  use: CodexTokenUse;
  localEdition: boolean;
  /** The stored connection: absent, usable, or in need of a reconnect. */
  connection: "none" | "active" | "inactive";
}): CodexTokenSource {
  if (input.connection === "active") return "connection";
  if (input.use === "codex-cli" && input.localEdition) return "this-computer";
  return input.connection === "none" ? "none" : "reconnect";
}

/** Why the Codex on the person's computer has no ChatGPT plan to offer. */
export type CodexOnThisComputerProblem = "not-installed" | "signed-out" | "not-chatgpt" | "error";

/**
 * What the coding agent is told when the Codex on the person's computer cannot
 * be used. It reaches the agent as the tool's message, so it says what to tell
 * the person, and says "the user's computer" because "this computer" would
 * read as the agent computer.
 */
export function codexOnThisComputerAdvice(problem: CodexOnThisComputerProblem, detail?: string | null): string {
  const then = "then call this tool again.";
  switch (problem) {
    case "not-installed":
      return `Codex is not installed on the user's computer, so \`codex\` has no ChatGPT plan to run on. Tell the user to install Codex on their computer and sign in to their ChatGPT plan (Settings → Providers shows the steps), ${then}`;
    case "signed-out":
      return `Codex on the user's computer is signed out. Tell the user to run \`codex login\` in a terminal on their computer and sign in with their ChatGPT plan (Settings → Providers shows the steps), ${then}`;
    case "not-chatgpt":
      return `Codex on the user's computer is signed in with an API key, not a ChatGPT plan, and \`codex\` here runs on a ChatGPT plan. Tell the user to sign in to Codex again with ChatGPT (\`codex login\` in a terminal on their computer; Settings → Providers shows the steps), ${then}`;
    case "error":
      return `Codex on the user's computer did not answer${detail ? ` (${detail})` : ""}. Tell the user, and call this tool again in a moment.`;
  }
}

/** The status the route answers with: 404 reads as "nothing connected", 409 as "try again or reconnect". */
export function codexOnThisComputerStatus(problem: CodexOnThisComputerProblem): 404 | 409 {
  return problem === "error" ? 409 : 404;
}
