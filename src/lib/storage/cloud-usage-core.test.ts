import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudStoragePrefixes, listAllStorageObjects, measureCloudStorage, minimumCloudStorageCapGb } from "./cloud-usage-core";
import type { R2ListPage, R2ListedObject } from "@/lib/r2/list-objects-xml";

const object = (key: string, size: number): R2ListedObject => ({ key, size, etag: null, lastModified: new Date("2026-10-19") });
const page = (objects: R2ListedObject[], next: string | null = null): R2ListPage => ({ objects, isTruncated: next !== null, nextContinuationToken: next });

test("cloud total includes unindexed archives, non-Drive files and every object page", async () => {
  const objects = [
    ...Array.from({ length: 1001 }, (_, i) => object(`tenants/t/drive/${i}`, 10)),
    object("tenants/t/drive-renditions/image", 20),
    object("background-run-logs/hq/day=2026-10-05.tar.gz", 892438464),
    object("observability/hq/spans/day=2026-10-05.parquet", 30),
    object("browser-screenshots/t/image", 40),
    object("channel-media/t/video", 50),
    object("relay/t/transfer", 60),
    object("tenants/another/drive/not-ours", 1000000),
    object("background-run-logs/hq-other/not-ours", 1000000),
  ];
  let pages = 0;
  const usage = await measureCloudStorage("t", "hq", async ({ prefix, continuationToken }) => {
    pages++;
    const matching = objects.filter(o => o.key.startsWith(prefix));
    const offset = Number(continuationToken ?? 0);
    return page(matching.slice(offset, offset + 1000), matching.length > offset + 1000 ? String(offset + 1000) : null);
  }, [object("legacy/snapshot", 70), object("legacy/snapshot", 70)]);
  assert.equal(pages, cloudStoragePrefixes("t", "hq").length + 1);
  assert.deepEqual(usage.breakdown, { drive: 10010, logBackups: 892438464, traces: 30, other: 240 });
  assert.equal(usage.usedBytes, 892448744);
});

test("a failed page cannot produce a misleading partial total", async () => {
  await assert.rejects(listAllStorageObjects("tenants/t/", async ({ continuationToken }) => {
    if (continuationToken) throw new Error("listing failed");
    return page([object("tenants/t/file", 123)], "next");
  }), /listing failed/);
});

test("rejects incomplete paging and objects outside the authorized tenant prefix", async () => {
  await assert.rejects(listAllStorageObjects("tenants/t/", async () => ({ ...page([]), isTruncated: true })), /Incomplete/);
  await assert.rejects(listAllStorageObjects("tenants/t/", async () => page([], "same")), /Incomplete/);
  await assert.rejects(listAllStorageObjects("tenants/t/", async () => page([object("tenants/t2/file", 1)])), /outside/);
});

test("empty storage is zero, failed measurement is unknown, and allowance rounds up", async () => {
  const empty = await measureCloudStorage("t", "hq", async () => page([]));
  assert.equal(empty.usedBytes, 0);
  assert.equal(minimumCloudStorageCapGb(0), 0);
  assert.equal(minimumCloudStorageCapGb(null), null);
  assert.equal(minimumCloudStorageCapGb(9.46 * 1024 ** 3), 10);
});

test("invalid stored sizes cannot reduce or poison the total", async () => {
  for (const size of [-1, NaN, Infinity]) {
    await assert.rejects(
      listAllStorageObjects("tenants/t/", async () => page([object("tenants/t/file", size)])),
      /Invalid object size/,
    );
    await assert.rejects(
      measureCloudStorage("t", "hq", async () => page([]), [{ key: "legacy/snapshot", size }]),
      /Invalid object size/,
    );
  }
});
