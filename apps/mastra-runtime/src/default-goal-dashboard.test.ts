import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

// Exercise the actual offline starter's data semantics. Visual layout is checked
// separately in the browser; these tests guard against planned results and blanks
// being displayed as completed evidence again.
type Row = { id: string; cells: Record<string, unknown> };
const source = readFileSync(new URL("../default-skills/html-design/assets/goal-dashboard.html", import.meta.url), "utf8");
function dashboard() {
  const elements = new Map<string, { textContent: unknown; innerHTML: string; style: Record<string, string>; hidden: boolean; classList: { toggle: () => void } }>();
  const element = (id: string) => {
    if (!elements.has(id)) elements.set(id, { textContent: "", innerHTML: "", style: {}, hidden: false, classList: { toggle() {} } });
    return elements.get(id)!;
  };
  const listeners = new Map<string, (event: unknown) => void>();
  const parent = { postMessage() {} };
  const context = vm.createContext({
    document: { getElementById: element }, parent,
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
  });
  const script = source.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, "dashboard script is bundled");
  vm.runInContext(script, context);
  const run = (expression: string, data: unknown) => {
    context.input = data;
    return JSON.parse(JSON.stringify(vm.runInContext(expression, context)));
  };
  const model = (rows: Row[], asOf = "2026-11-07") => run(`model({rows:input}, ${JSON.stringify(asOf)})`, rows);
  return { model, run, element, parent, message: listeners.get("message")! };
}
function row(id: string, date: string, status: string, values: Record<string, unknown> = {}): Row {
  return { id, cells: { Date: date, Status: status, "Entry Type": "Session", Focus: id, ...values } };
}
const sixScores = Object.fromEntries(["Listening", "Reading", "Writing", "Speaking", "Grammar", "Vocabulary"].map(s => [s + " %", 50]));

test("latest evidence ignores future, planned, skipped and invalid-date rows regardless of order", () => {
  const { model } = dashboard();
  const result = model([
    row("latest", "2026-11-06", "Completed", { "Writing %": 46, Result: "Actual result" }),
    row("final-plan", "2027-04-30", "Planned", { Result: "Final review", "Writing %": 99 }),
    row("skipped", "2026-11-07", "Skipped", { "Writing %": 100 }),
    row("future-done", "2026-11-10", "Completed", { "Writing %": 100 }),
    row("invalid-date", "2026-02-30", "Completed", { "Writing %": 100 }),
    row("old", "2026-10-26", "Completed", { "Writing %": 30 }),
  ]);
  assert.equal(result.latest.id, "latest");
  assert.equal(result.skills.find((s: { name: string }) => s.name === "Writing").value, 46);
  assert.equal(result.sessions.length, 2);
  assert.equal(result.logged.length, 3);
  assert.equal(result.next.id, "final-plan");
});

test("blank, malformed and out-of-range scores stay unknown; numeric zero remains zero", () => {
  const { run } = dashboard();
  assert.deepEqual(run("input.map(score)", [null, "", " ", true, false, "no", -1, 101, {}, [], 0, "0", "46"]),
    [null, null, null, null, null, null, null, null, null, null, 0, 0, 46]);
});

test("each skill uses its own latest completed score; partial scores do not distort the trend", () => {
  const { model } = dashboard();
  const result = model([
    row("complete", "2026-11-06", "Completed", sixScores),
    row("partial", "2026-11-06", "Completed", { "Writing %": 20 }),
    row("newer", "2026-11-07", "Done", { "Reading %": 0, "Writing %": "" }),
  ]);
  assert.equal(result.trend.length, 1);
  assert.equal(result.trend[0].value, 50);
  assert.equal(result.skills.find((s: { name: string }) => s.name === "Reading").value, 0);
  assert.equal(result.skills.find((s: { name: string }) => s.name === "Writing").value, 20);
});

test("upcoming work is earliest by date, independent of evidence and insert order", () => {
  const { model } = dashboard();
  const result = model([
    row("later", "2026-11-10", "Planned"),
    row("overdue", "2026-11-04", "Planned"),
    row("next", "2026-11-08", "Ready"),
    row("today-done", "2026-11-07", "Done"),
  ]);
  assert.equal(result.next.id, "next");
  assert.equal(result.latest.id, "today-done");
});

test("phase follows the plan's dates, not the latest completed session", () => {
  const { model } = dashboard();
  const rows = [row("old", "2026-10-26", "Completed")];
  assert.equal(model(rows, "2026-10-25").phase, 0);
  assert.equal(model(rows, "2027-01-18").phase, 2);
  assert.equal(model(rows, "2027-05-01").days, -1);
});

test("Table pushes refresh the widget, ignore other senders, and clear removed evidence", () => {
  const { message, parent, element } = dashboard();
  const push = (rows: Row[], sender = parent, title: string | null = "Progress") => message({ source: sender, data: { type: "funfo:embed-data", tables: [{ id: "french-delf-b2-progress", title, rows }] } });
  const first = row("first", "2020-01-01", "Completed", { "Overall Timed %": 46 });
  push([first]);
  assert.equal(element("timed").textContent, 46);
  push([row("second", "2020-01-02", "Completed", { "Overall Timed %": 60 })], { postMessage() {} });
  assert.equal(element("timed").textContent, 46);
  push([row("second", "2020-01-02", "Completed", { "Overall Timed %": 0 })]);
  assert.equal(element("timed").textContent, 0);
  push([], parent, null);
  assert.equal(element("timed").textContent, "—");
  assert.equal(element("notice").hidden, false);
  assert.equal(element("next-meta").textContent, "Waiting for your Table");
});

test("untrusted result text is assigned as text, never HTML", () => {
  const { message, parent, element } = dashboard();
  const attack = '<img src=x onerror="alert(1)">';
  message({ source: parent, data: { type: "funfo:embed-data", tables: [{ id: "french-delf-b2-progress", title: "Progress", rows: [row("safe", "2020-01-01", "Completed", { Result: attack })] }] } });
  assert.equal(element("latest-result").textContent, attack);
  assert.equal(element("latest-result").innerHTML, "");
});
