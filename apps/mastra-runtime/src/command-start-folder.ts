/**
 * A command's working folder (`cwd`), looked at before the command starts.
 *
 * A process cannot start in a folder that does not exist: the system refuses
 * before the command's first word runs, so `mkdir -p site && …` given
 * `cwd: site` never gets to make `site`. Node reports that as
 * `spawn <program> ENOENT`, naming the program the sandbox starts
 * ("spawn bwrap ENOENT", "spawn /usr/bin/setpriv ENOENT"), which reads as if
 * the sandbox itself were missing. Seen 2026-12-08 on a Mac: Codex Ada's first
 * run in a new chat named its new folder as `cwd` and made it in the same
 * command. The start failed, was tried again in the foreground
 * (coding-run-background.ts), failed the same way, and only Ada's next
 * command got the run going.
 *
 * So each way a command starts (sandbox-exec-limit.ts, uid-isolation.ts)
 * first looks at the folder it will start in, worked out exactly as that
 * start works it out, and refuses with a message that says what is wrong and
 * what to do instead. Nothing is created for the agent: a folder made on its
 * behalf would hide a mistyped path, start a long run in an empty folder, and
 * be made by the server, outside the command sandbox.
 *
 * The check only explains a start that would fail anyway; the start itself
 * still decides. A folder removed between the check and the start fails as it
 * did before, with the system's message. The sandbox's own folder is never
 * refused: the sandbox makes it as it starts (Mastra's `ensureRunning`, and
 * `ensureAgentOwnership` in uid-isolation.ts).
 */
import { statSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";

/** Thrown in place of the system's error for a command whose working folder cannot be used. */
export class StartFolderError extends Error {
  readonly folder: string;

  constructor(folder: string, message: string) {
    super(message);
    this.name = "StartFolderError";
    this.folder = folder;
  }
}

/**
 * The folder a sandbox command starts in, worked out as the sandbox's process
 * manager does (`LocalProcessManager.spawn` in @mastra/core): no `cwd` is the
 * working directory; an absolute one is used as given; a relative one is used
 * as the server resolves it when that lands in the working directory, and is
 * otherwise taken under the working directory.
 */
export function sandboxStartFolder(cwd: string | undefined, workingDirectory: string): string {
  if (!cwd) return workingDirectory;
  if (isAbsolute(cwd)) return cwd;
  const root = resolve(workingDirectory);
  const asGiven = resolve(cwd);
  return asGiven === root || asGiven.startsWith(`${root}${sep}`) ? asGiven : resolve(workingDirectory, cwd);
}

/**
 * Why a command cannot start in `folder`, as a message for the agent, or null
 * when nothing stands in the way that this can see. `ownFolder` is the
 * sandbox's own folder, which is never refused.
 */
export function startFolderProblem(folder: string, ownFolder: string): string | null {
  if (resolve(folder) === resolve(ownFolder)) return null;
  let isFolder: boolean;
  try {
    // `stat`, not `lstat`: a link to a folder is a folder to start in.
    isFolder = statSync(folder).isDirectory();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // ENOTDIR: a part of the path on the way is a file.
    if (code === "ENOENT" || code === "ENOTDIR") {
      return (
        `The command did not start: its working folder ${folder} does not exist. Nothing ran. ` +
        "A command cannot make the folder it starts in. Create the folder first with a command of its own (`mkdir -p`), " +
        "or leave `cwd` out and go into the folder inside the command (`mkdir -p site && cd site && …`)."
      );
    }
    return `The command did not start: its working folder ${folder} could not be opened (${code ?? "unknown error"}). Nothing ran.`;
  }
  if (isFolder) return null;
  return (
    `The command did not start: ${folder}, given as its working folder, is a file, not a folder. Nothing ran. ` +
    "Give a folder as `cwd`, or leave `cwd` out."
  );
}

/** The error to throw for a command that cannot start in `folder`, or null when it can. */
export function startFolderRefusal(folder: string, ownFolder: string): StartFolderError | null {
  const problem = startFolderProblem(folder, ownFolder);
  return problem ? new StartFolderError(folder, problem) : null;
}
