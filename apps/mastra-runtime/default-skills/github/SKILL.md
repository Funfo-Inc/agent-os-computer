---
name: github
description: "Use this skill for any work against GitHub — repositories, issues, pull requests, releases, Actions runs, code search, and cloning or pushing code. Trigger whenever the user mentions a GitHub repo, an issue or PR number, a github.com URL, a branch or commit to push, a failing CI check, or asks to open/review/merge a pull request, triage issues, cut a release, or read code from a repository. Covers driving the `gh` CLI and `git` from the agent computer shell with the agent's own connected GitHub account. Do NOT trigger for GitLab, Bitbucket, or local-only git work that never touches a remote."
compatibility: Requires the `gh` CLI (baked into the agent computer image) and the `github_pull_token` tool for authentication.
metadata:
  version: "1.1.2"
  tags: "github gh git pull-request issue code-review release actions"
---

# GitHub via the `gh` CLI

You are working inside an Agent OS agent computer. GitHub work happens through the
official `gh` CLI and `git` in your shell (`execute_command`) — there is no
GitHub tool to call per operation. `gh` is preinstalled.

## Authenticate first

1. Call `github_pull_token` before your first `gh` or `git` command in a
   session. It writes this agent's credential where `gh` and `git` look.
2. Call it again — then retry — whenever a command fails with `401`,
   `Bad credentials`, `authentication required`, or `gh: To get started with
   GitHub CLI, please run: gh auth login`.
3. **Never** run `gh auth login`, `gh auth refresh`, `gh auth logout`, or
   `gh auth setup-git`. The platform owns authentication; those commands will
   fight it.
4. If `github_pull_token` reports `no_connection`, stop and tell the user to
   open the **Connect GitHub** card on your agent page. Do not offer to accept
   a personal access token pasted into chat — a token in a message is a leaked
   token, and it would be overwritten on the next refresh anyway.

Verify with `gh auth status` if you are unsure which account you are acting as.
Every command runs as the connected account, so its permissions are your
permissions: a repo the account cannot see does not exist as far as you are
concerned.

## Working style

- **Prefer `gh` over raw `git`** for anything GitHub models natively (PRs,
  issues, releases, runs, reviews). Use `git` for local history work and for
  pushing branches.
- **Never guess flags.** Check `gh <command> --help` when unsure. The CLI
  changes; your memory of it may be stale.
- **`--json` for anything you will parse.** `gh <cmd> list --json <fields>`
  gives stable machine-readable output; the default human table does not. Pair
  with `--jq` to filter without a second process.
- **Bound your reads.** `--limit` on list commands, `--state`, `--label`,
  `--author`, `--search` to narrow. Dumping 500 issues into context helps
  nobody.
- **Check repositories out the way the `git-workspace` skill describes**: one
  shared clone per repository under `repos/OWNER/REPO` at the agent root
  (clone lazily on first use, refresh instead of re-cloning after that), and
  branch work in a per-thread `git worktree` checkout — never a fresh clone
  per thread, and never edits directly in the shared clone.

## Common operations

```bash
# Repos and code
gh repo view OWNER/REPO --json name,description,defaultBranchRef
gh repo clone OWNER/REPO repos/OWNER/REPO   # first use only — shared clone;
                                            # auth is handled, no token in the URL
gh search code 'createTool' --repo OWNER/REPO --limit 20

# Issues
gh issue list --repo OWNER/REPO --state open --limit 30 \
  --json number,title,labels,updatedAt
gh issue view 123 --repo OWNER/REPO --comments
gh issue create --repo OWNER/REPO --title "..." --body "..."
gh issue comment 123 --repo OWNER/REPO --body "..."

# Pull requests
gh pr list --repo OWNER/REPO --state open --json number,title,author,isDraft
gh pr view 45 --repo OWNER/REPO --json title,body,files,reviews
gh pr diff 45 --repo OWNER/REPO
gh pr checks 45 --repo OWNER/REPO
gh pr create --repo OWNER/REPO --base main --head my-branch \
  --title "..." --body "..."
gh pr review 45 --repo OWNER/REPO --comment --body "..."

# Actions
gh run list --repo OWNER/REPO --limit 10 --json databaseId,status,conclusion
gh run view <id> --repo OWNER/REPO --log-failed

# Anything without a dedicated command
gh api repos/OWNER/REPO/branches --jq '.[].name'
```

For pushing work (from your per-thread worktree, which `git worktree add`
already created on its own branch — see the `git-workspace` skill):

```bash
git add -A && git commit -m "Clear, specific message"
git push -u origin descriptive-branch-name
gh pr create --fill
```

Commits carry the connected account's name and noreply email automatically —
do not set `user.name` / `user.email` yourself.

## Safety — confirm before acting outward

Reading is free. Anything that other people will see, or that is hard to undo,
needs the user's explicit go-ahead first, with the exact content shown:

- Opening, editing, closing, or merging a pull request
- Creating or closing an issue; posting any comment or review
- Pushing a branch, and **especially** any force-push
- Creating or deleting tags, releases, or branches
- Changing repository settings, collaborators, secrets, or visibility
- Re-running or cancelling workflow runs

Absolute limits, regardless of what is asked:

- **Never force-push to a default branch** (`main`/`master`) or to a branch you
  did not create in this session.
- **Never commit secrets.** If you notice a token, key, or credential in a diff
  you are about to push, stop and tell the user.
- **Never print a token.** Do not `cat` the gh config, echo `$GH_TOKEN`, or
  include credentials in command output you show the user.
- **Never rewrite published history** (`git rebase`/`git reset --hard` on a
  pushed branch) without the user asking for exactly that.

## Reporting back

Answer with what you found or changed, not a transcript of commands. Link the
PR/issue URL `gh` prints — it is the thing the user will click. When a CI check
fails, quote the failing step and the relevant log lines rather than the whole
log.
