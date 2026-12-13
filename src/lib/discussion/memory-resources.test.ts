import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  appActionMemoryResource,
  artifactMemoryResource,
  feedMemoryResource,
  ticketMemoryResource,
  topicMemoryResource,
} from "./memory-resources";

const PROJECT = "132886e9-7036-4840-867f-7e0f22c09d31";

describe("memory resources", () => {
  it("leaves an ASCII id byte-for-byte what it was", () => {
    assert.equal(feedMemoryResource("c1"), "feed_channel:c1");
    assert.equal(topicMemoryResource("t1"), "project_topic:t1");
    assert.equal(ticketMemoryResource("k1"), "task_ticket:k1");
    assert.equal(
      artifactMemoryResource(PROJECT, "page", "notes/plan.md"),
      `project_artifact:${PROJECT}:page:notes/plan.md`,
    );
    assert.equal(
      appActionMemoryResource(PROJECT, "apps/report"),
      `app_action:${PROJECT}:apps/report`,
    );
  });

  it("keeps a Japanese artifact ref out of the ByteString range", () => {
    // A database table titled `ToDoリスト`: the anchor that failed every run
    // on 2026-09-14, because the id rides along as an `x-resource-id` header.
    const resource = artifactMemoryResource(PROJECT, "table", "todoリスト");
    assert.equal(resource, `project_artifact:${PROJECT}:table:todo%E3%83%AA%E3%82%B9%E3%83%88`);
    assert.doesNotThrow(() => new Headers({ "x-resource-id": resource }));
  });

  it("covers every surface that can carry user text", () => {
    for (const resource of [
      artifactMemoryResource(PROJECT, "table", "売上"),
      artifactMemoryResource(PROJECT, "page", "ドキュメント/計画.md"),
      artifactMemoryResource(PROJECT, "app", "アプリ"),
      appActionMemoryResource(PROJECT, "アプリ/index.html"),
    ]) {
      assert.doesNotThrow(() => new Headers({ "x-resource-id": resource }), resource);
    }
  });

  it("is stable and reversible, so the id stays a usable key", () => {
    const once = artifactMemoryResource(PROJECT, "table", "todoリスト");
    // Re-minting the same anchor must produce the same id (the reader and the
    // writer both call this), and encoding an encoded id must not drift.
    assert.equal(artifactMemoryResource(PROJECT, "table", "todoリスト"), once);
    assert.equal(decodeURIComponent(once).endsWith("table:todoリスト"), true);
  });

  it("distinguishes anchors that differ only outside ASCII", () => {
    assert.notEqual(
      artifactMemoryResource(PROJECT, "table", "リスト"),
      artifactMemoryResource(PROJECT, "table", "リスト2"),
    );
    assert.notEqual(
      artifactMemoryResource(PROJECT, "table", "売上"),
      artifactMemoryResource(PROJECT, "table", "売り上げ"),
    );
  });
});
