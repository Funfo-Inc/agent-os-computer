/**
 * Version history for Project Pages: one git repository per Project, recording
 * every save with the person or agent who made it (docs/project-page-history.md).
 *
 * The repository lives OUTSIDE the bundle, under `<root>/data/project-history/
 * <projectId>.git`, with the bundle as its work tree. Agents reach a bundle
 * through a symlink and their file tools are contained to their own root, so
 * they can read and edit Pages but never see or rewrite the history of them —
 * and the OKF walker never meets a `.git` directory.
 *
 * Who wrote a commit is carried in its author, because that is what `git log`
 * and `git blame` both hand back without a second lookup:
 *
 *   person  → `wei@example.com <wei@example.com>`
 *   agent   → `researcher <researcher@agent.invalid>`
 *   system  → `baseline <baseline@system.invalid>` (the snapshot history starts from)
 *
 * The subject names the change: `create|update|delete <path>`,
 * `restore <sha> <path>`, `adopt <n> files` (a sweep of edits that bypassed the
 * write path), or `baseline`.
 *
 * Saves are grouped: an autosaving editor or an agent working through a page
 * saves many times a minute, and a timeline of every keystroke burst says
 * nothing. A save by the same author to the same single page within
 * COALESCE_MS of the previous one amends that commit instead of adding one, so
 * a version is "one sitting" — the author date keeps when it started, the
 * committer date moves to the last save.
 *
 * Best-effort by contract, like authorship: the store calls in after the file
 * is written, and a failure here costs the version, never the write.
 */

import { execFile } from "node:child_process";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** A save within this long of the same author's previous save to the same
 * page joins that version rather than starting a new one. */
export const COALESCE_MS = 10 * 60_000;

/** Largest file `show`/`blame` will hand back — a Page is prose, and git's
 * output for a runaway file should not take the process with it. */
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

const AGENT_DOMAIN = "agent.invalid";
const USER_DOMAIN = "user.invalid";
const SYSTEM_DOMAIN = "system.invalid";

/** Version Markdown and HTML Pages, minus the generated OKF files. Assets are
 * bytes (images, reports) that would bloat the repository for no reading
 * value. Patterns without a slash match at any depth, like RESERVED_FILES. */
const EXCLUDE = ["*", "!*/", "!*.md", "!/pages/**/*.[hH][tT][mM]", "!/pages/**/*.[hH][tT][mM][lL]", "index.md", "log.md", ""].join("\n");

export type HistoryActorKind = "user" | "agent" | "system";

export type HistoryVerb = "create" | "update" | "delete" | "restore" | "adopt" | "baseline";

export type HistoryAuthor = { actor: string; actorKind: "user" | "agent" };

export type PageVersion = {
  rev: string;
  actor: string;
  actorKind: HistoryActorKind;
  verb: HistoryVerb;
  /** When this version's first save happened (author date). */
  startedAt: string;
  /** When its last save happened (committer date). */
  at: string;
  additions: number;
  deletions: number;
  /** For a restore: the version it brought back. */
  restoredFrom?: string;
};

/** One page touched by one version — what `activity` lists. */
export type PageChange = PageVersion & { path: string };

export type BlameLine = { text: string; rev: string };

export type PageBlame = {
  /** The page's body lines (frontmatter excluded), each with the version that
   * last changed it. */
  lines: BlameLine[];
  /** Every version a line points at, keyed by rev. */
  versions: Record<string, PageVersion>;
};

const SHA_RE = /^[0-9a-f]{7,40}$/;
const PROJECT_ID_RE = /^[A-Za-z0-9_-]+$/;

/** How many restores-of-restores `blame` follows back to a line's author. */
const MAX_RESTORE_HOPS = 8;

type BlameCommit = { name: string; email: string; authorTime: string; commitTime: string; subject: string };

function isNoChange(err: unknown): boolean {
  return (err as { code?: unknown }).code === 1;
}

function authorEmail(author: HistoryAuthor): string {
  const local = author.actor.replace(/[^A-Za-z0-9._+-]/g, "_") || "unknown";
  if (author.actorKind === "agent") return `${local}@${AGENT_DOMAIN}`;
  return author.actor.includes("@") && !/[<>\s]/.test(author.actor)
    ? author.actor
    : `${local}@${USER_DOMAIN}`;
}

/** Git strips `<>` and newlines from names; do it first so what we read back
 * is exactly what we wrote. */
function authorName(actor: string): string {
  return actor.replace(/[<>\r\n]/g, "").trim() || "unknown";
}

export function actorKindFromEmail(email: string): HistoryActorKind {
  const domain = email.split("@").pop()?.toLowerCase();
  if (domain === AGENT_DOMAIN) return "agent";
  if (domain === SYSTEM_DOMAIN) return "system";
  return "user";
}

/** `verb rest…` → the verb, plus the source rev for a restore. */
export function parseSubject(subject: string): { verb: HistoryVerb; restoredFrom?: string } {
  const [word, second] = subject.split(" ");
  switch (word) {
    case "create":
    case "update":
    case "delete":
    case "adopt":
    case "baseline":
      return { verb: word };
    case "restore":
      return { verb: "restore", restoredFrom: second && SHA_RE.test(second) ? second : undefined };
    default:
      return { verb: "update" };
  }
}

function toIso(epochSeconds: string): string {
  const n = Number(epochSeconds);
  return Number.isFinite(n) ? new Date(n * 1000).toISOString() : "";
}

/** Index of the first body line in a Page's lines: after a leading `---` …
 * `---` frontmatter block when there is one, else 0. Mirrors FRONTMATTER_RE in
 * okf.ts closely enough for files the write path produced. */
export function bodyStartLine(lines: string[]): number {
  if (lines[0]?.replace(/\r$/, "") !== "---") return 0;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i]?.replace(/\r$/, "") === "---") return i + 1;
  }
  return 0;
}

export class ProjectHistory {
  /** Per-project init, so concurrent first callers share one `git init`. */
  private initialized = new Map<string, Promise<boolean>>();

  constructor(private readonly root: string) {}

  gitDir(projectId: string): string {
    return join(this.root, "data", "project-history", `${projectId}.git`);
  }

  private workTree(projectId: string): string {
    return join(this.root, "projects", projectId);
  }

  private async git(
    projectId: string,
    args: string[],
    extraEnv: Record<string, string> = {},
  ): Promise<string> {
    const { stdout } = await execFileAsync(
      "git",
      [
        "-c", "core.quotePath=false",
        "-c", "core.hooksPath=/dev/null",
        "-c", "commit.gpgSign=false",
        "-c", "core.autocrlf=false",
        ...args,
      ],
      {
        cwd: this.workTree(projectId),
        maxBuffer: MAX_OUTPUT_BYTES,
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: this.root,
          GIT_DIR: this.gitDir(projectId),
          GIT_WORK_TREE: this.workTree(projectId),
          // Nothing from the machine or an agent's credential lane leaks in.
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_TERMINAL_PROMPT: "0",
          GIT_COMMITTER_NAME: "Agent OS",
          GIT_COMMITTER_EMAIL: `history@${SYSTEM_DOMAIN}`,
          ...extraEnv,
        },
      },
    );
    return stdout;
  }

  /** Does this project have a history yet? */
  async exists(projectId: string): Promise<boolean> {
    if (!PROJECT_ID_RE.test(projectId)) return false;
    try {
      await stat(join(this.gitDir(projectId), "HEAD"));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Create the repository on first use, with a baseline commit of the Pages
   * already in the bundle — history starts from what is there, and lines from
   * before it are attributed to the baseline rather than to whoever touches
   * the page next. Call BEFORE writing, so the baseline is the old state.
   * Returns false when history is unavailable (bad id, no git).
   */
  ensure(projectId: string): Promise<boolean> {
    if (!PROJECT_ID_RE.test(projectId)) return Promise.resolve(false);
    let pending = this.initialized.get(projectId);
    if (!pending) {
      pending = this.init(projectId).catch(() => {
        this.initialized.delete(projectId);
        return false;
      });
      this.initialized.set(projectId, pending);
    }
    return pending;
  }

  private async init(projectId: string): Promise<boolean> {
    if (await this.exists(projectId)) {
      // Refresh the managed rules on pre-HTML repositories as well.
      await writeFile(join(this.gitDir(projectId), "info", "exclude"), EXCLUDE, "utf8");
      return true;
    }
    await mkdir(this.workTree(projectId), { recursive: true });
    await mkdir(join(this.root, "data", "project-history"), { recursive: true });
    await this.git(projectId, ["init", "-q", "--initial-branch=main"]);
    await mkdir(join(this.gitDir(projectId), "info"), { recursive: true });
    await writeFile(join(this.gitDir(projectId), "info", "exclude"), EXCLUDE, "utf8");
    await this.git(projectId, ["add", "-A"]);
    await this.git(
      projectId,
      ["commit", "-q", "--no-verify", "--allow-empty", "-m", "baseline"],
      {
        GIT_AUTHOR_NAME: "baseline",
        GIT_AUTHOR_EMAIL: `baseline@${SYSTEM_DOMAIN}`,
      },
    );
    return true;
  }

  /**
   * Record the current on-disk state of one page as a version by `author`.
   * Returns the new HEAD, or null when the page did not actually change.
   * Callers serialize per project (the store's write chain).
   */
  async commitPath(
    projectId: string,
    path: string,
    author: HistoryAuthor,
    verb: "create" | "update" | "delete" | "restore",
    opts: { restoredFrom?: string; now?: Date } = {},
  ): Promise<string | null> {
    if (!(await this.ensure(projectId))) return null;
    const onDisk = await stat(join(this.workTree(projectId), path)).then(
      () => true,
      () => false,
    );
    if (onDisk) {
      await this.git(projectId, ["add", "--", path]);
    } else {
      await this.git(projectId, ["rm", "-q", "--cached", "--ignore-unmatch", "--", path]);
    }
    try {
      await this.git(projectId, ["diff", "--cached", "--quiet", "HEAD", "--", path]);
      return null; // staged == HEAD: nothing to record
    } catch (err) {
      if (!isNoChange(err)) throw err;
    }

    const name = authorName(author.actor);
    const email = authorEmail(author);
    const now = opts.now ?? new Date();
    const date = `${Math.floor(now.getTime() / 1000)} +0000`;
    const env = {
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    };

    if (verb !== "restore" && verb !== "delete" && (await this.canCoalesce(projectId, path, name, email, now))) {
      // `--amend` without `--reset-author` keeps the author date: the version
      // still says when the sitting began. Drop GIT_AUTHOR_DATE so it isn't
      // overridden. `--allow-empty` covers a sitting that ends where it began.
      const { GIT_AUTHOR_DATE: _ignored, ...amendEnv } = env;
      await this.git(
        projectId,
        ["commit", "-q", "--no-verify", "--amend", "--no-edit", "--allow-empty", "--", path],
        amendEnv,
      );
    } else {
      const subject =
        verb === "restore" && opts.restoredFrom
          ? `restore ${opts.restoredFrom} ${path}`
          : `${verb} ${path}`;
      await this.git(projectId, ["commit", "-q", "--no-verify", "-m", subject, "--", path], env);
    }
    return (await this.git(projectId, ["rev-parse", "HEAD"])).trim();
  }

  /** Is HEAD this author's recent create/update of exactly this page? */
  private async canCoalesce(
    projectId: string,
    path: string,
    name: string,
    email: string,
    now: Date,
  ): Promise<boolean> {
    const head = (
      await this.git(projectId, ["log", "-1", "--format=%an%x00%ae%x00%ct%x00%s"])
    ).replace(/\n$/, "");
    const [headName, headEmail, headTime, subject = ""] = head.split("\0");
    if (headName !== name || headEmail !== email) return false;
    const { verb } = parseSubject(subject);
    if (verb !== "create" && verb !== "update") return false;
    if (now.getTime() - Number(headTime) * 1000 > COALESCE_MS) return false;
    const touched = (
      await this.git(projectId, ["diff-tree", "--root", "--no-commit-id", "--name-only", "-z", "-r", "HEAD"])
    )
      .split("\0")
      .filter(Boolean);
    return touched.length === 1 && touched[0] === path;
  }

  /**
   * Commit whatever changed in the bundle without going through the write path
   * (a shell `cat >`, a script) as one `adopt` version by `filesystem`. The
   * person or agent behind it left no trace, so this is the honest name.
   * Returns the changed paths.
   */
  async sweep(projectId: string, author: HistoryAuthor): Promise<string[]> {
    if (!(await this.exists(projectId))) return [];
    await this.git(projectId, ["add", "-A"]);
    const changed = (await this.git(projectId, ["diff", "--cached", "--name-only", "-z", "HEAD"]))
      .split("\0")
      .filter(Boolean);
    if (changed.length === 0) return [];
    const date = `${Math.floor(Date.now() / 1000)} +0000`;
    await this.git(
      projectId,
      [
        "commit", "-q", "--no-verify", "-m",
        `adopt ${changed.length} ${changed.length === 1 ? "file" : "files"}`,
      ],
      {
        GIT_AUTHOR_NAME: authorName(author.actor),
        GIT_AUTHOR_EMAIL: authorEmail(author),
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      },
    );
    return changed;
  }

  /** The versions of one page, newest first. */
  async log(
    projectId: string,
    path: string,
    opts: { limit: number; skip: number },
  ): Promise<PageVersion[]> {
    if (!(await this.exists(projectId))) return [];
    let out: string;
    try {
      out = await this.git(projectId, [
        "log",
        `--max-count=${opts.limit}`,
        `--skip=${opts.skip}`,
        "--format=%x1e%H%x1f%an%x1f%ae%x1f%at%x1f%ct%x1f%s",
        "--numstat",
        "HEAD",
        "--",
        path,
      ]);
    } catch {
      return []; // e.g. an empty repository
    }
    const versions: PageVersion[] = [];
    for (const chunk of out.split("\x1e")) {
      if (!chunk.trim()) continue;
      const [header = "", ...rest] = chunk.split("\n");
      const [rev = "", name = "", email = "", authorTime = "", commitTime = "", subject = ""] =
        header.split("\x1f");
      let additions = 0;
      let deletions = 0;
      for (const line of rest) {
        const [add, del] = line.split("\t");
        if (add === undefined || del === undefined) continue;
        additions += Number(add) || 0;
        deletions += Number(del) || 0;
      }
      versions.push({
        rev,
        actor: name,
        actorKind: actorKindFromEmail(email),
        ...parseSubject(subject),
        startedAt: toIso(authorTime),
        at: toIso(commitTime),
        additions,
        deletions,
      });
    }
    return versions;
  }

  /**
   * Every version across the whole Project (or one page) committed inside a
   * time window, newest first — one entry per page a version touched. The
   * window is on the committer date, when a sitting's last save landed, so a
   * sitting that began before `since` but was still saving inside it counts.
   * The baseline is where the record starts, not a change, and is left out.
   * `more` is true when the window holds more than `limit` versions.
   */
  async activity(
    projectId: string,
    opts: { since: Date; until: Date; limit: number; path?: string },
  ): Promise<{ changes: PageChange[]; more: boolean }> {
    if (!(await this.exists(projectId))) return { changes: [], more: false };
    // Git reads `@<seconds>` as a raw time only from 100000000 (1973) on and
    // guesses at anything smaller: a start that early is no bound at all, and
    // a window that ENDS that early holds nothing.
    const RAW_TIME_FLOOR = 100_000_000;
    const since = Math.floor(opts.since.getTime() / 1000);
    const until = Math.floor(opts.until.getTime() / 1000);
    if (until < RAW_TIME_FLOOR) return { changes: [], more: false };
    let out: string;
    try {
      out = await this.git(projectId, [
        "log",
        // One extra to tell whether there is more (a baseline in range is the
        // oldest commit, so it can only ever be that extra one).
        `--max-count=${opts.limit + 1}`,
        ...(since >= RAW_TIME_FLOOR ? [`--since=@${since}`] : []),
        `--until=@${until}`,
        "--no-renames",
        "--format=%x1e%H%x1f%an%x1f%ae%x1f%at%x1f%ct%x1f%s",
        "--numstat",
        "HEAD",
        ...(opts.path ? ["--", opts.path] : []),
      ]);
    } catch {
      return { changes: [], more: false }; // e.g. an empty repository
    }
    const versions: PageChange[][] = [];
    for (const chunk of out.split("\x1e")) {
      if (!chunk.trim()) continue;
      const [header = "", ...rest] = chunk.split("\n");
      const [rev = "", name = "", email = "", authorTime = "", commitTime = "", subject = ""] =
        header.split("\x1f");
      const parsed = parseSubject(subject);
      if (parsed.verb === "baseline") continue;
      const pages: PageChange[] = [];
      for (const line of rest) {
        const [add, del, ...pathParts] = line.split("\t");
        const path = pathParts.join("\t");
        if (add === undefined || del === undefined || !path) continue;
        pages.push({
          rev,
          path,
          actor: name,
          actorKind: actorKindFromEmail(email),
          ...parsed,
          startedAt: toIso(authorTime),
          at: toIso(commitTime),
          additions: Number(add) || 0,
          deletions: Number(del) || 0,
        });
      }
      if (pages.length > 0) versions.push(pages);
    }
    return { changes: versions.slice(0, opts.limit).flat(), more: versions.length > opts.limit };
  }

  /** When this Project's record begins (its first commit, the baseline). */
  async startedAt(projectId: string): Promise<string | null> {
    if (!(await this.exists(projectId))) return null;
    try {
      const out = await this.git(projectId, ["log", "--max-parents=0", "--format=%ct", "HEAD"]);
      const first = out.split("\n").filter(Boolean).pop();
      return first ? toIso(first) : null;
    } catch {
      return null;
    }
  }

  /**
   * What one version changed in one page, as unified-diff hunks (`@@` headers,
   * `-` before, `+` after, `context` unchanged lines around each change) with
   * git's file headers stripped. Null when the version did not touch the page.
   */
  async diff(projectId: string, rev: string, path: string, opts: { context: number }): Promise<string | null> {
    if (!SHA_RE.test(rev) || !(await this.exists(projectId))) return null;
    let out: string;
    try {
      out = await this.git(projectId, [
        "show",
        "--format=",
        "--no-color",
        "--no-ext-diff",
        "--no-renames",
        `--unified=${opts.context}`,
        rev,
        "--",
        path,
      ]);
    } catch {
      return null;
    }
    const first = out.indexOf("\n@@");
    if (first === -1) return out.startsWith("@@") ? out : null;
    return out
      .slice(first + 1)
      .split("\n")
      .filter((line) => !line.startsWith("\\ No newline"))
      .join("\n")
      .trimEnd();
  }

  /** One version's metadata, as `log` would describe it. */
  async version(projectId: string, rev: string, path: string): Promise<PageVersion | null> {
    if (!SHA_RE.test(rev) || !(await this.exists(projectId))) return null;
    try {
      const out = await this.git(projectId, [
        "log", "-1", "--format=%H%x1f%an%x1f%ae%x1f%at%x1f%ct%x1f%s", "--numstat", rev, "--", path,
      ]);
      const [header = "", ...rest] = out.split("\n");
      const [full = "", name = "", email = "", authorTime = "", commitTime = "", subject = ""] =
        header.split("\x1f");
      if (!full.startsWith(rev)) return null; // rev didn't touch this page
      let additions = 0;
      let deletions = 0;
      for (const line of rest) {
        const [add, del] = line.split("\t");
        if (add === undefined || del === undefined) continue;
        additions += Number(add) || 0;
        deletions += Number(del) || 0;
      }
      return {
        rev: full,
        actor: name,
        actorKind: actorKindFromEmail(email),
        ...parseSubject(subject),
        startedAt: toIso(authorTime),
        at: toIso(commitTime),
        additions,
        deletions,
      };
    } catch {
      return null;
    }
  }

  /** A page's raw file content at `rev`, or null when it did not exist there. */
  async read(projectId: string, rev: string, path: string): Promise<string | null> {
    if (!SHA_RE.test(rev) || !(await this.exists(projectId))) return null;
    try {
      return await this.git(projectId, ["cat-file", "blob", `${rev}:${path}`]);
    } catch {
      return null;
    }
  }

  /** The version of `path` before `rev`, or null at the start of its history. */
  async previous(projectId: string, rev: string, path: string): Promise<string | null> {
    if (!SHA_RE.test(rev) || !(await this.exists(projectId))) return null;
    try {
      const revs = (
        await this.git(projectId, ["rev-list", "--max-count=2", rev, "--", path])
      )
        .split("\n")
        .filter(Boolean);
      return revs.find((r) => !r.startsWith(rev)) ?? null;
    } catch {
      return null;
    }
  }

  /** `git blame --porcelain <rev>`: per line, the commit that last changed it
   * and the line's number in that commit. Commit details land in `commits`. */
  private async blameAt(
    projectId: string,
    rev: string,
    path: string,
    commits: Map<string, BlameCommit>,
  ): Promise<{ text: string; rev: string; origLine: number }[] | null> {
    let out: string;
    try {
      out = await this.git(projectId, ["blame", "--porcelain", rev, "--", path]);
    } catch {
      return null; // not at that rev (deleted, or never committed)
    }
    const lines: { text: string; rev: string; origLine: number }[] = [];
    let current = "";
    let origLine = 0;
    for (const line of out.split("\n")) {
      if (line.startsWith("\t")) {
        lines.push({ text: line.slice(1), rev: current, origLine });
        continue;
      }
      const header = /^([0-9a-f]{40}) (\d+) \d+/.exec(line);
      if (header) {
        current = header[1]!;
        origLine = Number(header[2]);
        if (!commits.has(current)) {
          commits.set(current, { name: "", email: "", authorTime: "", commitTime: "", subject: "" });
        }
        continue;
      }
      const info = commits.get(current);
      if (!info) continue;
      const space = line.indexOf(" ");
      const key = space === -1 ? line : line.slice(0, space);
      const value = space === -1 ? "" : line.slice(space + 1);
      if (key === "author") info.name = value;
      else if (key === "author-mail") info.email = value.replace(/^<|>$/g, "");
      else if (key === "author-time") info.authorTime = value;
      else if (key === "committer-time") info.commitTime = value;
      else if (key === "summary") info.subject = value;
    }
    return lines;
  }

  /**
   * Who wrote each body line of the page as of HEAD.
   *
   * Plain blame credits a restore with every line it brought back, so
   * restoring a page would make the restorer its author. A restore writes the
   * old version's bytes exactly, so line N of the restore commit IS line N of
   * the version it restored — follow it there and take that line's author,
   * through chains of restores (bounded).
   */
  async blame(projectId: string, path: string): Promise<PageBlame | null> {
    if (!(await this.exists(projectId))) return null;
    const commits = new Map<string, BlameCommit>();
    const head = await this.blameAt(projectId, "HEAD", path, commits);
    if (!head) return null;

    const sourceBlames = new Map<string, Awaited<ReturnType<ProjectHistory["blameAt"]>>>();
    const all: BlameLine[] = [];
    for (const line of head) {
      let { rev, origLine } = line;
      for (let hop = 0; hop < MAX_RESTORE_HOPS; hop += 1) {
        const { verb, restoredFrom } = parseSubject(commits.get(rev)?.subject ?? "");
        if (verb !== "restore" || !restoredFrom) break;
        if (!sourceBlames.has(restoredFrom)) {
          sourceBlames.set(restoredFrom, await this.blameAt(projectId, restoredFrom, path, commits));
        }
        const origin = sourceBlames.get(restoredFrom)?.[origLine - 1];
        if (!origin) break;
        rev = origin.rev;
        origLine = origin.origLine;
      }
      all.push({ text: line.text, rev });
    }

    const start = bodyStartLine(all.map((l) => l.text));
    const lines = all.slice(start);
    const versions: Record<string, PageVersion> = {};
    for (const { rev } of lines) {
      if (versions[rev]) continue;
      const info = commits.get(rev);
      if (!info) continue;
      versions[rev] = {
        rev,
        actor: info.name,
        actorKind: actorKindFromEmail(info.email),
        ...parseSubject(info.subject),
        startedAt: toIso(info.authorTime),
        at: toIso(info.commitTime),
        additions: 0,
        deletions: 0,
      };
    }
    return { lines, versions };
  }

  /** Remove a project's history with the project. */
  async destroy(projectId: string): Promise<void> {
    if (!PROJECT_ID_RE.test(projectId)) return;
    this.initialized.delete(projectId);
    await rm(this.gitDir(projectId), { recursive: true, force: true });
  }
}

const historyCache = new Map<string, ProjectHistory>();

/** One history service per runtime root, like the index store. */
export function getProjectHistory(root: string): ProjectHistory {
  let history = historyCache.get(root);
  if (!history) {
    history = new ProjectHistory(root);
    historyCache.set(root, history);
  }
  return history;
}
