import assert from "node:assert/strict";
import { test } from "node:test";
import type { WorkspaceEntry } from "@/components/shell/types";
import { loadWorkspaceFiles, sortThreadFiles } from "./thread-workspace-files";

const root = "users/wei_example.com/workspace/current";
const oldRoot = "users/member-id/workspace/current";
const signal = new AbortController().signal;

function entry(path: string, children?: WorkspaceEntry[], modifiedAt = "2026-12-01"): WorkspaceEntry {
  return { path, name: path.split("/").at(-1)!, type: children ? "directory" : "file", size: children ? null : 16, modifiedAt, children };
}

test("lists generated files across current and legacy thread folders, including nested and root-level outputs", async () => {
  const calls: string[] = [];
  const files = await loadWorkspaceFiles(async (input) => {
    const query = new URL(String(input), "http://localhost").searchParams;
    assert.equal(query.get("agent"), "cody");
    calls.push(query.get("path")!);
    const entries = query.get("path") === oldRoot ? [entry(oldRoot + "/notes.md")] : [
      entry(root + "/outputs", [entry(root + "/outputs/sept", [entry(root + "/outputs/sept/report.pdf", undefined, "2026-12-03")])]),
      entry(root + "/attachments", [entry(root + "/attachments/upload.xlsx")]),
      entry(root + "/.cache", [entry(root + "/.cache/image.png")]),
      entry(root + "/.todos.json"), entry(root + "/COMPACT.md"),
      entry(root + "/report.pdf", undefined, "2026-12-02"),
      entry("users/wei_example.com/workspace/current-older/other.pdf"), entry("skills/skill.md"),
    ];
    return Response.json({ entries });
  }, "cody", [root, oldRoot], signal);
  assert.deepEqual(calls, [root, oldRoot]);
  assert.deepEqual(files.entries?.map((file) => file.path), [
    root + "/outputs/sept/report.pdf", root + "/report.pdf", oldRoot + "/notes.md",
  ]);
});

test("an unscoped grid never lists the agent root; the tree explicitly requests it", async () => {
  const unused = async () => { throw new Error("unexpected request"); };
  assert.deepEqual(await loadWorkspaceFiles(unused, "cody", [], signal), { entries: [] });
  const tree = { entries: [entry("skills", []), entry("users", [])] };
  assert.deepEqual(await loadWorkspaceFiles(async (input) => {
    assert.equal(String(input), "/api/workspace?agent=cody");
    return Response.json(tree);
  }, "cody", null, signal), tree);
});

test("keeps sleeping and inaccessible workspaces distinct from an empty thread", async () => {
  assert.deepEqual(await loadWorkspaceFiles(async () => Response.json({ asleep: true }, { status: 503 }), "cody", [root], signal), { asleep: true });
  assert.deepEqual(await loadWorkspaceFiles(async () => Response.json({}, { status: 403 }), "cody", [root], signal), { restricted: true });
});

test("the grid uses edit instants, natural filename ties, and puts undated files last in either date order", () => {
  const files = [
    entry(root + "/report10.txt", undefined, "2026-12-03T09:00:00Z"),
    entry(root + "/report2.txt", undefined, "2026-12-03T18:00:00+09:00"),
    entry(root + "/summary.txt", undefined, "2026-12-03T10:00:00Z"),
    { ...entry(root + "/draft.txt"), modifiedAt: null },
  ];
  const names = (order: "newest" | "oldest" | "name") => sortThreadFiles(files, order, "en").map((file) => file.name);
  assert.deepEqual(names("newest"), ["summary.txt", "report2.txt", "report10.txt", "draft.txt"]);
  assert.deepEqual(names("oldest"), ["report2.txt", "report10.txt", "summary.txt", "draft.txt"]);
  assert.deepEqual(names("name"), ["draft.txt", "report2.txt", "report10.txt", "summary.txt"]);
  assert.equal(files[0].name, "report10.txt");
});
