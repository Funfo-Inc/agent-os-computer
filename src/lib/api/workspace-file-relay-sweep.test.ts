import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { R2ListPage, R2ListedObject } from "@/lib/r2/list-objects-xml";

import { sweepWorkspaceFileRelays } from "./workspace-file-relay-sweep";

const NOW = Date.parse("2026-09-08T06:00:00Z");
const HOUR = 60 * 60 * 1000;

function object(key: string, ageMs: number): R2ListedObject {
  return { key, lastModified: new Date(NOW - ageMs), size: 1, etag: null };
}

describe("sweepWorkspaceFileRelays", () => {
  it("deletes only relay objects older than the TTL", async () => {
    const removed: string[] = [];
    const tally = await sweepWorkspaceFileRelays({
      now: () => NOW,
      list: async () => ({
        objects: [
          object("relay/t/a/h/tmp-1", 2 * HOUR),
          object("relay/t/a/h/abc", 61 * 60 * 1000),
          object("relay/t/a/h/def", 10 * 60 * 1000),
          object("relay/t/a/tiktok/clip.mp4", 90 * 60_000),
          object("relay/t/a/tiktok/old.mp4", 121 * 60_000),
          object("relay/t/a/h/tmp-2", 0),
        ],
        isTruncated: false,
        nextContinuationToken: null,
      }),
      remove: async (key) => {
        removed.push(key);
      },
    });
    assert.deepEqual(removed.sort(), ["relay/t/a/h/abc", "relay/t/a/h/tmp-1", "relay/t/a/tiktok/old.mp4"]);
    assert.equal(tally.scanned, 6);
    assert.equal(tally.deleted, 3);
    assert.equal(tally.pages, 1);
    assert.equal(tally.truncated, false);
    assert.deepEqual(tally.errors, []);
  });

  it("follows continuation tokens across pages", async () => {
    const seenTokens: Array<string | null> = [];
    const removed: string[] = [];
    const pages: Record<string, R2ListPage> = {
      first: {
        objects: [object("relay/t/a/h/one", 3 * HOUR)],
        isTruncated: true,
        nextContinuationToken: "page-2",
      },
      "page-2": {
        objects: [object("relay/t/a/h/two", 3 * HOUR)],
        isTruncated: false,
        nextContinuationToken: null,
      },
    };
    const tally = await sweepWorkspaceFileRelays({
      now: () => NOW,
      list: async (_prefix, token) => {
        seenTokens.push(token);
        return pages[token ?? "first"];
      },
      remove: async (key) => {
        removed.push(key);
      },
    });
    assert.deepEqual(seenTokens, [null, "page-2"]);
    assert.deepEqual(removed, ["relay/t/a/h/one", "relay/t/a/h/two"]);
    assert.equal(tally.pages, 2);
  });

  it("never deletes outside the relay prefix and records delete failures", async () => {
    const removed: string[] = [];
    const tally = await sweepWorkspaceFileRelays({
      now: () => NOW,
      list: async () => ({
        objects: [
          object("tenants/t/drive/obj", 5 * HOUR),
          object("relay/t/a/h/bad", 5 * HOUR),
          object("relay/t/a/h/good", 5 * HOUR),
        ],
        isTruncated: false,
        nextContinuationToken: null,
      }),
      remove: async (key) => {
        if (key.endsWith("/bad")) throw new Error("boom");
        removed.push(key);
      },
    });
    assert.deepEqual(removed, ["relay/t/a/h/good"]);
    assert.equal(tally.deleted, 1);
    assert.equal(tally.errors.length, 1);
    assert.match(tally.errors[0], /relay\/t\/a\/h\/bad: boom/);
  });

  it("stops and reports when the listing itself fails", async () => {
    const tally = await sweepWorkspaceFileRelays({
      now: () => NOW,
      list: async () => {
        throw new Error("503 from R2");
      },
      remove: async () => {},
    });
    assert.equal(tally.deleted, 0);
    assert.deepEqual(tally.errors, ["list: 503 from R2"]);
  });
});
