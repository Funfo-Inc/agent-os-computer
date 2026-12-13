import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  contributionBlocks,
  groupVersionsByDay,
  pageContributors,
  versionChanges,
} from "./page-history-model";
import type { PageVersion } from "./types";

function version(rev: string, actor: string, kind: PageVersion["actor_kind"], at: string): PageVersion {
  return { rev, actor, actor_kind: kind, verb: "update", started_at: at, at, additions: 0, deletions: 0 };
}

const VERSIONS = {
  w: version("w", "wei@example.com", "user", "2026-10-22T09:00:00Z"),
  r: version("r", "researcher", "agent", "2026-10-23T10:00:00Z"),
};

describe("versionChanges", () => {
  it("diffs the body and the properties against the previous version", () => {
    const changes = versionChanges({
      previous: {
        rev: "a",
        page: { frontmatter: { type: "Page", title: "Plan" }, body: "\nIntro.\n\nOld line.\n" },
      },
      page: { frontmatter: { type: "Page", title: "Launch plan" }, body: "\nIntro.\n\nNew line.\n" },
    });
    const lines = changes.body?.flatMap((s) => (s.kind === "lines" ? s.lines : [])) ?? [];
    assert.deepEqual(
      lines.filter((l) => l.type !== "same"),
      [
        { type: "del", text: "Old line." },
        { type: "add", text: "New line." },
      ],
    );
    assert.deepEqual(changes.properties, [{ key: "title", before: "Plan", after: "Launch plan" }]);
  });

  it("shows a creation as all added and a delete as all removed", () => {
    const created = versionChanges({ previous: null, page: { frontmatter: {}, body: "A\nB" } });
    assert.deepEqual(
      created.body?.flatMap((s) => (s.kind === "lines" ? s.lines.map((l) => l.type) : [])),
      ["add", "add"],
    );
    const deleted = versionChanges({
      previous: { rev: "a", page: { frontmatter: { title: "T" }, body: "A" } },
      page: null,
    });
    assert.deepEqual(
      deleted.body?.flatMap((s) => (s.kind === "lines" ? s.lines.map((l) => l.type) : [])),
      ["del"],
    );
    assert.deepEqual(deleted.properties, [{ key: "title", before: "T", after: null }]);
  });

  it("reports no body change when only properties moved", () => {
    const changes = versionChanges({
      previous: { rev: "a", page: { frontmatter: { tags: ["a"] }, body: "Same." } },
      page: { frontmatter: { tags: ["a", "b"] }, body: "Same." },
    });
    assert.equal(changes.body, null);
    assert.deepEqual(changes.properties, [{ key: "tags", before: "a", after: "a, b" }]);
  });
});

describe("contributionBlocks", () => {
  it("splits on blank lines and credits each block's authors, most lines first", () => {
    const blocks = contributionBlocks({
      versions: VERSIONS,
      lines: [
        { text: "", rev: "w" },
        { text: "# Plan", rev: "w" },
        { text: "", rev: "w" },
        { text: "- one", rev: "w" },
        { text: "- two", rev: "r" },
        { text: "- three", rev: "r" },
      ],
    });
    assert.deepEqual(
      blocks.map((b) => [b.text, b.authors.map((a) => `${a.actor}:${a.lines}`)]),
      [
        ["# Plan", ["wei@example.com:1"]],
        ["- one\n- two\n- three", ["researcher:2", "wei@example.com:1"]],
      ],
    );
  });

  it("keeps a fenced code block whole across blank lines", () => {
    const blocks = contributionBlocks({
      versions: VERSIONS,
      lines: [
        { text: "```", rev: "w" },
        { text: "a", rev: "w" },
        { text: "", rev: "w" },
        { text: "b", rev: "r" },
        { text: "```", rev: "w" },
      ],
    });
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0]?.text, "```\na\n\nb\n```");
  });
});

describe("pageContributors", () => {
  it("tallies non-blank lines per author", () => {
    const contributors = pageContributors({
      versions: VERSIONS,
      lines: [
        { text: "a", rev: "r" },
        { text: "", rev: "w" },
        { text: "b", rev: "r" },
        { text: "c", rev: "w" },
      ],
    });
    assert.deepEqual(
      contributors.map((c) => [c.actor, c.kind, c.lines, Math.round(c.share * 100)]),
      [
        ["researcher", "agent", 2, 67],
        ["wei@example.com", "user", 1, 33],
      ],
    );
  });
});

describe("groupVersionsByDay", () => {
  it("buckets consecutive versions by local day", () => {
    const groups = groupVersionsByDay([
      version("c", "a", "user", "2026-10-23T12:00:00"),
      version("b", "a", "user", "2026-10-23T08:00:00"),
      version("a", "a", "user", "2026-10-21T08:00:00"),
    ]);
    assert.deepEqual(
      groups.map((g) => [g.day, g.versions.map((v) => v.rev)]),
      [
        ["2026-10-23", ["c", "b"]],
        ["2026-10-21", ["a"]],
      ],
    );
  });
});
