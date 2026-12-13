import assert from "node:assert/strict";
import { test } from "node:test";

import { collapseContext, diffLines, hasChanges, type DiffLine } from "./text-diff";

const render = (lines: DiffLine[]): string =>
  lines.map((l) => `${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.text}`).join("\n");

test("identical texts produce no changes", () => {
  const lines = diffLines("a\nb\nc", "a\nb\nc");
  assert.equal(hasChanges(lines), false);
  assert.equal(lines.length, 3);
});

test("a single edited line shows as del+add in place", () => {
  const lines = diffLines("a\nb\nc", "a\nB\nc");
  assert.equal(render(lines), " a\n-b\n+B\n c");
});

test("insertions and deletions keep surrounding context as same", () => {
  const added = diffLines("a\nc", "a\nb\nc");
  assert.equal(render(added), " a\n+b\n c");
  const removed = diffLines("a\nb\nc", "a\nc");
  assert.equal(render(removed), " a\n-b\n c");
});

test("empty vs content is all adds / all dels", () => {
  assert.equal(render(diffLines("", "x\ny")), "-\n+x\n+y");
  assert.equal(hasChanges(diffLines("", "")), false);
});

test("collapseContext folds far-away unchanged lines", () => {
  const many = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
  const edited = many.replace("line 10", "LINE 10");
  const segments = collapseContext(diffLines(many, edited), 2);
  // skip(8) · lines(same×2, del, add, same×2) · skip(7)
  assert.deepEqual(
    segments.map((s) => (s.kind === "skip" ? `skip:${s.count}` : `lines:${s.lines.length}`)),
    ["skip:8", "lines:6", "skip:7"],
  );
});

test("collapseContext keeps everything when changes are dense", () => {
  const segments = collapseContext(diffLines("a\nb", "A\nB"), 2);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].kind, "lines");
});
