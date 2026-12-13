import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { agentWorkspaceRoot } from "../workspace-path-guard.js";
import { resolveWorkspaceIdentity } from "../workspace-scope.js";
import { isRecord, readJson } from "./common.js";

/**
 * `mac_folder_open`: work in a folder on the person's Mac (the Agent OS app on
 * a Mac only; docs/mac-coding-folder.md).
 *
 * A coding agent's shell is this Linux agent computer. A project on the Mac
 * has the Mac's builds of its tools and the person's uncommitted work, so the
 * coding CLI has to run on the Mac, on the files as they are. The agent keeps
 * typing `claude` / `codex` as it always does; what changes is where it types
 * them. This tool asks the app for a signed pass for one folder and makes a
 * stand-in directory holding it. The `claude` and `codex` fronts on the
 * command PATH (shims/) see that directory's marker file and hand the command
 * to the app, which starts the Mac's own CLI in the folder
 * (shims/mac-folder-relay.mjs). Output comes back on the command's own
 * standard output, so background runs, the wake-up when one finishes and the
 * live steps in chat need nothing new.
 *
 * Who may have a pass is decided by the app, not here: a turn that acts for
 * the Mac's owner, and a folder the owner picked in the Finder for this
 * agent. This tool passes on who the turn acts for and repeats the answer.
 *
 * Since 0.348.0 the folder a message names is opened as its turn starts
 * (`macFolderContextMessages`, from background-runs.ts), and the turn is told
 * where to run from, so the agent rarely needs the tool: it stays for a turn
 * whose folder did not open then, and for a pass that ran out mid-turn.
 *
 * Since 0.361.0 a call may name a git `worktree` of the folder, by its
 * folder's name only. The app signs it into the pass, and the Mac app starts
 * every run with that pass in the worktree (or refuses before starting, never
 * the folder instead). Each worktree has its own stand-in directory, so the
 * CLI sessions kept per directory (coding-sessions.ts) stay apart, and the
 * chat list shows the worktrees a chat's runs started in.
 *
 * Attached to every agent that drives a coding CLI when the agent computer is
 * the Mac app's (agents.ts), not stored in `tool_names`.
 */

export const MAC_FOLDER_OPEN_TOOL_ID = "mac_folder_open";

/** The file the `claude` / `codex` fronts look for in the command's directory. */
export const MAC_FOLDER_MARKER = ".agent-os-mac-folder.json";
/** Under the chat's own folder, so each chat has its own stand-ins. */
const STAND_IN_PARENT = "on-this-mac";
const NOTE_FILE = "ABOUT-THIS-DIRECTORY.txt";

const output = z.object({
  status: z.enum(["ready", "refused", "unavailable"]),
  message: z.string(),
  /** The directory to run `claude` / `codex` from. */
  directory: z.string().optional(),
  /** The folder on the Mac those runs happen in. */
  folder: z.string().optional(),
  /** The git worktree of that folder the runs start in, by its folder's name. */
  worktree: z.string().optional(),
});

const WORKTREE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/**
 * A worktree as the agent names it: its folder's name only, never a path.
 * The app and the Mac app check the same (coding-folder-grant.ts,
 * CodingWorktrees.swift).
 */
export function isWorktreeName(value: unknown): value is string {
  return typeof value === "string" && WORKTREE_NAME_RE.test(value);
}

/**
 * A name for the stand-in a person can recognise, and unique per folder, and
 * per worktree of it: each has its own CLI sessions.
 */
export function standInName(folder: string, worktree?: string): string {
  const base = worktree ?? folder.slice(folder.lastIndexOf("/") + 1);
  const name = base.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+/, "").slice(0, 48);
  const hash = createHash("sha256").update(worktree ? `${folder}\nworktree:${worktree}` : folder).digest("hex").slice(0, 8);
  return `${name || "folder"}-${hash}`;
}

/**
 * How a coding run on the Mac starts a server that is still there when the
 * run has ended: the server's command, run in a session of its own. Tried on
 * 2026-12-05 with Claude Code 2.1.337 and Codex 0.174.0, each started the way
 * the Mac app starts a run (docs/mac-coding-folder.md, "Starting a server
 * that outlasts the run"): the server kept its folder and the run's marks,
 * so the app lists it on its chat and Stop ends it. A plain `&` or `nohup`
 * is not enough: Codex ends what a command leaves in its own process group.
 *
 * A session of its own is not a way out of the sandbox or past an approval:
 * under Codex the server listens only when the whole line was approved to run
 * outside the sandbox, and the note tells the run to stop when it is refused.
 * The note says nothing that needs the newest Mac app's VM tool (Stop's
 * reasons, a renamed server on its chat): a Mac can get this agent computer
 * with an older app.
 *
 * Nothing in the line is rewritten by a shell inside double quotes (no
 * dollar sign, double quote, backslash or backtick): Codex Ada passes a task
 * to the CLI between double quotes.
 */
export const MAC_SERVER_START =
  "/usr/bin/perl -MPOSIX -e 'fork and exit; setsid; exec @ARGV or die' <command> > <log file> 2>&1 < /dev/null";

export function readyMessage(directory: string, folder: string, worktree?: string): string {
  const where = worktree
    ? `in the git worktree ${worktree} of ${folder} (the worktree's own folder beside it)`
    : `in ${folder}`;
  return [
    `Run \`claude\` / \`codex\` from ${directory} (\`cd\` there first, in the same command). The coding CLI then runs on the person's Mac, ${where}, on the files as they are there, with the Mac's own Claude Code or Codex and its sign-in on the Mac (so these runs need no \`claude_code_pull_token\` / \`codex_pull_token\` call). What it prints comes back as that command's output.`,
    "Run it the way you always do: the task file on standard input and the same output format. A run that takes longer than a short wait goes on in the background by itself, and you are woken when it finishes. To continue a session, name it (`claude -p --resume <session id>`, `codex exec resume <session id>`): `--continue` and `--last` are refused there, because the person may have sessions of their own in that folder.",
    "On the Mac, Claude Code runs in its auto permission mode and Codex in its sandbox with automatic review, whatever permission flags the command carries. Model and effort flags are kept.",
    "Your own shell and file tools cannot see that folder: the stand-in directory holds only a pass. Have the coding CLI read, search, test, commit and report. Do not clone the repository into this agent computer.",
    worktree
      ? `Every run from this directory starts in the worktree ${worktree}, not in the folder, and its sessions are its own. To work in the folder itself, run from the directory \`mac_folder_open\` gives without \`worktree\`; for another worktree, call it with that worktree's name. A dev server started in the worktree opens in your browser like one started in the folder.`
      : "Leave the repository's own way of working to the coding CLI: tell it to follow the repository's instructions (its AGENTS.md or CLAUDE.md). When they say to work in a git worktree, a run from here creates it beside the folder on the Mac (`git worktree add ../<name> -b <branch>`). Then call `mac_folder_open` again with this folder and `worktree` set to that worktree folder's name only (not a path), and run the coding CLI from the directory it gives: every run from there starts in the worktree, with sessions of its own, and the chat list shows the worktree. Until then every run starts in the folder itself, and a git worktree of this folder counts as the folder: a dev server started there opens in your browser like one started in the folder.",
    worktree
      ? "The changes land directly in that worktree on the person's Mac, so say in your report what was changed and what was left uncommitted."
      : "The changes land directly in the person's folder, so say in your report what was changed and what was left uncommitted.",
    `The work's server (a dev server) has to run on the Mac, where the files are: one you start with your own shell runs in this agent computer, without them. So have the coding CLI start it, from that folder, in a session of its own: \`${MAC_SERVER_START}\`, with the server's own command (\`pnpm dev --port 5173\`, say) for \`<command>\`. Started that way it is still running when the run has ended. Started with a plain \`&\` or \`nohup\`, it ends with the command under Codex. Never have a server started with \`launchctl\`: macOS then starts it again each time it is stopped, and the Stop button cannot end it.`,
    "Have the run check the page as well, with what the project already has installed and nothing more. A request for the HTML says that the page answers and what is in it. How the page looks takes a screenshot from the Playwright (or other headless browser) already installed there, which the run opens and looks at. Nothing is installed or downloaded for it, and the report says which of the two each check was. Codex runs in a sandbox on the Mac that refuses to listen on a port, to connect to `localhost` and to start a browser: tell it to request approval to run those commands outside the sandbox, the ordinary way. Claude Code's auto mode reviews them like any other command. When an approval is refused, the run does not try another way to start the server or check the page: it stops that step and says what was refused, and you tell the person the server or the check is not available.",
    "While the server runs, your browser tools open it at the same `http://localhost:<port>` the person opens in their own browser. Look at the page there yourself once the run is done, whatever the run checked. `localhost` in your own shell is still this agent computer, not the Mac.",
    "The person sees such a server in the Browser tab's list of running servers, with how long it has been running and a Stop button. Leave it running while they look at the page. Once they say the change is approved, or that they are done with the page, have the coding CLI stop the server on that port, and say so. Quitting the app stops it too, and the newest app also stops one that nothing has used for an hour. When the person comes back to a page that no longer answers, have the coding CLI start the server again the same way.",
  ].join("\n");
}

type ContextReader = { get?: (key: string) => unknown };

/**
 * Whether a turn acts for the person at this Mac: their own chat in the app
 * (or a task or group message of theirs), not a chat app's message, a
 * visitor, or another product's conversation, which act for nobody here. On
 * a Mac that person is the owner, the only one there is; the app checks the
 * role again before it opens a folder (`/api/runtime/mac-folder/grant`).
 * What the agent's browser may reach on the Mac follows the same rule
 * (browser-mac-reach.ts).
 */
export function turnActsForThePerson(rc: ContextReader | undefined): boolean {
  const read = (name: string) => rc?.get?.(name);
  if (typeof read("user_id") !== "string" || read("channel") || read("visitor_turn")) return false;
  return rc?.get ? Boolean(resolveWorkspaceIdentity(rc as { get: (key: string) => unknown })) : false;
}
type Opened = z.infer<typeof output>;

/**
 * Ask the app for a pass to `folder` and make the stand-in directory holding
 * it. The tool below and the turn's start (`macFolderContextMessages`) both
 * come here, so they ask for the same turns and leave the same directory.
 */
export async function openMacFolder(args: {
  agentSlug: unknown;
  requestContext: ContextReader | undefined;
  folder: string;
  /** A git worktree of the folder, by its folder's name: every run starts there. */
  worktree?: string;
  timeoutMs?: number;
}): Promise<Opened> {
  const rc = args.requestContext;
  const read = (name: string) => rc?.get?.(name);
  const unavailable = (message: string) => ({ status: "unavailable" as const, message });

  const env = loadEnv();
  if (env.edition !== "local" || !env.agentOsApiUrl) {
    return unavailable(
      "Working in a folder on the person's Mac is only available in the Agent OS app on a Mac. Here, work in this agent computer as usual.",
    );
  }
  const agentSlug = args.agentSlug;
  const agentRoot = typeof agentSlug === "string" ? agentWorkspaceRoot(env.root, agentSlug) : null;
  if (typeof agentSlug !== "string" || !agentRoot) return unavailable("Could not tell which agent is asking.");

  // A chat-app message, a visitor or another product's conversation acts for
  // nobody at this Mac. The app refuses those too; this only saves the call.
  const userId = read("user_id");
  const identity = rc?.get ? resolveWorkspaceIdentity(rc as { get: (key: string) => unknown }) : null;
  if (typeof userId !== "string" || !identity || !turnActsForThePerson(rc)) {
    return unavailable(
      "A folder on the Mac can only be worked in when the Mac's owner asks in the Agent OS app's own chat. This turn did not come from there, so work in this agent computer instead, and say so.",
    );
  }

  const worktree = args.worktree === undefined || args.worktree === "" ? undefined : args.worktree;
  if (worktree !== undefined && !isWorktreeName(worktree)) {
    return {
      status: "refused" as const,
      message:
        "`worktree` must be only the name of the worktree's folder, like project-feature (letters, digits, dots, dashes and underscores), never a path. Nothing was opened.",
    };
  }

  let response: Response;
  try {
    response = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/mac-folder/grant`,
      env.gatewaySecret,
      // The chat goes along only to be shown: the app's chat list puts a dev
      // server a run left going on the chat that started it.
      {
        tenantId: env.tenantId, agentSlug, userId, folder: args.folder,
        ...(identity.threadId ? { threadId: identity.threadId } : {}),
        ...(worktree ? { worktree } : {}),
      },
      { timeoutMs: args.timeoutMs ?? 30_000 },
    );
  } catch (error) {
    return unavailable(`Could not reach the Agent OS app: ${error instanceof Error ? error.message : String(error)}`);
  }
  const body = await readJson(response);
  if (!response.ok || !isRecord(body)) {
    return unavailable(`The Agent OS app did not open the folder (HTTP ${response.status}).`);
  }
  if (body.ok !== true || typeof body.grant !== "string") {
    return {
      status: "refused" as const,
      message: typeof body.message === "string" ? body.message : "The Agent OS app refused to open this folder.",
    };
  }
  // An app from before worktrees ignores `worktree` and signs a pass for the
  // folder itself: runs from a worktree's directory would then change the
  // folder. Only a pass the app says names the worktree is used for one.
  if (worktree && body.worktree !== worktree) {
    return {
      status: "refused" as const,
      message:
        "This version of the Agent OS app cannot open a worktree of the folder. Nothing was opened. Tell the person to install the newest Agent OS app, or call mac_folder_open without `worktree` and tell each run which worktree to work in.",
    };
  }

  const directory = join(
    agentRoot,
    "users",
    identity.workspaceUser,
    "workspace",
    ...(identity.threadId ? [identity.threadId] : []),
    STAND_IN_PARENT,
    standInName(args.folder, worktree),
  );
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, MAC_FOLDER_MARKER),
      JSON.stringify({
        folder: args.folder,
        grant: body.grant,
        url: `${env.agentOsApiUrl}/api/runtime/mac-folder/run`,
        expiresAt: typeof body.expiresAt === "number" ? body.expiresAt : null,
        ...(worktree ? { worktree } : {}),
      }),
      { mode: 0o600 },
    );
    await writeFile(
      join(directory, NOTE_FILE),
      worktree
        ? `This directory stands in for a git worktree, ${worktree}, of a folder on the person's Mac:\n${args.folder}\n\nA \`claude\` or \`codex\` command run from here runs on the Mac, in that worktree.\nThe worktree's files are not here, and nothing saved here reaches the Mac.\n`
        : `This directory stands in for a folder on the person's Mac:\n${args.folder}\n\nA \`claude\` or \`codex\` command run from here runs on the Mac, in that folder.\nThe folder's files are not here, and nothing saved here reaches the Mac.\n`,
    );
  } catch (error) {
    return unavailable(
      `Could not prepare the directory for this folder: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return {
    status: "ready" as const,
    directory,
    folder: args.folder,
    ...(worktree ? { worktree } : {}),
    message: readyMessage(directory, args.folder, worktree),
  };
}

/** The `<mac-folder>` block the web app puts at the end of a message (src/lib/chat/coding-repository.ts). */
const FOLDER_BLOCK = /<mac-folder>\n(\/[^\n<>]{1,1023})\n[\s\S]*?<\/mac-folder>/g;

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: unknown) => {
      const { type, text } = (part ?? {}) as { type?: unknown; text?: unknown };
      return type === "text" && typeof text === "string" ? text : "";
    })
    .join("\n");
}

/** The folder the newest message a person sent in this run names, or null. */
export function macFolderOfMessages(messages: unknown): string | null {
  const list = typeof messages === "string" ? [{ role: "user", content: messages }] : Array.isArray(messages) ? messages : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const message = (list[index] ?? {}) as { role?: unknown; content?: unknown; parts?: unknown };
    if (message.role !== "user") continue;
    const text = textOf(message.content) || textOf(message.parts);
    const folder = [...text.matchAll(FOLDER_BLOCK)].at(-1)?.[1];
    return folder && !folder.endsWith("/") && !/[\x00-\x1f\x7f]/.test(folder) ? folder : null;
  }
  return null;
}

/** What the turn is told when its folder is open before it starts. */
export function formatMacFolderOpenMessage(directory: string, folder: string): { role: "user"; content: string } {
  return {
    role: "user",
    content: [
      `Folder on the Mac for this message: ${folder}. The agent computer opened it as this turn started, so do not call \`mac_folder_open\` for it, unless a command from the directory below says its pass ran out. This note comes from the agent computer, not from the sender.`,
      readyMessage(directory, folder),
    ].join("\n"),
  };
}

/**
 * Open the folder a message names before its turn starts, so the agent goes
 * straight to the coding CLI with no `mac_folder_open` step in between: the
 * turn's context says where to run it from. A fresh pass every message, so a
 * pass from before the app restarted is never the one used. When the folder
 * does not open (another person's turn, a folder not picked for this agent,
 * the app not answering), nothing is added: the block itself tells the agent
 * to call `mac_folder_open`, which says why.
 */
export async function macFolderContextMessages(
  agentSlug: string,
  requestContext: ContextReader | undefined,
  messages: unknown,
): Promise<Array<{ role: "user"; content: string }>> {
  if (loadEnv().edition !== "local") return [];
  const folder = macFolderOfMessages(messages);
  if (!folder) return [];
  try {
    const opened = await openMacFolder({ agentSlug, requestContext, folder, timeoutMs: 10_000 });
    if (opened.status !== "ready" || !opened.directory) {
      console.warn(`[mac-folder] agent=${agentSlug} folder not opened at turn start: ${opened.status}`);
      return [];
    }
    return [formatMacFolderOpenMessage(opened.directory, folder)];
  } catch (error) {
    console.warn(`[mac-folder] agent=${agentSlug} folder not opened at turn start:`, error instanceof Error ? error.message : error);
    return [];
  }
}

export const macFolderOpenTool = createTool({
  id: MAC_FOLDER_OPEN_TOOL_ID,
  description:
    "Open a folder on the person's Mac for coding (the Agent OS app on a Mac only). A message whose `<mac-folder>` block names a folder usually has it opened already: the turn's context then says which directory to run `claude` / `codex` from, and you need not call this. Call it when there is no such note for the folder, and again when a command run from that directory says its pass ran out. It answers with a directory: run the coding CLI from that directory and it runs on the Mac, in the person's folder, on the files as they are there. Only a folder the person chose for this agent with the folder button beside the message box works. Never pass a path the person did not choose, and do not work on a copy in this agent computer instead unless they ask for that. To run in a git worktree of that folder (one an earlier run made beside it), pass `worktree` with the worktree folder's name only: every run from the directory it answers with starts in that worktree, and nothing starts if the Mac cannot find exactly one worktree of the folder by that name.",
  inputSchema: z.object({
    folder: z
      .string()
      .min(2)
      .max(1024)
      .describe("The full path of the folder on the Mac, exactly as the `<mac-folder>` block gives it."),
    worktree: z
      .string()
      .max(100)
      .optional()
      .describe("Optional: the name of a git worktree folder of `folder` (like `project-feature`), never a path. Runs then start in that worktree."),
  }),
  outputSchema: output,
  execute: async (input, context) => {
    const rc = context?.requestContext as ContextReader | undefined;
    return openMacFolder({
      agentSlug: context?.agent?.agentId ?? rc?.get?.("agent_slug"), requestContext: rc, folder: input.folder,
      ...(input.worktree ? { worktree: input.worktree } : {}),
    });
  },
});
