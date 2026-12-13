import "server-only";

import { isWorktreeName } from "./coding-folder-grant";
import { bridgeRequest, hostBridge } from "./host-bridge";

/**
 * Coding runs in a folder on the person's Mac, as the web app asks the Mac
 * app for them (local/mac/vm/Sources/agentos-vm/CodingRuns.swift).
 *
 * The Mac app decides what may run: only a folder the person picked in the
 * Finder for that agent, only Claude Code or Codex, and with the command line
 * rewritten there (Claude Code on auto, Codex in its sandbox with its
 * automatic review). This file only carries the request and the answer.
 * A refusal is an answer with a `code` and a `message` written for the agent.
 */
export type MacCodingRefusal = { ok: false; code: string; message: string };

export type MacCodingRead =
  | { ok: true; out: string; err: string; offset: number; errOffset: number; done: boolean; exitCode?: number }
  | MacCodingRefusal;

const UPDATE_MAC: MacCodingRefusal = {
  ok: false,
  code: "update_mac",
  message:
    "This version of the Agent OS app on the Mac cannot run coding tools in a folder on the Mac yet. Tell the person to install the newest Agent OS app, then try again.",
};

const NOT_MAC: MacCodingRefusal = {
  ok: false,
  code: "not_available",
  message: "Working in a folder on the person's Mac is only available in the Agent OS app on a Mac.",
};

/** The secret passes are signed with, or null where there is no Mac app. */
export function macCodingSecret(): string | null {
  return hostBridge()?.secret ?? null;
}

async function ask<T extends { ok: boolean }>(path: string, body: unknown, timeoutMs = 20_000): Promise<T | MacCodingRefusal> {
  if (!hostBridge()) return NOT_MAC;
  try {
    return await bridgeRequest<T>(path, body, timeoutMs);
  } catch (error) {
    // A Mac app from before this feature answers "not found" to the new path.
    if (error instanceof Error && error.message === "not found") return UPDATE_MAC;
    return {
      ok: false,
      code: "unreachable",
      message: `The Agent OS app on the Mac did not answer: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** The folders the person picked for this agent, or why they cannot be read. */
export function macCodingFolders(agentSlug: string): Promise<{ ok: true; folders: string[] } | MacCodingRefusal> {
  return ask("/host/coding/folders", { agent: agentSlug });
}

const UPDATE_MAC_FOR_API_KEY: MacCodingRefusal = {
  ok: false,
  code: "update_mac",
  message:
    "This version of the Agent OS app on the Mac cannot run Claude Code on the agent computer's API key in a folder on the Mac. Tell the person to install the newest Agent OS app, or to turn API key off in the model picker to use the Mac's own Claude Code sign-in.",
};

const UPDATE_MAC_FOR_WORKTREE: MacCodingRefusal = {
  ok: false,
  code: "update_mac",
  message:
    "This version of the Agent OS app on the Mac cannot start a run in a worktree of the folder. Nothing was started. Tell the person to install the newest Agent OS app, or call mac_folder_open again without `worktree` and tell each run which worktree to work in.",
};

/**
 * Before anything starts: whether this Mac app can start a run for this pass
 * in the worktree it names (CodingWorktrees.swift). A Mac app from before
 * worktrees answers 404 to this path, so a worktree is refused there rather
 * than quietly ignored: the run would otherwise start in the folder itself.
 */
export async function checkMacCodingWorktree(input: {
  agentSlug: string;
  folder: string;
  worktree: string;
}): Promise<{ ok: true } | MacCodingRefusal> {
  const answer = await ask<{ ok: true; worktree?: string }>("/host/coding/worktree", {
    agent: input.agentSlug,
    folder: input.folder,
    worktree: input.worktree,
  });
  if (!answer.ok) return answer.code === "update_mac" ? UPDATE_MAC_FOR_WORKTREE : answer;
  return answer.worktree === input.worktree ? { ok: true } : UPDATE_MAC_FOR_WORKTREE;
}

/**
 * The worktrees this agent's runs for the chat started in, as the Mac app
 * wrote them down (names and what each has checked out, never a path). Only
 * the ones still there and still linked to a folder picked for the agent.
 * Nothing when the Mac app cannot say, an older one included.
 */
export async function macCodingWorktrees(input: {
  agentSlug: string;
  threadId: string;
}): Promise<{ name: string; branch?: string; commit?: string }[]> {
  const answer = await ask<{ ok: true; worktrees?: unknown }>(
    "/host/coding/worktrees",
    { agent: input.agentSlug, threadId: input.threadId },
    5_000,
  );
  if (!answer.ok || !Array.isArray(answer.worktrees)) return [];
  const listed: { name: string; branch?: string; commit?: string }[] = [];
  for (const entry of answer.worktrees.slice(0, 6) as { name?: unknown; branch?: unknown; commit?: unknown }[]) {
    if (!entry || typeof entry !== "object" || !isWorktreeName(entry.name)) continue;
    if (typeof entry.branch === "string" && entry.branch.length > 0 && entry.branch.length <= 255) {
      listed.push({ name: entry.name, branch: entry.branch });
    } else if (typeof entry.commit === "string" && /^[0-9a-f]{7,64}$/.test(entry.commit)) {
      listed.push({ name: entry.name, commit: entry.commit });
    }
  }
  return listed;
}

export async function startMacCodingRun(input: {
  tool: string;
  args: string[];
  folder: string;
  agentSlug: string;
  /** The chat the run is for: the Mac app marks what the run starts with it (MacServers.swift). */
  threadId?: string;
  /** The task the tool reads on its standard input, as base64. */
  stdin: string;
  /**
   * API key on for this message: the agent computer's relay key, which the
   * Mac app hands the Mac's Claude Code with the relay's address
   * (CodingPolicy.swift `withClaudeApiKey`). Never the key itself.
   */
  claudeApiKey?: string;
  /** The pass's worktree: the run starts there or not at all (CodingWorktrees.swift). */
  worktree?: string;
}): Promise<{ ok: true; id: string } | MacCodingRefusal> {
  const started = await ask<{ ok: true; id: string; claudeApiKey?: boolean; worktree?: string }>("/host/coding/start", {
    tool: input.tool,
    args: input.args,
    folder: input.folder,
    agent: input.agentSlug,
    ...(input.threadId ? { threadId: input.threadId } : {}),
    stdin: input.stdin,
    ...(input.claudeApiKey ? { claudeApiKey: input.claudeApiKey } : {}),
    ...(input.worktree ? { worktree: input.worktree } : {}),
  });
  // A Mac app from before the switch ignores the key and would run on the
  // Mac's own sign-in: stop that run, so the switch never quietly does nothing.
  if (started.ok && input.claudeApiKey && started.claudeApiKey !== true) {
    await stopMacCodingRun(started.id).catch(() => undefined);
    return UPDATE_MAC_FOR_API_KEY;
  }
  // Likewise a worktree: a run the app did not say started there started in
  // the folder itself. The check before starting makes this rare.
  if (started.ok && input.worktree && started.worktree !== input.worktree) {
    await stopMacCodingRun(started.id).catch(() => undefined);
    return UPDATE_MAC_FOR_WORKTREE;
  }
  return started.ok ? { ok: true, id: started.id } : started;
}

/** What the run wrote from these offsets on. Waits up to `waitMs` for something new. */
export function readMacCodingRun(input: { id: string; offset: number; errOffset: number; waitMs: number }): Promise<MacCodingRead> {
  return ask("/host/coding/read", input, input.waitMs + 15_000);
}

export function stopMacCodingRun(id: string): Promise<{ ok: boolean } | MacCodingRefusal> {
  return ask("/host/coding/stop", { id });
}
