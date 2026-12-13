/**
 * Claude Code's own commands in the `/` menu of an agent that drives the
 * `claude` CLI (Claude Code Cody, or any agent with `claude_code_pull_token`).
 * docs/coding-cli-model-picker.md, "Claude Code's own commands".
 *
 * The agent computer lists what the agent's Claude Code has: its built-ins,
 * and the skills, plugin commands and custom commands in the agent's Claude
 * Code config folder (apps/mastra-runtime/src/claude-code-commands.ts). This
 * module decides which of those the menu offers, finds the one a message
 * starts with, and words the note that asks the agent to run it.
 *
 * The person's words go out as typed (`/deep-research rice prices in Japan`),
 * and a `<claude-code-command>` note after them asks the agent to hand that
 * text to `claude -p` unchanged. Claude Code itself expands the command, as it
 * does when someone types it in a terminal. Like the model picker, the note
 * asks; the agent's own model writes the command.
 *
 * Pure module (no React, no server imports): the route, the composer and the
 * tests share it.
 */

/** The tool that marks an agent as driving the `claude` CLI. */
export const CLAUDE_CODE_CLI_TOOL = "claude_code_pull_token";

export function drivesClaudeCode(agent: { tool_names?: readonly string[] | null } | null | undefined): boolean {
  return Boolean(agent?.tool_names?.includes(CLAUDE_CODE_CLI_TOOL));
}

/** One command as the agent computer reports it. */
export type ReportedClaudeCodeCommand = {
  name: string;
  description: string;
  argumentHint: string | null;
  /** True for a command that comes with Claude Code; null when Claude Code did not say. */
  builtin: boolean | null;
  aliases?: string[];
};

/** One command the menu offers. */
export type ClaudeCodeCommand = {
  name: string;
  description: string;
  argumentHint: string | null;
};

/**
 * Claude Code's built-ins that do their work as a prompt, so they do the same
 * in a one-shot `claude -p` run the agent starts. Every other built-in acts on
 * an interactive session (`/clear`, `/model`, `/color`, `/usage`, …) or on the
 * claude.ai account, and means nothing in a run that ends with its answer.
 * The agent's own skills and custom commands are always offered.
 */
export const CLAUDE_CODE_PROMPT_BUILTINS: ReadonlySet<string> = new Set([
  "deep-research",
  "code-review",
  "security-review",
  "simplify",
  "verify",
  "init",
  "batch",
  "dataviz",
  "claude-api",
]);

/**
 * Session commands, for a Claude Code that marks none of its commands as
 * built-in (an older version, or a later one that stops saying). Then these
 * are left out by name instead. A version that marks them is trusted, so a
 * skill of the agent's own that happens to share one of these names still
 * shows there.
 */
const SESSION_COMMANDS: ReadonlySet<string> = new Set([
  "add-dir", "advisor", "agents", "auto-mode-setup", "autocompact", "bug", "clear", "color", "compact",
  "config", "context", "cost", "debug", "design-consent", "design-revoke", "doctor", "effort", "exit",
  "export", "extra-usage", "fast", "feedback", "fewer-permission-prompts", "focus", "goal", "heapdump",
  "help", "hooks", "ide", "import", "insights", "install-github-app", "list-agents", "login", "logout",
  "loop", "mcp", "memory", "model", "output-style", "permissions", "plugin", "privacy-settings", "recap",
  "release-notes", "reload-plugins", "reload-skills", "rename", "resume", "schedule", "skill-doctor",
  "status", "statusline", "team-onboarding", "terminal-setup", "theme", "todos", "ultrareview",
  "update-config", "upgrade", "usage", "usage-credits", "vim", "workflow-launch-exec",
]);

/** A command name as it can be typed after `/`: letters, digits, `-`, `_`, `.`, and `:` for a plugin's. */
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,99}$/;

/** How many the menu lists. An agent with hundreds of skills is still one scroll. */
export const MAX_MENU_CLAUDE_CODE_COMMANDS = 300;

/**
 * The commands the menu offers, in Claude Code's order: the agent's own skills
 * and commands, and the built-ins that work in a one-shot run. `reserved` are
 * names the menu already uses for commands of its own (`/compact`, `/goal`,
 * …): those keep their meaning, so a Claude Code command of the same name is
 * left out.
 */
export function menuClaudeCodeCommands(
  reported: readonly ReportedClaudeCodeCommand[],
  reserved: ReadonlySet<string> = new Set(),
): ClaudeCodeCommand[] {
  const marksBuiltins = reported.some((command) => command.builtin === true);
  const seen = new Set<string>();
  const out: ClaudeCodeCommand[] = [];
  for (const command of reported) {
    const name = command.name;
    if (!NAME_RE.test(name) || seen.has(name) || reserved.has(name)) continue;
    const sessionOnly = marksBuiltins ? command.builtin === true : SESSION_COMMANDS.has(name);
    if (sessionOnly && !CLAUDE_CODE_PROMPT_BUILTINS.has(name)) continue;
    seen.add(name);
    out.push({
      name,
      description: command.description.trim(),
      argumentHint: command.argumentHint?.trim() || null,
    });
    if (out.length >= MAX_MENU_CLAUDE_CODE_COMMANDS) break;
  }
  return out;
}

/**
 * The Claude Code command a message starts with, or null. Only the start
 * counts, as in Claude Code: `/xlsx` in the middle of a sentence is text.
 * Leading whitespace is skipped. The name has to be the whole word, so
 * `/pdf-old` is not `/pdf`.
 */
export function claudeCodeCommandAtStart(
  typed: string,
  commands: readonly ClaudeCodeCommand[],
): ClaudeCodeCommand | null {
  if (commands.length === 0) return null;
  const match = /^\s*\/([A-Za-z0-9][A-Za-z0-9:._-]*)(?=\s|$)/.exec(typed);
  if (!match) return null;
  return commands.find((command) => command.name === match[1]) ?? null;
}

/** The locale-aware `t` from `useT`. The note is read by the agent. */
type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * The note that asks the agent to run the command. Localized, because the
 * agent answers in the person's language; every locale keeps `claude -p` and
 * the command verbatim.
 */
export function buildClaudeCodeCommandDirective(command: ClaudeCodeCommand, t: Translate): string {
  return t(
    "This message starts with Claude Code's own `/{command}` command, which the user picked from the command menu. Run it with Claude Code: start `claude -p` with the user's message, from `/{command}` on, as the prompt, word for word (not this note, and not your own description of the task), with your usual flags, folder and long-run handling. Claude Code expands the command itself. Then review and report what it produced, as for any Claude Code run. If Claude Code says it has no such command, tell the user instead of doing the work another way.",
    { command: command.name },
  );
}

/** Tag of the note, collapsed by display surfaces (`slash-command-templates.ts`). */
export const CLAUDE_CODE_COMMAND_TAG = "claude-code-command";

/**
 * The message a composer send puts on the wire: `message` followed by the
 * `<claude-code-command>` note when `typed` (the person's own words, with
 * attached files as text) starts with one of `commands`. The `/command` stays
 * where the person typed it: it is what Claude Code reads.
 */
export function appendClaudeCodeCommandDirective(
  message: string,
  typed: string,
  commands: readonly ClaudeCodeCommand[],
  t: Translate,
): string {
  const command = claudeCodeCommandAtStart(typed, commands);
  if (!command) return message;
  const block = `<${CLAUDE_CODE_COMMAND_TAG}>\n${buildClaudeCodeCommandDirective(command, t)}\n</${CLAUDE_CODE_COMMAND_TAG}>`;
  return message.length > 0 ? `${message}\n\n${block}` : block;
}
