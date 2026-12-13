// How a coding CLI run reads in chat: the rows of its card and the words on
// them. Server-free and React-free so it can be tested; coding-activity-card.tsx
// draws what this returns.
//
// The shape follows T3 Code's timeline: one line per step, said as what
// happened ("Read src/slug.ts"), several steps in a row summed up as one line
// ("Ran 2 commands · Read 3 files") that opens into the list, and only the
// newest step shown while the run is still working.

import type {
  CodingActivitySnapshot,
  CodingStep,
  CodingStepCounts,
  CodingStepKind,
} from "../../../apps/mastra-runtime/src/coding-activity";
import type { CodingCli } from "./claude-activity-completion";

export type { CodingStep, CodingStepCounts, CodingStepKind };
export type Translate = (key: string, vars?: Record<string, string | number>) => string;
type CountedKind = Exclude<CodingStepKind, "text">;

export type ActivityView = {
  /** Null from an agent computer older than 0.341.0, which showed Claude Code only. */
  cli: CodingCli | null;
  status: CodingActivitySnapshot["status"];
  startedAt: number | null;
  endedAt: number | null;
  entries: CodingStep[];
  counts: CodingStepCounts;
  earlier: number;
};

const STATUSES = new Set(["running", "finished", "failed", "stopped"]);
const KINDS = new Set<string>(["text", "command", "read", "edit", "search", "web", "tool", "agent", "todo", "error"]);
// Before 0.341.0 a step was only one of these labels, with no detail.
const LEGACY_ACTIONS: Record<string, CountedKind> = {
  "Reading files": "read",
  "Finding files": "search",
  "Searching files": "search",
  "Editing files": "edit",
  "Writing files": "edit",
  "Running a command": "command",
  "Searching the web": "web",
  "Reading a web page": "web",
  "Running a subagent": "agent",
  "Running a skill": "tool",
  "Using a tool": "tool",
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stepOf(raw: unknown): CodingStep | null {
  if (!record(raw) || typeof raw.id !== "string" || typeof raw.value !== "string") return null;
  if (raw.kind === "action") return { id: raw.id, kind: LEGACY_ACTIONS[raw.value] ?? "tool", value: "" };
  if (typeof raw.kind !== "string" || !KINDS.has(raw.kind)) return null;
  return {
    id: raw.id,
    kind: raw.kind as CodingStepKind,
    value: raw.value,
    ...((raw.state === "running" || raw.state === "done" || raw.state === "failed") && { state: raw.state }),
    ...(typeof raw.more === "number" && raw.more > 0 && { more: raw.more }),
    ...(typeof raw.exitCode === "number" && { exitCode: raw.exitCode }),
  };
}

export function countSteps(steps: readonly CodingStep[]): CodingStepCounts {
  const counts: CodingStepCounts = {};
  for (const step of steps) {
    if (step.kind !== "text") counts[step.kind] = (counts[step.kind] ?? 0) + 1;
  }
  return counts;
}

/** A snapshot from any agent computer version, in today's shape. Null when it is not one. */
export function activityViewOf(raw: unknown): ActivityView | null {
  if (!record(raw) || typeof raw.status !== "string" || !STATUSES.has(raw.status) || !Array.isArray(raw.entries)) return null;
  const entries = raw.entries.flatMap((entry) => stepOf(entry) ?? []);
  const time = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);
  return {
    cli: raw.cli === "claude" || raw.cli === "codex" ? raw.cli : null,
    status: raw.status as ActivityView["status"],
    startedAt: time(raw.startedAt),
    endedAt: time(raw.endedAt),
    entries,
    counts: record(raw.counts) ? (raw.counts as CodingStepCounts) : countSteps(entries),
    earlier: typeof raw.earlier === "number" && raw.earlier > 0 ? raw.earlier : 0,
  };
}

export type ActivityRow =
  | { type: "text"; id: string; text: string }
  /** One step, or several in a row. `live`: the run is on this row right now. */
  | { type: "steps"; id: string; steps: CodingStep[]; live: boolean };

/** Text the CLI wrote, and between it the steps it took, grouped. An error never hides in a group. */
export function rowsOf(entries: readonly CodingStep[], running: boolean): ActivityRow[] {
  const rows: ActivityRow[] = [];
  for (const step of entries) {
    if (step.kind === "text") {
      if (step.value.trim()) rows.push({ type: "text", id: step.id, text: step.value });
      continue;
    }
    const last = rows.at(-1);
    if (step.kind !== "error" && last?.type === "steps" && last.steps.at(-1)?.kind !== "error") last.steps.push(step);
    else rows.push({ type: "steps", id: step.id, steps: [step], live: false });
  }
  const last = rows.at(-1);
  if (running && last?.type === "steps") last.live = true;
  return rows;
}

/** The step a working run is on: one still running if there is one, else the newest. */
export function liveStep(steps: readonly CodingStep[]): CodingStep | undefined {
  return steps.findLast((step) => step.state === "running") ?? steps.at(-1);
}

const SUMMARY_ORDER: CountedKind[] = ["command", "edit", "read", "search", "web", "agent", "tool", "todo", "error"];
const CLAUSES: Record<CountedKind, [one: string, many: string]> = {
  command: ["Ran 1 command", "Ran {count} commands"],
  edit: ["Changed 1 file", "Changed {count} files"],
  read: ["Read 1 file", "Read {count} files"],
  search: ["Searched once", "Searched {count} times"],
  web: ["Used the web once", "Used the web {count} times"],
  agent: ["Ran 1 subagent", "Ran {count} subagents"],
  tool: ["Used 1 tool", "Used {count} tools"],
  todo: ["Updated the to-do list", "Updated the to-do list"],
  error: ["1 error", "{count} errors"],
};

/** Files, not edits: one change can touch several, and one file can be changed several times. */
export function countsForSummary(steps: readonly CodingStep[]): CodingStepCounts {
  const counts = countSteps(steps);
  const edits = steps.filter((step) => step.kind === "edit");
  const files = new Set(edits.map((step) => step.value || step.id)).size + edits.reduce((sum, step) => sum + (step.more ?? 0), 0);
  if (files) counts.edit = files;
  return counts;
}

/** "Ran 2 commands · Read 3 files · 4 more steps": the two that matter most, then the rest as a number. */
export function summaryOf(counts: CodingStepCounts, t: Translate, max = 2): string {
  const kinds = SUMMARY_ORDER.filter((kind) => (counts[kind] ?? 0) > 0);
  const parts = kinds.slice(0, max).map((kind) => {
    const count = counts[kind]!;
    return count === 1 ? t(CLAUSES[kind][0]) : t(CLAUSES[kind][1], { count });
  });
  const rest = kinds.slice(max).reduce((sum, kind) => sum + counts[kind]!, 0);
  if (rest) parts.push(rest === 1 ? t("1 more step") : t("{count} more steps", { count: rest }));
  return parts.join(" · ");
}

function firstLine(text: string): string {
  const line = text.trim().split("\n", 1)[0] ?? "";
  return line.length < text.trim().length ? line + " …" : line;
}

/** One step as one line, in the tense of its state. With no detail yet, it says only what kind of step it is. */
export function stepLabel(step: CodingStep, t: Translate): string {
  const value = step.value.trim();
  const running = step.state === "running";
  switch (step.kind) {
    case "command":
      if (!value) return t("Running a command");
      return running ? t("Running {command}", { command: firstLine(value) }) : firstLine(value);
    case "read":
      return value ? t(running ? "Reading {path}" : "Read {path}", { path: value }) : t("Reading files");
    case "edit":
      if (!value) return t("Editing files");
      if (step.more) return t(running ? "Editing {path} and {count} more" : "Edited {path} and {count} more", { path: value, count: step.more });
      return t(running ? "Editing {path}" : "Edited {path}", { path: value });
    case "search":
      return value ? t(running ? "Searching for {query}" : "Searched for {query}", { query: value }) : t("Searching files");
    case "web":
      if (!value) return t("Searching the web");
      return /^https?:\/\//i.test(value)
        ? t(running ? "Reading {url}" : "Read {url}", { url: value })
        : t(running ? "Searching the web for {query}" : "Searched the web for {query}", { query: value });
    case "agent":
      return value ? t("Subagent: {task}", { task: value }) : t("Running a subagent");
    case "tool":
      return value ? t(running ? "Using {tool}" : "Used {tool}", { tool: value }) : t("Using a tool");
    case "todo":
      return value ? t("To-do list: {progress} done", { progress: value }) : t("Updated the to-do list");
    default:
      return value;
  }
}

/** A command worth opening: more than its one line shows, or it failed with a code to report. */
export function hasStepDetail(step: CodingStep): boolean {
  if (step.kind !== "command" || !step.value) return false;
  return step.value.includes("\n") || step.value.length > 72 || Boolean(step.exitCode);
}
