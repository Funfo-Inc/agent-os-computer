import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canReadFilePath,
  classifyListPath,
  filterOwnListing,
  ownerWorkspaceSegments,
  pathWithinOwnWorkspace,
  sanitizeWorkspaceSegment,
} from "./workspace-file-paths";

// wei@example.com → the segment the runtime writes files under.
const segments = ownerWorkspaceSegments("user-123", "wei@example.com");
const OWN = "wei_example.com";

test("ownerWorkspaceSegments covers sanitized email + raw/sanitized userId", () => {
  assert.ok(segments.has("wei_example.com"));
  assert.ok(segments.has("user-123"));
  assert.equal(sanitizeWorkspaceSegment("a@b.com"), "a_b.com");
});

test("classifyListPath: root and users dir are filtered", () => {
  assert.equal(classifyListPath("", segments), "filter-root");
  assert.equal(classifyListPath("users", segments), "filter-users");
});

test("classifyListPath: shared trees and own user dir pass through", () => {
  assert.equal(classifyListPath("skills", segments), "pass");
  assert.equal(classifyListPath("reference/docs", segments), "pass");
  assert.equal(classifyListPath(`users/${OWN}`, segments), "pass");
  assert.equal(classifyListPath(`users/${OWN}/workspace/t1`, segments), "pass");
});

test("classifyListPath: other members and unknown top-level are denied", () => {
  assert.equal(classifyListPath("users/someone_else.com", segments), "deny");
  assert.equal(classifyListPath("users/someone_else.com/workspace", segments), "deny");
  assert.equal(classifyListPath(".config", segments), "deny");
  assert.equal(classifyListPath("..", segments), "deny");
  assert.equal(classifyListPath("users/../users/other", segments), "deny");
});

test("canReadFilePath: own files and shared files only", () => {
  assert.ok(canReadFilePath(`users/${OWN}/workspace/t1/report.csv`, segments));
  assert.ok(canReadFilePath("skills/zengin/SKILL.md", segments));
  assert.ok(canReadFilePath("reference/manual.pdf", segments));
  assert.equal(canReadFilePath("users/other.com/workspace/secret.csv", segments), false);
  assert.equal(canReadFilePath("users", segments), false); // the bare users dir is not a file
  assert.equal(canReadFilePath(".config/gateway", segments), false);
  assert.equal(canReadFilePath("../../etc/passwd", segments), false);
});

test("pathWithinOwnWorkspace: delete is restricted to own user dir", () => {
  assert.ok(pathWithinOwnWorkspace(`users/${OWN}/workspace/old.csv`, segments));
  assert.ok(pathWithinOwnWorkspace(`users/${OWN}`, segments));
  assert.equal(pathWithinOwnWorkspace("users/other.com/x", segments), false);
  assert.equal(pathWithinOwnWorkspace("skills/zengin", segments), false); // shared: read-only
  assert.equal(pathWithinOwnWorkspace("users", segments), false);
  assert.equal(pathWithinOwnWorkspace(`users/${OWN}/../other`, segments), false);
});

type Entry = { name: string; children?: Entry[] };

test("filterOwnListing filter-root: shared kept, users pruned, rest dropped", () => {
  const entries: Entry[] = [
    { name: "skills" },
    { name: "reference" },
    { name: ".config" },
    {
      name: "users",
      children: [
        { name: OWN, children: [{ name: "workspace" }] },
        { name: "other.com", children: [{ name: "workspace" }] },
      ],
    },
  ];
  const kept = filterOwnListing(entries, "filter-root", segments);
  const names = kept.map((e) => e.name).sort();
  assert.deepEqual(names, ["reference", "skills", "users"]);
  const users = kept.find((e) => e.name === "users")!;
  assert.deepEqual(users.children!.map((c) => c.name), [OWN]);
});

test("filterOwnListing filter-users: only own segments survive", () => {
  const entries: Entry[] = [{ name: OWN }, { name: "user-123" }, { name: "other.com" }];
  const kept = filterOwnListing(entries, "filter-users", segments);
  assert.deepEqual(kept.map((e) => e.name).sort(), ["user-123", OWN].sort());
});
