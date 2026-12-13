import assert from "node:assert/strict";
import { test } from "node:test";

import { driveObjectIdFromUrl } from "./drive-object-id-from-url";

const TENANT = "e0bfa746-5739-4496-9892-0aee58b121ce";
const FILE = "bc0dac8d-e5f5-44f3-8a0f-0978965bf94c";

test("a link to a stored file gives its Drive id, in the cloud's store and the local one", () => {
  assert.equal(driveObjectIdFromUrl(`https://acct.r2.cloudflarestorage.com/bucket/tenants/${TENANT}/drive/${FILE}?X-Amz-Signature=x`), FILE);
  assert.equal(driveObjectIdFromUrl(`http://127.0.0.1:55331/storage/v1/s3/agent-os-local/tenants/${TENANT}/drive/${FILE}?X-Amz-Signature=x`), FILE);
});

test("a link to the smaller copy a model reads gives the same Drive id", () => {
  assert.equal(
    driveObjectIdFromUrl(`http://127.0.0.1:55331/storage/v1/s3/agent-os-local/tenants/${TENANT}/drive-renditions/${FILE}/model.jpg?X-Amz-Signature=x`),
    FILE,
  );
});

test("any other link gives nothing", () => {
  assert.equal(driveObjectIdFromUrl("https://example.com/cat.png"), null);
  assert.equal(driveObjectIdFromUrl(`https://example.com/tenants/${TENANT}/exports/${FILE}`), null);
  assert.equal(driveObjectIdFromUrl(`https://example.com/tenants/${TENANT}/drive/not-an-id`), null);
  // The tenant's own id is never taken for the file's.
  assert.equal(driveObjectIdFromUrl(`https://example.com/tenants/drive/${FILE}`), null);
  assert.equal(driveObjectIdFromUrl("not a link"), null);
});
