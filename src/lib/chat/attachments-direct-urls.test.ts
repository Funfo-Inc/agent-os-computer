import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

// `attachments` pulls in server-only modules (the supabase server helper).
// Stub the guard the way the repo's other tests do, then load it.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

const { directAttachmentUrls } = require("./attachments") as typeof import("./attachments");

const TENANT = "e0bfa746-5739-4496-9892-0aee58b121ce";
const row = {
  id: "bc0dac8d-e5f5-44f3-8a0f-0978965bf94c",
  filename: "IMG_0042.JPG",
  mime_type: "image/jpeg",
  etag: "abc",
  size_bytes: 9_000_000,
  r2_key: `tenants/${TENANT}/drive/bc0dac8d-e5f5-44f3-8a0f-0978965bf94c`,
};
const signed: Array<{ key: string; downloadFilename?: string }> = [];
const presign = (async (key: string, options?: { downloadFilename?: string }) => {
  signed.push({ key, downloadFilename: options?.downloadFilename });
  return `http://127.0.0.1:55331/storage/v1/s3/b/${key}?X-Amz-Signature=x`;
}) as never;

test("a picture within the limits: the model reads the original", async () => {
  signed.length = 0;
  const urls = await directAttachmentUrls(row, TENANT, {
    presign,
    resolveModelSource: async (object) => ({ key: object.r2_key, rendered: false }),
  });
  assert.equal(urls.downloadUrl, urls.originalUrl);
  assert.deepEqual(signed, [{ key: row.r2_key, downloadFilename: "IMG_0042.JPG" }]);
});

test("a picture over a provider's limits: the model link is the smaller copy, the original link stays", async () => {
  signed.length = 0;
  const renditionKey = `tenants/${TENANT}/drive-renditions/${row.id}/model.jpg`;
  let asked: unknown;
  const urls = await directAttachmentUrls(row, TENANT, {
    presign,
    resolveModelSource: async (object) => {
      asked = object;
      return { key: renditionKey, rendered: true, contentType: "image/jpeg" };
    },
  });
  assert.deepEqual(asked, {
    id: row.id, tenant_id: TENANT, r2_key: row.r2_key, mime_type: "image/jpeg", etag: "abc", size_bytes: 9_000_000,
  });
  assert.match(urls.originalUrl, /\/drive\/bc0dac8d/);
  assert.match(urls.downloadUrl, /\/drive-renditions\/bc0dac8d-e5f5-44f3-8a0f-0978965bf94c\/model\.jpg/);
  assert.deepEqual(signed[1], { key: renditionKey, downloadFilename: "IMG_0042.jpg" });
});

test("a file that is not a picture is never looked at", async () => {
  signed.length = 0;
  const urls = await directAttachmentUrls({ ...row, filename: "report.pdf", mime_type: "application/pdf" }, TENANT, {
    presign,
    resolveModelSource: async () => {
      throw new Error("must not be called");
    },
  });
  assert.equal(urls.downloadUrl, urls.originalUrl);
  assert.equal(signed.length, 1);
});

test("when the smaller copy cannot be made or signed, the model link is the original", async () => {
  const failing = await directAttachmentUrls(row, TENANT, {
    presign,
    resolveModelSource: async () => {
      throw new Error("storage is down");
    },
  });
  assert.equal(failing.downloadUrl, failing.originalUrl);
  let calls = 0;
  const unsigned = await directAttachmentUrls(row, TENANT, {
    presign: (async (key: string) => {
      calls += 1;
      if (calls === 2) throw new Error("cannot sign");
      return `http://127.0.0.1:55331/storage/v1/s3/b/${key}`;
    }) as never,
    resolveModelSource: async () => ({ key: "tenants/t/drive-renditions/x/model.jpg", rendered: true, contentType: "image/jpeg" }),
  });
  assert.equal(unsigned.downloadUrl, unsigned.originalUrl);
});
