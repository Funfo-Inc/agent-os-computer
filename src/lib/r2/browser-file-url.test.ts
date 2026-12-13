import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { browserFileUrl } from "./browser-file-url";

const SIGNED = "http://127.0.0.1:55331/storage/v1/s3/agent-os-local/users/u/a%20b.png?X-Amz-Expires=600&X-Amz-Signature=abc";

afterEach(() => {
  delete process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR;
  delete process.env.STORAGE_S3_ENDPOINT;
});

test("without a front door a signed link is handed over as it was signed", () => {
  process.env.STORAGE_S3_ENDPOINT = "http://127.0.0.1:55331/storage/v1/s3";
  assert.equal(browserFileUrl(SIGNED), SIGNED);
  const cloud = "https://acct.r2.cloudflarestorage.com/bucket/key?X-Amz-Signature=abc";
  assert.equal(browserFileUrl(cloud), cloud);
});

test("behind the front door a link into the file store becomes a path, query and all", () => {
  process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR = "1";
  process.env.STORAGE_S3_ENDPOINT = "http://127.0.0.1:55331/storage/v1/s3";
  assert.equal(
    browserFileUrl(SIGNED),
    "/storage/v1/s3/agent-os-local/users/u/a%20b.png?X-Amz-Expires=600&X-Amz-Signature=abc",
  );
});

test("a link anywhere else is left alone", () => {
  process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR = "1";
  process.env.STORAGE_S3_ENDPOINT = "http://127.0.0.1:55331/storage/v1/s3";
  assert.equal(browserFileUrl("https://example.com/x?y=1"), "https://example.com/x?y=1");
  assert.equal(browserFileUrl("not a url"), "not a url");
});
