import assert from "node:assert/strict";
import { test } from "node:test";
import { unzipSync, zipSync, Zip, ZipDeflate } from "fflate";

import { prepareWorkbookZip, WORKBOOK_ZIP_LIMITS } from "./workbook-zip";

function entryOffsets(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const footer = bytes.length - 22;
  const central = view.getUint32(footer + 16, true);
  const local = view.getUint32(central + 42, true);
  return { view, central, local };
}

test("bounds ZIP members and their combined advertised expansion before parsing", () => {
  const cases = [
    { large: new Uint8Array(WORKBOOK_ZIP_LIMITS.entryBytes + 1) },
    Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [
        `part-${index}`,
        new Uint8Array(WORKBOOK_ZIP_LIMITS.entryBytes),
      ]),
    ),
    Object.fromEntries(
      Array.from({ length: WORKBOOK_ZIP_LIMITS.entries + 1 }, (_, index) => [
        `part-${index}`,
        new Uint8Array(),
      ]),
    ),
  ];
  for (const entries of cases) {
    const compressed = zipSync(entries, { level: 9 });
    assert.ok(compressed.length < 2 * 1024 * 1024);
    assert.throws(
      () => prepareWorkbookZip(compressed),
      /workbook_size_invalid/,
    );
  }
});

test("actual bounded inflation rejects falsely small sizes even when both ZIP headers agree", () => {
  const compressed = zipSync(
    { "xl/data.xml": new Uint8Array(512 * 1024) },
    { level: 9 },
  );
  const { view, local, central } = entryOffsets(compressed);
  view.setUint32(local + 22, 1, true);
  view.setUint32(central + 24, 1, true);
  assert.throws(
    () => prepareWorkbookZip(compressed),
    /workbook_content_invalid/,
  );
});

test("rejects central/local disagreement, overlapping entries, duplicate paths and unsupported ZIP formats", () => {
  const original = zipSync({
    "xl/one.xml": new Uint8Array([1, 2, 3]),
    "xl/two.xml": new Uint8Array([4, 5, 6]),
  });
  for (const mutate of [
    (bytes: Uint8Array) => {
      const { view, local } = entryOffsets(bytes);
      view.setUint32(local + 22, 1, true);
    },
    (bytes: Uint8Array) => {
      const { view, central, local } = entryOffsets(bytes);
      const next = central + 46 + view.getUint16(central + 28, true);
      view.setUint32(next + 42, local, true);
    },
    (bytes: Uint8Array) => {
      const { view, central } = entryOffsets(bytes);
      const next = central + 46 + view.getUint16(central + 28, true);
      const local = view.getUint32(next + 42, true);
      bytes.set(bytes.subarray(central + 46, central + 46 + 10), next + 46);
      bytes.set(bytes.subarray(central + 46, central + 46 + 10), local + 30);
    },
    (bytes: Uint8Array) => {
      const { view, central, local } = entryOffsets(bytes);
      view.setUint16(central + 8, 1, true);
      view.setUint16(local + 6, 1, true);
    },
    (bytes: Uint8Array) => {
      const { view, central } = entryOffsets(bytes);
      view.setUint32(central + 24, 0xffffffff, true);
    },
    (bytes: Uint8Array) => {
      const { view, central } = entryOffsets(bytes);
      view.setUint32(central + 16, 0, true);
    },
  ]) {
    const bytes = original.slice();
    mutate(bytes);
    assert.throws(() => prepareWorkbookZip(bytes), /workbook_/);
  }
});

test("normal stored, deflated, and data-descriptor archives retain exact contents", () => {
  const files = {
    "xl/workbook.xml": new TextEncoder().encode("<workbook/>"),
    "xl/worksheets/sheet1.xml": new TextEncoder().encode("<worksheet/>"),
    "xl/": new Uint8Array(),
  };
  for (const level of [0, 9] as const) {
    assert.deepEqual(
      unzipSync(prepareWorkbookZip(zipSync(files, { level }))),
      files,
    );
  }
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    assert.ifError(error);
    chunks.push(chunk);
  });
  for (const [name, bytes] of Object.entries(files)) {
    const file = new ZipDeflate(name);
    zip.add(file);
    file.push(bytes, true);
  }
  zip.end();
  assert.deepEqual(unzipSync(prepareWorkbookZip(Buffer.concat(chunks))), files);
});
