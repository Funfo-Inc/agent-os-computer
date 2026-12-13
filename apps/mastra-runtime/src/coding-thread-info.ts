import { createClient, type Client } from "@libsql/client";
import { opendir, realpath } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { Hono } from "hono";

import type { RuntimeState } from "./agents.js";
import { sanitizeWorkspaceSegment, type RuntimeEnv } from "./config.js";
import { agentWorkspaceRoot, openWorkspaceFile } from "./workspace-path-guard.js";

const REPO = /^[a-z\d][a-z\d_-]{0,99}\/(?!\.{1,2}$)[a-z\d._-]{1,100}$/i;
// These two-segment GitHub links occur in sign-in and setup chats too.
const GITHUB_PAGES = new Set(["apps", "orgs", "users", "login", "settings", "marketplace", "features", "topics", "collections", "sponsors", "organizations", "enterprise", "enterprises"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Worktree = { repository: string; path: string; branch: string };
type PullRequest = { repository: string | null; number: number };

export function summarizeCodingThread(texts: string[], worktrees: Worktree[]) {
  // A folder on the person's Mac the chat worked in (the Mac app), as the message's block names it.
  const folders = new Set<string>();
  const repositories = new Set<string>();
  const pulls = new Map<string, PullRequest>();
  const numbers = new Set<number>();
  for (const text of texts) {
    const selected = text.match(/<github-repository>\s*([^\s<>]+)\s/);
    if (selected && REPO.test(selected[1]!)) repositories.add(selected[1]!);
    const folder = text.match(/<mac-folder>\n(\/[^\n<>]{1,1023})\n/)?.[1];
    if (folder && !folder.endsWith("/")) folders.add(folder);
    for (const match of text.matchAll(/https:\/\/github\.com\/([\w-]+\/[\w.-]+)(?:\/pull\/([1-9]\d{0,9})\b)?/gi)) {
      const repo = match[1]!.replace(/\.$/, "").replace(/\.git$/, "");
      if (!REPO.test(repo) || GITHUB_PAGES.has(repo.split("/")[0]!.toLowerCase())) continue;
      repositories.add(repo);
      if (match[2]) {
        const number = Number(match[2]);
        pulls.set(`${repo.toLowerCase()}#${number}`, { repository: repo, number });
      }
    }
    for (const match of text.matchAll(/(?:^|[\s(`])([\w-]+\/[\w.-]+)#([1-9]\d{0,9})\b/g)) {
      const repo = match[1]!;
      if (!REPO.test(repo)) continue;
      const number = Number(match[2]);
      repositories.add(repo);
      pulls.set(`${repo.toLowerCase()}#${number}`, { repository: repo, number });
    }
    for (const match of text.matchAll(/(?:\bPR|pull request|プルリクエスト|拉取请求)\s*#?\s*([1-9]\d{0,9})\b/gi)) {
      numbers.add(Number(match[1]));
    }
  }
  for (const tree of worktrees) repositories.add(tree.repository);
  for (const { number } of pulls.values()) numbers.delete(number);
  const pullRequests = [...pulls.values(), ...[...numbers].map((number) => ({ repository: null, number }))];
  return {
    folders: [...folders].slice(0, 6),
    repositories: [...repositories].slice(0, 6),
    pullRequests: pullRequests.slice(0, 6),
    worktrees,
  };
}

/** Inspect the checkout's Git metadata without running git or following a repository-supplied command. */
export async function threadWorktrees(root: string, slug: string, person: string, threadId: string): Promise<Worktree[]> {
  const agentRoot = agentWorkspaceRoot(root, slug);
  if (!agentRoot || !UUID.test(threadId) || !person || person === "." || person === "..") return [];
  const folder = join("users", sanitizeWorkspaceSegment(person, "anonymous"), "workspace", threadId);
  const absolute = join(agentRoot, folder);
  const realAgent = await realpath(agentRoot).catch(() => null);
  if (!realAgent || await realpath(absolute).catch(() => null) !== join(realAgent, folder)) return [];

  async function read(path: string, confinedTo: string) {
    const opened = await openWorkspaceFile(root, slug, path, { confinedTo });
    if (!opened.ok) return "";
    try {
      if (opened.file.info.size > 4096n) return "";
      const buffer = Buffer.alloc(4096);
      const { bytesRead } = await opened.file.handle.read(buffer, 0, buffer.length, 0);
      return buffer.toString("utf8", 0, bytesRead).trim();
    } finally {
      await opened.file.handle.close();
    }
  }

  const result: Worktree[] = [];
  const dir = await opendir(absolute).catch(() => null);
  if (!dir) return [];
  let count = 0;
  for await (const entry of dir) {
    if (++count > 200 || result.length >= 6) break;
    if (!entry.isDirectory()) continue;
    const checkout = join(folder, entry.name);
    const marker = await read(join(checkout, ".git"), folder);
    if (!marker.startsWith("gitdir: ")) continue;
    const resolved = resolve(agentRoot, checkout, marker.slice(8));
    const gitdir = relative(agentRoot, resolved);
    const match = /^repos\/([^/]+\/[^/]+)\/\.git\/worktrees\/[\w.-]+$/.exec(gitdir);
    if (!match || !REPO.test(match[1]!) || await realpath(resolved).catch(() => null) !== join(realAgent, gitdir)) continue;
    // Git's backlink proves the registration belongs to THIS checkout.
    const back = await read(join(gitdir, "gitdir"), gitdir);
    if (!back || resolve(resolved, back) !== join(agentRoot, checkout, ".git")) continue;
    const head = await read(join(gitdir, "HEAD"), gitdir);
    const branch = head.match(/^ref: refs\/heads\/([^\s\x00-\x1f]{1,255})$/)?.[1]
      ?? (/^[a-f0-9]{40,64}$/.test(head) ? head.slice(0, 8) : null);
    if (branch) result.push({ repository: match[1]!, path: entry.name, branch });
  }
  return result;
}

/**
 * The note the agent computer adds to the chat when a background command ends
 * (`PROCESS_FOLLOW_UP_TAG` in the web app's `slash-command-templates.ts`). It
 * is stored as a user message, but it quotes the command's output: a coding
 * CLI's steps and last message, with every link and example the CLI met on
 * the way (`git connect https://github.com/acme/landing.git`). The agent's
 * own reply reports what came of the run, the pull request link included.
 */
const RUN_FINISHED = "<run-finished>";

/**
 * Return visible message text only. Attachments, tool output, reasoning and the
 * run-finished notes that quote a command's output never enter the process.
 */
export async function threadReferenceText(db: Client, id: string, resource: string) {
  const { rows } = await db.execute({
    sql: `WITH recent AS MATERIALIZED (
      SELECT content FROM mastra_messages
      WHERE thread_id = ? AND "resourceId" = ? AND role IN ('user', 'assistant', 'signal')
      ORDER BY "createdAt" DESC, rowid DESC LIMIT 64
    )
    SELECT substr(part.value ->> '$.text', 1, 12000) AS text FROM recent,
      json_each(CASE WHEN length(content) <= 262144 AND json_valid(content) THEN content ELSE '{}' END, '$.parts') part
    WHERE part.type = 'object' AND part.value ->> '$.type' = 'text'
      AND substr(ltrim(part.value ->> '$.text', char(32, 9, 10, 13)), 1, ?) IS NOT ?
    LIMIT 96`,
    args: [id, resource, RUN_FINISHED.length, RUN_FINISHED],
  });
  return rows.flatMap(({ text }) => typeof text === "string" ? [text] : []);
}

export function codingThreadRoutes(env: RuntimeEnv, state: RuntimeState) {
  const app = new Hono();
  app.post("/", async (c) => {
    const body = await c.req.json().catch(() => null);
    const { threadId, resourceId, agentSlug, workspacePerson, title } = body ?? {};
    if (!UUID.test(threadId) || !UUID.test(resourceId) || typeof agentSlug !== "string") {
      return c.json({ error: "Invalid thread" }, 400);
    }
    const agent = state.rows.find((row) => row.slug === agentSlug);
    if (!agent?.tool_names?.some((name) => name === "claude_code_pull_token" || name === "codex_pull_token")) {
      return c.json({ error: "Not a coding agent" }, 404);
    }
    const db = createClient({ url: `file:${env.root}/data/mastra.db` });
    try {
      const [texts, worktrees] = await Promise.all([
        threadReferenceText(db, threadId, resourceId),
        typeof workspacePerson === "string" ? threadWorktrees(env.root, agentSlug, workspacePerson, threadId) : [],
      ]);
      if (typeof title === "string") texts.push(title.slice(0, 200));
      return c.json(summarizeCodingThread(texts, worktrees));
    } finally {
      db.close();
    }
  });
  return app;
}
