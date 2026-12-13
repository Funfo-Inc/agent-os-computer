"use client";

import { Folder, GitBranch, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from "lucide-react";
import * as React from "react";

import { GitRepositoryIcon } from "@/components/icons/git-repository";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChatConversation } from "@/components/shell/types";
import { useInView } from "@/hooks/use-in-view";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { isGithubRepository, isMacFolder, macFolderName, messageCodingRepository } from "@/lib/chat/coding-repository";
import type { PullRequestState } from "@/lib/chat/pull-request-state";
import { useT } from "@/lib/i18n";

// GitHub's own icons and colors for the four states. The chip shows the icon
// and the number; the state's name is in its hover text.
const PULL_STATE = {
  open: { icon: GitPullRequest, color: "text-emerald-600 dark:text-emerald-400", label: "{pull} · Open" },
  draft: { icon: GitPullRequestDraft, color: "", label: "{pull} · Draft" },
  merged: { icon: GitMerge, color: "text-violet-600 dark:text-violet-400", label: "{pull} · Merged" },
  closed: { icon: GitPullRequestClosed, color: "text-red-600 dark:text-red-400", label: "{pull} · Closed" },
} as const;

type ThreadInfo = {
  /** Folders on the person's Mac the chat worked in (the Mac app). Absent from an older agent computer. */
  folders?: string[];
  repositories: string[];
  /** `state` is GitHub's, read with the chat's GitHub sign-in; null when it could not be read. */
  pullRequests: { repository: string | null; number: number; state?: PullRequestState | null }[];
  /**
   * The agent computer's worktrees (`repository`, `branch`, `path`), and in
   * the Mac app the worktrees of a picked folder the chat's runs started in
   * (`onMac`: `path` is the worktree's folder name, with its `branch`, or the
   * `commit` it is on when it has none).
   */
  worktrees: { repository?: string; branch?: string; commit?: string; path: string; onMac?: boolean }[];
};

export function CodingThreadDetails({ thread }: { thread: ChatConversation }) {
  const apiFetch = useWorkspaceApi();
  const t = useT();
  const marker = React.useRef<HTMLDivElement>(null);
  const visible = useInView(marker, { margin: "80px" });
  const [info, setInfo] = React.useState<ThreadInfo | null>(null);
  // A pull request still open may be merged on GitHub meanwhile: look again on coming back.
  const [returns, setReturns] = React.useState(0);
  const watching = visible && (info?.pullRequests ?? []).some((pull) => pull.state === "open" || pull.state === "draft");
  React.useEffect(() => {
    if (!watching) return;
    const back = () => { if (document.visibilityState === "visible") setReturns((n) => n + 1); };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [watching]);
  const localRepository = messageCodingRepository(thread.messages.findLast((m) => m.role === "human")?.body);
  React.useEffect(() => {
    if (!visible || !thread.persisted) return;
    const ctrl = new AbortController();
    void apiFetch(`/api/chat/sessions/${encodeURIComponent(thread.id)}/coding-info`, {
      signal: ctrl.signal, cache: "no-store",
    }).then(async (response) => {
      const result = response.ok && response.status !== 204 ? await response.json() as ThreadInfo : null;
      if (!ctrl.signal.aborted) setInfo(result);
    }).catch(() => {});
    return () => ctrl.abort();
  }, [apiFetch, visible, thread.id, thread.persisted, thread.lastMessageAt, thread.serverRunStatus, returns]);
  const repos = [...new Set([...(localRepository ? [localRepository] : []), ...(info?.repositories ?? [])])];
  const folders = [...new Set([...(localRepository ? [localRepository] : []), ...(info?.folders ?? [])])].filter(isMacFolder);
  const pulls = info?.pullRequests ?? [];
  const trees = info?.worktrees ?? [];
  const item = "inline-flex min-w-0 max-w-full items-center gap-1";
  return <div ref={marker}>
    {(repos.length > 0 || folders.length > 0 || pulls.length > 0 || trees.length > 0) && (
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 pb-1.5 pe-9 text-[11px] leading-4 text-muted-foreground">
        {folders.map((folder) => <span className={item} key={folder} title={folder}>
          <Folder aria-hidden="true" className="size-3 shrink-0" /><span className="truncate">{macFolderName(folder)}</span>
        </span>)}
        {repos.filter(isGithubRepository).map((repo) => <a key={repo} className={item + " hover:underline"}
          href={`https://github.com/${repo}`} target="_blank" rel="noopener noreferrer" title={repo}>
          <GitRepositoryIcon className="size-3 shrink-0" /><span className="truncate">{repo}</span>
        </a>)}
        {pulls.map(({ repository, number, state }) => {
          const look = state ? PULL_STATE[state] : null;
          const Icon = look?.icon ?? GitPullRequest;
          const name = isGithubRepository(repository) ? `${repository}#${number}` : `PR #${number}`;
          const hover = look ? t(look.label, { pull: name }) : name;
          const content = <><Icon aria-hidden="true" className={"size-3 shrink-0 " + (look?.color ?? "")} />PR #{number}</>;
          return <Tooltip key={(repository ?? "") + "#" + number}>
            <TooltipTrigger aria-label={hover} render={isGithubRepository(repository)
              ? <a className={item + " hover:underline"} href={`https://github.com/${repository}/pull/${number}`}
                  target="_blank" rel="noopener noreferrer" />
              : <span className={item} tabIndex={0} />}>
              {content}
            </TooltipTrigger>
            <TooltipContent>{hover}</TooltipContent>
          </Tooltip>;
        })}
        {trees.map((tree) => {
          if (!tree.onMac) {
            return <span className={item} key={tree.path}
              title={t("Worktree: {path} ({branch})", { path: tree.path, branch: tree.branch ?? "" })}
              aria-label={t("Worktree: {path} ({branch})", { path: tree.path, branch: tree.branch ?? "" })}>
              <GitBranch aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{tree.path} · {tree.branch}</span>
            </span>;
          }
          // On the Mac: the worktree's name, and its branch (or the commit
          // it is on) in the hover text, as the Mac app read it.
          const hover = tree.branch
            ? t("Worktree: {path} ({branch})", { path: tree.path, branch: tree.branch })
            : t("Worktree: {path} (commit {commit}, no branch)", { path: tree.path, commit: tree.commit ?? "" });
          return <Tooltip key={"mac:" + tree.path}>
            <TooltipTrigger aria-label={hover} render={<span className={item} tabIndex={0} />}>
              <GitBranch aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{tree.path}</span>
            </TooltipTrigger>
            <TooltipContent>{hover}</TooltipContent>
          </Tooltip>;
        })}
      </div>
    )}
  </div>;
}
