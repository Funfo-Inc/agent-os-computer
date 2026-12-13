import { drivesCodingCli } from "@/lib/models/coding-cli-options";

export const CODING_REPOSITORY_TAG = "github-repository";
/** A folder on the person's own Mac, chosen in the Mac app (docs/mac-coding-folder.md). */
export const MAC_FOLDER_TAG = "mac-folder";

export function canPickCodingRepository(agent?: { tool_names?: readonly string[] | null } | null) {
  return drivesCodingCli(agent) && agent?.tool_names?.includes("github_pull_token") === true;
}

export function isGithubRepository(value: unknown): value is string {
  return typeof value === "string" &&
    /^[a-z\d][a-z\d_-]{0,99}\/(?!\.{1,2}$)[a-z\d._-]{1,100}$/i.test(value);
}

/**
 * A folder on the Mac as the Mac app hands it over: a full path with no
 * trailing slash, and nothing that could end its block in a message. A GitHub
 * name never starts with a slash, so one string holds either choice. Any agent
 * that drives a coding CLI can be given one, GitHub or not, in a window that
 * can pick it (`macCodingFoldersAvailable` in src/lib/mac-app.ts).
 */
export function isMacFolder(value: unknown): value is string {
  return typeof value === "string" && value.length > 1 && value.length <= 1024 &&
    value.startsWith("/") && !value.endsWith("/") && !/[\x00-\x1f\x7f<>]/.test(value);
}

/** What the person picked for a coding chat: a GitHub repository or a folder on their Mac. */
export function isCodingTarget(value: unknown): value is string {
  return isGithubRepository(value) || isMacFolder(value);
}

/** The folder's own name, which is what a person calls the project. */
export function macFolderName(folder: string): string {
  return folder.slice(folder.lastIndexOf("/") + 1) || folder;
}

export type RepositoryCursor = { page: number; installationPage: number };
export type RepositoryList = {
  repositories: string[];
  next: RepositoryCursor | null;
};

export function appendCodingRepository(message: string, repository: string | null, hasFiles: boolean) {
  if (!isCodingTarget(repository) || (!message.trim() && !hasFiles)) return message;
  if (isMacFolder(repository)) {
    const block = [
      `<${MAC_FOLDER_TAG}>`,
      repository,
      "The sender chose this folder on their Mac for this message. Run the coding CLI from the directory this turn's context names for it: the CLI then runs on the Mac, in this folder, on the files as they are there. If the context names no directory for this folder, call mac_folder_open with this path and run from the directory it gives you. Do not clone the repository into this agent computer, and do not use the git-workspace skill for this folder. Have the coding CLI follow the repository's own instructions (its AGENTS.md or CLAUDE.md), worktrees included: a git worktree of this folder that the CLI makes beside it on the Mac counts as this folder.",
      `</${MAC_FOLDER_TAG}>`,
    ].join("\n");
    return message ? `${message}\n\n${block}` : block;
  }
  const block = [
    `<${CODING_REPOSITORY_TAG}>`,
    repository,
    "The sender selected this GitHub repository for this message. For repository work, follow the git-workspace skill and use this thread’s worktree for this repository. Only resume a coding session that belongs to that worktree.",
    `</${CODING_REPOSITORY_TAG}>`,
  ].join("\n");
  return message ? `${message}\n\n${block}` : block;
}

/** Only the final block, where composeMessage put this choice, sets the next draft's default. */
export function messageCodingRepository(content: string | undefined): string | null {
  const text = content?.trimEnd();
  for (const [tag, valid] of [[CODING_REPOSITORY_TAG, isGithubRepository], [MAC_FOLDER_TAG, isMacFolder]] as const) {
    if (!text?.endsWith(`</${tag}>`)) continue;
    const start = `<${tag}>\n`;
    const i = text.lastIndexOf(start);
    if (i < 0) return null;
    const name = text.slice(i + start.length).split("\n", 1)[0];
    return valid(name) ? name : null;
  }
  return null;
}

/** Undefined lets a brand-new chat inherit the preference. An existing chat with no pick stays empty. */
export function threadCodingRepository(thread: {
  persisted?: boolean;
  fromDeepLink?: boolean;
  messages: readonly { role: string; body: string }[];
}): string | null | undefined {
  if (!thread.persisted && !thread.fromDeepLink && thread.messages.length === 0) return undefined;
  const last = thread.messages.findLast((message) =>
    message.role === "human" && !message.body.startsWith("<run-finished>"));
  return messageCodingRepository(last?.body);
}
