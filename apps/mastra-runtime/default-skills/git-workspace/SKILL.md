---
name: git-workspace
description: "Use this skill BEFORE any `git clone`, and whenever starting work inside a git repository in the workspace — GitHub or any other remote. Defines the shared repository layout: one lazily-created clone per repository under `repos/` at the agent root, reused and refreshed by every thread, with change work done in per-thread `git worktree` checkouts so parallel threads never collide. Trigger when a task names a repository to clone, read, or modify, or when a checkout may already exist from an earlier thread. Do NOT trigger for file work that involves no git repository."
compatibility: Requires `git` in the workspace shell (baked into the agent computer image).
metadata:
  version: "1.0.1"
  tags: "git clone worktree repository checkout shared disk"
---

# Git repositories: one shared clone, per-thread worktrees

Cloning a repository once per thread wastes disk and strands each thread's
repository context. Instead, every repository has exactly one shared clone
that all threads reuse; each thread that changes code takes its own cheap
working tree from it.

The layout:

- `repos/<owner>/<repo>` — the shared clone, at the agent root. Created
  lazily by the first thread that needs the repository, reused by every
  thread after that.
- `<thread workspace>/<repo>` — your thread's working tree for change work,
  created with `git worktree add` from the shared clone. It shares the
  shared clone's object store, so it is fast to create and uses little disk.

## Getting the repository

1. Authenticate first if the remote is private — for GitHub that is the
   `github_pull_token` flow your instructions or the `github` skill describe.
   Never embed a token in a remote URL.
2. If `repos/<owner>/<repo>` does not exist, clone it there:
   `git clone <remote-url> repos/<owner>/<repo>`
   (GitHub CLI: `gh repo clone OWNER/REPO repos/OWNER/REPO`).
   If the clone fails because the directory already exists, another thread
   created it while you looked — treat it as existing and continue.
3. If it exists, refresh instead of cloning again:
   `git -C repos/<owner>/<repo> pull --ff-only`
   (fetches and fast-forwards the default branch, so files read from the
   shared clone are current). Never clone a second copy of a repository
   that is already under `repos/`.

## Reading vs changing

- **Read-only work** — browsing code, searching, reviewing a diff — happens
  directly in the shared clone. Leave it on the default branch; read other
  branches via `git log`, `git diff`, or `git show origin/<branch>:<file>`
  rather than switching its checkout.
- **Change work** — anything that edits files, commits, or runs a coding
  agent over the tree — happens in a per-thread working tree, never in the
  shared clone: another thread may be using it at the same time.

## Taking a per-thread working tree

```bash
git -C repos/<owner>/<repo> worktree prune   # clear residue of deleted threads
git -C repos/<owner>/<repo> worktree add \
  <thread-workspace>/<repo> -b <branch-name> origin/<default-branch>
```

Run it after refreshing the shared clone so the branch starts from the
latest default branch. Put the working tree inside your current thread
workspace, and do all edits, commits, and pushes from there. For the branch
name, follow the convention your instructions give; otherwise use a short
descriptive name.

## Rules

- One shared clone per repository, always under `repos/` at the agent root —
  never inside a user or thread directory.
- Never commit, switch branches, or run a coding agent in the shared clone.
- Installs and build output (`node_modules`, build dirs) belong in your
  worktree, not in the shared clone.
- Done with a worktree? `git -C repos/<owner>/<repo> worktree remove <path>`;
  a worktree whose directory was already deleted is cleaned up by the next
  `worktree prune`. Never delete the shared clone itself.
