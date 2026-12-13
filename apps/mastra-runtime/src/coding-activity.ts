/**
 * What a coding CLI is doing, as steps a person can follow in the chat that
 * started the run. Two CLIs feed it: Claude Code
 * (`--output-format stream-json`) and Codex (`codex exec --json`).
 *
 * A step is one line: the text the CLI wrote, or the one thing a step is about
 * (the command, the file, the search, the tool's name). What never crosses
 * into chat: a tool's result or output, file contents and diffs, reasoning,
 * hooks, stderr, and anything a nested agent did. The CLI's raw events are
 * never forwarded: both put all of that in the same structured log.
 *
 * Step values are bounded and pass the secret masking a discussion's live
 * card uses (turn-activity.ts): a command line can carry a token. The CLI's
 * latest message is kept whole up to MAX_LAST_TEXT: when the run ends it is
 * the answer (a report, a table), and the agent woken by the run relays it.
 * Earlier messages are cut to MAX_TEXT once a newer one starts.
 */
import { activityPreview } from "./turn-activity.js";

export type CodingCli = "claude" | "codex";
export type CodingStepKind = "text" | "command" | "read" | "edit" | "search" | "web" | "tool" | "agent" | "todo" | "error";
export type CodingStep = {
  id: string;
  kind: CodingStepKind;
  /**
   * The message text, or what the step is about: the command, the first path,
   * the query or address, the tool's name, a subagent's short description,
   * "done/total" of a to-do list. Empty while the CLI has not said yet.
   */
  value: string;
  state?: "running" | "done" | "failed";
  /** Further paths of the same change, beyond the one in `value`. */
  more?: number;
  exitCode?: number;
};
export type CodingStepCounts = Partial<Record<Exclude<CodingStepKind, "text">, number>>;
export type CodingActivitySnapshot = {
  cli: CodingCli;
  status: "running" | "finished" | "failed" | "stopped";
  /** When the watch opened (ms since epoch): the live timer counts from here. */
  startedAt: number;
  /** When the process exited. */
  endedAt?: number;
  entries: CodingStep[];
  /** Steps by kind over the whole run, the ones dropped from `entries` included. `edit` counts files, each once. */
  counts: CodingStepCounts;
  /** How many entries were dropped from the front to keep the snapshot small. */
  earlier: number;
};

const MAX_LINE = 256 * 1024;
const MAX_ENTRIES = 80;
const MAX_TEXT = 2000;
const MAX_LAST_TEXT = 30_000;
const MAX_VALUE = 400;
const MAX_COMMAND = 1000;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

/** `/bin/zsh -lc 'npm test'` is how Codex reports `npm test`. */
export function unwrapShell(command: string): string {
  const trimmed = command.trim();
  const match = /^(?:\S*\/)?(?:bash|zsh|sh)\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(trimmed);
  if (!match) return trimmed;
  const inner = match[2]!;
  // One quoted argument, or it is not a wrapper: `bash -c 'a' && echo 'b'` is two commands.
  if (match[1] === "'") {
    const plain = inner.replace(/'\\''|'"'"'/g, "\u0000");
    return plain.includes("'") ? trimmed : plain.replace(/\u0000/g, "'");
  }
  return /(?<!\\)(?:\\\\)*"/.test(inner) ? trimmed : inner.replace(/\\(["\\$`])/g, "$1");
}

/** Which CLI a watched command line runs with a structured log, if either. */
export function codingCliOfCommand(command: string): CodingCli | null {
  if (/(?:^|[\s;&|(/])codex\s+exec\b/.test(command) && /\s--json(?:\s|$)/.test(command)) return "codex";
  if (/(?:^|[\s;&|(/])claude\s/.test(command) && /stream-json/.test(command)) return "claude";
  return null;
}

/** A session id as both CLIs print them: a UUID, or near enough to pass on as one word. */
export const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,99}$/;

const CLAUDE_RUN = /(?:^|[\s;&|(/])claude\s(?:[^;&|\n]*?\s)?(?:-p|--print)(?=[\s"'=]|$)/;
const CODEX_RUN = /(?:^|[\s;&|(/])codex\s(?:[^;&|\n]*?\s)?exec(?=[\s"'<]|$)/;

/**
 * Which CLI a command line starts a run of: `claude -p` / `claude --print`, or
 * `codex exec` (a resume too). `claude --version`, `codex login status` and
 * the like are not runs. A command that only mentions one by accident loses
 * nothing: it finishes inside the wait and its output comes back as usual
 * (coding-run-background.ts), and it leaves no session to remember
 * (coding-sessions.ts).
 */
export function codingRunOfCommand(command: string): CodingCli | null {
  if (CLAUDE_RUN.test(command)) return "claude";
  if (CODEX_RUN.test(command)) return "codex";
  return null;
}

/** Where in the command line the run starts, for the `cd` before it (coding-sessions.ts). */
export function codingRunIndex(command: string): number {
  const match = CLAUDE_RUN.exec(command) ?? CODEX_RUN.exec(command);
  return match ? match.index : -1;
}

function progress(items: unknown, done: (item: Record<string, unknown>) => boolean): string {
  if (!Array.isArray(items)) return "";
  const list = items.filter(record);
  return list.length ? `${list.filter(done).length}/${list.length}` : "";
}

const TRANSCRIPT_PREFIX: Record<Exclude<CodingStepKind, "text">, string> = {
  command: "$",
  read: "Read",
  edit: "Edited",
  search: "Searched",
  web: "Web",
  tool: "Tool",
  agent: "Subagent",
  todo: "To-do list",
  error: "Error",
};

export class CodingActivity {
  readonly snapshot: CodingActivitySnapshot;
  revision = 0;
  private cli: CodingCli | null;
  private partial = "";
  private skipping = false;
  private resultFailed = false;
  /** Claude Code's `result` line, as the agent woken by the run needs it: `session_id`, `is_error`, `permission_denials`. */
  private result = "";
  /** The CLI's own session id (Claude Code's `session_id`, Codex's `thread_id`): what `--resume` takes. */
  private cliSession = "";
  private cwd = "";
  private sequence = 0;
  private editedFiles = new Set<string>();
  // Claude Code: the message whose text is arriving as deltas.
  private messageId = "";
  private streamedText = false;

  /** With no `cli`, the first line of the log decides. */
  constructor(cli?: CodingCli | null, now = Date.now()) {
    this.cli = cli ?? null;
    this.snapshot = { cli: cli ?? "claude", status: "running", startedAt: now, entries: [], counts: {}, earlier: 0 };
  }

  push(chunk: string) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf("\n", start);
      const end = newline < 0 ? chunk.length : newline;
      if (end - start + this.partial.length > MAX_LINE) {
        this.partial = "";
        this.skipping = true;
      }
      if (!this.skipping) this.partial += chunk.slice(start, end);
      if (newline < 0) return;
      if (!this.skipping) this.line(this.partial);
      this.partial = "";
      this.skipping = false;
      start = newline + 1;
    }
  }

  finish(exitCode: number | null, stopped: boolean, now = Date.now()) {
    if (this.partial && !this.skipping) this.line(this.partial);
    this.partial = "";
    const status = stopped ? "stopped" : exitCode === 0 && !this.resultFailed ? "finished" : "failed";
    this.snapshot.status = status;
    this.snapshot.endedAt = now;
    // Nothing is running any more. A step the run ended on is not known to have failed.
    for (const entry of this.snapshot.entries) {
      if (entry.state !== "running") continue;
      if (status === "finished") entry.state = "done";
      else delete entry.state;
    }
    this.revision++;
  }

  private lastTextIndex(): number {
    const entries = this.snapshot.entries;
    for (let index = entries.length - 1; index >= 0; index--) if (entries[index]!.kind === "text") return index;
    return -1;
  }

  /** The session the run was in, to continue it with (coding-sessions.ts); empty until the CLI says. */
  sessionId(): string {
    return this.cliSession;
  }

  /** What the CLI said last, whole up to MAX_LAST_TEXT: its answer, once it has finished. */
  lastMessage(): string {
    return this.snapshot.entries[this.lastTextIndex()]?.value ?? "";
  }

  /**
   * The run as plain lines: what the agent reads when it is woken, and what a
   * chat keeps once the live steps are gone. Without its last message when
   * that goes whole beside it (`lastMessage`).
   */
  transcript({ withLastMessage = true }: { withLastMessage?: boolean } = {}): string {
    const skip = withLastMessage ? -1 : this.lastTextIndex();
    return this.snapshot.entries
      .map((entry, index) => {
        if (index === skip) return "";
        if (entry.kind === "text") return entry.value;
        const more = entry.more ? ` (+${entry.more} more)` : "";
        const exit = entry.kind === "command" && entry.exitCode ? ` (exit ${entry.exitCode})` : "";
        const failed = entry.state === "failed" && !exit ? " (failed)" : "";
        return `${TRANSCRIPT_PREFIX[entry.kind]} ${entry.value}${more}${exit}${failed}`.trimEnd();
      })
      .concat(this.result ? [`Result: ${this.result}`] : [])
      .filter(Boolean)
      .join("\n");
  }

  private put(step: CodingStep, append = false) {
    const entries = this.snapshot.entries;
    const old = entries.find((entry) => entry.id === step.id);
    let value: string;
    if (step.kind === "text") {
      value = clip((append ? old?.value ?? "" : "") + step.value, MAX_LAST_TEXT);
    } else {
      const max = step.kind === "command" ? MAX_COMMAND : MAX_VALUE;
      value = clip(activityPreview(step.value.slice(0, max * 2), "coding_cli", max * 2) ?? "", max);
    }
    if (!old) {
      if (step.kind === "text" && !value) return;
      // Only the newest message stays long: the snapshot is sent whole on every change.
      if (step.kind === "text") {
        for (const entry of entries) if (entry.kind === "text") entry.value = clip(entry.value, MAX_TEXT);
      }
      entries.push({ ...step, value });
      // Edits are counted by file (`edited`): one file changed five times is one file.
      if (step.kind !== "text" && step.kind !== "edit") this.snapshot.counts[step.kind] = (this.snapshot.counts[step.kind] ?? 0) + 1;
      if (entries.length > MAX_ENTRIES) {
        entries.shift();
        this.snapshot.earlier++;
      }
      this.revision++;
      return;
    }
    let changed = false;
    // A step is announced before its details arrive, and never loses them.
    if (value && old.value !== value) { old.value = value; changed = true; }
    // Finished stays finished: a late "running" for the same step changes nothing.
    if (step.state && step.state !== old.state && !(step.state === "running" && old.state)) { old.state = step.state; changed = true; }
    if (step.more !== undefined && step.more !== old.more) { old.more = step.more; changed = true; }
    if (step.exitCode !== undefined && step.exitCode !== old.exitCode) { old.exitCode = step.exitCode; changed = true; }
    if (changed) this.revision++;
  }

  private edited(paths: readonly string[]) {
    for (const path of paths) if (path && this.editedFiles.size < 10_000) this.editedFiles.add(path);
    if (this.editedFiles.size && this.snapshot.counts.edit !== this.editedFiles.size) {
      this.snapshot.counts.edit = this.editedFiles.size;
      this.revision++;
    }
  }

  private settle(id: string, state: "done" | "failed") {
    const entry = this.snapshot.entries.find((candidate) => candidate.id === id);
    if (!entry || entry.kind === "text" || entry.state === state) return;
    entry.state = state;
    this.revision++;
  }

  /** A path as the reader knows it: inside the folder the run works in, or its last few parts. */
  private path(path: string): string {
    if (this.cwd && path.startsWith(this.cwd + "/")) return path.slice(this.cwd.length + 1);
    const parts = path.split("/");
    return path.startsWith("/") && parts.length > 5 ? "…/" + parts.slice(-3).join("/") : path;
  }

  private line(line: string) {
    let item: unknown;
    try { item = JSON.parse(line); } catch { return; }
    if (!record(item) || typeof item.type !== "string") return;
    if (!this.cli) {
      this.cli = /^(?:thread|turn|item)\./.test(item.type) ? "codex" : "claude";
      if (this.snapshot.cli !== this.cli) {
        this.snapshot.cli = this.cli;
        this.revision++;
      }
    }
    if (this.cli === "codex") this.codexLine(item);
    else this.claudeLine(item);
  }

  // ── Claude Code ──────────────────────────────────────────────────────────

  private claudeTool(block: Record<string, unknown>) {
    if (block.type !== "tool_use" || typeof block.id !== "string") return;
    const name = typeof block.name === "string" ? block.name : "";
    const input = record(block.input) ? block.input : {};
    const text = (key: string) => (typeof input[key] === "string" ? (input[key] as string) : "");
    let kind: CodingStepKind = "tool";
    let value = name;
    switch (name) {
      case "Bash": kind = "command"; value = text("command"); break;
      case "Read": kind = "read"; value = this.path(text("file_path")); break;
      case "Edit": case "MultiEdit": case "Write": case "NotebookEdit":
        kind = "edit"; value = this.path(text("file_path") || text("notebook_path")); this.edited([value]); break;
      case "Glob": case "Grep": kind = "search"; value = text("pattern"); break;
      case "WebSearch": kind = "web"; value = text("query"); break;
      case "WebFetch": kind = "web"; value = text("url"); break;
      case "Agent": case "Task": kind = "agent"; value = text("description"); break;
      case "Skill": value = ["Skill", text("skill") || text("command")].filter(Boolean).join(": "); break;
      case "TodoWrite": kind = "todo"; value = progress(input.todos, (todo) => todo.status === "completed"); break;
      default:
        if (name.startsWith("mcp__")) {
          const [, server, ...tool] = name.split("__");
          value = [server, tool.join("__")].filter(Boolean).join(": ");
        }
    }
    this.put({ id: "tool-" + block.id.slice(0, 100), kind, value, state: "running" });
  }

  private claudeLine(item: Record<string, unknown>) {
    if (item.parent_tool_use_id || item.isReplay || item.isSidechain) return;
    if (typeof item.session_id === "string" && SESSION_ID.test(item.session_id)) this.cliSession = item.session_id;
    if (item.type === "result") {
      this.resultFailed = item.is_error === true;
      // The process may be gone by the time the agent reads it: the note carries this line instead.
      const denials = Array.isArray(item.permission_denials) ? item.permission_denials.filter(record) : [];
      const tools = [...new Set(denials.flatMap((denial) => (typeof denial.tool_name === "string" ? [denial.tool_name.slice(0, 100)] : [])))];
      this.result = [
        ...(typeof item.session_id === "string" ? [`session_id ${item.session_id.slice(0, 100)}`] : []),
        `is_error ${item.is_error === true}`,
        `permission_denials ${denials.length}${tools.length ? ` (${tools.slice(0, 5).join(", ")})` : ""}`,
      ].join(", ");
      return;
    }
    if (item.type === "system") {
      if (item.subtype === "init" && typeof item.cwd === "string") this.cwd = item.cwd.replace(/\/+$/, "");
      // A background task is the subagent a tool call started: one step, however often it reports.
      if (item.subtype === "task_started" && typeof item.task_id === "string") {
        const id = typeof item.tool_use_id === "string" ? "tool-" + item.tool_use_id.slice(0, 100) : "task-" + item.task_id.slice(0, 100);
        this.put({ id, kind: "agent", value: "", state: "running" });
      }
      return;
    }
    if (item.type === "user" && record(item.message) && Array.isArray(item.message.content)) {
      for (const block of item.message.content) {
        if (record(block) && block.type === "tool_result" && typeof block.tool_use_id === "string") {
          this.settle("tool-" + block.tool_use_id.slice(0, 100), block.is_error === true ? "failed" : "done");
        }
      }
      return;
    }
    if (item.type === "assistant" && record(item.message) && !item.error) {
      const message = item.message;
      if (!Array.isArray(message.content) || typeof message.id !== "string") return;
      for (const [index, block] of message.content.entries()) {
        if (!record(block)) continue;
        if (block.type === "text" && typeof block.text === "string" && !(this.streamedText && message.id === this.messageId)) {
          this.put({ id: message.id.slice(0, 100) + "-" + index, kind: "text", value: block.text });
        }
        this.claudeTool(block);
      }
      return;
    }
    if (item.type !== "stream_event" || !record(item.event)) return;
    const event = item.event;
    if (event.type === "message_start" && record(event.message) && typeof event.message.id === "string") {
      this.messageId = event.message.id.slice(0, 100);
      this.streamedText = false;
    } else if (event.type === "content_block_start" && record(event.content_block)) {
      // The step shows at once; what it is about arrives with the finished message.
      this.claudeTool({ ...event.content_block, input: undefined });
    } else if (event.type === "content_block_delta" && record(event.delta) && event.delta.type === "text_delta" &&
        typeof event.delta.text === "string" && this.messageId && Number.isInteger(event.index)) {
      this.streamedText = true;
      this.put({ id: this.messageId + "-" + event.index, kind: "text", value: event.delta.text }, true);
    }
  }

  // ── Codex ────────────────────────────────────────────────────────────────

  private codexLine(event: Record<string, unknown>) {
    if (event.type === "thread.started" && typeof event.thread_id === "string" && SESSION_ID.test(event.thread_id)) {
      this.cliSession = event.thread_id;
      return;
    }
    if (event.type === "turn.failed" || event.type === "error") {
      this.resultFailed = true;
      const source = event.type === "error" ? event : event.error;
      const message = record(source) && typeof source.message === "string" ? source.message : "";
      if (message) this.put({ id: "error-" + ++this.sequence, kind: "error", value: message });
      return;
    }
    if (event.type !== "item.started" && event.type !== "item.updated" && event.type !== "item.completed") return;
    const item = event.item;
    if (!record(item) || typeof item.id !== "string") return;
    const id = "item-" + item.id.slice(0, 100);
    const state = item.status === "failed" ? "failed" : event.type === "item.completed" || item.status === "completed" ? "done" : "running";
    switch (item.type) {
      case "agent_message":
        if (typeof item.text === "string") this.put({ id, kind: "text", value: item.text.trim() });
        return;
      case "command_execution":
        this.put({
          id, kind: "command", state,
          value: unwrapShell(typeof item.command === "string" ? item.command : ""),
          ...(typeof item.exit_code === "number" && { exitCode: item.exit_code }),
        });
        return;
      case "file_change": {
        const paths = Array.isArray(item.changes)
          ? item.changes.flatMap((change) => (record(change) && typeof change.path === "string" ? [change.path] : []))
          : [];
        this.put({ id, kind: "edit", state, value: this.path(paths[0] ?? ""), ...(paths.length > 1 && { more: paths.length - 1 }) });
        this.edited(paths);
        return;
      }
      case "mcp_tool_call":
        this.put({ id, kind: "tool", state, value: [item.server, item.tool].filter((part) => typeof part === "string" && part).join(": ") });
        return;
      case "web_search":
        this.put({ id, kind: "web", state, value: typeof item.query === "string" ? item.query : "" });
        return;
      case "todo_list":
        this.put({ id, kind: "todo", value: progress(item.items, (todo) => todo.completed === true) });
        return;
      case "error":
        // A notice inside the run (a retry, a warning): shown, and not the run's verdict.
        if (typeof item.message === "string") this.put({ id, kind: "error", value: item.message });
        return;
      // "reasoning" stays on the agent computer.
    }
  }
}
