import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseListObjectsV2 } from "./list-objects-xml";

const PAGE = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>agent-os</Name>
  <Prefix>relay/</Prefix>
  <KeyCount>2</KeyCount>
  <MaxKeys>1000</MaxKeys>
  <IsTruncated>true</IsTruncated>
  <NextContinuationToken>abc&amp;def==</NextContinuationToken>
  <Contents>
    <Key>relay/t1/agent/aaaa/tmp-1</Key>
    <LastModified>2026-09-08T05:49:50.105Z</LastModified>
    <ETag>&quot;8cf8e1a3fba0b09f2fd3ae1046bc7fb3&quot;</ETag>
    <Size>12000</Size>
    <StorageClass>STANDARD</StorageClass>
  </Contents>
  <Contents>
    <Key>relay/t1/agent/aaaa/&lt;odd&gt; &amp; key</Key>
    <LastModified>2026-09-08T04:00:00.000Z</LastModified>
    <ETag>&quot;deadbeef&quot;</ETag>
    <Size>7</Size>
  </Contents>
</ListBucketResult>`;

describe("parseListObjectsV2", () => {
  it("reads keys, timestamps, sizes, etags and the paging token", () => {
    const page = parseListObjectsV2(PAGE);
    assert.equal(page.objects.length, 2);
    assert.deepEqual(page.objects[0], {
      key: "relay/t1/agent/aaaa/tmp-1",
      lastModified: new Date("2026-09-08T05:49:50.105Z"),
      size: 12000,
      etag: "8cf8e1a3fba0b09f2fd3ae1046bc7fb3",
    });
    assert.equal(page.isTruncated, true);
    assert.equal(page.nextContinuationToken, "abc&def==");
  });

  it("decodes XML entities in keys", () => {
    const page = parseListObjectsV2(PAGE);
    assert.equal(page.objects[1].key, "relay/t1/agent/aaaa/<odd> & key");
    assert.equal(page.objects[1].size, 7);
  });

  it("returns an empty page for a listing with no contents", () => {
    const page = parseListObjectsV2(
      `<ListBucketResult><KeyCount>0</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>`,
    );
    assert.deepEqual(page, { objects: [], isTruncated: false, nextContinuationToken: null });
  });
});
