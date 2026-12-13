import assert from "node:assert/strict";
import { test } from "node:test";

import { cloudStoragePrefixes } from "./cloud-usage-core";
import { purgeStoragePrefixes } from "./purge-prefixes";

const object = (key: string) => ({ key, size: 1, lastModified: new Date(0), etag: null });

test("deletes every object under every prefix, across pages", async () => {
  const removed: string[] = [];
  const result = await purgeStoragePrefixes(["a/", "b/"], {
    list: async ({ prefix, continuationToken }) =>
      prefix === "a/" && !continuationToken
        ? { objects: [object("a/1"), object("a/2")], isTruncated: true, nextContinuationToken: "t" }
        : prefix === "a/"
          ? { objects: [object("a/3")], isTruncated: false, nextContinuationToken: null }
          : { objects: [object("b/1")], isTruncated: false, nextContinuationToken: null },
    remove: async (key) => {
      removed.push(key);
    },
  }, 2);
  assert.deepEqual(removed.sort(), ["a/1", "a/2", "a/3", "b/1"]);
  assert.deepEqual(result, { deleted: 4, failed: 0, unlisted: [] });
});

test("a failed delete or listing is counted, not thrown", async () => {
  const result = await purgeStoragePrefixes(["ok/", "broken/"], {
    list: async ({ prefix }) => {
      if (prefix === "broken/") throw new Error("503");
      return { objects: [object("ok/1"), object("ok/2")], isTruncated: false, nextContinuationToken: null };
    },
    remove: async (key) => {
      if (key === "ok/2") throw new Error("500");
    },
  });
  assert.deepEqual(result, { deleted: 1, failed: 1, unlisted: ["broken/"] });
});

test("the purge covers every prefix the storage meter counts", () => {
  // purgeTenantData deletes cloudStoragePrefixes(), so a tenant-owned prefix
  // added there for usage is also deleted with the workspace.
  const prefixes = cloudStoragePrefixes("t-id", "t-slug");
  for (const expected of [
    "tenants/t-id/",
    "background-run-logs/t-slug/",
    "observability/t-slug/",
    "browser-screenshots/t-id/",
    "channel-media/t-id/",
    "relay/t-id/",
    "public-files/t-id/",
    "file-links/t-id/",
    "client-files/t-id/",
  ]) {
    assert.ok(prefixes.includes(expected), expected);
  }
  for (const prefix of prefixes) assert.ok(prefix.endsWith("/"), `${prefix} must end in / so "abc" never matches "abc-def"`);
});
