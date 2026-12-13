// A coding run replayed for the preview page: the snapshots an agent computer
// would send, one every 1.1 seconds, slow enough to open rows between steps.
// The Codex steps follow a real run on 2026-12-01 (a page built in the Mac
// app); file names and commands are sample data.
import type { CodingStep } from "@/lib/chat/coding-activity-view";

export type ReplayCli = "claude" | "codex";
export const REPLAY_SESSION = "coding-activity-preview";
export const REPLAY_ACTIVITY = "f4f79f36-c577-4e4c-9916-fd407ea805f2";
export const REPLAY_PATH = `/api/chat/sessions/${REPLAY_SESSION}/claude-activity/${REPLAY_ACTIVITY}`;

type Change = (entries: CodingStep[]) => void;
const add = (step: CodingStep): Change => (entries) => { entries.push(step); };
const set = (id: string, patch: Partial<CodingStep>): Change => (entries) => {
  const index = entries.findIndex((entry) => entry.id === id);
  if (index >= 0) entries[index] = { ...entries[index]!, ...patch };
};
const run = (id: string, kind: CodingStep["kind"], value: string, more?: number): Change[] => [
  add({ id, kind, value, state: "running", ...(more && { more }) }),
  set(id, { state: "done" }),
];

/** Claude Code's last message: markdown, with a table wider than the card. */
export const CLAUDE_REPORT = [
  "Fixed: runs of spaces now collapse to one dash, and the test that failed first passes.",
  "",
  "## What changed",
  "",
  "- `src/lib/slug.ts`: `slugify` collapses runs of whitespace before it joins words with dashes.",
  "- `src/lib/slug.test.ts`: new cases for two spaces, a tab, and spaces at either end ([test file](src/lib/slug.test.ts), [Unicode spaces](https://www.unicode.org/reports/tr44/)).",
  "",
  "| Input | Before | After | Test | Notes |",
  "|---|---|---|---|---|",
  "| `Hello  world` | `hello--world` | `hello-world` | `collapses two spaces` | The case in the bug report. |",
  "| `A \\t B` | `a---b` | `a-b` | `treats a tab as a space` | Tabs came from pasted spreadsheet cells. |",
  "| `  trim me  ` | `-trim-me-` | `trim-me` | `trims both ends` | Leading and trailing dashes are gone, which also changes 3 existing slugs in the fixtures. |",
  "",
  "```sh",
  "npm test -- src/lib/slug.test.ts",
  "```",
  "",
  "**STATUS: DONE**",
].join("\n");

const SCRIPT: Record<ReplayCli, Change[]> = {
  codex: [
    add({ id: "t1", kind: "text", value: "I’ll build the guide as one self-contained page, then check that its filters work." }),
    ...run("c1", "command", "ls -la"),
    ...run("c2", "command", "cat notes/research.md"),
    ...run("e1", "edit", "sharing-guide/ChatGPT-sharing-guide.html"),
    add({ id: "t2", kind: "text", value: "The page is written. Now checking the filter and the comparison table." }),
    ...run("c3", "command", "node --check sharing-guide/app.js"),
    add({ id: "c4", kind: "command", value: "node scripts/check-links.mjs sharing-guide/ChatGPT-sharing-guide.html --strict --report=out/links.json", state: "running" }),
    set("c4", { state: "failed", exitCode: 1 }),
    ...run("e2", "edit", "sharing-guide/ChatGPT-sharing-guide.html", 1),
    ...run("c5", "command", "node scripts/check-links.mjs sharing-guide/ChatGPT-sharing-guide.html --strict --report=out/links.json"),
    ...run("w1", "web", "aria-pressed toggle button pattern"),
    add({ id: "d1", kind: "todo", value: "3/4" }),
    add({ id: "t3", kind: "text", value: "Done. The guide is in sharing-guide/ChatGPT-sharing-guide.html: a filterable list of the sharing features, a personal vs workspace comparison and a privacy checklist. One link was wrong on the first check and is fixed." }),
  ],
  claude: [
    add({ id: "t1", kind: "text", value: "I’ll look at how slugs are made" }),
    set("t1", { value: "I’ll look at how slugs are made, then write a failing test before the fix." }),
    ...run("r1", "read", "src/lib/slug.ts"),
    ...run("s1", "search", "slugify("),
    ...run("r2", "read", "src/lib/slug.test.ts"),
    ...run("e1", "edit", "src/lib/slug.test.ts"),
    add({ id: "c1", kind: "command", value: "npm test -- src/lib/slug.test.ts", state: "running" }),
    set("c1", { state: "failed", exitCode: 1 }),
    add({ id: "t2", kind: "text", value: "The new test fails the way the bug report says: two spaces become two dashes. Fixing slugify now." }),
    ...run("e2", "edit", "src/lib/slug.ts"),
    ...run("c2", "command", "npm test -- src/lib/slug.test.ts"),
    add({ id: "a1", kind: "agent", value: "Review the fix", state: "running" }),
    set("a1", { state: "done" }),
    add({ id: "t3", kind: "text", value: CLAUDE_REPORT }),
  ],
};

function snapshotAt(cli: ReplayCli, step: number, startedAt: number, finished: boolean) {
  const entries: CodingStep[] = [];
  for (const change of SCRIPT[cli].slice(0, step)) change(entries);
  const counts: Record<string, number> = {};
  for (const entry of entries) if (entry.kind !== "text" && entry.kind !== "edit") counts[entry.kind] = (counts[entry.kind] ?? 0) + 1;
  const files = new Set(entries.flatMap((entry) => (entry.kind === "edit" ? [entry.value] : []))).size
    + entries.reduce((sum, entry) => sum + (entry.kind === "edit" ? entry.more ?? 0 : 0), 0);
  if (files) counts.edit = files;
  return {
    cli, status: finished ? "finished" : "running", startedAt, entries, counts, earlier: 0,
    ...(finished && { endedAt: Date.now() }),
  };
}

/** The run as the completion note carries it, for the receipt under the folded card. */
export function replayCounts(cli: ReplayCli): Record<string, number> {
  return snapshotAt(cli, SCRIPT[cli].length, 0, true).counts;
}

export function replayCodingActivity(cli: ReplayCli, startedAt: number, finished: () => boolean, onFinish: () => void, signal?: AbortSignal | null) {
  let timer: ReturnType<typeof setTimeout>;
  const cancel = () => clearTimeout(timer);
  const last = SCRIPT[cli].length + 1;
  const body = new ReadableStream({
    start(controller) {
      const send = () => {
        if (signal?.aborted) { controller.close(); return; }
        const step = finished() ? last : Math.min(last, Math.floor((Date.now() - startedAt) / 1100));
        controller.enqueue(new TextEncoder().encode(JSON.stringify(snapshotAt(cli, step, startedAt, step === last)) + "\n"));
        if (step === last) {
          controller.close();
          onFinish();
        } else timer = setTimeout(send, 550);
      };
      send();
    },
    cancel,
  });
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });
}
