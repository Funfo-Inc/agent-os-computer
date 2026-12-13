import assert from "node:assert/strict";
import { test } from "node:test";
import { sweepPublicFileSnapshots } from "./public-files-sweep";

test("snapshot cleanup preserves live, new and foreign objects across pages", async () => {
  const now = Date.now();
  const removed: string[] = [];
  const object = (key: string, age = 172800000) => ({ key, size: 100, lastModified: new Date(now - age), etag: null });
  const result = await sweepPublicFileSnapshots({ now,
    list: async token => token ? { objects: [object("public-files/tenant/deleted-member")], isTruncated: false, nextContinuationToken: null }
      : { objects: [object("public-files/tenant/live"), object("public-files/tenant/failed"), object("public-files/tenant/in-flight", 100), object("tenants/drive/private")], isTruncated: true, nextContinuationToken: "next" },
    referenced: async () => new Set(["public-files/tenant/live"]),
    remove: async key => { removed.push(key); },
  });
  assert.deepEqual(removed, ["public-files/tenant/failed", "public-files/tenant/deleted-member"]);
  assert.equal(result.deleted, 2);
  assert.deepEqual(result.errors, []);
});

test("snapshot cleanup fails closed when metadata cannot be read", async () => {
  let deleted = false;
  const result = await sweepPublicFileSnapshots({
    list: async () => ({ objects: [{ key: "public-files/tenant/live", size: 100, lastModified: new Date(0), etag: null }], isTruncated: false, nextContinuationToken: null }),
    referenced: async () => { throw new Error("DB unavailable"); },
    remove: async () => { deleted = true; },
  });
  assert.equal(deleted, false);
  assert.equal(result.errors.length, 1);
});

test("agent file links reuse the sweep for their own prefix only", async () => {
  const now = Date.now();
  const removed: string[] = [];
  const object = (key: string, age = 172800000) => ({ key, size: 100, lastModified: new Date(now - age), etag: null });
  await sweepPublicFileSnapshots({ now, keyPattern: /^file-links\/[^/]+\/[^/]+$/,
    list: async () => ({ objects: [object("file-links/tenant/live"), object("file-links/tenant/abandoned"), object("file-links/tenant/uploading", 100), object("public-files/tenant/orphan")], isTruncated: false, nextContinuationToken: null }),
    referenced: async () => new Set(["file-links/tenant/live"]),
    remove: async key => { removed.push(key); },
  });
  assert.deepEqual(removed, ["file-links/tenant/abandoned"]);
});
