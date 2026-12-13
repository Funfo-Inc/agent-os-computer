import assert from "node:assert/strict";
import { test } from "node:test";

import { settleUploadBatches, type UploadBatch } from "./composer-upload-batches";

const batch = (ids: string[]): UploadBatch => ({ ids });

test("a batch is uploaded only when every one of its files is", () => {
  const recording = batch(["you", "meeting"]);
  const items = [
    { id: "you", status: "ready" as const },
    { id: "meeting", status: "uploading" as const },
  ];
  assert.deepEqual(settleUploadBatches([recording], items), { uploaded: [], waiting: [recording] });
  items[1] = { id: "meeting", status: "ready" };
  assert.deepEqual(settleUploadBatches([recording], items), { uploaded: [recording], waiting: [] });
});

test("a failed file keeps its batch waiting for Retry", () => {
  const recording = batch(["you"]);
  assert.deepEqual(
    settleUploadBatches([recording], [{ id: "you", status: "failed" }]),
    { uploaded: [], waiting: [recording] },
  );
});

test("a batch whose file is gone from the composer never counts as uploaded", () => {
  const recording = batch(["you"]);
  assert.deepEqual(settleUploadBatches([recording], []), { uploaded: [], waiting: [recording] });
});

test("batches settle independently", () => {
  const first = batch(["a"]);
  const second = batch(["b"]);
  assert.deepEqual(
    settleUploadBatches(
      [first, second],
      [
        { id: "a", status: "ready" },
        { id: "b", status: "uploading" },
      ],
    ),
    { uploaded: [first], waiting: [second] },
  );
});
