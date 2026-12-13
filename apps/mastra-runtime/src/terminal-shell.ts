/**
 * Starts the shell behind a terminal (terminal.ts): in the agent's own
 * command sandbox, with the folders, tools and sign-ins that agent's commands
 * get, as the person who opened it.
 *
 * There is no shell without the sandbox. Outside it a shell on this computer
 * reaches every agent's folder, every conversation and the secrets store,
 * which is the one thing the sandbox is for.
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { join } from "node:path";

import { agentCommandSandbox } from "./command-sandbox.js";
import type { RuntimeEnv } from "./config.js";
import { PTY_HELPER, terminalStartFolder, type TerminalRequest } from "./terminal.js";
import { agentCommandEnv } from "./workspace.js";
import { workspaceScopingActive, type WorkspaceScope } from "./workspace-scope.js";

/** The folder's name in cyan, then `$`: no user or machine name, which say nothing here. */
const PROMPT = String.raw`\[\e[36m\]\W\[\e[0m\] \$ `;

export function startAgentShell(
  env: RuntimeEnv,
  request: TerminalRequest & { projectDirs: string[] },
): ChildProcessWithoutNullStreams {
  // The same view of the agent's folder that this person's chats with it get.
  const scope: WorkspaceScope | undefined = workspaceScopingActive()
    ? { kind: "person", key: `p-${request.user}`, person: request.user }
    : undefined;
  const sandbox =
    env.sandboxIsolation === "bwrap"
      ? agentCommandSandbox({ root: env.root, slug: request.agentSlug, projectDirs: request.projectDirs, scope })
      : null;
  if (!sandbox) {
    throw new Error("The command sandbox is not running on this agent computer, so no terminal can open.");
  }
  const agentRoot = join(env.root, "agents", request.agentSlug);
  // Marked as the person's: a server they start here is theirs to stop, never stopped for being unused.
  const wrapped = sandbox.wrap('cd "$AGENT_OS_PTY_CWD" 2>/dev/null; exec python3 -c "$AGENT_OS_PTY_HELPER"', "terminal");
  return spawn(wrapped.command, wrapped.args, {
    cwd: agentRoot,
    // Only what an agent's command gets, plus what a terminal needs. Not the
    // server's own environment: it holds this computer's secrets.
    env: {
      ...agentCommandEnv(env, request.agentSlug, sandbox.home),
      TERM: "xterm-256color",
      COLORTERM: "truecolor",
      LANG: "C.UTF-8",
      PS1: PROMPT,
      AGENT_OS_PTY_HELPER: PTY_HELPER,
      AGENT_OS_PTY_CWD: terminalStartFolder(agentRoot, request.user, request.thread),
      AGENT_OS_PTY_ROWS: String(request.rows),
      AGENT_OS_PTY_COLS: String(request.cols),
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
}
